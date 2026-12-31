import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import pg from "pg";

const require = createRequire("/usr/lib/node_modules/wrangler/package.json");
const { Miniflare, Response, convertV4MiniflareOptions } = require("miniflare");
const { APP_FIXTURE, DB_FIXTURE, NEXTAUTH_SECRET } = process.env;
for (const host of [APP_FIXTURE, DB_FIXTURE])
  assert.match(
    host,
    /^(?:172\.(?:1[6-9]|2\d|3[01])|10\.\d+|192\.168)\.\d+\.\d+$/,
  );
assert.equal(
  NEXTAUTH_SECRET,
  "isolated-synthetic-session-material-not-for-production",
);
const db = new pg.Pool({
  host: DB_FIXTURE,
  database: "postgres",
  user: "irg_portal",
  max: 4,
  connectionTimeoutMillis: 2000,
});
const site = "https://dealroom.irgdata.com",
  key = "fixture-gateway";
const contents = (path) => readFileSync(path, "utf8");
const modules = [
  "stage-worker",
  "portal",
  "admin-auth",
  "admin-ui",
  "imports",
  "portal-ui",
  "brand",
  "insights-ui",
  "investor-ui",
  "library-ui",
  "email",
  "room-setup",
  "room-access",
  "restricted-routes",
  "nda",
].map((n) => {
  const path = n + ".mjs";
  // Only the internal container port and allowlisted fixture address differ.
  const source = contents(path)
    .replace(
      "const c = this.ctx.container;",
      "const c = {running:true, setInactivityTimeout:async()=>{},getTcpPort:()=>({fetch:(...args)=>fetch(...args)})};",
    )
    .replaceAll("brian@irgdata.com", "admin@example.org");
  return { type: "ESModule", path, contents: source };
});
let code;
async function route(req) {
  const url = new URL(req.url);
  if (url.hostname === "api.resend.com") {
    const body = await req.json();
    assert.deepEqual(body.to, ["admin@example.org"]);
    code = body.text.match(/\d{8}/)[0];
    return Response.json({ id: "mock" });
  }
  if (url.hostname === "fixture.invalid") {
    const { query, params } = await req.json();
    return Response.json({ rows: (await db.query(query, params)).rows });
  }
  assert.equal(url.origin, "http://localhost:8080");
  assert(!req.headers.has("X-IRG-Gateway"));
  const headers = new Headers(req.headers);
  headers.delete("content-length");
  headers.delete("transfer-encoding");
  headers.delete("connection");
  const res = await fetch(
    "http://" + APP_FIXTURE + ":8080" + url.pathname + url.search,
    {
      method: req.method,
      headers,
      body: req.body,
      duplex: "half",
      redirect: "manual",
      signal: AbortSignal.timeout(7000),
    },
  );
  const result = new Response(
    req.method === "HEAD" ? null : await res.arrayBuffer(),
    { status: res.status, headers: res.headers },
  );
  result.headers.delete("set-cookie");
  for (const c of res.headers.getSetCookie())
    result.headers.append("set-cookie", c);
  return result;
}
const common = { compatibilityDate: "2026-01-01" };
const start = (entry) =>
  new Miniflare(
    convertV4MiniflareOptions({
      host: "127.0.0.1",
      port: 0,
      workers: [
        {
          ...common,
          name: "gateway",
          modules: [
            {
              type: "ESModule",
              path: "irg-domain.mjs",
              contents: contents("irg-domain.mjs"),
            },
          ],
          bindings: { IRG_GATEWAY_KEY: key },
          outboundService: "origin",
        },
        {
          ...common,
          name: "origin",
          modules: entry
            ? [
                { type: "ESModule", path: entry, contents: contents(entry) },
                ...modules,
              ]
            : modules,
          bindings: {
            IRG_GATEWAY_HASH: createHash("sha256").update(key).digest("hex"),
            SESSION_SECRET: NEXTAUTH_SECRET,
            PORTAL_DB: "https://fixture.invalid",
          },
          durableObjects: { ROOM: { className: "Dealroom", useSQLite: true } },
          outboundService: route,
          r2Buckets: ["FILES", "VAULT"],
          serviceBindings: {
            REPLICA: async () => new Response(null, { status: 204 }),
            // Stands in for the OpenSign container, which sign/check.sh tests on its own.
            SIGN: async (req) => {
              if (req.method === "GET") return new Response(null, { status: 204 });
              const pdf = Buffer.from("%PDF " + (await req.json()).terms);
              return Response.json({
                document: "fixture", digest: createHash("sha256").update(pdf).digest("hex"),
                pdf: pdf.toString("base64"), certificate: Buffer.from("certificate").toString("base64"),
              });
            },
          },
        },
      ],
    }),
  );
let cookie = "",
  mf = start("maintenance.mjs");
async function call(path, body, expected = 200) {
  const headers = {
    Origin: site,
    Cookie: cookie,
    "CF-Connecting-IP": "203.0.113.9",
    "X-IRG-Client": "198.51.100.1",
    "Content-Type":
      body instanceof Uint8Array ? "application/pdf" : "application/json",
  };
  const response = await mf.dispatchFetch(site + path, {
    method: body ? "POST" : "GET",
    headers,
    body: body instanceof Uint8Array ? body : JSON.stringify(body),
    redirect: "manual",
  });
  if (response.status !== expected)
    throw Error(
      path +
        " " +
        (body?.action || "") +
        " HTTP " +
        response.status +
        " " +
        (await response.text()).slice(0, 135),
    );
  if (response.headers.has("set-cookie"))
    cookie = response.headers.get("set-cookie").split(";")[0];
  return response;
}
try {
  cookie = "__Host-investor=" + "f".repeat(64);
  await call("/investor", { action: "list" }, 503);
  await call("/access", undefined, 503);
  await mf.dispose();
  mf = start("continuity.mjs");
  await call("/login", undefined, 503);
  await call("/view/legacy", undefined, 503);
  // The earlier click-through acceptance does not open the room. A signature for this deal does.
  await call("/investor", { action: "list", room: "old" }, 428);
  await call("/investor", { action: "view", room: "old", doc: "old-doc" }, 428);
  await call("/investor?action=download&room=old&doc=old-doc", undefined, 428);
  const lobby = await (await call("/investor", { action: "rooms" })).json();
  assert.deepEqual(lobby.rooms.map((r) => [r.id, r.signed]), [["old", false]]);
  const agreement = await (await call("/investor", { action: "agreement", room: "old" })).json();
  const signed = await (await call("/investor", {
    action: "sign", room: "old", version: agreement.version, digest: agreement.digest, date: agreement.date, viewed: agreement.viewed,
    signer: "Synthetic Investor", agree: true,
    signature: "data:image/png;base64," + Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d4948445200000280000000b4", "hex"), Buffer.alloc(40, 1)]).toString("base64"),
  })).json();
  assert.equal(signed.signed, true);
  assert.match(await (await call("/investor?action=nda&room=old")).text(), /^%PDF fixture/);
  const { rows: [evidence] } = await db.query("SELECT ip FROM investor.nda_signatures");
  assert.equal(evidence.ip, "203.0.113.9");
  const rescue = await (await call("/investor", { action: "list", room: "old" })).json();
  assert.equal(rescue.downloads, false);
  assert.deepEqual(
    rescue.files.map((f) => f.id),
    ["old-doc"],
  );
  await call("/investor", { action: "download", room: "old", doc: "old-doc" }, 403);
  console.log(
    "PASS closed maintenance and scope-preserving investor-only recovery release",
  );
  await mf.dispose();
  mf = start();
  const prior = await (await call("/investor", { action: "list", room: "old" })).json();
  assert.deepEqual(
    prior.files.map((x) => x.id),
    ["old-doc"],
  );
  assert.equal(prior.downloads, false);
  await call("/investor", { action: "view", room: "old", doc: "old-doc" });
  await call("/investor", { action: "download", room: "old", doc: "old-doc" }, 403);
  cookie = "";
  console.log(
    "PASS signed investor sees only the existing document with downloads denied",
  );
  await call("/view/legacy", undefined, 403);
  await call("/access", undefined, 303);
  const { challenge } = await (
    await call("/login", { action: "send", email: "admin@example.org" })
  ).json();
  assert(code);
  await call("/login", { action: "verify", code, challenge });
  const action = async (a, b = {}) =>
    (await call("/access", { action: a, ...b })).json();
  const list = await action("rooms");
  assert.equal(list.superAdmin, false);
  assert.equal(list.rooms.length, 5);
  const { created } = await action("setupRoom", {
    name: "End to end",
    team: "t",
  });
  assert(created);
  const base = "/api/teams/t/datarooms/" + created;
  await call(base + "/folders", { name: "Private" });
  const [folder] = await (await call(base + "/folders")).json();
  const bytes = new TextEncoder().encode(
    "%PDF-1.4\n% synthetic isolated transfer\n%%EOF",
  );
  await call(
    base + "/upload-pdf?name=Example.pdf&pages=1&folder=" + folder.id,
    bytes,
  );
  const report = await action("report", { room: created });
  const f = report.files[0];
  assert.equal(f.name, "Example.pdf");
  const raw = await call("/irg-dealroom-staging-files/" + f.file);
  assert.deepEqual(new Uint8Array(await raw.arrayBuffer()), bytes);
  await call("/access", { action: "adminAccess", room: created }, 403);
  await call("/login", { action: "logout" });
  await call("/access", { action: "rooms" }, 401);
  console.log(
    "PASS local workerd gateway, Durable Object OTP with mock mail, real NextAuth, restricted SQL roles, create, folder, PDF bytes on simulated R2, admin denial and logout",
  );
} finally {
  await mf.dispose();
  await db.end();
}
