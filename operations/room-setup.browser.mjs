// Pass the Sites plugin's Worker file with ROOM_PLUGIN. No external network requests.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

import { portalHTML } from "./portal-ui.mjs";

const { chromium } = createRequire(import.meta.url)("playwright-core");
const plugin = (await import(pathToFileURL(process.env.ROOM_PLUGIN))).default;
const site = "https://rooms.example/";
const portal = "https://dealroom.irgdata.com";
const auth = {
  "oai-authenticated-user-id": "synthetic",
  "Content-Type": "application/json",
};
const browser = await chromium.launch({
  args: ["--host-resolver-rules=MAP * ~NOTFOUND"],
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
});
try {
  const page = await browser.newPage({
    viewport: { width: 1360, height: 975 },
  });
  page.setDefaultTimeout(4700);
  const rooms = [],
    folders = [],
    writes = [],
    errors = [];
  let signedIn = false,
    retry = true;
  page.on("pageerror", (e) => {
    console.error(e.message);
    errors.push(e.message);
  });
  await page.route("**/*", async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      p = url.pathname;
    const respond = async (res) =>
      route.fulfill({
        headers: Object.fromEntries(res.headers),
        status: res.status,
        body: await res.text(),
      });
    if (req.url() === site)
      return respond(await plugin.fetch(new Request(site, { headers: auth })));
    if (url.origin !== portal) return route.abort();
    if (p.startsWith("/brand/"))
      return route.fulfill({
        path: new URL("." + p, import.meta.url).pathname,
      });
    if (req.resourceType() === "document") {
      if (!signedIn && p === "/access")
        return route.fulfill({
          contentType: "text/html",
          body: '<script>location.replace("/login"+location.hash)</script>',
        });
      return respond(portalHTML(p === "/login" ? "login" : true));
    }
    if (p === "/login") {
      if (req.postDataJSON().action === "verify") signedIn = true;
      return route.fulfill({ json: { challenge: "fake" } });
    }
    if (p.endsWith("/folders")) {
      if (req.method() === "POST") {
        if (retry && folders.length === 2) {
          retry = false;
          return route.fulfill({ status: 503 });
        }
        const { name } = req.postDataJSON();
        folders.push({
          name,
          id: "f" + folders.length,
          path: "/" + name,
          documents: [],
        });
        return route.fulfill({ json: folders.at(-1), status: 201 });
      }
      return route.fulfill({ json: folders });
    }
    if (p.endsWith("/documents")) return route.fulfill({ json: [] });
    if (p === "/access") {
      const data = req.postDataJSON();
      if (data.action === "rooms")
        return route.fulfill({
          json: { rooms, recipient: "admin@example.org", external: true },
        });
      if (data.action === "setupTeams")
        return route.fulfill({
          json: { teams: [{ name: "IRG", id: "demo" }] },
        });
      if (data.action === "report")
        return route.fulfill({
          json: {
            events: [],
            files: [],
            people: [],
            days: [],
            imports: [],
            documents: [],
            pages: [],
          },
        });
      writes.push(data);
      if (data.action === "setupRoom") {
        rooms.push({
          name: data.name,
          id: "r1",
          teamId: "demo",
          files: 0,
          recipients: 0,
          cover: "campus",
        });
        return route.fulfill({ json: { created: "r1" } });
      }
      if (data.action === "welcome") return route.fulfill({ json: {} });
    }
    errors.push("Unexpected request " + p);
    return route.abort();
  });
  const fit = async () =>
    assert.ok(
      await page.evaluate(
        () =>
          document.body.scrollWidth <= innerWidth + 1 &&
          [...document.querySelectorAll("dialog[open]")].every(
            (el) => el.scrollWidth <= el.clientWidth + 1,
          ),
      ),
    );
  const shot = async (name) => {
    if (process.env.SHOTS)
      await page.screenshot({
        path: process.env.SHOTS + "/" + name + ".png",
        fullPage: true,
      });
  };
  const reviewButton = page.locator("#ir-setup button");
  await page.goto(site);
  await page.fill("#name", "Project Northstar");
  await page.selectOption("#type", "powered_land");
  await page.fill(
    '[name="welcome"]',
    "Welcome to the Project Northstar diligence materials.",
  );
  assert.equal(await page.locator("#folders li").count(), 7);
  await fit();
  await shot("builder");
  await page.click('form button[type="submit"]');
  await page.fill("#value", "test@example.org");
  await page.click("#submit");
  await page.waitForSelector("#choices:not([hidden])");
  await page.fill("#value", "12345678");
  await page.click("#submit");
  await page.waitForSelector("#ir-setup button:enabled");
  const link = page.url();
  assert.ok(link.startsWith(portal + "/access#setup/"));
  assert.equal(
    await page.inputValue("#ir-setup [name=name]"),
    "Project Northstar",
  );
  assert.equal(writes.length, 0);
  await fit();
  await shot("review");
  await reviewButton.click();
  await page.getByText("Retry setup", { exact: true }).waitFor();
  assert.equal(folders.length, 2);
  await reviewButton.click();
  await page
    .getByText("Private room created. No invitations sent.", { exact: true })
    .waitFor();
  assert.deepEqual(
    writes.map((v) => v.action),
    ["setupRoom", "welcome"],
  );
  assert.equal(writes[1].cover, "substation");
  assert.equal(writes[1].room, "r1");
  assert.equal(folders.length, 7);
  assert.equal(new Set(folders.map((f) => f.name)).size, 7);
  assert.equal(page.url(), portal + "/access#r1/documents");
  await page.goto(link);
  await page.getByText("Open existing room", { exact: true }).waitFor();
  assert.ok(await reviewButton.isDisabled());
  await page.click('#ir-modal [data-act="close"]');
  await page.waitForURL(portal + "/access");
  const raw = await plugin.fetch(
    new Request(site + "mcp", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "prepare_data_room",
          arguments: {
            name: 'Project "Estuary" & East',
            template: "data_center",
          },
        },
      }),
    }),
  );
  const draft = (await raw.json()).result.structuredContent.review_url;
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(draft);
  await page.waitForSelector("#ir-setup button:enabled");
  assert.equal(
    await page.inputValue("#ir-setup [name=name]"),
    'Project "Estuary" & East',
  );
  await fit();
  await shot("review-mobile");
  await page.fill("#ir-setup [name=folders]", "One\nOne");
  await reviewButton.click();
  await page.locator("#problem").filter({ hasText: "unique" }).waitFor();
  await page.goto(
    portal +
      "/access#setup/" +
      Buffer.from(
        JSON.stringify({
          name: "Other",
          folders: [],
          cover: "hero",
          welcome: "",
          invite: true,
        }),
      ).toString("base64url"),
  );
  await page.getByText("Unable to review this room").waitFor();
  assert.equal(writes.length, 2);
  await page.goto(portal + "/access#new");
  const templates = (
    await (
      await plugin.fetch(
        new Request(site + "mcp", {
          method: "POST",
          headers: auth,
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "list_room_templates" },
          }),
        }),
      )
    ).json()
  ).result.structuredContent.templates;
  await page.waitForSelector("#ir-setup [name=template]");
  await page.fill("#ir-setup [name=name]", "Project Northstar");
  await page.getByText("Open existing room", { exact: true }).waitFor();
  await page.fill("#ir-setup [name=name]", "Project Estuary");
  for (const [id, template] of Object.entries(templates)) {
    await page.selectOption("#ir-setup [name=template]", id);
    assert.equal(
      await page.inputValue("#ir-setup [name=folders]"),
      template.folders.join("\n"),
    );
    assert.equal(
      await page.inputValue("#ir-setup [name=cover]"),
      template.cover,
    );
  }
  await page.selectOption("#ir-setup [name=template]", "data_center");
  await fit();
  await shot("team-mobile");
  await page.click('#ir-modal [data-act="close"]');
  await page.waitForURL(portal + "/access");
  assert.equal(writes.length, 2);
  await page.goto(site);
  await page.selectOption("#type", "blank");
  await page.click("#add");
  await page.fill("#folders input", "Title");
  await fit();
  await shot("builder-mobile");
  assert.deepEqual(errors, []);
  console.log(
    "PASS browser and MCP, IRG sign-in, explicit confirmation, folder retry, duplicate detection, invalid fields, mobile and desktop",
  );
} finally {
  await browser.close();
}
