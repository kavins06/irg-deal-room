import { strict as assert } from "node:assert";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import pg from "pg";

import { catalog, sourceResponse } from "../imports.mjs";
import { createProjectRoom } from "../room-setup.mjs";
import { bridge } from "./bridge.mjs";
import shipped from "./site/dist/server/index.js";

// Test-only module instrumented in memory. No fixture adapter ships.
const built = readFileSync("site/dist/server/index.js", "utf8");
const fixtureSource = built.replace(
  "const hostBoundary = null;",
  `
export const identities=new WeakMap();
const hostBoundary={
 parentOrigin:"https://parent.example",writes:true,
 authenticate:req=>identities.get(req),
 authorizeInteraction:(req,identity,action,receipt)=>identity.action===action&&identity.receipt===receipt
};
`,
);
assert.notEqual(built, fixtureSource);
const { default: plugin, identities } = await import(
  "data:text/javascript;base64," + Buffer.from(fixtureSource).toString("base64")
);
const { chromium } = createRequire(import.meta.url)("playwright-core");
const socket = process.env.TEST_SOCKET;
assert.match(socket, /^\/tmp\/tmp\.[a-zA-Z0-9]+\/socket$/);
const pool = new pg.Pool({
  host: socket,
  user: "postgres",
  database: "postgres",
});
const restricted = new pg.Pool({
  host: socket,
  user: "postgres",
  database: "postgres",
  options: "-c role=native_fixture",
});
const sql = async (s) => (await pool.query(s)).rows;
const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome",
  args: ["--host-resolver-rules=MAP * ~NOTFOUND"],
});
try {
  await sql(readFileSync("fixture-schema.sql", "utf8"));
  await sql(`CREATE ROLE irg_portal; CREATE ROLE irg_access; CREATE ROLE irg_creator;
INSERT INTO "User"(id,email) VALUES('u','admin@example.test'),('b','other@example.test');
INSERT INTO "Team"(id,name,"updatedAt") VALUES('t','Synthetic team',now()),('y','Second team',now());
INSERT INTO "UserTeam"("teamId","userId",role) VALUES('t','u','ADMIN'),('y','u','ADMIN'),('y','b','ADMIN');
INSERT INTO "Dataroom"(id,"pId",name,"teamId","updatedAt") VALUES('existing','dr_old','Existing','t',now());`);
  for (const p of [
    "../investor.sql",
    "../workspace.sql",
    "../imports.sql",
    "claims.sql",
    "fixture-role.sql",
  ])
    await sql(readFileSync(p, "utf8"));
  assert.equal(
    (await restricted.query("select current_user")).rows[0].current_user,
    "native_fixture",
  );
  for (const forbidden of [
    "select email from investor.grants",
    "delete from investor.assets",
    "update investor.grants set downloads=true",
    'select * from "Account"',
  ])
    await assert.rejects(restricted.query(forbidden), { code: "42501" });
  const page = await browser.newPage();
  await page.route("**/*", (r) => r.abort());
  await page.setContent("<h1>Synthetic site control</h1>");
  const pdf = await page.pdf(),
    png = await page.screenshot();
  const bytes = [pdf, png];
  const sources = bytes.map((b, i) => ({
    id: "id:test" + i,
    name: ["Title.pdf", "Survey.png"][i],
    path_display: "/North/" + ["Title.pdf", "Survey.png"][i],
    size: b.length,
    rev: "r1",
    is_downloadable: true,
  }));
  const digest = (b) => createHash("sha256").update(b).digest();
  let badLink = false,
    badRevision = false,
    transfers = 0,
    issued = 0,
    changeDuringLink = false,
    failBackup = false,
    offline = false,
    corrupt = false;
  let gate;
  const vaults = [0, 1].map((i) => ({
    store: new Map(),
    async before() {
      if (gate) await gate.promise;
    },
    async putVerified(k, v) {
      assert(!this.store.has(k));
      if (i && failBackup) throw Error();
      this.store.set(k, v);
    },
  }));
  const orphans = [];
  const env = {
    SITE_ORIGIN: "https://site.example",
    ROOM_KEY: "isolated-test-only-placeholder-not-a-secret",
    ROOM_ENDPOINT: "https://bridge.invalid/native",
    NATIVE_ROOMS: "enabled",
    NATIVE_MODE: "interactive",
  };
  let atInsert;
  const handle = bridge({
    pool: {
      async connect() {
        const db = await restricted.connect();
        return {
          async query(text, args) {
            if (atInsert && text.startsWith('INSERT INTO "Dataroom"'))
              return atInsert("native", db, () => db.query(text, args));
            return db.query(text, args);
          },
          release: () => db.release(),
        };
      },
    },
    bindings: [
      { subject: "u", account: "db-u", email: "admin@example.test" },
      { subject: "b", account: "db-b", email: "other@example.test" },
    ],
    vaults,
    key: env.ROOM_KEY,
    admins: ["admin@example.test", "other@example.test"],
    orphan: (k) => orphans.push(k),
  });
  let simulateAsync = false,
    completion;
  globalThis.fetch = async (url, options) => {
    if (String(url) === env.ROOM_ENDPOINT) {
      const request = new Request(url, options);
      if (simulateAsync && JSON.parse(options.body).action === "commit") {
        const accepted = Promise.withResolvers();
        completion = handle(request, accepted.resolve);
        return Promise.race([completion, accepted.promise]);
      }
      return handle(request);
    }
    const u = new URL(url);
    assert.equal(u.hostname, "fixture.dropboxusercontent.com");
    assert.equal(options.redirect, "error");
    transfers++;
    return new Response(
      corrupt ? new Uint8Array(bytes[0].length) : bytes[+u.pathname.slice(1)],
    );
  };
  const ctx = {
    props: {
      CONNECTORS: {
        async invoke(id, action, args) {
          assert.equal(id, "asdk_app_69b31dc2110c8191b8b47dc98fe5a052");
          if (offline) return { status: "reauthentication_required" };
          const data = (o) => ({
            status: "success",
            result: { structuredContent: o },
          });
          if (action === "search")
            return data({
              results: sources.map((f) => ({ ...f, title: f.name })),
            });
          if (action === "get_file_metadata")
            return data({
              metadata_type: "file",
              file: sources.find((f) => f.id === args.path_or_file_id),
            });
          if (action === "list_file_revisions") {
            const i = sources.findIndex((f) => f.id === args.path_or_file_id);
            return data({
              entries: [
                {
                  ...sources[i],
                  file_id: sources[i].id,
                  content_hash: badRevision
                    ? undefined
                    : digest(digest(bytes[i])).toString("hex"),
                },
              ],
              is_deleted: false,
            });
          }
          assert.equal(action, "download_link");
          issued++;
          if (changeDuringLink) sources[0].rev = "changed-after-review";
          const i = sources.findIndex((f) => f.id === args.entries[0]);
          return data({
            entries: [
              {
                ...sources[i],
                content_hash: badLink
                  ? "0".repeat(64)
                  : digest(digest(bytes[i])).toString("hex"),
                download_url: "https://fixture.dropboxusercontent.com/" + i,
              },
            ],
          });
        },
      },
    },
  };
  async function rpc(
    method,
    params,
    who = "u",
    config = env,
    simulatedInteraction = false,
  ) {
    const headers = { "content-type": "application/json" };
    if (who) {
      headers["oai-authenticated-user-id"] = who;
      headers["oai-authenticated-user-email"] =
        who === "b" ? "other@example.test" : "admin@example.test";
    }
    if (who === "missing-email") delete headers["oai-authenticated-user-email"];
    const req = new Request("https://site.example/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({ id: 1, jsonrpc: "2.0", method, params }),
    });
    if (!config.unverified)
      identities.set(req, {
        subject: who,
        email: who === "b" ? "other@example.test" : "admin@example.test",
        account: config.account ?? "db-" + who,
        connection: config.wrongConnection ? {} : ctx.props.CONNECTORS,
        ...(simulatedInteraction
          ? { action: params.name, receipt: params.arguments?.receipt }
          : {}),
      });
    const res = await (config.shipped ? shipped : plugin).fetch(
      req,
      config,
      ctx,
    );
    const json = await res.json();
    return json.result ?? { isError: true, error: json.error };
  }
  const call = (name, args, who, config) =>
    rpc("tools/call", { name, arguments: args }, who, config);
  const setup = {
    team: "t",
    name: "North",
    template: "powered_land",
    files: sources.map((s, i) => ({ id: s.id, folder: i + 2 })),
  };
  const review = (a = setup) => call("review_private_room", a);
  const commit = (receipt, who, config) =>
    rpc(
      "tools/call",
      { name: "create_private_room", arguments: { receipt, confirm: true } },
      who,
      config,
      true,
    );
  const denied = async (r) => {
    const before = transfers;
    assert((await r).isError);
    assert.equal(transfers, before);
  };
  assert.equal(
    (
      await rpc("tools/list", {}, "u", {
        ...env,
        shipped: true,
        REVIEW_HOST: "verified-mcp-apps",
      })
    ).tools.length,
    2,
  );
  const tools = (await rpc("tools/list")).tools;
  assert.deepEqual(
    tools.find((t) => t.name === "create_private_room")._meta.ui.visibility,
    ["app"],
  );
  assert(
    !(await rpc("tools/list", {}, "u", {})).tools.some(
      (t) => t.name === "create_private_room",
    ),
  );
  const listing = await call("room_workspaces", {});
  assert.equal(listing.structuredContent.teams.length, 2);
  for (const team of listing.structuredContent.teams)
    assert.deepEqual(Object.keys(team).sort(), ["id", "name"]);
  assert.doesNotMatch(JSON.stringify(listing), /@example|admins/);
  assert.equal(
    (await call("find_property_files", { path: "/North", query: "North" }))
      .structuredContent.candidates.length,
    2,
  );
  await denied(call("review_private_room", setup, ""));
  await denied(call("review_private_room", setup, "b"));
  await denied(review({ ...setup, email: "admin@example.test" }));
  await denied(review({ ...setup, files: [] }));
  await denied(review({ ...setup, files: [setup.files[0], setup.files[0]] }));
  await denied(review({ ...setup, files: [{ id: "id:absent", folder: 1 }] }));
  offline = true;
  await denied(review());
  offline = false;
  const previewOnly = await call("review_private_room", setup, "u", {
    ...env,
    NATIVE_MODE: undefined,
  });
  assert.equal(previewOnly.structuredContent.status, "review_only");
  assert(!previewOnly._meta.receipt);
  await denied(
    call("review_private_room", setup, "u", {
      ...env,
      SITE_ORIGIN: "https://another.invalid",
    }),
  );
  const result = await review(),
    receipt = result._meta.receipt;
  assert(
    !JSON.stringify([result.structuredContent, result.content]).includes(
      JSON.parse(receipt).signature,
    ),
  );
  function scopedOnly(response) {
    assert.doesNotMatch(
      JSON.stringify([response.content, response.structuredContent]),
      /@example|admins/,
    );
    assert.doesNotMatch(JSON.stringify(response), /other@example/);
    const details =
      response._meta.preview ?? JSON.parse(response._meta.receipt).review;
    assert.deepEqual(details.team.admins, ["admin@example.test"]);
  }
  scopedOnly(result);
  scopedOnly(previewOnly);
  await sql(
    `INSERT INTO "UserTeam" ("teamId","userId",role) VALUES ('t','b','ADMIN')`,
  );
  await denied(commit(receipt));
  await sql(`DELETE FROM "UserTeam" WHERE "teamId"='t' AND "userId"='b'`);
  assert.equal(transfers, 0);
  await denied(call("create_private_room", { receipt, confirm: true }));
  for (const cfg of [
    { shipped: true },
    { unverified: true },
    { wrongConnection: true },
    { account: "db-b" },
  ])
    await denied(commit(receipt, "u", { ...env, ...cfg }));
  badRevision = true;
  await denied(review());
  badRevision = false;
  await denied(commit(receipt, "missing-email"));
  await denied(commit("", "u"));
  await denied(commit(JSON.stringify(result.structuredContent)));
  await denied(commit(receipt.replace('"t"', '"y"')));
  await denied(commit(receipt.replace("North", "Other")));
  await denied(commit(receipt, "same-email-other-subject"));
  await denied(commit(receipt, "b"));
  await denied(commit(receipt, "u", { ...env, NATIVE_MODE: undefined }));
  await denied(
    call("create_private_room", {
      confirm: true,
      receipt,
      invite: "nobody@example.test",
    }),
  );
  assert.equal(
    (
      await handle(
        new Request("https://bridge.invalid/native", {
          method: "POST",
          body: "{}",
        }),
      )
    ).status,
    403,
  );
  const now = Date.now;
  Date.now = () => now() + 1000000;
  await denied(commit(receipt));
  Date.now = now;
  sources[1].rev = "r2";
  await denied(commit(receipt));
  sources[1].rev = "r1";
  await sql("UPDATE \"UserTeam\" SET role='MEMBER' WHERE \"teamId\"='t'");
  await denied(commit(receipt));
  await sql("UPDATE \"UserTeam\" SET role='ADMIN' WHERE \"teamId\"='t'");
  console.log(
    "PASS model-visible arguments, identity, authorization, missing files, tampering, expiry and stale revision all blocked before downloads",
  );
  // Browser acts as a simulated compliant host. Its parent alone receives private metadata.
  assert.equal(await page.evaluate(() => document.location.origin), "null");
  const html = (
    await rpc("resources/read", { uri: "ui://irg/private-review-v2.html" })
  ).contents[0].text;
  await page.route("https://parent.example/", (r) =>
    r.fulfill({ contentType: "text/html", body: "<body></body>" }),
  );
  for (const origin of ["about:blank", "https://wrong.example/"]) {
    if (origin !== "about:blank")
      await page.route(origin, (r) =>
        r.fulfill({ contentType: "text/html", body: "<body></body>" }),
      );
    await page.goto(origin);
    await page.setContent("<iframe></iframe>");
    await page.evaluate(
      ({ html, result }) => {
        const f = document.querySelector("iframe");
        return new Promise((resolve) => {
          f.onload = () => {
            for (const message of [
              { id: 1, result: { protocolVersion: "2026-01-26" } },
              { method: "ui/notifications/tool-result", params: result },
            ])
              f.contentWindow.postMessage({ jsonrpc: "2.0", ...message }, "*");
            setTimeout(resolve, 50);
          };
          f.srcdoc = html;
        });
      },
      { html, result },
    );
    assert(await page.frameLocator("iframe").locator("input").isDisabled());
  }
  await page.goto("https://parent.example/");
  await page.setContent("<iframe style='width:760px;height:980px'></iframe>");
  await page.exposeFunction("invoke", async (params) =>
    rpc("tools/call", params, "u", env, true),
  );
  await page.evaluate(
    ({ result, html }) => {
      const frame = document.querySelector("iframe");
      window.calls = 0;
      window.onmessage = async (e) => {
        const { id, method, params } = e.data;
        const send = (o) =>
          frame.contentWindow.postMessage({ jsonrpc: "2.0", ...o }, "*");
        if (method === "ui/initialize")
          send({ id, result: { protocolVersion: "2026-01-26" } });
        if (method === "ui/notifications/initialized")
          send({ method: "ui/notifications/tool-result", params: result });
        if (method === "tools/call") {
          window.calls++;
          send({ id, result: await window.invoke(params) });
        }
      };
      frame.srcdoc = html;
    },
    { result, html },
  );
  const frame = page.frameLocator("iframe"),
    button = frame.locator("button");
  await frame.getByText(/Title.pdf/).waitFor({ timeout: 4000 });
  assert.match(await frame.locator("main").innerText(), /admin@example.test/);
  assert.doesNotMatch(
    await frame.locator("main").innerText(),
    /other@example|no audience/i,
  );
  assert(await button.isDisabled());
  await frame.locator("input").check();
  await button.evaluate((b) => b.click());
  assert.equal(await page.evaluate(() => window.calls), 0);
  if (process.env.SHOTS)
    await frame
      .locator("main")
      .screenshot({ path: process.env.SHOTS + "/native-review.png" });
  assert.equal(transfers, 0);
  assert.equal(issued, 0);
  await button.click();
  await frame
    .getByText(/created with|unconfirmed|verify completion|conflict/i)
    .waitFor({ timeout: 14000 })
    .catch(() => {});
  console.log(await frame.locator("[role=status]").innerText());
  assert.match(
    await frame.locator("[role=status]").innerText(),
    /created with 2/,
  );
  assert.equal(await page.evaluate(() => window.calls), 1);
  assert.equal(transfers, 2);
  assert.match(
    await frame.locator("[role=status]").innerText(),
    /No investor links or grants were created.*internal access/,
  );
  const state = await commit(receipt);
  assert.equal(transfers, 2);
  const room = state.structuredContent.room;
  assert.equal(
    (
      await call("private_room_status", {
        reviewId: result.structuredContent.reviewId,
        team: "t",
      })
    ).structuredContent.room,
    room,
  );
  assert.equal(
    (
      await call("private_room_status", {
        reviewId: result.structuredContent.reviewId,
        team: "y",
      })
    ).structuredContent.status,
    "no_confirmed_import",
  );
  const rows = (await pool.query(catalog, [room])).rows;
  assert.equal(rows.length, 2);
  assert(rows.every((f) => !f.approved && f.pages > 0));
  assert.equal((await sql('select * from "DataroomFolder"')).length, 7);
  assert.equal((await sql("select * from investor.grants")).length, 0);
  assert.equal((await sql('select * from "Link"')).length, 0);
  const file = (await sql("select * from investor.assets limit 1"))[0];
  const preview = await sourceResponse(
    null,
    {
      VAULT: {
        get: async (k, { range }) => ({
          body: vaults[0].store
            .get(k)
            .subarray(range.offset, range.offset + range.length),
        }),
      },
    },
    file,
    "page",
    1,
  );
  assert.equal(
    Buffer.from(await preview.arrayBuffer()).toString("hex", 0, 2),
    "ffd8",
  );
  assert.deepEqual(vaults[0].store, vaults[1].store);
  assert([...vaults[0].store.keys()].every((k) => k.startsWith(room + "/")));
  console.log(
    "PASS real Chrome click through mock host, app catalog, sandboxed previews, two matching private vaults and replay",
  );
  const inspect = () =>
    call("review_imported_files", {
      team: "t",
      reviewId: result.structuredContent.reviewId,
    });
  const approval = await inspect();
  const signed = approval._meta.receipt;
  const approve = (receipt, who) =>
    rpc(
      "tools/call",
      { name: "approve_imported_files", arguments: { receipt, confirm: true } },
      who,
      env,
      true,
    );
  scopedOnly(approval);
  assert.equal(approval.structuredContent.files.length, 2);
  assert(
    !JSON.stringify(approval.content).includes(JSON.parse(signed).signature),
  );
  assert.deepEqual(
    tools.find((t) => t.name === "approve_imported_files")._meta.ui.visibility,
    ["app"],
  );
  await denied(approve(receipt));
  await denied(commit(signed));
  await denied(
    call("approve_imported_files", { confirm: true, receipt: signed }),
  );
  const statusOf = async (token) =>
    (
      await call("private_room_status", {
        team: "t",
        reviewId: JSON.parse(token).review.reviewId,
      })
    ).structuredContent;
  await denied(approve(signed, "b"));
  await sql("UPDATE investor.appearance SET welcome='edited'");
  await denied(approve(signed));
  await sql("UPDATE investor.appearance SET welcome=''");
  await sql("UPDATE investor.assets SET caution='modified'");
  await denied(approve(signed));
  await sql(
    "UPDATE investor.assets SET caution='Private import. Check rights and redactions before approval.'",
  );
  await denied(approve(signed.replace("Title.pdf", "other.pdf")));
  await sql(
    "UPDATE investor.assets SET name='changed.pdf' WHERE name='Title.pdf'",
  );
  await denied(approve(signed));
  await sql(
    "UPDATE investor.assets SET name='Title.pdf' WHERE name='changed.pdf'",
  );
  await pool.query(
    'INSERT INTO "Link"(id,"dataroomId","updatedAt") VALUES(\'blocked\',$1,now())',
    [room],
  );
  await denied(approve(signed));
  assert.equal((await statusOf(receipt)).status, "access_records_present");
  await sql("DELETE FROM \"Link\" WHERE id='blocked'");
  await pool.query(
    "INSERT INTO investor.grants (room,email,downloads,expires,ticket) VALUES($1,'fixture@example.invalid',false,now(),'fixture-only')",
    [room],
  );
  await denied(approve(signed));
  assert.equal((await statusOf(receipt)).status, "access_records_present");
  await sql("DELETE FROM investor.grants WHERE ticket='fixture-only'");
  assert.equal(
    (await sql("select * from investor.assets where approved")).length,
    0,
  );
  await page.evaluate(
    ({ approval, html }) => {
      const frame = document.querySelector("iframe");
      window.calls = 0;
      window.onmessage = async (e) => {
        const { id, method, params } = e.data;
        const send = (o) =>
          frame.contentWindow.postMessage({ jsonrpc: "2.0", ...o }, "*");
        if (method === "ui/initialize")
          send({ id, result: { protocolVersion: "2026-01-26" } });
        if (method === "ui/notifications/initialized")
          send({ method: "ui/notifications/tool-result", params: approval });
        if (method === "tools/call") {
          window.calls++;
          send({ id, result: await window.invoke(params) });
        }
      };
      frame.srcdoc = html;
    },
    { approval, html },
  );
  await frame
    .getByText("Approve files without sharing")
    .waitFor({ timeout: 3000 });
  assert.match(
    await frame.locator("main").innerText(),
    /Team admins may already have access/,
  );
  assert.match(await frame.locator("main").innerText(), /admin@example.test/);
  assert.doesNotMatch(
    await frame.locator("main").innerText(),
    /other@example|no audience/i,
  );
  assert(await button.isDisabled());
  await frame.locator("input").check();
  await button.evaluate((b) => b.click());
  assert.equal(await page.evaluate(() => window.calls), 0);
  if (process.env.SHOTS)
    await frame
      .locator("main")
      .screenshot({ path: process.env.SHOTS + "/native-approval.png" });
  await button.click();
  await frame.getByText(/2 files approved/).waitFor({ timeout: 3000 });
  assert.equal(transfers, 2);
  assert.equal(
    (
      await sql(
        "select * from investor.assets where approved and reviewer='admin@example.test' and reviewed is not null",
      )
    ).length,
    2,
  );
  await denied(approve(signed));
  const afterApproval = await call("private_room_status", {
    team: "t",
    reviewId: result.structuredContent.reviewId,
  });
  assert.equal(afterApproval.structuredContent.approved, 2);
  assert.equal(afterApproval.structuredContent.inventoryChanged, false);
  assert.doesNotMatch(JSON.stringify(afterApproval), /@example|admins/);
  assert.equal(afterApproval.structuredContent.comparedWith, "approved");
  for (const [column, value] of [
    ["folder", "Changed"],
    ["sha", "a".repeat(64)],
    ["approved", false],
  ]) {
    await pool.query(`UPDATE investor.assets SET ${column}=$1 WHERE id=$2`, [
      value,
      file.id,
    ]);
    const edited = await statusOf(receipt);
    assert.equal(edited.inventoryChanged, true, column);
    assert.equal(edited.approved, column === "approved" ? 1 : 2);
    await pool.query(`UPDATE investor.assets SET ${column}=$1 WHERE id=$2`, [
      column === "approved" ? true : file[column],
      file.id,
    ]);
    assert.equal((await statusOf(receipt)).inventoryChanged, false);
  }
  console.log(
    "PASS approval checkpoint detects withdrawn approval, moved file and changed SHA with original IDs",
  );
  const original = afterApproval.structuredContent.eligible;
  assert.equal(original.length, 2);
  assert.deepEqual(
    original.map((f) => f.id).sort(),
    approval.structuredContent.files.map((f) => f.id).sort(),
  );
  const replacement = (
    await pool.query(
      `INSERT INTO investor.imports(room,operator,secret,created)
    VALUES($1,'fixture','synthetic-version',now()+interval '1 second') RETURNING id`,
      [room],
    )
  ).rows[0].id;
  const newFile = (
    await pool.query(
      `INSERT INTO investor.assets(room,job,source_id,sha,name,folder,kind,bytes,pages,packs,sources,caution)
    SELECT room,$1,source_id,repeat('f',64),name,folder,kind,bytes,pages,packs,sources,caution FROM investor.assets WHERE id=$2 RETURNING id`,
      [replacement, file.id],
    )
  ).rows[0].id;
  assert.deepEqual((await statusOf(receipt)).eligible, original);
  await pool.query("UPDATE investor.imports SET sealed=now() WHERE id=$1", [
    replacement,
  ]);
  const changedInventory = await statusOf(receipt);
  assert.equal(changedInventory.approved, 1);
  assert.equal(changedInventory.inventoryChanged, true);
  assert.equal(changedInventory.currentCount, 2);
  assert.deepEqual(
    changedInventory.eligible,
    original.filter((f) => f.id !== "src-" + file.id),
  );
  await pool.query("UPDATE investor.assets SET approved=true WHERE id=$1", [
    newFile,
  ]);
  const sameCount = await statusOf(receipt);
  assert.equal(sameCount.approved, 2);
  assert.equal(sameCount.inventoryChanged, true);
  assert(
    sameCount.eligible.some(
      (f) => f.id === "src-" + newFile && f.sha === "f".repeat(64),
    ),
  );
  assert(!sameCount.eligible.some((f) => f.id === "src-" + file.id));
  const expected = (await pool.query(catalog, [room])).rows
    .filter((f) => f.approved)
    .map((f) => f.id)
    .sort();
  assert.deepEqual(sameCount.eligible.map((f) => f.id).sort(), expected);
  console.log(
    "PASS scoped roster, accurate approval wording and portal eligibility across unsealed, superseding and equal-count revisions",
  );
  await denied(inspect());
  assert.equal((await sql("select * from investor.grants")).length, 0);
  assert.equal((await sql('select * from "Link"')).length, 0);
  console.log(
    "PASS separate app-only approval click, audit fields, cross-purpose, mutation, link, grant and replay checks",
  );
  const other = async (name) =>
    (await review({ ...setup, name }))._meta.receipt;
  await denied(commit(await other(" existing ")));
  const changed = await other("Changed");
  changeDuringLink = true;
  await denied(commit(changed));
  changeDuringLink = false;
  sources[0].rev = "r1";
  const wrongHash = await other("Wrong hash");
  badLink = true;
  await denied(commit(wrongHash));
  badLink = false;
  const broken = await other("Failure");
  failBackup = true;
  assert((await commit(broken)).isError);
  failBackup = false;
  assert.equal((await statusOf(broken)).status, "failed_review_required");
  assert.equal(orphans.length, 1);
  await denied(commit(broken));
  assert.equal((await sql('SELECT * FROM "Dataroom"')).length, 2);
  await sql(
    "UPDATE investor.native_claims SET expires=now()-interval '2 days'",
  );
  const ledger = await sql(readFileSync("reconcile.sql", "utf8"));
  assert.equal(
    ledger.find((r) => r.private_prefix === orphans[0]).disposition,
    "inspect_both_vaults",
  );
  assert.equal(
    ledger.find((r) => r.private_prefix === room).disposition,
    "committed",
  );
  corrupt = true;
  assert((await commit(await other("Corrupt"))).isError);
  corrupt = false;
  // Both requests below simulate the same authorized interaction.
  const parallel = await other("Concurrent");
  const previous = transfers;
  const both = await Promise.all([commit(parallel), commit(parallel)]);
  assert.equal(both.filter((x) => x.structuredContent?.room).length, 1);
  assert.equal(transfers - previous, 2);
  const second = both.find((x) => x.structuredContent).structuredContent.room;
  assert.notEqual(second, room);
  for (const v of vaults)
    assert(
      v.store.has(second + "/" + file.sha) &&
        v.store.has(room + "/" + file.sha),
    );
  assert.equal(
    (await sql("SELECT name FROM \"Dataroom\" WHERE id='existing'"))[0].name,
    "Existing",
  );
  assert.equal((await sql("select * from investor.grants")).length, 0);
  assert.equal((await sql('select * from "Link"')).length, 0);
  console.log(
    "PASS failed backup, orphan reconciliation, corrupt bytes, concurrency, namespace isolation. Direct receipt without simulated trusted interaction denied.",
  );
  if (process.env.TEST_SUPPORTED_HOST === "1") {
    const { runCandidate } = await import("./supported-host/scenarios.mjs");
    const lanes = new Map(
      ["u", "b"].map((subject, index) => [
        subject,
        new pg.Pool({
          host: socket,
          user: "postgres",
          database: "postgres",
          options: "-c role=fixture_" + (index ? "b" : "a"),
        }),
      ]),
    );
    try {
      await runCandidate({
        lanes,
        pool,
        browser,
        env,
        ctx,
        setup,
        sql,
        sources,
        meter: () => [issued, transfers],
        transport: globalThis.fetch,
      });
    } finally {
      await Promise.all([...lanes.values()].map((p) => p.end()));
    }
  }
  simulateAsync = true;
  // Both complete their own preflight. Race at the real unique index.
  // Exercise both arrival orders without requiring either path to win.
  for (const [first, suffix, holdLock] of [
    ["native", "A", false],
    ["portal", "B", false],
    ["portal", "C", true],
    ["native", "D", true],
  ]) {
    const title = "Race " + suffix,
      portalId = "portal" + suffix;
    const race = await other(title);
    const arrived = Promise.withResolvers(),
      release = Promise.withResolvers();
    const order = [],
      conflicts = [];
    let blocker,
      observedWait = false;
    atInsert = async (path, db, insert) => {
      order.push(path);
      // Only the fixture controls transaction scheduling. The first two
      // scenarios still race freely once both paths reach INSERT.
      if (!holdLock) {
        if (order.length === 1) arrived.resolve();
        else release.resolve();
        await release.promise;
      }
      const leader = holdLock && path === first;
      // The native importer already runs inside its own transaction.
      if (leader && path === "portal") await db.query("BEGIN");
      try {
        const pending = insert();
        if (holdLock && !leader) {
          // Observe the real conflicting INSERT before allowing the holder
          // to commit. A fast failure or an unblocked duplicate fails the test.
          const deadline = performance.now() + 5000;
          const observe = async () => {
            while (performance.now() < deadline) {
              const { rows } = await pool.query(
                `SELECT $1::int=ANY(pg_blocking_pids(pid)) AS blocked
                FROM pg_stat_activity WHERE pid=$2 AND state='active' AND wait_event_type='Lock'
                AND query LIKE 'INSERT INTO "Dataroom"%'`,
                [blocker, db.processID],
              );
              if (rows[0]?.blocked) {
                observedWait = true;
                break;
              }
              await new Promise((resolve) => setTimeout(resolve, 10));
            }
          };
          const [result] = await Promise.all([
            pending,
            observe().finally(release.resolve),
          ]);
          return result;
        }
        const result = await pending;
        if (leader) {
          blocker = db.processID;
          arrived.resolve();
          await release.promise;
          if (path === "portal") await db.query("COMMIT");
        }
        return result;
      } catch (error) {
        if (leader && path === "portal") await db.query("ROLLBACK");
        conflicts.push([path, error.code, error.constraint]);
        throw error;
      }
    };
    const memory = new Map();
    memory.transaction = (fn) =>
      fn({
        get: (k) => memory.get(k),
        put: (k, v) => memory.set(k, v),
        delete: (k) => memory.delete(k),
      });
    const portalDb = await pool.connect();
    async function portal() {
      try {
        return await createProjectRoom(
          memory,
          async (path, body) => {
            if (!body)
              return Response.json(await sql('SELECT id,name FROM "Dataroom"'));
            const { rows } = await atInsert("portal", portalDb, () =>
              portalDb.query(
                `INSERT INTO "Dataroom"(id,"pId",name,"teamId","updatedAt") VALUES($1,$2,$3,'t',now()) RETURNING *`,
                [portalId, "dr_" + portalId, body.name],
              ),
            );
            return Response.json(rows[0]);
          },
          "t",
          "  RACE   " + suffix + " ",
        );
      } catch (e) {
        assert.equal(e.code, "23505");
        assert.equal(e.constraint, "irg_team_room_normalized");
        return { conflict: true };
      } finally {
        portalDb.release();
      }
    }
    async function native() {
      assert.equal((await commit(race)).structuredContent.status, "processing");
      const response = await completion;
      if (response.status === 409) return { conflict: true };
      assert(response.ok);
      const data = await response.json();
      assert.equal(data.status, "created_private");
      return { created: data.room };
    }
    const one = (first === "native" ? native : portal)();
    await Promise.race([
      arrived.promise,
      one.then(() => assert.fail("early return before insert")),
    ]);
    const two = (first === "native" ? portal : native)();
    let results;
    try {
      results = await Promise.all([one, two]);
    } finally {
      release.resolve();
      await Promise.allSettled([one, two]);
    }
    atInsert = undefined;
    assert.deepEqual(order, [first, first === "native" ? "portal" : "native"]);
    const rows = await sql(
      `SELECT id,name FROM "Dataroom" WHERE "teamId"='t' AND lower(btrim(regexp_replace(normalize(name,NFKC),'[[:space:]]+',' ','g')))=lower('${title}')`,
    );
    assert.equal(rows.length, 1);
    const winner = results.findIndex((x) => x.created === rows[0].id);
    assert.notEqual(winner, -1);
    assert.deepEqual(results[1 - winner], { conflict: true });
    const portalWon = order[winner] === "portal";
    assert.equal(rows[0].id === portalId, portalWon);
    assert.equal(rows[0].name, portalWon ? "  RACE   " + suffix + " " : title);
    assert.deepEqual(conflicts, [
      [order[1 - winner], "23505", "irg_team_room_normalized"],
    ]);
    if (holdLock) {
      assert(
        observedWait,
        "losing INSERT must wait on the holder's PostgreSQL lock",
      );
      assert.equal(order[winner], first);
    }
    assert.equal(
      (
        await pool.query("SELECT id FROM investor.assets WHERE room=$1", [
          rows[0].id,
        ])
      ).rowCount,
      portalWon ? 0 : 2,
    );
    assert.equal(
      (await statusOf(race)).status,
      portalWon ? "failed_review_required" : "created_private",
    );
    await assert.rejects(
      pool.query(
        `INSERT INTO "Dataroom"(id,"pId",name,"teamId","updatedAt") VALUES('dup','dr_dup',$1,'t',now())`,
        ["Ｒace " + suffix],
      ),
      { code: "23505", constraint: "irg_team_room_normalized" },
    );
    console.log(
      holdLock
        ? "PASS PostgreSQL lock holder and blocked contender"
        : "PASS portal/native overlapping inserts",
      order,
      "one winner",
      order[winner],
      "no duplicate",
    );
  }
  gate = Promise.withResolvers();
  const expire = await other("Recover");
  assert.equal((await commit(expire)).structuredContent.status, "processing");
  const expiringID = JSON.parse(expire).review.reviewId;
  try {
    await pool.query(
      "UPDATE investor.native_claims SET expires=now()-interval '1 minute' WHERE phase='processing' AND id=$1",
      [expiringID],
    );
    assert.equal(
      (await statusOf(expire)).status,
      "expired_reconcile_before_retry",
    );
    assert.deepEqual(
      (await sql(readFileSync("recover.sql", "utf8"))).map((c) => c.id),
      [expiringID],
    );
  } finally {
    gate.resolve();
    gate = null;
  }
  assert(!(await completion).ok);
  assert.equal((await statusOf(expire)).status, "failed_review_required");
  const fresh = await other("Recover");
  assert.equal((await commit(fresh)).structuredContent.status, "processing");
  assert((await completion).ok);
  assert.equal((await statusOf(fresh)).status, "created_private");
  console.log("PASS durable expiry fencing and new-review retry");
  const start = performance.now();
  sources.length = bytes.length = 0;
  for (let i = 0; i < 12; i++) {
    await page.setContent(
      "<h1>Fixture " +
        i +
        "</h1><p style='page-break-before:always'>Second page</p>",
    );
    const rendered = await page.pdf();
    const name = "File" + i + ".pdf";
    bytes.push(
      Buffer.concat([rendered, Buffer.alloc(1000000 - rendered.length, 32)]),
    );
    sources.push({
      id: "id:bulk" + i,
      name,
      path_display: "/North/" + name,
      size: 1000000,
      rev: "v1",
      is_downloadable: true,
    });
  }
  const bulk = (
    await review({
      ...setup,
      name: "Maximum",
      files: sources.map((f) => ({ id: f.id, folder: 2 })),
    })
  )._meta.receipt;
  gate = Promise.withResolvers();
  assert.equal((await commit(bulk)).structuredContent.status, "processing");
  assert.equal((await statusOf(bulk)).status, "processing");
  await denied(commit(bulk));
  if (process.env.LONG_TEST === "1") {
    await new Promise((done) => setTimeout(done, 66000));
    assert.equal((await statusOf(bulk)).status, "processing");
    console.log(
      "PASS 66-second synthetic vault stall: still processing, no duplicate",
    );
  }
  gate.resolve();
  gate = null;
  assert((await completion).ok);
  assert.equal((await statusOf(bulk)).count, 12);
  console.log(
    "PASS 12 PDF, 12000000 bytes, 24 pages, async status and replay, elapsed ms",
    Math.round(performance.now() - start),
  );
} finally {
  await browser.close();
  await restricted.end();
  await pool.end();
}
