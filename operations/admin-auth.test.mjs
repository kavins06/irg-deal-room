import { strict as assert } from "node:assert";

import {
  authenticate,
  exchange,
  getSession,
  loginRequest,
  protectedRequest,
} from "./admin-auth.mjs";
import { administrators, owner, random } from "./portal.mjs";

const origin = "https://dealroom-staging.quoindata.com";
const store = new Map();
store.put = store.set;
store.get = (key) =>
  Array.isArray(key)
    ? new Map(key.filter((k) => store.has(k)).map((k) => [k, store.get(k)]))
    : Map.prototype.get.call(store, key);
let target = owner;
store.transaction = async (f) => f(store);
const env = {
  ALLOWED_RECIPIENT: owner,
  SESSION_SECRET: process.env.NEXTAUTH_SECRET || random(),
};
const local = process.env.TEST_PORT;
const nativeFetch = globalThis.fetch;
let code,
  mailCount = 0;
globalThis.fetch = async (url, opts) => {
  assert.equal(url, "https://api.resend.com/emails");
  const message = JSON.parse(opts.body);
  assert.deepEqual(message.to, [target]);
  code = message.text.match(/\b\d{8}\b/)[0];
  assert(
    message.html.includes(code) && message.html.includes("admin workspace"),
  );
  mailCount++;
  return Response.json({ id: "synthetic" });
};
const room = {
  fetch(req) {
    assert(/^\d+$/.test(local));
    const { pathname } = new URL(req.url);
    return nativeFetch("http://127.0.0.1:" + local + pathname, {
      method: req.method,
      headers: req.headers,
      body: req.body,
      duplex: "half",
      redirect: "manual",
    });
  },
  adminLogin: (body, entry) =>
    authenticate(
      store,
      env,
      body,
      entry,
      (email) =>
        local
          ? exchange(room, origin, env.SESSION_SECRET, email)
          : "test=" + email,
      () => fixtureEpoch,
    ),
  adminSession: (key, revoke) => getSession(store, key, revoke),
};
let fixtureEpoch = "fixture";
const send = async (email = owner) =>
  room.adminLogin({ action: "send", email }, "live");
const request = (data, cookie = "") => {
  const body = JSON.stringify(data);
  return new Request(origin + "/login", {
    method: "POST",
    body,
    headers: {
      Origin: origin,
      "X-IRG-Entry": "https://dealroom.irgdata.com",
      Cookie: cookie,
      "Content-Type": "application/json",
      "Content-Length": String(body.length),
    },
  });
};
await send("guest@example.invalid");
assert.equal(mailCount, 0);
let { challenge } = await send();
assert.equal((await send()).retry, true);
const wrong = code === "12345678" ? "99999999" : "12345678";
for (let i = 0; i < 5; i++)
  assert.equal(
    (
      await loginRequest(
        request({ action: "verify", challenge, code: wrong }),
        room,
        origin,
      )
    ).status,
    403,
  );
assert.deepEqual(
  await room.adminLogin({ action: "verify", code, challenge }, "live"),
  {},
);
store.delete("sent:" + owner);
challenge = (await send()).challenge;
store.get("otp:" + owner).until = Date.now() - 1;
assert.deepEqual(
  await room.adminLogin({ action: "verify", code, challenge }, "live"),
  {},
);
store.delete("sent:" + owner);
challenge = (await send()).challenge;
const verify = { action: "verify", code, challenge };
assert.deepEqual(await room.adminLogin(verify, "stage"), {});
const r = await loginRequest(request(verify), room, origin);
assert.equal(r.status, 200);
assert.equal((await loginRequest(request(verify), room, origin)).status, 403);
const sc = r.headers.get("Set-Cookie");
assert(sc.includes("HttpOnly") && sc.includes("Secure"));
const cookie = sc.split(";")[0];
assert(await protectedRequest(request({}, cookie), room));
assert.equal(
  await protectedRequest(request({}, "__Host-investor=" + random()), room),
  null,
);
assert.equal(
  (await loginRequest(request({ action: "logout" }, cookie), room, origin))
    .status,
  200,
);
assert.equal(await protectedRequest(request({}, cookie), room), null);
console.log(
  "PASS admin email, cooldown, attempts, expiry, origin binding, one-time use, separate sessions and logout",
  local ? "with Papermark container" : "with mock session",
);

if (!local) {
  const pending = [];
  store.delete("sent:" + owner);
  const before = mailCount;
  for (const email of administrators) {
    target = email;
    const { challenge } = await send(" " + email.toUpperCase() + " ");
    pending.push({ challenge, code, email });
    assert.equal((await send(email)).retry, true);
  }
  assert.equal(mailCount, before + administrators.length);
  await send("another@irgdata.com");
  await room.adminLogin({ action: "send", email: administrators[1] }, "stage");
  assert.equal(mailCount, before + administrators.length);
  for (const item of pending.reverse()) {
    const res = await loginRequest(
      request({ ...item, email: owner, action: "verify" }),
      room,
      origin,
    );
    assert.equal(res.status, 200);
    const req = await protectedRequest(
      request({}, res.headers.get("Set-Cookie").split(";")[0]),
      room,
    );
    assert.equal(req.headers.get("Cookie"), "test=" + item.email);
  }
  console.log(
    "PASS independent admin OTPs, identity binding and scoped cooldowns",
  );
}
if (local) {
  for (const email of administrators.slice(1)) {
    const host = email.split("@")[0];
    const issuer = {
      fetch(req) {
        const { pathname } = new URL(req.url);
        return nativeFetch("http://" + host + ":" + local + pathname, {
          method: req.method,
          headers: req.headers,
          body: req.body,
          duplex: "half",
          redirect: "manual",
        });
      },
    };
    const cookie = await exchange(issuer, origin, env.SESSION_SECRET, email);
    const response = await room.fetch(
      new Request(origin + "/api/auth/session", {
        headers: { Cookie: cookie },
      }),
    );
    assert.equal((await response.json()).user.email, email);
  }
  console.log(
    "PASS shared application validates each additional Papermark account",
  );
}

if (!local) {
  target = owner;
  store.delete("sent:" + owner);
  const sent = mailCount;
  fixtureEpoch = null;
  await send();
  assert.equal(mailCount, sent);
  fixtureEpoch = "before";
  const { challenge } = await send();
  fixtureEpoch = "after";
  assert.deepEqual(
    await room.adminLogin({ action: "verify", challenge, code }, "live"),
    {},
  );
  console.log(
    "PASS no OTP for absent enrollment and pending challenge invalid after rotation",
  );
}
