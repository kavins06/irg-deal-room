// No network or real invitations. All responses, including login, are local.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

import { sourceResponse } from "./imports.mjs";
import { portalHTML } from "./portal-ui.mjs";
import { coverPhoto } from "./portal.mjs";

const { chromium } = createRequire(import.meta.url)("playwright-core");
const day = (n) => new Date(Date.now() - 86400000 * n).toISOString();
const rooms = [
  "Energy Infrastructure Fund",
  "Generation Portfolio",
  "Project Northstar",
].map((name, i) => ({
  name,
  id: "r" + i,
  teamId: "demo",
  files: 5,
  activity: day(i),
  recipients: 5,
  cover: ["hero", "plant", "hall"][i],
}));
const files = [
  "Investment overview",
  "Technical due diligence",
  "Financial model",
  "Site development plan",
  "Infrastructure summary",
].map((name, i) => ({
  id: "f" + i,
  name: name + ".pdf",
  file: "example.pdf",
  pages: 12 + i,
  revision: 1,
  created: day(25),
  updated: day(1),
  versions: [],
}));
const people = ["sasha", "jordan", "casey", "morgan", "taylor"].map(
  (name, i) => ({
    id: "p" + i,
    email: name + "@example.org",
    verified: day(10),
    expires: day(-20),
    last: day(i),
    views: 30 - i,
    visits: 6,
    unique_docs: 3,
    seconds: 1330 - i * 130,
    downloads_count: i,
    downloads: true,
  }),
);
const events = people.map((p, i) => ({
  ...p,
  grant_id: p.id,
  at: day(i),
  kind: ["View", "Verified", "Download", "Room visit", "View"][i],
  title: [0, 2, 4].includes(i) ? files[i].name : "",
}));
const days = Array.from({ length: 30 }, (_, i) => ({
  day: day(i).slice(0, 10),
  views: [
    8, 10, 7, 8, 4, 4, 5, 8, 6, 6, 4, 2, 4, 5, 1, 0, 1, 3, 2, 4, 3, 5, 4, 2, 1,
    0, 0, 1, 2, 1,
  ][i],
  visitors: i % 4 + 1,
  downloads: i % 3,
  visits: i % 5,
  seconds: 180 + i,
}));
const documents = files.map((f, i) => ({
  ...f,
  title: f.name,
  views: 40 - 6 * i,
  downloads: i,
  visitors: 4,
  seconds: 1300 - 100 * i,
}));
const pages = files.flatMap((f) =>
  Array.from({ length: f.pages }, (_, i) => ({
    id: f.id,
    page: i + 1,
    views: 16 - i,
    visitors: 3,
    seconds: 12 + ((i * 31) % 90),
  })),
);
const browser = await chromium.launch({
  args:["--host-resolver-rules=MAP * ~NOTFOUND"],
  executablePath: process.env.CHROME || "/usr/bin/google-chrome",
});
try {
  const page = await browser.newPage();
  const errors = [], playback = [], sent = [];
  const terms = process.env.NDA_TEST
    ? readFileSync(process.env.NDA_TEST, "utf8")
    : "1. Parties\n\nBetween IRG and {{recipient}} of {{address}} about {{deal}} on {{date}}.";
  // A room map that reports what it can reach, then says it is drawn.
  const mapPage = (ready) => `<!doctype html><body>map<script>
    let reach = "none";
    try { reach = parent.document.title; } catch {}
    try { reach = document.cookie || "cookies"; } catch {}
    document.body.dataset.reach = reach;
    fetch("/investor").then(() => document.body.dataset.net = "open", () => document.body.dataset.net = "blocked");
    ${ready ? 'parent.postMessage("irg-map-ready", "*")' : ""}</script>`;
  let roomMap = "", ownPhoto = null;
  let signed = true, superAdmin=false, assigned=false;
  const agreement = {
    terms,
    version: "abc",
    revision: 1,
    digest: "def",
    verification: "xyz",
    email: people[0].email,
    expires: day(-1),
    name: rooms[0].name,
    date: "January 5, 2027",
    viewed: day(0),
    signatory: "Pat Example",
    signatoryTitle: "Manager",
    signatory_title: "Manager",
  };

  page.setDefaultTimeout(4000);
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      p = url.pathname;
    if (p.startsWith("/brand/")) return route.fulfill({ path: "." + p });
    if (url.searchParams.get("action") === "cover") {
      if (req.method() === "GET") return route.fulfill({ contentType: "image/jpeg", body: ownPhoto });
      assert.equal(req.headers()["content-type"], "image/jpeg");
      ownPhoto = req.postDataBuffer();
      return route.fulfill({ json: { cover: "c".repeat(64) } });
    }
    if (url.searchParams.get("action") === "map") {
      const env = { VAULT: { get: async () => ({ body: roomMap }) } };
      const res = await sourceResponse(null, env, { room: "r0", sha: "0", kind: "html" }, "map");
      return route.fulfill({ headers: Object.fromEntries(res.headers), body: roomMap });
    }
    if (req.resourceType() === "document") {
      const res = portalHTML(p === "/login" ? "login" : p === "/access");
      return route.fulfill({
        headers: Object.fromEntries(res.headers),
        body: await res.text(),
      });
    }
    if (p.endsWith("/folders")) return route.fulfill({ json: [] });
    if (p.endsWith("/documents"))
      return route.fulfill({
        json: files.map((document) => ({
          dataroomId: "r0",
          document,
          folderId: null,
        })),
      });
    if (process.env.TEST_MP4 && url.searchParams.get("action") === "stream") {
      const bytes = readFileSync(process.env.TEST_MP4);
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers().range || "");
      const start = Number(range?.[1] || 0);
      const end = Math.min(Number(range?.[2] || bytes.length - 1), bytes.length - 1);
      return route.fulfill({
        status: range ? 206 : 200,
        contentType: "video/mp4",
        headers: {
          "Accept-Ranges": "bytes",
          ...(range ? { "Content-Range": `bytes ${start}-${end}/${bytes.length}` } : {}),
        },
        body: bytes.subarray(start,end+1),
      });
    }
    if (p === "/investor" && req.method() === "GET")
      return route.fulfill({ path: "brand/hero.webp" });
    if (req.method() !== "POST") return route.fulfill({ status: 404 });
    const action = req.postDataJSON().action;
    if (["review", "invite", "publishNda", "welcome"].includes(action)) sent.push(req.postDataJSON());
    if(action==="changeAdmin"){
      assert(superAdmin);
      const {email,room,operation}=req.postDataJSON();
      assert.equal(room,"r0");assert.equal(email,"other@example.org");
      assigned=operation==="assign";
      return route.fulfill({json:{saved:true}});
    }
    if (action === "ping" && req.postDataJSON().playedMs)
      playback.push(req.postDataJSON().playedMs);
    if (action === "verify") signed = false;
    if (action === "sign") {
      const data = req.postDataJSON();
      assert.equal(data.room, "r0");
      assert.equal(data.signer, "Alex Morgan");
      assert.equal(data.organization, "Example Fund");
      assert.equal(data.date, agreement.date);
      assert.equal(data.agree, true);
      assert.match(data.signature, /^data:image\/png;base64,/);
      if (process.env.SHOTS) writeFileSync(process.env.SHOTS + "/signature.png", Buffer.from(data.signature.split(",")[1], "base64"));
      signed = true;
    }
    if (action === "list" && !signed)
      return route.fulfill({
        status: 428,
        json: { error: "Agreement required" },
      });
    const result = {
      agreement: { ...agreement, signed: signed ? day(0) : null },
      sign: { signed: true },
      ndaReceipt: {
        ...agreement,
        accepted: day(0),
        signer: "Alex Morgan",
        room: "r0",
      },
      code: {},
      verify: {},
      view: { event: "1", pages: 3 },
      ping: {},
      logout: {},
      adminAccess:{admins:[{email:"other@example.org",assigned,enabled:true}],history:[]},
      rooms: p === "/investor" ? {
        email: people[0].email, expires: day(-1),
        rooms: rooms.map((r, i) => ({ ...r, expires: day(-20), downloads: i > 0, signed: i === 0 ? signed : i === 2 })),
      } : { rooms, superAdmin, recipient: "admin@example.org", external: true },
      review: { changed: 1 },
      invite: { message: "x" },
      publishNda: { revision: 2 },
      welcome: {},
      activity: {events: [{...events[0], title:"Earlier activity"}], older:null},
      report: {
        older: "42",
        nda: agreement,
        signatures: [
          {
            signer: "Alex Morgan",
            version_id: "abc",
            grant_id: "p0",
            verification: "xyz",
            accepted: day(0),
            revision: 1,
          },
        ],
        signed: [{ id: "n0", email: people[0].email, signer: "Alex Morgan", title: "Partner", organization: "Example Fund", signed: day(0), revision: 1 }],
        imports: [
          {
            id: "src-1",
            kind: "xlsx",
            bytes: 45000,
            pages: 514,
            name: "Equipment list.xlsx",
            folder: "Engineering / Reports",
            sources: [{ path: "GT1/example.xlsx" }],
            history: [{ id: "src-1", pages: 514, created: day(1) }],
          },
        ],
        files,
        people,
        events,
        days,
        documents,
        pages: [...pages, {id:"src-1",page:513,seconds:12345,visitors:1,views:1}],
      },
      list: {
        ...rooms[0],
        files: files.concat(roomMap ? { id: "src-map", name: "Site map.html", kind: "html", pages: 1 } : []).map((f, i) => ({
          ...f,
          ...(process.env.TEST_MP4 && i === 1 ? { kind: "mp4", name: "Tour.mp4" } : {}),
          folder: i === 1 ? "Engineering" : "",
        })),
        expires: day(-5),
        session: day(-1),
        signed: day(0),
        email: people[0].email,
        downloads: page.viewportSize().width !== 320,
        welcome: "Review the project documents and investment materials below.",
      },
    }[action];
    if (!result) errors.push("unexpected " + action);
    return route.fulfill({ json: result || {} });
  });
  await page.addInitScript(()=>{try{localStorage.setItem("irg.theme","dark")}catch{}}) // The sandboxed map has no storage.
  await page.goto("https://example.invalid/access#r0/settings");
  await page.waitForSelector("#welcome");
  assert.equal(await page.locator("#nda-edit,[data-role-action]").count(),0);
  superAdmin=true;
  await page.reload();
  await page.waitForSelector("#nda-edit");
  await page.fill("#welcome [name=name]", "Renamed <b>room</b>");
  await page.click("#welcome .btn.primary");
  await page.waitForFunction(() => document.querySelector(".ir-switch span").textContent === "Renamed <b>room</b>");
  assert.deepEqual([sent.at(-1).action, sent.at(-1).name], ["welcome", "Renamed <b>room</b>"]);
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + "/settings.png" });
  await page.fill("#welcome [name=name]", rooms[0].name);
  await page.click("#welcome .btn.primary");
  await page.waitForFunction((name) => document.querySelector(".ir-switch span").textContent === name, rooms[0].name);
  // Own cover: a tall photo with a location in it, framed by hand, then saved.
  const tall = process.env.COVER_TEST ? readFileSync(process.env.COVER_TEST) : await page.evaluate(() => {
    const c = Object.assign(document.createElement("canvas"), { width: 1200, height: 1500 }), p = c.getContext("2d");
    p.fillStyle = "#f00"; p.fillRect(0, 0, 1200, 750); p.fillStyle = "#00f"; p.fillRect(0, 750, 1200, 750);
    return c.toDataURL("image/jpeg");
  }).then((url) => {
    const plain = Buffer.from(url.split(",")[1], "base64"), exif = Buffer.from("Exif\0\0GPS-SECRET");
    return Buffer.concat([plain.subarray(0, 2), Buffer.from([255, 0xe1, 0, exif.length + 2]), exif, plain.subarray(2)]);
  });
  await page.setInputFiles("[name=photo]", { name: "notes.txt", mimeType: "image/png", buffer: Buffer.from("no") });
  await page.getByText("could not be read as a photo").waitFor();
  await page.setInputFiles("[name=photo]", { name: "site.jpg", mimeType: "image/jpeg", buffer: tall });
  await page.waitForSelector("#cover-move:not([hidden])");
  assert.match(await page.locator("#cover-move").innerText(), /top to bottom/);
  await page.locator("[name=move]").fill("100");
  await page.check("[name=color][value=navy]");
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + "/cover.png", fullPage: true });
  await page.click("#welcome .btn.primary");
  await page.waitForSelector("#own-cover:not([hidden]) input[value^=ccc]:checked", { state: "attached" });
  assert.deepEqual([sent.at(-1).cover, sent.at(-1).color], ["c".repeat(64), "navy"]);
  assert(!ownPhoto.includes("GPS-SECRET"));
  assert.ok(await coverPhoto(ownPhoto));
  const drawn = await page.evaluate(async (data) => {
    const b = await createImageBitmap(await (await fetch(data)).blob());
    return [b.width, b.height];
  }, "/access?action=cover&room=r0");
  assert.deepEqual(drawn, process.env.COVER_TEST ? [1600, 900] : [1200, 675]);
  if (!process.env.COVER_TEST) assert.deepEqual(await page.evaluate(() => {
    const c = Object.assign(document.createElement("canvas"), { width: 9, height: 9 }), p = c.getContext("2d");
    p.drawImage(document.querySelector("#own-cover img"), 0, 0, 9, 9);
    return [...p.getImageData(4, 4, 1, 1).data].map((v) => Math.round(v / 255));
  }), [0, 0, 1, 1]);
  Object.assign(rooms[0], { cover: "c".repeat(64), color: "navy" });
  await page.click("#nda-edit");
  const scan = process.env.SIGNATURE_TEST ? readFileSync(process.env.SIGNATURE_TEST) : Buffer.from((await page.evaluate(() => {
    const c = Object.assign(document.createElement("canvas"), { width: 200, height: 80 }), p = c.getContext("2d");
    p.fillStyle = "#fff"; p.fillRect(0, 0, 200, 80); p.lineWidth = 3; p.moveTo(20, 60); p.lineTo(180, 20); p.stroke();
    return c.toDataURL();
  })).split(",")[1], "base64");
  await page.setInputFiles("[name=picture]", { name: "signature.png", mimeType: "image/png", buffer: scan });
  await page.check("[name=confirmed]");
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + "/publish.png" });
  await page.click("#ir-form .btn.primary");
  await page.waitForSelector("dialog[open]", { state: "hidden" });
  const published = sent.at(-1);
  assert.equal(published.signatory, "Pat Example");
  assert.match(published.signatoryImage, /^data:image\/png;base64,/);
  assert(published.signatoryImage.length < 150000);
  if (process.env.SHOTS) writeFileSync(process.env.SHOTS + "/signatory.png", Buffer.from(published.signatoryImage.split(",")[1], "base64"));
  page.once("dialog",d=>d.accept());
  await page.click('[data-role-action=assign]');
  await page.waitForSelector('[data-role-action=remove]');
  assert(assigned);
  await page.goto("https://example.invalid/access#r0/investors");
  await page.click(".ir-main [data-act=invite]");
  assert(await page.isChecked('[name=access][value=read]'));
  assert.equal(await page.locator('[name=pdfs]').count(),files.length);
  assert.equal(await page.locator('[name=pdfs]:checked').count(),0);
  assert(await page.isChecked('[name=scope][value=all]'));
  assert(await page.isHidden('#scope-some'));
  await page.fill('[name=email]','new@example.org');
  await page.click('#ir-form .btn.primary');
  await page.waitForSelector("dialog[open]", { state: "hidden" });
  assert.equal(sent.at(-1).all,true);
  assert.equal(sent.at(-1).pdfs,undefined);
  await page.click(".ir-main [data-act=invite]");
  await page.check('[name=scope][value=some]');
  await page.locator('[name=pdfs]').first().check();
  await page.fill('[name=email]','new@example.org');
  await page.click('#ir-form .btn.primary');
  await page.waitForSelector("dialog[open]", { state: "hidden" });
  assert.equal(sent.at(-1).all,undefined);
  assert.equal(sent.at(-1).pdfs.length,1);
  console.log("PASS whole-room invitation by default, specific files on request");
  console.log("PASS owner-only admin controls, confirmation, default view only, PDFs unselected");
  for (const width of (process.env.WIDTHS || "1440,1024,390,320").split(",").map(Number)) {
    await page.emulateMedia({colorScheme:width>400?'light':'dark'})
    await page.setViewportSize({ width, height: width > 600 ? 975 : 844 });
    for (const tab of [
      "overview",
      "rooms",
      "settings",
      "investors",
      "analytics",
      "documents",
      "investor",
      "login",
    ]) {
      const admin = !["login", "investor"].includes(tab);
      await page.goto(
        "https://example.invalid/" + (admin ? "access#r0/" + tab : tab === "investor" ? "investor#room/r0" : tab),
      );
      await page.waitForTimeout(220);
      await page.evaluate(() => document.fonts.ready);
      assert.deepEqual(errors, []);
      assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).colorScheme),'light')
      assert.equal(await page.locator('#theme,[data-act=theme]').count(),0)
      assert.equal(await page.evaluate(()=>typeof window.toggleTheme),'undefined')
      const extra = await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      );
      if (process.env.SHOTS)
        await page.screenshot({
          path: process.env.SHOTS + "/" + tab + width + ".png",
          fullPage: true,
        });
      console.log(tab, width, extra);
      if (extra > 1) errors.push("overflow " + tab + width);
      if (tab === "analytics") {
        assert.equal(await page.locator(".irgan-step b").textContent(),"Page 513");
        await page.selectOption(".irgan-range-picker","101");
        assert.equal(await page.locator(".irgan-step b").textContent(),"Page 101");
        await page.keyboard.press("ArrowLeft");
        assert.equal(await page.locator(".irgan-step b").textContent(),"Page 100");
        await page.keyboard.press("End");
        assert.equal(await page.locator(".irgan-step b").textContent(),"Page 514");
        if (width <= 390) {
          for (const selector of [".irgan-docs",".irgan-events"]) {
            const table = page.locator(selector + " .irgan-scroll");
            assert.ok(await table.evaluate(el=>el.scrollWidth <= el.clientWidth+1));
            assert.equal(await table.locator("tbody tr:first-child td").count(),5);
            assert.equal(await table.locator("tbody tr:first-child td:last-child").getAttribute("data-label"),"Active time");
          }
        }
        await page.fill(".irgan-query","Earlier activity");
        const csv = page.waitForEvent("download");
        await page.click(".irgan-export");
        const saved = readFileSync(await (await csv).path(),"utf8");
        assert.ok(saved.includes("Earlier activity"));
        assert.equal(saved.split("\r\n").length,2);
      }
      if (tab === "overview") {
        await page.click('[data-days="7"]');
        await page.click("[data-metric=visits]");
        assert.equal(await page.getAttribute("#wd-chart input", "max"), "6");
        await page.keyboard.press("Control+k");
        await page.fill("#ir-modal input", "sasha");
        await page.keyboard.press("Enter");
        await page.waitForSelector(".wd-summary");
        await page.click("[data-history] button");
        await page.locator("[data-history]").getByText(/Earlier activity/).waitFor();
        const download = page.waitForEvent("download");
        assert.equal(await page.locator('#ir-modal a[href*="signedNda"]').count(), 2);
        await page.click("[data-receipt]");
        assert.ok(
          readFileSync(await (await download).path(), "utf8").includes(terms),
        );

        await page.keyboard.press("Escape");
      }
      if (tab === "rooms") {
        await page.click("[data-act=list]");
        await page.click("[data-act=grid]");
      }
      if (tab === "settings") await page.check("[value=hall]");
      if (tab === "investors") await page.selectOption("#filter", "Verified");
      if (tab === "documents") {
        await page.click(".im-file");
        await page.click("#im-next");
        assert.equal(await page.inputValue("#im-page"), "2");
        await page.click("#im-action");
        await page.click("#share-yes");
        await page.waitForSelector("dialog[open]", { state: "hidden" });
        await page.check("#im-all");
        await page.click("#im-share");
        await page.click("#share-yes");
        await page.waitForSelector("dialog[open]", { state: "hidden" });
        const { docs, approved } = sent.at(-1);
        assert.deepEqual([docs, approved], [["src-1"], true]);
        await page.click("#im-native");
        await page.waitForSelector("[data-lib=search]");
      }
      if (tab === "investor") {
        await page.waitForSelector(".iv h1");
        assert.equal(
          await page.locator("#docs a").count(),
          width === 320 ? 0 : files.length,
        );
        if (process.env.TEST_MP4) {
          await page.click('[title="Open Tour.mp4"]');
          const video = page.locator("#viewer video");
          await video.waitFor();
          assert.equal(await page.locator("#viewer a").count(), width === 320 ? 0 : 1);
          assert.equal(await video.getAttribute("controlslist"), width === 320 ? "nodownload" : null);
          assert.ok(await page.locator("#viewer").getByText(people[0].email).isVisible());
          if (width === 320) {
            playback.length = 0;
            await video.evaluate(async v => {
              await v.play();
              await new Promise(resolve => v.onended = resolve);
            });
            await page.waitForTimeout(200);
            assert.ok(playback.at(-1) >= 4500 && playback.at(-1) <= 5600);
            await page.click("#close");
            await page.click('[title="Open Tour.mp4"]');
          }
          playback.length = 0;
          await video.evaluate(async v => { await v.play(); v.currentTime = 2; });
          await page.waitForFunction(() => document.querySelector("#viewer video").currentTime > 2.1);
          await page.waitForTimeout(700);
          await page.click("#close");
          await page.waitForTimeout(150);
          assert.ok(playback.at(-1) >= 500 && playback.at(-1) < 2200, "playback should exclude skipped time");
        }
        await page.click("#sort");
        await page.fill("#find", "financial");
        assert.equal(await page.locator("[data-file]").count(), 1);
        await page.click("[data-file]");
        await page.click("#next");
        await page.waitForFunction(
          () => document.querySelector("#number").value === "2",
        );
        if (width === 1440) {
          const resize = async (width, visible) => {
            await page.setViewportSize({ width, height: 844 });
            await page.waitForSelector("#rail", { state: visible ? "visible" : "hidden" });
            assert.equal(await page.getAttribute("#thumbs", "aria-pressed"), String(visible));
          };
          await page.click("#savePage");
          await page.click("#agree");
          await resize(390, false);
          assert.equal(await page.inputValue("#number"), "2");
          assert.equal(await page.getAttribute("#savePage", "aria-pressed"), "true");
          await page.click("#thumbs");
          await page.click('#rail [data-target="1"]');
          assert.ok(await page.isHidden("#rail"));
          assert.equal(await page.inputValue("#number"), "1");
          await resize(761, true);
          await page.click('#rail [data-target="2"]');
          assert.ok(await page.isVisible("#rail"));
          await page.click("#thumbs");
          await resize(760, false);
          await resize(1440, false);
          await page.click("#remember");
          await page.click("#agree");
          assert.equal(await page.getAttribute("#remember", "aria-pressed"), "false");
        }
        await page.click("#close");
        await page.click("#logout");
        await page.waitForSelector("#step");
        await page.goto("https://example.invalid/investor#" + "a".repeat(64));
        await page.reload();
        await page.waitForSelector("#send");
        if (process.env.SHOTS)
          await page.screenshot({
            path: process.env.SHOTS + "/verify" + width + ".png",
          });
        await page.click("#other");
        await page.fill("#email", people[0].email);
        await page.click("#send");
        await page.fill("#code", "12345678");
        await page.click("#submit");
        const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
        await page.waitForSelector(".iv-roomcard");
        assert.equal(await page.locator(".iv-roomcard").count(), 3);
        assert.equal(await overflow(), 0);
        await page.waitForTimeout(200);
        if (process.env.SHOTS)
          await page.screenshot({ path: process.env.SHOTS + "/lobby" + width + ".png", fullPage: true });
        await page.click(".iv-roomcard");
        await page.waitForSelector("#nda-sign");
        assert.equal(await page.locator("#docs").count(), 0);
        assert.equal(await page.isDisabled("#nda-submit"), true);
        assert.equal(await overflow(), 0);
        await page.goBack();
        await page.waitForSelector(".iv-roomcard");
        await page.goForward();
        await page.waitForSelector("#nda-sign");
        await page.fill("[name=signer]", "Alex Morgan");
        assert.equal(await page.textContent("[data-fill=recipient]"), "Alex Morgan");
        await page.fill("[name=organization]", "Example Fund");
        assert.equal(await page.textContent("[data-fill=recipient]"), "Example Fund");
        await page.fill("[name=address]", "1 Test Street");
        await page.check("[name=agree]");
        // An organization needs a title.
        assert.equal(await page.isDisabled("#nda-submit"), true);
        await page.fill("[name=title]", "Partner");
        assert.equal(await page.isDisabled("#nda-submit"), false);
        if (width === 390) {
          await page.click("[data-mode=draw]");
          assert.equal(await page.isDisabled("#nda-submit"), true);
          await page.locator(".nda-pad canvas").scrollIntoViewIfNeeded();
          const box = await page.locator(".nda-pad canvas").boundingBox();
          await page.mouse.move(box.x + 30, box.y + 60);
          await page.mouse.down();
          for (let n = 1; n < 9; n++) await page.mouse.move(box.x + 30 + n * 25, box.y + 45 + 25 * (n % 2));
          await page.mouse.up();
          assert.equal(await page.isDisabled("#nda-submit"), false);
        }
        if (process.env.SHOTS)
          await page.screenshot({ path: process.env.SHOTS + "/nda" + width + ".png", fullPage: true });
        await page.click("#nda-submit");
        await page.waitForSelector("#docs");
        await page.reload();
        await page.waitForSelector("#docs");
        await page.click(".iv-back");
        await page.waitForSelector(".iv-roomcard");
      }
    }

  }
  signed = true;
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    roomMap = mapPage(true);
    await page.goto("https://example.invalid/investor#room/r0");
    await page.reload();
    const frame = await (await page.waitForSelector(".iv-map iframe.ready")).contentFrame();
    await frame.waitForSelector("body[data-net]");
    assert.deepEqual(await frame.evaluate(() => ({ ...document.body.dataset })), { reach: "none", net: "blocked" });
    assert((await page.locator(".iv-map").boundingBox()).height > 319);
    // A page that never draws leaves the ordinary cover photo.
    roomMap = mapPage(false);
    await page.reload();
    await page.waitForSelector(".iv-mandate:not(.has-map) .iv-map img");
    assert.equal(await page.locator("iframe").count(), 0);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
