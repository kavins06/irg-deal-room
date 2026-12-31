import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";

import gateway from "./irg-domain.mjs";
import { hash } from "./portal.mjs";
import { identity } from "./room-access.mjs";

const host = process.env.TEST_SOCKET;
assert.match(host, /^\/tmp\/tmp\.[a-zA-Z0-9]+\/pg-portal-test$/);
const clients = [];
async function connect(role) {
  const db = new pg.Client({
    host,
    user: "postgres",
    database: "postgres",
    statement_timeout: 7000,
  });
  await db.connect();
  clients.push(db);
  if (role) await db.query("SET SESSION AUTHORIZATION " + role);
  return async (sql, ...p) => (await db.query(sql, p)).rows;
}
const q = await connect();
const file = (p) => readFileSync(new URL(p, import.meta.url), "utf8");
try {
  await q(file("native/fixture-schema.sql"));
  await q(`CREATE ROLE irg_portal; CREATE ROLE irg_access; CREATE ROLE irg_creator;
 INSERT INTO "User"(id,email) VALUES ('u','kavin@irgdata.com'),('b','brian@irgdata.com');
 INSERT INTO "Team"(id,name,"updatedAt") VALUES ('t','fixture',now());
 INSERT INTO "UserTeam"("teamId","userId",role) VALUES ('t','u','ADMIN'),('t','b','ADMIN');
 INSERT INTO "Dataroom"(id,"pId",name,"teamId","updatedAt") VALUES('r','p','Fixture','t',now());
 INSERT INTO "Link"(id,"dataroomId","updatedAt") VALUES('legacy','r',now());
 INSERT INTO "Document"(id,name,file,"teamId","ownerId","updatedAt") VALUES('d','Fixture','t/d/doc.pdf','t','u',now());
 INSERT INTO "DataroomDocument"(id,"dataroomId","documentId","updatedAt") VALUES('dd','r','d',now());
 GRANT INSERT,SELECT ON "Dataroom" TO irg_creator;`);
  for (const p of ["investor", "workspace", "imports", "nda"])
    await q(file(p + ".sql"));
  await q(`INSERT INTO investor.previews VALUES('r','t/d/doc.pdf',gen_random_uuid(),1);
 INSERT INTO investor.grants(room,email,downloads,expires,ticket,sent,session_hash,session_end,asset_ids)
 SELECT 'r','fake'||i||'@example.test',i=2,now()+interval '1 day','ticket'||i,now(),'session'||i,now()+interval '1 hour',ARRAY[gen_random_uuid()] FROM generate_series(1,2) i;
 INSERT INTO investor.nda_versions(team_id,revision,terms,digest,publisher) VALUES('t',1,'fixture',repeat('a',64),'fixture');
 INSERT INTO investor.nda_acceptances(grant_id,version_id,verification,email,signer,organization)
 SELECT g.id,v.id,g.verification,g.email,'fixture','fixture' FROM investor.grants g CROSS JOIN investor.nda_versions v;`);
  const records = () =>
    q(`SELECT to_jsonb(g)-'pdf_scope' g,to_jsonb(a) a,(SELECT to_jsonb(l) FROM "Link" l) l
 FROM investor.grants g JOIN investor.nda_acceptances a ON a.grant_id=g.id ORDER BY g.ticket`);
  const before = await records();
  const migrate = async () => {
    await q("BEGIN");
    for (const p of ["room-access", "private-links", "runtime-privileges"])
      await q(file(p + ".sql"));
  };
  await migrate();
  await q("ROLLBACK");
  assert.deepEqual(await records(), before);
  await migrate();
  await q("COMMIT");
  assert.deepEqual(await records(), before);
  assert.equal(
    (
      await q(
        "SELECT count(*) n FROM investor.grants WHERE jsonb_array_length(pdf_scope)=1",
      )
    )[0].n,
    "2",
  );
  await assert.rejects(
    q('UPDATE "Link" SET "allowDownload"=true'),
    /Legacy links disabled/,
  );
  await assert.rejects(
    q('INSERT INTO "Link"(id,"updatedAt") VALUES(\'new\',now())'),
    /Legacy links disabled/,
  );
  console.log(
    "PASS migration rollback and commit preserve sessions, grants, asset IDs, NDA, downloads and existing link rows. New and edited links denied",
  );
  const portal = await connect("irg_portal"),
    access = await connect("irg_access"),
    creator = await connect("irg_creator"),
    second = await connect("irg_access");
  const owner = "kavin@irgdata.com",
    email = "brian@irgdata.com";
  const enroll = () =>
    q(
      `INSERT INTO investor.operators(team,user_id,email,verified_by) VALUES ('t','b','brian@irgdata.com','fixture')`,
    );
  assert.equal(await identity(portal, { id: "u", email: owner }, owner), null);
  await q(
    `INSERT INTO investor.operators(team,user_id,email,is_owner,verified_by) VALUES ('t','u','kavin@irgdata.com',true,'fixture')`,
  );
  await enroll();
  for (const user of [
    { email: owner },
    { email: owner, id: "b" },
    { email, id: "u" },
  ])
    assert.equal(await identity(portal, user, owner), null);
  const resolve = () => identity(portal, { id: "b", email }, owner);
  const epoch = (await identity(portal, { id: "u", email: owner }, owner))
    .teams[0].epoch;
  const change = async (op, run = access) =>
    (
      await run(
        "SELECT investor.change_access('u',$1,'r',$2,$3) ok",
        epoch,
        email,
        op,
      )
    )[0].ok;
  for (const sql of [
    "DELETE FROM investor.room_admins",
    "UPDATE investor.operators SET is_owner=true",
    "UPDATE investor.grants SET downloads=true",
    "UPDATE investor.grants SET pdf_scope='[]'",
    "DELETE FROM investor.admin_history",
    "UPDATE investor.imports SET expires=now()",
    "INSERT INTO investor.nda_versions DEFAULT VALUES",
    "SELECT investor.bind_creator('r','b')",
  ])
    await assert.rejects(portal(sql), { code: "42501" });
  await assert.rejects(change("assign", portal), { code: "42501" });
  await assert.rejects(access("SELECT * FROM investor.grants"), {
    code: "42501",
  });
  await assert.rejects(
    creator("SELECT investor.bind_creator('r','b')"),
    /no rows/,
  );
  assert.equal(
    (
      await access(
        "SELECT investor.change_access('b',$1,'r',$2,'assign') ok",
        epoch,
        email,
      )
    )[0].ok,
    false,
  );
  console.log(
    "PASS separate restricted portal, management and creator principals. Missing, spoofed, email-only and unverified identities denied",
  );
  const insertRoom = async (id) => {
    await creator("BEGIN");
    try {
      await creator(
        'INSERT INTO "Dataroom"(id,"pId",name,"teamId","updatedAt") VALUES ($1,$1,$1,\'t\',now())',
        id,
      );
      await creator("SELECT investor.bind_creator($1,'b')", id);
      await creator("COMMIT");
    } catch (e) {
      await creator("ROLLBACK");
      throw e;
    }
  };
  await insertRoom("created");
  assert.equal(
    (
      await q("SELECT user_id FROM investor.room_admins WHERE room='created'")
    )[0].user_id,
    "b",
  );
  await change("assign");
  const original = await resolve();
  await q('UPDATE "UserTeam" SET role=role');
  assert.deepEqual(await resolve(), original);
  // Use actual gateway/Worker functions, replacing only the Cloudflare base
  // class, network transport, session store and upstream private container.
  const body = file("stage-worker.mjs")
    .replace(
      /import \{ DurableObject \} from "cloudflare:workers";/,
      "class DurableObject {}",
    )
    .replaceAll(
      /from "(\.\/[^"]+)"/g,
      (_, name) => 'from "' + new URL(name, import.meta.url).href + '"',
    );
  const { default: worker, Dealroom } = await import(
    "data:text/javascript;base64," + Buffer.from(body).toString("base64")
  );
  const secret = "synthetic",
    site = "https://dealroom.irgdata.com",
    upstream = "https://dealroom-staging.quoindata.com";
  const signed = new Dealroom(),
    sid = "a".repeat(64),
    key = await hash("live:" + sid);
  signed.ctx = {
    storage: {
      get: async () => ({
        [key]: {
          email,
          until: Date.now() + 60000,
          cookie: { cookie: "fixture", actor: original },
        },
      }),
    },
  };
  signed.fetch = async (req) => {
    assert(!req.headers.has("X-IRG-Gateway"));
    const path = new URL(req.url).pathname;
    if (path === "/api/auth/session")
      return Response.json({ user: { id: "b", email } });
    if (path === "/api/teams") return Response.json([{ id: "t" }]);
    throw Error("Unexpected upstream route");
  };
  const env = (signed.env = {
    IRG_GATEWAY_HASH: await hash(secret),
    PORTAL_DB: "https://db.invalid",
    ROOM: { idFromName: (x) => x, get: () => signed },
    FILES: {
      get: async () => ({ body: "fixture", size: 7, httpEtag: '"fixture"' }),
    },
  });
  globalThis.fetch = async (url, opts) => {
    if (url === "https://db.invalid/sql") {
      const { query, params } = JSON.parse(opts.body);
      return Response.json({ rows: await portal(query, ...params) });
    }
    assert(url.startsWith(upstream + "/"));
    return worker.fetch(new Request(url, { ...opts, duplex: "half" }), env);
  };
  const request = (path) =>
    gateway.fetch(
      new Request(site + path, {
        headers: {
          Cookie: "__Host-irg-admin=" + sid,
          "X-IRG-Gateway": "forged",
        },
      }),
      { IRG_GATEWAY_KEY: secret },
    );
  const library = "/api/teams/t/datarooms/r/";
  for (const path of [
    library + "documents",
    library + "folders",
    "/irg-dealroom-staging-files/t/d/doc.pdf",
    "/access",
  ])
    assert.equal((await request(path)).status, 200);
  for (const path of [
    "/view/legacy",
    "/api/teams/t/documents",
    "/datarooms",
    "/api/auth/session",
    library + "links",
    "/api/teams/t/datarooms/other/folders",
    "/irg-dealroom-staging-files/t/other/doc.pdf",
  ])
    assert.equal((await request(path)).status, 403);
  assert.equal(
    (
      await worker.fetch(
        new Request(upstream + "/access", {
          headers: { "X-IRG-Entry": site, "X-IRG-Gateway": "forged" },
        }),
        env,
      )
    ).status,
    403,
  );
  console.log(
    "PASS gateway to Worker to PostgreSQL, scoped folders, documents and PDF. Legacy, raw API, foreign and unsigned origin denied",
  );
  const pid = (await second("SELECT pg_backend_pid() pid"))[0].pid;
  for (const first of ["suspend", "assign"]) {
    await change("remove");
    await access("BEGIN");
    assert(await change(first));
    const waiting = change(first === "assign" ? "suspend" : "assign", second);
    let blocked = false;
    for (let i = 0; i < 100; i++) {
      if ((await q("SELECT cardinality(pg_blocking_pids($1))>0 b", pid))[0].b) {
        blocked = true;
        break;
      }
      await delay(10);
    }
    await access("COMMIT");
    assert(blocked);
    assert.equal(await waiting, first === "assign");
    assert.equal(await resolve(), null);
    await assert.rejects(insertRoom("failed"), /Inactive creator/);
    assert.equal(
      (await q("SELECT id FROM \"Dataroom\" WHERE id='failed'")).length,
      0,
    );
    assert(await change("reinstate"));
    assert.equal(
      (await q("SELECT * FROM investor.room_admins WHERE user_id='b'")).length,
      0,
    );
    assert.equal((await request(library + "folders")).status, 401);
  }
  console.log(
    "PASS both lock orderings, no residual assignments, stale sessions denied after reinstatement, inactive creation rolled back",
  );
  for (const [lose, restore] of [
    [
      `UPDATE "UserTeam" SET role='MEMBER' WHERE "userId"='b'`,
      `UPDATE "UserTeam" SET role='ADMIN' WHERE "userId"='b'`,
    ],
    [
      `DELETE FROM "UserTeam" WHERE "userId"='b'`,
      `INSERT INTO "UserTeam"("teamId","userId",role) VALUES('t','b','ADMIN')`,
    ],
    [
      `UPDATE "User" SET email='renamed@example.test' WHERE id='b'`,
      `UPDATE "User" SET email='brian@irgdata.com' WHERE id='b'`,
    ],
  ]) {
    await change("assign");
    await q(lose);
    await q(restore);
    assert.equal(await resolve(), null);
    await enroll();
    assert.equal(
      (await q("SELECT * FROM investor.room_admins WHERE user_id='b'")).length,
      0,
    );
  }
  assert.deepEqual(await records(), before);
  console.log(
    "PASS downgrade, deletion and email rotation revoke enrollment. Rejoin does not restore assignments. Investor records unchanged",
  );
} finally {
  for (const client of clients) await client.end();
}
