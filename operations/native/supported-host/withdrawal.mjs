import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

// Exercise the portal handlers unchanged except the allowlisted fixture identity.
// Intercept Neon transport locally. There is no network fallback.
export async function withdrawal(pool, status) {
  const source = new URL("../../portal.mjs", import.meta.url);
  const body = readFileSync(source, "utf8")
    .replace(
      'const owner = "kavin@irgdata.com"',
      'const owner = "admin@example.test"',
    )
    .replaceAll(
      /from "(\.\/[^"]+)"/g,
      (_, relative) => 'from "' + new URL(relative, source).href + '"',
    );
  const { servePortal } = await import(
    "data:text/javascript;base64," + Buffer.from(body).toString("base64")
  );
  const hash = (s) => createHash("sha256").update(s).digest("hex");
  const { room, eligible } = await status(),
    doc = eligible[0].id;
  await pool.query(readFileSync("../nda.sql", "utf8"));
  await pool.query("INSERT INTO investor.operators(team,user_id,email,is_owner,verified_by) VALUES ('t','u','admin@example.test',true,'fixture')");
  const cookie = "f".repeat(64);
  await pool.query(
    `WITH v AS (INSERT INTO investor.nda_versions(team_id,revision,terms,digest,publisher)
 VALUES('t',1,'fixture',repeat('a',64),'test') RETURNING id),
 g AS (INSERT INTO investor.grants(room,email,downloads,expires,ticket,sent,session_hash,session_end,asset_ids)
 SELECT $1,'fixture@example.test',false,now()+interval '1 hour','fixture',now(),$2,now()+interval '1 hour',
 ARRAY(SELECT id FROM investor.assets WHERE room=$1 AND approved) RETURNING id,email,verification)
 INSERT INTO investor.nda_acceptances(version_id,grant_id,verification,email,signer,organization)
 SELECT v.id,g.id,g.verification,g.email,'Fixture','Fixture' FROM v,g`,
    [room, hash(cookie)],
  );
  const base = "https://portal.example",
    env = {
      PORTAL_DB: "https://pg.invalid",
      IRG_GATEWAY_HASH: hash("fixture"),
    };
  const session = {
    fetch: async () => Response.json({ user: { id:"u", email: "admin@example.test" } }),
  };
  function call(action, admin = false, approved = false) {
    return servePortal(
      new Request(base + "/access", {
        method: "POST",
        headers: {
          Origin: base,
          "Content-Type": "application/json",
          "X-IRG-Entry": "https://dealroom.irgdata.com",
          "X-IRG-Gateway": "fixture",
          Cookie: "__Host-investor=" + cookie,
        },
        body: JSON.stringify({ action, doc, room, approved }),
      }),
      env,
      session,
      base,
      admin,
    );
  }
  const original = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    assert.equal(url, "https://pg.invalid/sql");
    const { query, params } = JSON.parse(opts.body);
    const { rows } = await pool.query(query, params);
    return Response.json({ rows });
  };
  try {
    const list = async () =>
      (await (await call("list")).json()).files.map((f) => f.id).sort();
    assert.deepEqual(await list(), eligible.map((f) => f.id).sort());
    assert.equal((await call("view")).status, 200);
    assert.equal((await call("review", true)).status, 200);
    const changed = await status();
    assert.equal(changed.inventoryChanged, true);
    assert.equal(changed.comparedWith, "approved");
    assert.equal(changed.status, "access_records_present");
    assert.deepEqual(changed.eligible, [eligible[1]]);
    assert.deepEqual(await list(), [eligible[1].id]);
    assert.equal((await call("view")).status, 403);
    assert.equal((await call("review", true, true)).status, 200);
    assert.equal((await status()).approved, 2);
    assert.deepEqual(await list(), [eligible[1].id]);
    assert.equal((await call("view")).status, 403);
    console.log(
      "PASS synthetic portal review removed grant membership, list and view access. Reapproval did not restore investor access.",
    );
  } finally {
    globalThis.fetch = original;
  }
}
