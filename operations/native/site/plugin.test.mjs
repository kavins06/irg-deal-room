import assert from "node:assert/strict";
import test from "node:test";
import plugin from "./worker/index.js";

async function rpc(method, params, authenticated = true) {
  const headers = { "Content-Type": "application/json" };
  if (authenticated) headers["oai-authenticated-user-id"] = "synthetic";
  const response = await plugin.fetch(
    new Request("https://site.example/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: 11, method, params }),
    }),
  );
  assert.equal(response.status, 200);
  assert.match(response.headers.get("Cache-Control"), /no-store/);
  const result = await response.json();
  assert.equal(result.id, 11);
  return result;
}
const call = async (args) =>
  (await rpc("tools/call", { name: "prepare_data_room", arguments: args }))
    .result;
test("discovery, tool descriptions and per-user access", async () => {
  const discovery = await rpc("server/discover", {}, false);
  assert.deepEqual(discovery.result.supportedVersions, ["2026-07-28"]);
  const list = await rpc("tools/list", {}, false);
  assert.deepEqual(
    list.result.tools.map((t) => t.name),
    ["list_room_templates", "prepare_data_room"],
  );
  assert.ok(list.result.tools.every((t) => t.annotations.readOnlyHint));
  assert.ok(
    (await rpc("tools/call", { name: "list_room_templates" }, false)).error,
  );
  assert.ok((await rpc("tools/call", { name: "send_invitation" })).error);
  const loggedOut = await plugin.fetch(new Request("https://site.example/"));
  assert.equal(loggedOut.status, 401);
});
test("all six templates round trip through the IRG review link", async () => {
  const list = await rpc("tools/call", { name: "list_room_templates" });
  const templates = list.result.structuredContent.templates;
  assert.equal(Object.keys(templates).length, 6);
  for (const template of Object.keys(templates)) {
    const value = await call({
      name: "  Café    West  —  Phase 2 ",
      template,
      welcome: "Project overview & diligence",
    });
    const data = value.structuredContent;
    assert.equal(data.status, "awaiting_admin_review");
    const url = new URL(data.review_url);
    assert.equal(
      url.origin + url.pathname,
      "https://dealroom.irgdata.com/access",
    );
    assert.equal(url.search, "");
    assert.match(url.hash, /^#setup\/[A-Za-z0-9_-]{1,6500}$/);
    const draft = JSON.parse(
      Buffer.from(url.hash.slice(7), "base64url").toString(),
    );
    assert.deepEqual(draft, {
      name: "Café West — Phase 2",
      folders: templates[template].folders.map(
        (f, i) => String(i + 1).padStart(2, "0") + " " + f,
      ),
      cover: templates[template].cover,
      welcome: "Project overview & diligence",
    });
    assert.equal(data.document_checks.length > 0, true);
    assert.deepEqual(JSON.parse(value.content[0].text), data);
  }
});
test("custom folders retain the user's numeric labels and order", async () => {
  const result = await call({
    name: "Atlas",
    folders: ["25 MW agreement", "Title"],
    cover: "hall",
  });
  assert.deepEqual(result.structuredContent.folders, [
    "01 25 MW agreement",
    "02 Title",
  ]);
});
test("reject unsafe fields, invalid templates and invalid folder sets", async () => {
  for (const invalid of [
    { name: " " },
    { name: "a".repeat(91) },
    { name: "a\nb" },
    { template: "__proto__" },
    { cover: "invalid" },
    { welcome: "w".repeat(221) },
    { team: "other" },
    { recipients: ["test@example.org"] },
    { url: "https://invalid.example" },
    { folders: ["A", " a "] },
    { folders: ["MY-Docs", "my docs"] },
    { folders: ["x/y"] },
    { folders: [".."] },
    { folders: Array.from({ length: 13 }, (_, i) => "F" + i) },
  ]) {
    const result = await call({ name: "Test", ...invalid });
    assert.equal(result.isError, true, JSON.stringify(invalid));
    assert.equal(result.structuredContent, undefined);
  }
});
