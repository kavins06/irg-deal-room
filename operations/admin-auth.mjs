import { administrators, hash, mail, owner, random } from "./portal.mjs";

const lifetime = 8 * 60 * 60 * 1000;
const respond = (status, body = {}, cookie) => {
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  if (cookie !== undefined)
    headers.set(
      "Set-Cookie",
      "__Host-irg-admin=" +
        cookie +
        "; Secure; HttpOnly; Path=/; SameSite=Lax; Max-Age=" +
        (cookie ? lifetime / 1000 : 0),
    );
  return Response.json(body, { status, headers });
};
const sid = (req) =>
  req.headers
    .get("Cookie")
    ?.match(/(?:^|;\s*)__Host-irg-admin=([a-f0-9]{64})(?:;|$)/)?.[1];
const binding = (req) =>
  req.headers.get("X-IRG-Entry") === "https://dealroom.irgdata.com"
    ? "live"
    : "stage";
const storageKey = (req) => hash(binding(req) + ":" + sid(req));
const unauthorized = () =>
  respond(403, {
    error: "Invalid or expired code. Try again or request a new code.",
  });
const entries = (r) => r.headers.getSetCookie().map((s) => s.split(";")[0]);
export async function bridgeSecret(secret) {
  return "Bearer " + (await hash("IRG internal operator:" + secret));
}
// The private NextAuth exchange uses an internal header, never a browser credential.
export async function exchange(room, origin, secret, email) {
  const csrf = await room.fetch(new Request(origin + "/api/auth/csrf"));
  const { csrfToken } = await csrf.json();
  if (!csrfToken) throw Error("Missing CSRF");
  const auth = await room.fetch(
    new Request(origin + "/api/auth/callback/credentials", {
      method: "POST",
      headers: {
        Cookie: entries(csrf).join("; "),
        Authorization: await bridgeSecret(secret),
      },
      body: new URLSearchParams({
        csrfToken,
        json: "true",
        callbackUrl: origin + "/access",
      }),
    }),
  );
  const cookie = entries(auth)
    .filter((x) =>
      /^(?:__Secure-)?next-auth\.session-token(?:\.\d+)?=.+/.test(x),
    )
    .join("; ");
  if (!auth.ok || !cookie) throw Error("No application session");
  const r = await room.fetch(
    new Request(origin + "/api/auth/session", { headers: { Cookie: cookie } }),
  );
  if (!r.ok || (await r.json()).user?.email !== email)
    throw Error("Wrong operator");
  return cookie;
}
// Invoked on the private Durable Object. Transactions serialize concurrent guesses and redemption.
export async function authenticate(
  store,
  env,
  body,
  entry,
  establish,
  enrollment,
) {
  const now = Date.now();
  if (body.action === "send") {
    const challenge = random();
    const email =
      typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    if (
      !administrators.includes(email) ||
      (entry !== "live" && email !== owner)
    )
      return { challenge };
    const stamp = await enrollment(email);
    if (!stamp) return { challenge };
    const sentKey = "sent:" + email;
    const code = String(
      crypto.getRandomValues(new Uint32Array(1))[0] % 100000000,
    ).padStart(8, "0");
    const proof = await hash(env.SESSION_SECRET + ":" + challenge + ":" + code);
    const accepted = await store.transaction(async (tx) => {
      const times = ((await tx.get(sentKey)) || []).filter(
        (t) => t > now - 3600000,
      );
      if (times.length >= 8 || times.some((t) => t > now - 60000)) return false;
      await tx.put(sentKey, [...times, now]);
      await tx.put("otp:" + email, {
        entry,
        stamp,
        challenge,
        proof,
        until: now + 600000,
        attempts: 0,
      });
      return true;
    });
    if (!accepted) return { retry: true };
    await mail(env, email, { admin: true, code });
    return { challenge };
  }
  if (
    body.action !== "verify" ||
    typeof body.challenge !== "string" ||
    !/^[a-f0-9]{64}$/.test(body.challenge) ||
    typeof body.code !== "string" ||
    !/^\d{8}$/.test(body.code)
  )
    return {};
  const proof = await hash(
    env.SESSION_SECRET + ":" + body.challenge + ":" + body.code,
  );
  const verified = await store.transaction(async (tx) => {
    // Resolve the mailbox from the challenge, never from the verification body.
    const pendingByKey = await tx.get(
      administrators.map((address) => "otp:" + address),
    );
    const match = [...pendingByKey].find(
      ([, otp]) => otp.challenge === body.challenge,
    );
    if (!match) return null;
    const [key, pending] = match;
    if (
      !pending ||
      pending.entry !== entry ||
      pending.challenge !== body.challenge ||
      pending.until <= now ||
      pending.attempts >= 5
    )
      return false;
    if (pending.proof !== proof) {
      await tx.put(key, { ...pending, attempts: pending.attempts + 1 });
      return false;
    }
    await tx.delete(key);
    return { email: key.slice(4), stamp: pending.stamp };
  });
  if (!verified?.stamp || !administrators.includes(verified.email)) return {};
  const { email, stamp } = verified;
  if ((await enrollment(email)) !== stamp) return {};
  const cookie = await establish(email, stamp);
  const token = random(),
    key = await hash(entry + ":" + token);
  await store.transaction(async (tx) => {
    const sessions = (await tx.get("sessions")) || {};
    for (const [id, s] of Object.entries(sessions))
      if (s.until <= now) delete sessions[id];
    sessions[key] = { email, cookie, until: now + lifetime };
    await tx.put("sessions", sessions);
  });
  return { token };
}
export async function getSession(store, key, revoke = false) {
  if (revoke)
    return store.transaction(async (tx) => {
      const sessions = (await tx.get("sessions")) || {};
      delete sessions[key];
      await tx.put("sessions", sessions);
      return null;
    });
  const session = (await store.get("sessions"))?.[key];
  return session?.until > Date.now() &&
    administrators.includes(session.email ?? owner)
    ? session.cookie
    : null;
}
export async function loginRequest(req, room, origin) {
  if (
    req.method !== "POST" ||
    req.headers.get("Origin") !== origin ||
    req.headers.get("Content-Type") !== "application/json" ||
    Number(req.headers.get("Content-Length") || Infinity) > 1024
  )
    return respond(403, { error: "Invalid request." });
  try {
    const body = await req.json().catch(() => null);
    if (!body || !["send", "verify", "logout"].includes(body.action))
      return respond(400, { error: "Invalid request." });
    if (body.action === "logout") {
      if (sid(req)) await room.adminSession(await storageKey(req), true);
      return respond(200, {}, "");
    }
    const result = await room.adminLogin(body, binding(req));
    if (result.retry)
      return respond(429, {
        error:
          "Please wait before requesting another code. Check your inbox for the last one.",
      });
    if (result.challenge) return respond(200, { challenge: result.challenge });
    return result.token ? respond(200, {}, result.token) : unauthorized();
  } catch {
    return respond(503, {
      error:
        "Sign-in is temporarily unavailable. Please try again in a minute.",
    });
  }
}
export async function protectedRequest(req, room) {
  if (!sid(req)) return null;
  const cookie = await room.adminSession(await storageKey(req), false);
  if (!cookie) return null;
  const headers = new Headers(req.headers);
  headers.delete("Authorization");
  headers.set("Cookie", cookie);
  return new Request(req, { headers });
}
