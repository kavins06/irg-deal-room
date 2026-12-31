import assert from "node:assert/strict";

// Fixed roles only. No untrusted SQL or role input crosses this test adapter.
export function maintenance(pool) {
  const as =
    (role) =>
    async (text, params = []) => {
      const db = await pool.connect();
      try {
        await db.query("SET SESSION AUTHORIZATION fixture_" + role);
        await db.query("SET ROLE fixture_" + role);
        const {
          rows: [who],
        } = await db.query(
          "SELECT session_user,current_user,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user",
        );
        assert.equal(who.session_user, who.current_user);
        assert(!who.rolsuper && !who.rolbypassrls);
        return (await db.query(text, params)).rows;
      } finally {
        db.release(true);
      }
    };
  const inspector = as("inspector"),
    disposer = as("disposer"),
    sweeper = as("sweeper"),
    app = as("a");
  const inspectSQL = "SELECT investor.inspect_job($1,'CASE-12') AS result",
    disposeSQL = "SELECT investor.dispose_job($1,'CASE-12') AS removed",
    sweepSQL = "SELECT * FROM investor.sweep()";
  const inspect = async (id) => (await inspector(inspectSQL, [id]))[0].result;
  const dispose = async (id) => (await disposer(disposeSQL, [id]))[0].removed;
  async function privileges() {
    const id = crypto.randomUUID();
    assert.deepEqual(
      await app(
        "SELECT pg_has_role(current_user,'native_fixture','SET') AS can_switch,pg_has_role(current_user,'fixture_maintenance','MEMBER') AS maintenance",
      ),
      [{ can_switch: false, maintenance: false }],
    );
    for (const run of [inspector, disposer, sweeper, app]) {
      for (const q of [
        "DELETE FROM investor.objects",
        "SELECT content FROM investor.objects",
        "UPDATE investor.native_claims SET cleared=now()",
        "DELETE FROM investor.dispositions",
        "UPDATE investor.enrollment SET revoked=false",
        "DELETE FROM investor.receipts",
      ]) {
        await assert.rejects(run(q), { code: "42501" });
      }
      for (const [entry, allowed, args] of [
        [inspectSQL, inspector, [id]],
        ["SELECT * FROM investor.due_cases()", inspector, []],
        [disposeSQL, disposer, [id]],
        [sweepSQL, sweeper, []],
      ]) {
        if (run !== allowed)
          await assert.rejects(run(entry, args), { code: "42501" });
      }
    }
    assert.equal((await inspect(id)).decision, "unknown_keep");
    console.log(
      "PASS four fixture roles denied cross-duty execution, direct cleanup, audit mutation, vault reads and enrollment edits",
    );
  }
  return {
    inspect,
    due: () => inspector("SELECT * FROM investor.due_cases()"),
    dispose,
    privileges,
    sweep: async () => (await sweeper(sweepSQL))[0],
  };
}

export async function membership(sql, guard, owner) {
  const version = async () => (await guard.bind(owner)).scope.generation;
  const original = await version();
  const matching = `WHERE "teamId"='t' AND "userId"='u'`;
  await sql(
    `UPDATE "UserTeam" SET "userId"="userId","teamId"="teamId",role=role ${matching}`,
  );
  await sql(
    "UPDATE investor.enrollment SET revoked=revoked WHERE lane='fixture_a'",
  );
  assert.equal(await version(), original);
  await sql(
    `INSERT INTO "User"(id,email) VALUES ('temp','fixture-temp@example.test')`,
  );
  await sql(
    `INSERT INTO "Team"(id,name,"updatedAt") VALUES ('temp','Temporary',now())`,
  );
  for (const [remove, restore] of [
    [
      `UPDATE "UserTeam" SET "teamId"='temp' ${matching}`,
      `UPDATE "UserTeam" SET "teamId"='t' WHERE "teamId"='temp' AND "userId"='u'`,
    ],
    [
      `UPDATE "UserTeam" SET role='MEMBER' ${matching}`,
      `UPDATE "UserTeam" SET role='ADMIN' ${matching}`,
    ],
    [
      `DELETE FROM "UserTeam" ${matching}`,
      `INSERT INTO "UserTeam"("teamId","userId",role) VALUES ('t','u','ADMIN')`,
    ],
    [
      `UPDATE "UserTeam" SET "userId"='temp' ${matching}`,
      `UPDATE "UserTeam" SET "userId"='u' WHERE "userId"='temp'`,
    ],
  ]) {
    const before = await version();
    await sql(remove);
    await assert.rejects(version);
    await sql(restore);
    await assert.rejects(version);
    await sql(
      "UPDATE investor.enrollment SET revoked=false WHERE lane='fixture_a'",
    );
    assert.notEqual(await version(), before);
  }
  console.log(
    "PASS unchanged authority preserved, deletion, downgrade, team and user reassignment revoked, reinstatement required explicit fresh enrollment",
  );
}

export async function quota(pool, guard, owner, ops) {
  const api = await guard.bind(owner);
  const gen = api.scope.generation;
  const count = async () =>
    Number(
      (
        await pool.query(
          "SELECT count(*) FROM investor.receipts WHERE generation=$1 AND outcome IS NULL",
          [gen],
        )
      ).rows[0].count,
    );
  assert.equal(await count(), 0);
  const issue = () =>
    api.issue(
      crypto.randomUUID(),
      { reviewId: crypto.randomUUID(), expires: Date.now() + 880000 },
      "create_private_room",
    );
  for (let n = 0; n < 127; n++) await issue();
  assert.equal(await count(), 127);
  const lock = await pool.connect();
  let pair;
  try {
    await lock.query("BEGIN");
    await lock.query("SELECT pg_advisory_xact_lock($1::bigint)", [gen]);
    pair = Promise.allSettled([issue(), issue()]);
    // Both independent statements must have reached the held allocation lock.
    const end = performance.now() + 5000;
    while (true) {
      const {
        rows: [{ n }],
      } = await pool.query(`SELECT count(*)::int n FROM pg_stat_activity
      WHERE query LIKE 'INSERT INTO investor.receipts%' AND wait_event_type='Lock' AND wait_event='advisory'`);
      if (n === 2) break;
      assert(performance.now() < end, "issuers did not contend");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  } finally {
    await lock.query("ROLLBACK");
    lock.release();
  }
  const results = await pair;
  assert.equal(results.filter((x) => x.status === "fulfilled").length, 1);
  assert.equal(results.find((x) => x.status === "rejected").reason.status, 403);
  assert.equal(await count(), 128);
  await pool.query(
    "UPDATE investor.receipts SET expires=now()-interval '1 minute' WHERE generation=$1",
    [gen],
  );
  assert.equal((await ops.sweep()).redacted, 128);
  assert.equal(await count(), 0);
  assert.equal(
    (
      await pool.query(
        "SELECT * FROM investor.receipts WHERE generation=$1 AND manifest IS NOT NULL",
        [gen],
      )
    ).rowCount,
    0,
  );
  await issue();
  await pool.query(
    "UPDATE investor.receipts SET finished=now()-interval '31 days' WHERE generation=$1 AND outcome='expired'",
    [gen],
  );
  assert.equal((await ops.sweep()).purged, 128);
  assert.equal(await count(), 1);
  console.log(
    "PASS two blocked issuers at 127, exactly one issued, 128 pending. Sweep redacted 128 expired manifests and purged 128 aged tombstones, fresh receipt retained",
  );
}
