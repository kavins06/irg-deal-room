import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import original from "./dist/server/index.js";

const { chromium } = createRequire(import.meta.url)("playwright-core");
const source = readFileSync("dist/server/index.js", "utf8");
assert(!source.includes("env.") && !source.includes("CONNECTORS"));
const src = source.replace(
  "const parentPin = null;",
  'const parentPin = "https://mock.example";',
);
assert.notEqual(src, source);
const plugin = (
  await import(
    "data:text/javascript;base64," + Buffer.from(src).toString("base64")
  )
).default;
async function rpc(method, params = {}, user = "fixture", worker = plugin) {
  const headers = { "content-type": "application/json" };
  if (user) {
    headers["oai-authenticated-user-id"] = user;
    headers["oai-authenticated-user-email"] = user + "@example.invalid";
  }
  const response = await worker.fetch(
    new Request("https://probe.invalid/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", method, id: 1, params }),
    }),
  );
  const data = await response.json();
  return data.result ?? data.error;
}
const call = (name, args = {}, user) =>
  rpc("tools/call", { name, arguments: args }, user);
assert((await call("probe_identity", {}, "")).isError);
assert.equal((await call("probe_identity", { email: "fake" })).code, -32602);
const tools = (await rpc("tools/list")).tools;
assert.deepEqual(
  tools
    .filter((t) => t._meta?.ui.visibility?.includes("app"))
    .map((t) => t.name),
  ["record_synthetic_choice"],
);
const uri = tools[1]._meta.ui.resourceUri;
assert(
  (
    await rpc("resources/read", { uri }, "fixture", original)
  ).contents[0].text.includes(")(null)"),
);
const html = (await rpc("resources/read", { uri })).contents[0].text;
const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome",
  args: ["--host-resolver-rules=MAP * ~NOTFOUND"],
});
try {
  for (const confirm of [false, true]) {
    const review = await call("synthetic_review"),
      run = review.structuredContent.run;
    assert(
      !JSON.stringify([review.content, review.structuredContent]).includes(
        review._meta.marker,
      ),
    );
    assert((await call("probe_result", { run }, "other")).isError);
    assert(
      (
        await call("record_synthetic_choice", {
          run,
          marker: "guess",
          choice: "confirm",
        })
      ).isError,
    );
    const page = await browser.newPage();
    await page.route("**/*", (r) =>
      r.request().url() === "https://mock.example/"
        ? r.fulfill({ contentType: "text/html", body: "<iframe></iframe>" })
        : r.abort(),
    );
    await page.goto("https://mock.example/");
    await page.exposeFunction("invoke", (params) => rpc("tools/call", params));
    await page.evaluate(
      ({ html, review }) => {
        const frame = document.querySelector("iframe");
        window.onmessage = async (e) => {
          const { id, method, params } = e.data;
          const send = (x) =>
            frame.contentWindow.postMessage(
              { jsonrpc: "2.0", ...x },
              "https://mock.example",
            );
          if (method === "ui/initialize")
            send({ id, result: { protocolVersion: "2026-01-26" } });
          if (method === "ui/notifications/initialized")
            send({ method: "ui/notifications/tool-result", params: review });
          if (method === "tools/call")
            send({ id, result: await window.invoke(params) });
        };
        frame.srcdoc = html;
      },
      { html, review },
    );
    const frame = page.frameLocator("iframe");
    await frame.getByText(/Private marker received/).waitFor({ timeout: 3500 });
    const button = frame.getByText(
      confirm ? "Confirm simulation" : "Cancel simulation",
    );
    await button.evaluate((b) => b.click());
    assert.equal(
      (await call("probe_result", { run })).structuredContent.status,
      "pending",
    );
    await button.click();
    const expected = confirm ? "confirmed_simulation" : "cancelled_simulation";
    await frame.getByText(new RegExp(expected)).waitFor({ timeout: 3500 });
    await frame.getByText("Test replay").click();
    await frame.getByText(/replay_rejected/).waitFor({ timeout: 3500 });
    assert.equal(
      (await call("probe_result", { run })).structuredContent.status,
      expected,
    );
    await page.close();
  }
  const raw = await call("synthetic_review");
  assert.equal(
    (
      await call("record_synthetic_choice", {
        run: raw.structuredContent.run,
        marker: raw._meta.marker,
        choice: "confirm",
      })
    ).structuredContent.status,
    "confirmed_simulation",
  );
  console.log(
    "PASS LOCAL ONLY. Model-shaped arguments without marker rejected. Raw same-identity client with marker succeeded without a click.",
  );
} finally {
  await browser.close();
}
