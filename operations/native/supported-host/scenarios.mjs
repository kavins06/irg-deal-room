import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { bridge } from "../bridge.mjs";
import { broker, replica } from "./broker.mjs";
import { syntheticCandidate } from "./candidate.mjs";
import { maintenance, membership, quota } from "./maintenance.test.mjs";

// This driver supplies synthetic request identity only. No click/provenance
// flag or callback crosses the MCP boundary.
export async function runCandidate({
  browser,
  lanes,
  pool,
  env,
  ctx,
  setup,
  sql,
  sources,
  meter,
  transport,
}) {
  const identities = new WeakMap();
  await sql(readFileSync("../room-access.sql", "utf8"));
  await sql(readFileSync("supported-host/isolation.sql", "utf8"));
  await sql(readFileSync("supported-host/maintenance.sql", "utf8"));
  const second = { ...ctx.props.CONNECTORS };
  const provider = new WeakMap([
    [ctx.props.CONNECTORS, { account: "db-u", id: "adapter-u" }],
    [second, { account: "db-b", id: "adapter-b" }],
  ]);
  const guard = broker(lanes, provider);
  let pause,
    crash = false;
  const dispatch = bridge({
    broker: guard,
    key: env.ROOM_KEY,
    admins: ["admin@example.test", "other@example.test"],
    vaults: [
      replica(0),
      replica(1, async () => {
        if (pause) await pause();
      }),
    ],
  });
  function start() {
    return syntheticCandidate({
      identities,
      broker: guard,
      transport: async (url, opts) => {
        if (String(url) !== env.ROOM_ENDPOINT) return transport(url, opts);
        if (crash && JSON.parse(opts.body).action === "check")
          throw Error("lost instance");
        return dispatch(new Request(url, opts));
      },
    });
  }
  let server = start();
  const owner = {
    site: "synthetic",
    subject: "u",
    email: "admin@example.test",
    account: "db-u",
    connection: ctx.props.CONNECTORS,
  };
  const peer = {
    site: "synthetic",
    subject: "b",
    email: "other@example.test",
    account: "db-b",
    connection: second,
  };
  const ops = maintenance(pool);
  await ops.privileges();
  await membership(sql, guard, owner);
  await quota(pool, guard, owner, ops);
  const initial = meter();
  async function rpc(method, params = {}, principal = owner, config = env) {
    const request = new Request("https://site.example/mcp", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "oai-authenticated-user-id": principal?.subject ?? owner.subject,
        "oai-authenticated-user-email": principal?.email ?? owner.email,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    if (principal) identities.set(request, principal);
    const response = await server.fetch(
      request,
      config,
      principal === peer ? { props: { CONNECTORS: second } } : ctx,
    );
    const json = await response.json();
    return json.result ?? { isError: true };
  }
  const raw = (name, args, principal, config) =>
    rpc("tools/call", { name, arguments: args }, principal, config);
  const tools = (await rpc("tools/list")).tools;
  const visibleTo = (who) =>
    tools
      .filter((t) =>
        (t._meta?.ui?.visibility ?? ["model", "app"]).includes(who),
      )
      .map((t) => t.name);
  const writes = tools
    .filter((t) => !t.annotations.readOnlyHint)
    .map((t) => t.name);
  assert.deepEqual(writes.sort(), [
    "approve_imported_files",
    "cancel_private_review",
    "create_private_room",
  ]);
  for (const name of writes) {
    assert(!visibleTo("model").includes(name));
    assert(visibleTo("app").includes(name));
  }
  const model = async (name, args) => {
    if (!visibleTo("model").includes(name))
      return { isError: true, blockedByHost: true };
    const { _meta, ...modelResult } = await raw(name, args);
    return modelResult;
  };
  const review = (name) => raw("review_private_room", { ...setup, name });
  const copy = (receipt) => ({ receipt, confirm: true });
  const denied = async (promise) => assert.equal((await promise).isError, true);
  const selected = await model("find_property_files", {
    path: "/North",
    query: "North",
  });
  assert.equal(selected.structuredContent.candidates.length, 2);
  const modelOnly = await model("review_private_room", {
    ...setup,
    name: "Model fixture",
  });
  assert(!JSON.stringify(modelOnly).includes("receipt") && !modelOnly._meta);
  const fresh = await review("Host fixture");
  const handle = fresh._meta.receipt;
  assert(
    !JSON.stringify([fresh.structuredContent, fresh.content]).includes(handle),
  );
  assert((await model("create_private_room", copy(handle))).blockedByHost);
  await denied(
    raw("create_private_room", copy(fresh.structuredContent.reviewId)),
  );
  await denied(raw("create_private_room", copy(handle), null));
  await denied(
    raw("create_private_room", copy(handle), { ...owner, account: "db-b" }),
  );
  await denied(
    raw("create_private_room", copy(handle), { ...owner, connection: {} }),
  );
  await denied(
    raw("create_private_room", copy(handle), {
      subject: "b",
      email: "other@example.test",
      account: "db-b",
      connection: owner.connection,
    }),
  );
  await denied(raw("create_private_room", { ...copy(handle), team: "y" }));
  await denied(
    raw("create_private_room", copy(handle), owner, {
      ...env,
      NATIVE_MODE: undefined,
    }),
  );
  await denied(raw("approve_imported_files", copy(handle)));
  const stale = await review("Stale");
  sources[0].rev = "r2";
  await denied(raw("create_private_room", copy(stale._meta.receipt)));
  sources[0].rev = "r1";
  await denied(raw("create_private_room", copy(stale._meta.receipt)));
  const expired = await review("Expired");
  await pool.query(
    "UPDATE investor.receipts SET expires=now()-interval '1 minute' WHERE review_id=$1",
    [expired.structuredContent.reviewId],
  );
  await denied(raw("create_private_room", copy(expired._meta.receipt)));
  await denied(
    raw("create_private_room", copy(handle), { ...owner, site: "other" }),
  );
  await denied(
    raw("create_private_room", copy(handle), { ...owner, subject: "unmapped" }),
  );
  const old = provider.get(owner.connection);
  provider.set(owner.connection, { ...old, id: "new" });
  await denied(raw("create_private_room", copy(handle)));
  provider.set(owner.connection, old);
  await sql(
    "UPDATE investor.enrollment SET revoked=true WHERE lane='fixture_a'",
  );
  await denied(raw("create_private_room", copy(handle)));
  await sql(
    "UPDATE investor.enrollment SET revoked=false WHERE lane='fixture_a'",
  );
  await denied(raw("create_private_room", copy(handle)));
  const unmapped = await review("Membership");
  await sql(
    `UPDATE "UserTeam" SET role='MEMBER' WHERE "teamId"='t' AND "userId"='u'`,
  );
  await denied(
    raw("cancel_private_review", { receipt: unmapped._meta.receipt }),
  );
  await sql(
    `UPDATE "UserTeam" SET role='ADMIN' WHERE "teamId"='t' AND "userId"='u'`,
  );
  await denied(review("Not automatically re-enrolled"));
  await sql(
    "UPDATE investor.enrollment SET revoked=false WHERE lane='fixture_a'",
  );
  await denied(raw("create_private_room", copy(unmapped._meta.receipt)));
  const rotated = await review("Connection changed");
  const invoke = owner.connection.invoke;
  owner.connection.invoke = async (...args) => {
    const result = await invoke(...args);
    provider.set(owner.connection, { account: "db-other", id: "other" });
    return result;
  };
  try {
    await denied(raw("create_private_room", copy(rotated._meta.receipt)));
  } finally {
    owner.connection.invoke = invoke;
    provider.set(owner.connection, old);
  }
  const interrupted = await review("Interrupted");
  crash = true;
  await denied(raw("create_private_room", copy(interrupted._meta.receipt)));
  crash = false;
  server = start();
  await denied(raw("create_private_room", copy(interrupted._meta.receipt)));
  const assertPeerDenied = async (result, tool) => {
    const { receipt } = result._meta;
    assert(
      (
        await raw(
          "review_private_room",
          { ...setup, name: "Peer fixture" },
          peer,
        )
      )._meta.receipt,
    );
    await denied(raw(tool, copy(receipt), peer));
    await denied(raw("cancel_private_review", { receipt }, peer));
  };
  assert.deepEqual(meter(), initial);
  console.log(
    "PASS candidate discovery, hidden metadata, identity, binding, stale/expired receipts and purpose checks",
  );
  const uri = tools.find((t) => t.name === "review_private_room")._meta.ui
    .resourceUri;
  const html = (await rpc("resources/read", { uri })).contents[0].text;
  // The two HTTPS origins are fully intercepted. No browser network access.
  async function card(result, choice, allow = true) {
    const page = await browser.newPage();
    page.setDefaultTimeout(6000);
    let forwarded = 0;
    try {
      await page.route("**/*", (route) => {
        const url = route.request().url();
        if (url === "https://widget.example/")
          return route.fulfill({ contentType: "text/html", body: html });
        if (url === "https://parent.example/")
          return route.fulfill({
            contentType: "text/html",
            body: "<body></body>",
          });
        return route.abort();
      });
      await page.goto("https://parent.example/");
      await page.exposeFunction("invokeCandidate", async (params) => {
        assert(visibleTo("app").includes(params.name));
        if (!allow)
          return {
            isError: true,
            content: [{ type: "text", text: "Host declined this action." }],
          };
        forwarded++;
        return rpc("tools/call", params);
      });
      await page.evaluate((result) => {
        const f = document.createElement("iframe");
        f.width = "720";
        f.height = "980";
        f.sandbox = "allow-scripts allow-same-origin";
        const origin = "https://widget.example";
        window.onmessage = async (e) => {
          if (e.source !== f.contentWindow || e.origin !== origin) return;
          const { id, method, params } = e.data;
          const send = (value) =>
            f.contentWindow.postMessage({ jsonrpc: "2.0", ...value }, origin);
          if (method === "ui/initialize")
            send({ id, result: { protocolVersion: "2026-01-26" } });
          if (method === "ui/notifications/initialized")
            send({ method: "ui/notifications/tool-result", params: result });
          if (method === "tools/call")
            send({ id, result: await window.invokeCandidate(params) });
        };
        f.src = origin;
        document.body.append(f);
      }, result);
      const frame = page.frameLocator("iframe"),
        box = frame.locator("input"),
        status = frame.locator("[role=status]");
      await frame.getByText(/admin@example.test/).waitFor();
      const submit = frame.locator("button").first();
      assert(await submit.isDisabled());
      assert.match(
        await frame.locator("main").innerText(),
        /may access originals/,
      );
      if (choice === "cancel") await frame.locator("#cancel").click();
      else {
        await box.check();
        await submit.evaluate((b) => b.click());
        assert.equal(forwarded, 0);
        await submit.click();
      }
      const expected = !allow
        ? /host refusal may leave the review valid/
        : choice === "cancel"
          ? /Review cancelled/
          : choice === "copy"
            ? /No investor links or grants were created.*internal access/
            : /2 files approved/;
      await status.filter({ hasText: expected }).waitFor();
      await submit.evaluate((b) => b.click());
      assert.equal(forwarded, allow ? 1 : 0);
      assert(await submit.isDisabled());
    } finally {
      await page.close();
    }
  }
  const cancel = await review("Cancelled");
  await card(cancel, "cancel");
  await denied(raw("create_private_room", copy(cancel._meta.receipt)));
  const veto = await review("Veto");
  await card(veto, "copy", false);
  assert.deepEqual(meter(), initial);
  server = start();
  const outcome = async (r) =>
    (
      await pool.query(
        "SELECT outcome FROM investor.receipts WHERE review_id=$1 AND purpose='create_private_room'",
        [r.structuredContent.reviewId],
      )
    ).rows[0].outcome;
  assert.equal(await outcome(cancel), "cancelled");
  assert.equal(await outcome(veto), null);
  assert.equal(await outcome(interrupted), "redeemed");
  await denied(raw("create_private_room", copy(cancel._meta.receipt)));
  assert.equal(
    (await raw("cancel_private_review", { receipt: veto._meta.receipt }))
      .structuredContent.status,
    "cancelled",
  );
  console.log(
    "PASS refusal left a pending receipt, no retry. Explicit cancellation and consumed receipt survived instance replacement",
  );
  for (const phase of ["before", "after"]) {
    const issued = await review("Crash " + phase),
      receipt = issued._meta.receipt;
    const child = spawnSync(
      process.execPath,
      ["supported-host/exit-fixture.mjs", phase],
      {
        input: receipt,
        env: { TEST_SOCKET: process.env.TEST_SOCKET },
        timeout: 5000,
      },
    );
    assert.equal(child.signal, "SIGKILL", String(child.stderr));
    server = start();
    assert.equal(await outcome(issued), phase === "before" ? null : "redeemed");
    if (phase === "after")
      await denied(raw("create_private_room", copy(receipt)));
    else
      assert.equal(
        (await raw("cancel_private_review", { receipt })).structuredContent
          .status,
        "cancelled",
      );
  }
  const contested = await review("Cancel versus redeem");
  const race = await Promise.allSettled(
    ["cancel_private_review", "create_private_room"].map(async (tool) => {
      const session = await broker(lanes, provider).bind(owner);
      return session.consume(contested._meta.receipt, tool);
    }),
  );
  assert.equal(race.filter((r) => r.status === "fulfilled").length, 1);
  assert.equal(
    await outcome(contested),
    race[0].status === "fulfilled" ? "cancelled" : "redeemed",
  );
  console.log(
    "PASS process death before and after receipt commit, independent cancellation vs redemption, no automatic retry",
  );
  const approved = await review("Confirmed");
  await assertPeerDenied(approved, "create_private_room");
  server = start();
  await card(approved, "copy");
  const key = { team: "t", reviewId: approved.structuredContent.reviewId };
  const status = async () =>
    (await model("private_room_status", key)).structuredContent;
  assert.equal((await status()).approved, 0);
  await denied(raw("create_private_room", copy(approved._meta.receipt)));
  const approval = await raw("review_imported_files", key);
  await assertPeerDenied(approval, "approve_imported_files");
  server = start();
  await card(approval, "approve");
  await denied(raw("approve_imported_files", copy(approval._meta.receipt)));
  assert.equal((await status()).approved, 2);
  assert.deepEqual(
    meter(),
    initial.map((n) => n + 2),
  );
  console.log(
    "PASS real Chrome cross-origin fixture: cancel, simulated host denial, transfer, separate approval and replay",
  );
  // A raw same-principal caller with the actual component result can redeem it.
  const direct = await review("Direct client fixture");
  const pair = await Promise.all(
    [1, 2].map(() => {
      server = start();
      return raw("create_private_room", copy(direct._meta.receipt));
    }),
  );
  assert.equal(
    pair.filter((v) => v.structuredContent?.status === "created_private")
      .length,
    1,
  );
  assert.equal(pair.filter((v) => v.isError).length, 1);
  assert.deepEqual(
    meter(),
    initial.map((n) => n + 4),
  );
  assert.equal((await sql("SELECT * FROM investor.grants")).length, 0);
  assert.equal((await sql('SELECT * FROM "Link"')).length, 0);
  console.log(
    "BOUNDARY demonstrated: same authorized raw client redeemed a genuine receipt without a click. Exactly one concurrent redemption succeeded. No grants or links.",
  );
  const lane = lanes.get("b");
  assert.equal((await lane.query('SELECT id FROM "Team"')).rows.length, 1);
  const other = await guard.connect(
    (await guard.bind(peer)).scope,
    key.reviewId,
  );
  try {
    for (const query of [
      "SELECT * FROM investor.assets",
      "SELECT * FROM investor.native_claims",
      "UPDATE investor.assets SET approved=false RETURNING id",
    ]) {
      assert.equal((await other.query(query)).rowCount, 0);
    }
    for (const query of [
      "SELECT * FROM investor.objects",
      "UPDATE investor.enrollment SET revoked=false",
      "SELECT * FROM investor.grants",
    ]) {
      await assert.rejects(other.query(query), { code: "42501" });
    }
  } finally {
    other.release(true);
  }
  assert.equal((await status()).approved, 2);
  const { withdrawal } = await import("./withdrawal.mjs");
  await withdrawal(pool, status);
  const staleSession = await guard.bind(owner);
  const beforeRotation = await review("Stale receipt");
  await sql(
    "UPDATE investor.enrollment SET revoked=true WHERE lane='fixture_a'",
  );
  await denied(raw("private_room_status", key));
  await sql(
    "UPDATE investor.enrollment SET revoked=false WHERE lane='fixture_a'",
  );
  await assert.rejects(staleSession.verify());
  await denied(raw("create_private_room", copy(beforeRotation._meta.receipt)));
  const hidden = await status();
  assert.equal(hidden.status, "reconciliation_required");
  assert.equal(hidden.retryAllowed, false);
  assert(!hidden.room && !hidden.eligible);
  const rotatedDb = await guard.connect(
    (await guard.bind(owner)).scope,
    key.reviewId,
  );
  try {
    assert.equal(
      (await rotatedDb.query("SELECT id FROM investor.assets")).rowCount,
      0,
    );
  } finally {
    rotatedDb.release(true);
  }
  const existing = await ops.inspect(key.reviewId);
  assert.equal(existing.decision, "committed_keep");
  await assert.rejects(ops.dispose(existing.event));
  assert.equal(
    (
      await pool.query(
        "SELECT actor,decision FROM investor.dispositions WHERE event=$1 AND actor='fixture_inspector' AND decision='committed_keep'",
        [existing.event],
      )
    ).rowCount,
    1,
  );
  console.log(
    "PASS stale authority denied. Rotated status requires reconciliation. Independent audited inspection confirmed committed room, cleanup denied",
  );
  await sql(
    "INSERT INTO investor.admin_suspensions(team,user_id) VALUES('t','u')",
  );
  await denied(review("Suspended"));
  await sql(
    "DELETE FROM investor.admin_suspensions WHERE team='t' AND user_id='u'",
  );
  await denied(review("Suspension lifted without re-enrollment"));
  await sql(
    "UPDATE investor.enrollment SET revoked=false WHERE lane='fixture_a'",
  );
  const pendingReview = await review("Fenced");
  const job = pendingReview.structuredContent.reviewId;
  const ready = Promise.withResolvers(),
    resume = Promise.withResolvers();
  pause = async () => {
    ready.resolve();
    await resume.promise;
  };
  const running = raw("create_private_room", copy(pendingReview._meta.receipt));
  await Promise.race([
    ready.promise,
    running.then(() => assert.fail("missing fence")),
  ]);
  const active = await guard.connect((await guard.bind(owner)).scope, job);
  try {
    await assert.rejects(
      replica(1).putScoped(
        active,
        job,
        "existing",
        "a".repeat(64),
        Buffer.from("fixture"),
      ),
      { code: "42501" },
    );
  } finally {
    active.release(true);
  }
  await pool.query(
    "UPDATE investor.native_claims SET expires=now()-interval '25 hours' WHERE id=$1",
    [job],
  );
  const recovered = await Promise.all(
    [1, 2].map(() => sql(readFileSync("recover.sql", "utf8"))),
  );
  assert.equal(recovered.flat().filter((c) => c.id === job).length, 1);
  resume.resolve();
  pause = null;
  await denied(running);
  const objects = async (id) =>
    (
      await pool.query(
        "SELECT replica,room,digest FROM investor.objects WHERE job=$1",
        [id],
      )
    ).rows;
  const retained = await objects(job);
  assert.equal(retained.length, 1);
  assert.equal(retained[0].replica, 0);
  assert.equal(
    (await sql(readFileSync("reconcile.sql", "utf8"))).find((r) => r.id === job)
      .disposition,
    "inspect_both_vaults",
  );
  await denied(raw("create_private_room", copy(pendingReview._meta.receipt)));
  const again = await review("Fenced");
  const previousMeter = meter();
  await denied(raw("create_private_room", copy(again._meta.receipt)));
  assert.deepEqual(meter(), previousMeter);
  assert.equal((await ops.inspect(job)).decision, "quarantine_keep");
  await pool.query(
    "UPDATE investor.native_claims SET updated=now()-interval '25 hours' WHERE id=$1",
    [job],
  );
  const check = await ops.inspect(job);
  assert.equal(check.decision, "eligible_for_disposition");
  assert.deepEqual(check.inventory, [[0, retained[0].digest]]);
  await pool.query("UPDATE investor.native_claims SET held=true WHERE id=$1", [
    job,
  ]);
  await assert.rejects(ops.dispose(check.event));
  assert.equal((await ops.inspect(job)).decision, "hold_keep");
  await pool.query("UPDATE investor.native_claims SET held=false WHERE id=$1", [
    job,
  ]);
  await pool.query(
    "INSERT INTO investor.objects(job,replica,room,digest,content) SELECT job,1,room,digest,content FROM investor.objects WHERE job=$1",
    [job],
  );
  await assert.rejects(ops.dispose(check.event));
  assert.equal((await objects(job)).length, 2);
  const conflict = await ops.inspect(job);
  await pool.query(
    "INSERT INTO investor.imports(id,room,operator,secret) VALUES($1,'existing','fixture','synthetic-reference')",
    [job],
  );
  assert.equal((await ops.inspect(job)).decision, "conflict_keep");
  await assert.rejects(ops.dispose(conflict.event), /inspection invalidated/);
  await pool.query(
    "DELETE FROM investor.imports WHERE id=$1 AND secret='synthetic-reference'",
    [job],
  );
  assert.equal((await objects(job)).length, 2);
  await pool.query(
    "UPDATE investor.native_claims SET updated=now()-interval '8 days',expires=now()-interval '8 days' WHERE id=$1",
    [job],
  );
  assert((await ops.due()).some((r) => r.job === job && r.overdue));
  const timed = await ops.inspect(job);
  await pool.query(
    "UPDATE investor.dispositions SET recorded=now()-interval '16 minutes' WHERE event=$1",
    [timed.event],
  );
  await assert.rejects(ops.dispose(timed.event));
  const latest = await ops.inspect(job);
  assert.equal(await ops.dispose(latest.event), 2);
  await assert.rejects(ops.dispose(latest.event));
  assert.equal((await objects(job)).length, 0);
  assert(!(await ops.due()).some((r) => r.job === job));
  assert.equal(
    (
      await pool.query(
        "SELECT event FROM investor.dispositions WHERE inspection=$1 AND decision='cleared' AND actor='fixture_disposer'",
        [latest.event],
      )
    ).rowCount,
    1,
  );
  assert((await objects(key.reviewId)).length > 0);
  assert.equal(
    (
      await pool.query(
        "SELECT * FROM investor.receipts WHERE outcome IS NOT NULL AND manifest IS NOT NULL",
      )
    ).rowCount,
    0,
  );
  console.log(
    "PASS terminal manifests erased. Retry blocked until disposition. Quarantine, hold, inventory drift, expiry and replay guarded. Two synthetic orphan replicas cleared, committed objects retained",
  );
  const retry = await review("Fenced");
  const done = await raw("create_private_room", copy(retry._meta.receipt));
  assert.equal(done.structuredContent.status, "created_private");
  const saved = await objects(retry.structuredContent.reviewId);
  assert(saved.length >= 4);
  assert(
    saved.every(
      (o) =>
        o.room === done.structuredContent.room &&
        o.room !== retained[0].room &&
        saved.some((s) => s.digest === o.digest && s.replica !== o.replica),
    ),
  );
  const assignments = await pool.query(
    "SELECT user_id FROM investor.room_admins WHERE room=$1",
    [done.structuredContent.room],
  );
  assert.deepEqual(assignments.rows, [{ user_id: "u" }]);
  await pool.query("DELETE FROM investor.room_admins WHERE room=$1", [
    done.structuredContent.room,
  ]);
  await denied(
    raw("review_imported_files", {
      team: "t",
      reviewId: retry.structuredContent.reviewId,
    }),
  );
  console.log(
    "PASS native creator assignment, suspended admin denied and removed room assignment blocks approval",
  );
  const revoked = await review("Revoked during write");
  pause = async () => {
    await sql(
      "UPDATE investor.enrollment SET revoked=true WHERE lane='fixture_a'",
    );
  };
  await denied(raw("create_private_room", copy(revoked._meta.receipt)));
  assert.equal((await objects(revoked.structuredContent.reviewId)).length, 1);
  assert.equal(
    (await sql(`SELECT * FROM "Dataroom" WHERE name='Revoked during write'`))
      .length,
    0,
  );
  const suspended = revoked.structuredContent.reviewId;
  assert.equal((await ops.inspect(suspended)).decision, "uncertain_keep");
  await pool.query(
    "UPDATE investor.native_claims SET expires=now()-interval '1 minute' WHERE id=$1",
    [suspended],
  );
  assert.deepEqual(
    (await sql(readFileSync("recover.sql", "utf8"))).map((r) => r.id),
    [suspended],
  );
  assert.equal((await ops.inspect(suspended)).decision, "quarantine_keep");
  assert.equal((await objects(suspended)).length, 1);
  console.log(
    "PASS conflicting import blocked disposal, overdue case visible until cleanup, revoked in-flight work fenced and quarantined",
  );
  console.log(
    "PASS same-team receipt isolation, scoped DB and vault writes, revocation between replicas, concurrent recovery, retained orphan and fresh-prefix retry",
  );
}
