import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import pg from "pg";

const host = process.env.TEST_SOCKET;
assert.match(host, /^\/tmp\/tmp\.[a-zA-Z0-9]+\/socket$/);

const clients = [];
async function connect(role) {
  const db = new pg.Client({
    host,
    database: "postgres",
    user: "postgres",
    statement_timeout: 11000,
  });
  await db.connect();
  clients.push(db);
  if (role)
    await db.query("SET SESSION AUTHORIZATION " + role + "; SET ROLE " + role);
  return db;
}
const db = await connect();
try {
  const file = (p) => db.query(readFileSync(p, "utf8"));
  await file("fixture-schema.sql");
  await db.query(`CREATE ROLE irg_portal; CREATE ROLE irg_access; CREATE ROLE irg_creator;
 INSERT INTO "User"(id,email) VALUES('u','admin@example.test'),('b','other@example.test');
 INSERT INTO "Team"(id,name,"updatedAt") VALUES('t','Synthetic team',now());
 INSERT INTO "UserTeam"("teamId","userId",role) VALUES('t','u','ADMIN');
 INSERT INTO "Dataroom"(id,"pId",name,"teamId","updatedAt") VALUES ('existing','dr_old','Existing','t',now());`);
  for (const p of [
    "../investor.sql",
    "../workspace.sql",
    "../imports.sql",
    "claims.sql",
    "fixture-role.sql",
    "../room-access.sql",
    "supported-host/isolation.sql",
    "supported-host/maintenance.sql",
  ])
    await file(p);
  const inspector = await connect("fixture_inspector"),
    disposer = await connect("fixture_disposer"),
    writer = await connect(),
    holder = await connect();
  console.log(
    "Cleanup race regressions, PostgreSQL",
    (await db.query("SHOW server_version")).rows[0].server_version,
  );
  const inspect = async (id) =>
    (
      await inspector.query(
        "select investor.inspect_job($1,'CASE-12') AS result",
        [id],
      )
    ).rows[0].result;
  const dispose = async (event) =>
    (
      await disposer.query("select investor.dispose_job($1,'CASE-12') AS n", [
        event,
      ])
    ).rows[0].n;
  async function seed() {
    const id = crypto.randomUUID(),
      room = "room-" + id;
    await db.query(
      `INSERT INTO investor.native_claims(id,destination,manifest,binding,total,name_key,phase,lane,expires,updated)
    VALUES($1,$2,'fixture','fixture',1,$2,'failed','fixture_a',now()-interval '3 days',now()-interval '2 days')`,
      [id, room],
    );
    await db.query(
      `INSERT INTO investor.objects(job,room,replica,content,digest)
    SELECT $1,$2,n,'fixture'::bytea,encode(sha256('fixture'::bytea),'hex') FROM generate_series(0,1)n`,
      [id, room],
    );
    const { decision, event } = await inspect(id);
    assert.equal(decision, "eligible_for_disposition");
    return { id, room, event };
  }
  async function verify(id, cleared, refs) {
    const {
      rows: [row],
    } = await db.query(
      `SELECT cleared IS NOT NULL cleared,
    (SELECT count(*)::int FROM investor.objects WHERE job=$1) copies,
    (SELECT count(*)::int FROM investor.imports WHERE id=$1) refs,
    (SELECT count(*)::int FROM investor.dispositions WHERE job=$1 AND decision='cleared') audit
    FROM investor.native_claims WHERE id=$1`,
      [id],
    );
    assert.deepEqual(row, {
      cleared,
      copies: cleared ? 0 : 2,
      refs,
      audit: cleared ? 1 : 0,
    });
  }
  const add = (id) =>
    writer.query(
      `INSERT INTO investor.imports(id,room,operator,secret) VALUES($1,'existing','test',$2)`,
      [id, "fixture-" + id],
    );
  const watch = (p) =>
    p.then(
      (value) => ({ value }),
      (error) => ({ error }),
    );
  async function blocked(waiter, locker) {
    const end = performance.now() + 3000;
    while (performance.now() < end) {
      const {
        rows: [row],
      } = await db.query(
        "SELECT $1::int=ANY(pg_blocking_pids($2)) AS waiting",
        [locker.processID, waiter.processID],
      );
      if (row.waiting) return;
      await delay(10);
    }
    assert.fail("expected PostgreSQL blocker absent");
  }
  async function shortLease(event) {
    await db.query(
      "UPDATE investor.dispositions SET recorded=clock_timestamp()-interval '15 minutes'+interval '1100 milliseconds' WHERE event=$1",
      [event],
    );
  }
  async function waitExpiry(event) {
    const alive = async () =>
      (
        await db.query(
          "SELECT recorded>clock_timestamp()-interval '15 minutes' AS fresh FROM investor.dispositions WHERE event=$1",
          [event],
        )
      ).rows[0].fresh;
    assert(await alive(), "inspection must still be valid at observed wait");
    while (await alive()) await delay(20);
  }
  {
    const { id, room } = await seed();
    await assert.rejects(
      writer.query("UPDATE investor.objects SET job=NULL WHERE room=$1", [
        room,
      ]),
      { code: "23502" },
    );
    await verify(id, false, 0);
    console.log("PASS replica ownership cannot be detached with a null job");
  }
  {
    const { id, room, event } = await seed();
    await writer.query("BEGIN");
    await writer.query(
      `INSERT INTO "Dataroom"(id,"pId",name,"teamId","updatedAt") VALUES ($1,$1,$1,'t',now())`,
      [room],
    );
    const pending = watch(dispose(event));
    await blocked(disposer, writer);
    await writer.query(
      "INSERT INTO investor.imports(id,room,operator,secret) VALUES($1,$2,'test',$2)",
      [id, room],
    );
    await writer.query("COMMIT");
    assert.match((await pending).error.message, /inspection invalidated/);
    await verify(id, false, 1);
    console.log(
      "PASS room followed by import in one transaction while cleanup waits, no lock inversion",
    );
  }
  // A committed but unsealed import is a reference, even without assets.
  {
    const { id, event } = await seed();
    await add(id);
    assert.equal((await inspect(id)).decision, "conflict_keep");
    await assert.rejects(dispose(event), /inspection invalidated/);
    await verify(id, false, 1);
    console.log("PASS previously committed unsealed import prevented disposal");
  }
  for (const commit of [true, false]) {
    const { id, event } = await seed();
    await writer.query("BEGIN");
    await add(id);
    assert.equal(
      (await db.query("SELECT id FROM investor.imports WHERE id=$1", [id]))
        .rowCount,
      0,
    );
    const result = watch(dispose(event));
    await blocked(disposer, writer);
    await writer.query(commit ? "COMMIT" : "ROLLBACK");
    if (commit)
      assert.match((await result).error.message, /inspection invalidated/);
    else assert.equal((await result).value, 2);
    await verify(id, !commit, commit ? 1 : 0);
    console.log(
      "PASS disposer blocked on pending writer",
      commit ? "then COMMIT" : "then ROLLBACK",
      commit ? "2 retained" : "0 retained",
      commit ? "1 reference" : "0 references",
    );
  }
  for (const [name, lock] of [
    ["claim", "SELECT id FROM investor.native_claims WHERE id=$1 FOR UPDATE"],
    ["object", "SELECT job FROM investor.objects WHERE job=$1 FOR UPDATE"],
  ]) {
    const { id, event } = await seed();
    await holder.query("BEGIN");
    await holder.query(lock, [id]);
    await shortLease(event);
    const result = watch(dispose(event));
    await blocked(disposer, holder);
    await waitExpiry(event);
    await holder.query("COMMIT");
    assert.match((await result).error.message, /inspection expired/);
    await verify(id, false, 0);
    console.log(
      "PASS expired inspection rejected",
      name,
      "lock wait",
      "2 retained",
    );
  }
  {
    const { id, event } = await seed();
    await holder.query("BEGIN");
    await holder.query(
      "UPDATE investor.objects SET content='updated'::bytea,digest=encode(sha256('updated'::bytea),'hex') WHERE job=$1 AND replica=1",
      [id],
    );
    const pending = watch(dispose(event));
    await blocked(disposer, holder);
    await holder.query("COMMIT");
    assert.match((await pending).error.message, /inventory changed/);
    await verify(id, false, 0);
    console.log("PASS same-count digest replacement rolled disposal back");
  }
  {
    const { id, event } = await seed();
    await add(id);
    await writer.query("BEGIN");
    await writer.query("DELETE FROM investor.imports WHERE id=$1", [id]);
    await assert.rejects(dispose(event), /inspection invalidated/);
    await writer.query("ROLLBACK");
    await verify(id, false, 1);
    console.log("PASS pending removal did not hide committed reference");
  }
  {
    // Opposite ordering: the cleanup call has returned, transaction is still open.
    for (const commit of [true, false]) {
      const { id, room, event } = await seed();
      await disposer.query("BEGIN");
      assert.equal(await dispose(event), 2);
      await verify(id, false, 0);
      const w = watch(add(id));
      await blocked(writer, disposer);
      await disposer.query(commit ? "COMMIT" : "ROLLBACK");
      if (commit) {
        assert.match((await w).error.message, /retired import/);
        await assert.rejects(
          writer.query(
            `INSERT INTO "Dataroom"(id,"pId",name,"teamId","updatedAt") VALUES ($1,$1,$1,'t',now())`,
            [room],
          ),
          /retired import/,
        );
        const another = crypto.randomUUID();
        await add(another);
        await assert.rejects(
          writer.query("UPDATE investor.imports SET id=$1 WHERE id=$2", [
            id,
            another,
          ]),
          /retired import/,
        );
      } else assert.equal((await w).value.rowCount, 1);
      await verify(id, commit, commit ? 0 : 1);
      console.log(
        "PASS writer waited on disposal",
        commit
          ? "commit rejected late insert, update and destination reuse"
          : "rollback allowed import and retained both replicas",
      );
    }
    // Reassignment of a different existing import, and a room-only collision.
    for (const which of ["update", "room"]) {
      const { id, event, room } = await seed();
      const other = crypto.randomUUID();
      await add(other);
      await writer.query("BEGIN");
      if (which === "update")
        await writer.query("UPDATE investor.imports SET id=$1 WHERE id=$2", [
          id,
          other,
        ]);
      else
        await writer.query(
          `INSERT INTO "Dataroom"(id,"pId",name,"teamId","updatedAt") VALUES ($1,$1,$1,'t',now())`,
          [room],
        );
      const pending = watch(dispose(event));
      await blocked(disposer, writer);
      await writer.query("COMMIT");
      assert.match((await pending).error.message, /inspection invalidated/);
      await verify(id, false, which === "room" ? 0 : 1);
      console.log(
        "PASS pending",
        which,
        "committed during wait, retained both replicas",
      );
    }
    {
      const { id, event } = await seed();
      await writer.query("BEGIN");
      await add(id);
      await shortLease(event);
      const result = watch(dispose(event));
      await blocked(disposer, writer);
      await waitExpiry(event);
      await writer.query("ROLLBACK");
      assert.match((await result).error.message, /inspection expired/);
      await verify(id, false, 0);
      console.log(
        "PASS expiry during pending reference rollback prevented disposal",
      );
    }
    {
      const { id, event } = await seed();
      await shortLease(event);
      await disposer.query("BEGIN");
      assert.equal(await dispose(event), 2);
      await waitExpiry(event);
      await assert.rejects(disposer.query("COMMIT"), /inspection expired/);
      await verify(id, false, 0);
      console.log(
        "PASS deferred freshness rejected late explicit commit and rolled back deletion, marker and audit",
      );
    }
    {
      const { id, event } = await seed();
      await disposer.query("BEGIN");
      await disposer.query("SET CONSTRAINTS ALL IMMEDIATE");
      await holder.query("BEGIN");
      await holder.query(
        "SELECT job FROM investor.objects WHERE job=$1 FOR UPDATE",
        [id],
      );
      await shortLease(event);
      const pending = watch(dispose(event));
      await blocked(disposer, holder);
      await waitExpiry(event);
      await holder.query("ROLLBACK");
      assert.match((await pending).error.message, /inspection expired/);
      await disposer.query("ROLLBACK");
      await verify(id, false, 0);
      console.log(
        "PASS immediate constraints still reject expired cleanup after object lock wait",
      );
    }
    {
      const { id, event } = await seed();
      await disposer.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
      await disposer.query("SELECT 1");
      await add(id);
      await assert.rejects(dispose(event), /requires read committed/);
      await disposer.query("ROLLBACK");
      await verify(id, false, 1);
      console.log(
        "PASS stale transaction snapshot cannot hide committed conflict",
      );
    }
    {
      const { id, event } = await seed();
      await writer.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
      await writer.query("SELECT 1");
      assert.equal(await dispose(event), 2);
      await assert.rejects(add(id), /requires read committed/);
      await writer.query("ROLLBACK");
      await verify(id, true, 0);
      console.log("PASS stale writer snapshot cannot bypass retired key");
    }
    {
      const { id, event } = await seed();
      const other = await connect("fixture_disposer");
      const both = await Promise.allSettled([
        dispose(event),
        other.query("SELECT investor.dispose_job($1,'CASE-12')", [event]),
      ]);
      assert.equal(both.filter((r) => r.status === "fulfilled").length, 1);
      assert.match(
        both.find((r) => r.status === "rejected").reason.message,
        /inspection invalidated/,
      );
      await verify(id, true, 0);
      await assert.rejects(
        db.query("UPDATE investor.native_claims SET cleared=NULL WHERE id=$1", [
          id,
        ]),
        /permanent retirement/,
      );
      console.log(
        "PASS concurrent disposal consumed one inspection once, retirement marker cannot be reset",
      );
    }
  }
} finally {
  await Promise.all(clients.map((c) => c.end()));
}
