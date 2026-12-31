import replica from "./vault-replica.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import {restrictedRoute} from "./restricted-routes.mjs";
import { ingest, sourceResponse } from "./imports.mjs";
import { administrators, hash, query, servePortal } from "./portal.mjs";

const { Client } = createRequire(import.meta.url)("pg");
const host = process.env.TEST_SOCKET;
assert(host?.endsWith("/pg-portal-test"));
const db = new Client({ user: "postgres", database: "postgres", host });
await db.connect();
await db.query("BEGIN");
try {
  await db.query(`create role irg_portal; create role irg_access; create role irg_creator;
create table "User"(id text,email text); insert into "User" values ('u','kavin@irgdata.com');
create table "UserTeam"("teamId" text,"userId" text,role text);insert into "UserTeam" values ('t','u','ADMIN');
create table "Dataroom"(id text primary key,name text,"teamId" text);insert into "Dataroom" values ('a','A','t'),('b','B','t'),('x','Private','x');
create table "Document"(id text,"teamId" text,name text,file text); insert into "Document" values ('d','t','One','t/d/doc.pdf'),('e','t','Two','t/e/doc.pdf');
create table "DocumentVersion"("documentId" text,"isPrimary" boolean,file text);
create table "DataroomFolder"(id text,path text,"dataroomId" text); create table "DataroomDocument"("documentId" text,"dataroomId" text); insert into "DataroomDocument" values ('d','a'),('e','b');alter table "DataroomDocument" add column "folderId" text;`);
  await db.query(
    readFileSync(new URL("./investor.sql", import.meta.url), "utf8"),
  );
  await db.query(
    "insert into investor.previews values ('a','t/d/doc.pdf',gen_random_uuid(),1),('b','t/e/doc.pdf',gen_random_uuid(),1);",
  );
  await db.query(
    readFileSync(new URL("./workspace.sql", import.meta.url), "utf8"),
  );
  await db.query(`ALTER TABLE "Dataroom" ADD COLUMN "createdAt" timestamp DEFAULT now(), ADD COLUMN "updatedAt" timestamp DEFAULT now();
 ALTER TABLE "Document" ADD COLUMN "createdAt" timestamp DEFAULT now(), ADD COLUMN "updatedAt" timestamp DEFAULT now();
 ALTER TABLE "DocumentVersion" ADD COLUMN "createdAt" timestamp DEFAULT now(), ADD COLUMN "versionNumber" int, ADD COLUMN "numPages" int;
 INSERT INTO "DocumentVersion" ("documentId","isPrimary",file,"versionNumber","numPages") VALUES ('d',true,'t/d/doc.pdf',2,1),('d',false,'t/d/first.pdf',1,1)`);
  await db.query(`INSERT INTO "User" VALUES ('b','brian@irgdata.com'),('o','other@irgdata.com');
  INSERT INTO "UserTeam" VALUES ('x','b','ADMIN'),('t','o','ADMIN')`);
  await db.query(
    readFileSync(new URL("./imports.sql", import.meta.url), "utf8"),
  );
  await db.query("INSERT INTO investor.grants(room,email,downloads,expires,ticket) VALUES ('a','legacy@example.test',false,now()+interval '1 hour','test-only')");
  await db.query(readFileSync(new URL("./room-access.sql", import.meta.url), "utf8"));
  await db.query(`INSERT INTO investor.operators(team,user_id,email,is_owner,verified_by)
    VALUES ('t','u','kavin@irgdata.com',true,'fixture'),('x','b','brian@irgdata.com',false,'fixture');
    INSERT INTO "Dataroom"(id,name,"teamId") VALUES ('new','New fixture','t');`);
  const legacy=(await db.query("SELECT pdf_scope FROM investor.grants WHERE ticket='test-only'")).rows[0];
  assert.equal(legacy.pdf_scope.length,1);
  assert.equal(legacy.pdf_scope[0][0],"d");
  assert.equal(legacy.pdf_scope[0][2],"t/d/doc.pdf");
  await db.query("DELETE FROM investor.grants WHERE ticket='test-only'");
  console.log("PASS legacy invitation scope frozen to existing published PDF");
  await db.query(readFileSync(new URL("./nda.sql", import.meta.url), "utf8"));
  await db.query('CREATE TABLE "Link"(id text)');
  await db.query(readFileSync(new URL("./runtime-privileges.sql",import.meta.url),"utf8"));
  await db.query(readFileSync(new URL("./share-all.sql",import.meta.url),"utf8"));
  await db.query(`INSERT INTO investor.grants(room,email,downloads,expires,ticket,sent,revoked) VALUES ('a','early@example.org',false,now()+interval '1 day','early',now(),now());
    INSERT INTO investor.nda_versions(team_id,revision,terms,digest,publisher) VALUES('x',1,'Earlier terms',repeat('a',64),'fixture');
    INSERT INTO investor.nda_acceptances(grant_id,version_id,verification,email,signer,organization) SELECT g.id,v.id,g.verification,g.email,'Early','' FROM investor.grants g,investor.nda_versions v`);
  const earlier = async () => (await db.query("SELECT md5(string_agg(a::text,'')) h,count(*)::int n FROM investor.nda_acceptances a")).rows[0];
  const receipts = await earlier();
  await db.query(readFileSync(new URL("./deal-nda.sql",import.meta.url),"utf8"));
  assert.deepEqual(await earlier(), receipts);
  await db.query(readFileSync(new URL("./room-settings.sql",import.meta.url),"utf8"));
  await db.query("set role irg_portal");
  async function seed(sql,params){
    await db.query("RESET ROLE");
    try{return await db.query(sql,params)}
    finally{await db.query("SET ROLE irg_portal")}
  }
  let mail,
    cookie = "",
    err;
  let email = "test@example.com",
    gateway = false,
    operator = "kavin@irgdata.com",
    signedIn = true,
    current = "",
    mailCount = 0,
    failMail = false;
  const key = "synthetic-gateway";
  const externalEmail = "investor+fund@example.org";
  const env = {
    ALLOWED_RECIPIENT: email,
    IRG_GATEWAY_HASH: await hash(key),
    PORTAL_DB: "postgresql://test.invalid/db",
    ACCESS_DB:"postgresql://access.invalid/db",
    PORTAL_PASS: "test",
    FILES: { get: async () => ({ body: "bytes" }) },
  };
  const stored = new Map();
  let sealing = null, sealed = 0;
  env.VAULT = {
    put: async (key, data, options) => { assert.equal(await hash(data), options.sha256); stored.set(key, data); },
    get: async (key) => stored.has(key) ? { body: stored.get(key) } : null,
  };
  env.REPLICA = { fetch: async () => new Response(null, { status: 204 }) };
  env.SIGN = { fetch: async (url, { body } = {}) => {
    if (!body) return new Response(null, { status: 204 });
    if (sealing) { const status = await sealing(); if (status) return new Response(null, { status }); }
    const data = JSON.parse(body), pdf = Buffer.from("%PDF " + ++sealed + data.terms);
    assert.doesNotMatch(data.terms, /\{\{/);
    assert.equal(data.irg.image, png);
    return Response.json({ document: "doc" + sealed, digest: await hash(pdf), pdf: pdf.toString("base64"), certificate: Buffer.from("cert" + sealed).toString("base64") });
  } };
  const png = "data:image/png;base64," + Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d49484452000002800000" + "00b4", "hex"), Buffer.alloc(40, 1)]).toString("base64");
  const origin = "https://example.org";
  const created = [];
  const room = {
    fetch: async (req) => {
      if (new URL(req.url).pathname === "/api/teams")
        return Response.json([{ id:"t", name:"Test", extra:true },{id:"x", name:"Elsewhere"}]);
      return Response.json({ user: signedIn ? { id:operator==="kavin@irgdata.com"?"u":"b",email: operator } : null });
    },
    createProject: async (team, name) => {
      if(operator==="brian@irgdata.com") {
        await db.query("RESET ROLE; SET ROLE irg_creator; SELECT investor.bind_creator('new','b'); RESET ROLE; SET ROLE irg_portal");
      }
      created.push({team,name});
      return {created:"new"};
    },
  };
  globalThis.fetch = async (url, options) => {
    const data = JSON.parse(options.body);
    if (url === "https://api.resend.com/emails") {
      mailCount++;
      if (failMail) return Response.json({}, { status: 502 });
      mail = data.text;
      assert.doesNotMatch(
        data.text + data.html,
        /staging|test with sample data/i,
      );
      assert.ok(data.html.includes("DATA &amp; POWER"));
      assert.ok(
        data.html.includes(
          mail.includes("#")
            ? mail.split("#")[1].slice(0, 64)
            : mail.match(/\d{8}/)[0],
        ),
      );
      assert.deepEqual(data.to, [email]);
      return Response.json({ id: "fake" });
    }
    if(url==="https://access.invalid/sql"){
      await db.query("RESET ROLE; SET ROLE irg_access");
      try{return Response.json({rows:(await db.query(data.query,data.params)).rows})}
      finally{await db.query("RESET ROLE; SET ROLE irg_portal")}
    }
    assert.equal(url, "https://test.invalid/sql");
    try {
      return Response.json({
        rows: (await db.query(data.query, data.params)).rows,
      });
    } catch (e) {
      err = e;
      throw e;
    }
  };
  async function call(
    action,
    data = {},
    expected = 200,
    admin = false,
    get = false,
  ) {
    const args = { action, ...(admin ? {} : { room: current }), ...data };
    const req = new Request(
      origin +
        (admin ? "/access" : "/investor") +
        (get ? "?" + new URLSearchParams(args) : ""),
      {
        method: get ? "GET" : "POST",
        headers: {
          Origin: origin,
          "X-IRG-Entry": "https://dealroom.irgdata.com",
          "X-IRG-Gateway": gateway ? key : "untrusted",
          "Content-Type": "application/json",
          Cookie: cookie,
        },
        body: get ? undefined : JSON.stringify(args),
      },
    );
    const r = await servePortal(req, env, room, origin, admin);
    if (err) throw err;
    assert.equal(r.status, expected, action + " " + r.status);
    if (r.headers.has("Set-Cookie"))
      cookie = r.headers.get("Set-Cookie").split(";")[0];
    return get ? r.text() : r.json();
  }
  const admin = (a, d, s) => call(a, d, s, true);
  const expires = new Date(Date.now() + 600000);
  assert.equal((await admin("rooms")).rooms.length, 3);
  await admin("report", { room: "x" }, 403);
  await admin(
    "invite",
    { room: "a", email: "blocked@example.org", expires, downloads: false },
    403,
  );
  assert.equal((await admin("rooms")).external, false);
  const project = {team:"t",name:" Example "};
  await admin("setupTeams", {}, 403);
  await admin("setupRoom", project, 403);
  gateway = true;
  await call("setupRoom",project,403,true,true);
  await admin("setupRoom", {team:"x",name:"Example"}, 403);
  for(const name of [" ", "x".repeat(91),"a\nb",42]) await admin("setupRoom",{team:"t",name},400);
  assert.deepEqual((await admin("setupTeams")).teams,[{id:"t",name:"Test"}]);
  assert.deepEqual(await admin("setupRoom",project),{created:"new"});
  assert.equal((await admin("rooms")).external, true);
  operator = "brian@irgdata.com";
  await admin("setupRoom", project, 403);
  assert.deepEqual((await admin("setupTeams")).teams,[{id:"x",name:"Elsewhere"}]);
  assert.deepEqual(
    (await admin("rooms")).rooms.map((r) => r.id),
    [],
  );
  assert.equal((await admin("rooms")).recipient, operator);
  await admin("report", { room: "a" }, 403);
  operator = "other@irgdata.com";
  await admin("rooms", {}, 401);
  await admin("setupRoom", project, 401);
  operator = "kavin@irgdata.com";
  // Same team, separate authority. Only an authenticated super admin assigns rooms.
  await db.query(`RESET ROLE;
    INSERT INTO "UserTeam" VALUES ('t','b','ADMIN');
    INSERT INTO investor.operators(team,user_id,email,verified_by) VALUES ('t','b','brian@irgdata.com','fixture');
    SET ROLE irg_portal`);
  const brian="brian@irgdata.com",superUser=operator;
  const change=operation=>admin("changeAdmin",{room:"a",operation,email:brian});
  assert.equal((await admin("rooms")).superAdmin,true);
  assert.deepEqual((await admin("adminAccess",{room:"a"})).admins,[{email:brian,enabled:true,assigned:false}]);
  await change("assign");
  operator=brian;
  assert.equal((await admin("rooms")).superAdmin,false);
  assert.deepEqual((await admin("rooms")).rooms.map(r=>r.id),["a"]);
  await admin("report",{room:"b",superAdmin:true},403);
  await admin("changeAdmin",{room:"a",email:brian,operation:"assign"},403);
  await admin("publishNda",{room:"a",confirmed:true},403);
  await admin("setupRoom",project);
  assert.deepEqual((await admin("rooms")).rooms.map(r=>r.id).sort(),["a","new"]);
  const fileRequest=path=>restrictedRoute(new Request(origin+path),brian,async(sql,...params)=>(await db.query(sql,params)).rows,room,env.FILES,origin);
  assert.equal(await fileRequest("/irg-dealroom-staging-files/t/d/doc.pdf"),null);
  for(const path of ["/irg-dealroom-staging-files/t/e/doc.pdf","/api/teams/t/datarooms/b/folders","/api/teams/t/documents","/api/teams/t/datarooms","/api/teams/t/datarooms/a/links"]){
    assert.equal((await fileRequest(path)).status,403);
  }
  const uploads=[],saved=[];
  const upload=rid=>restrictedRoute(new Request(origin+"/api/teams/t/datarooms/"+rid+"/upload-pdf?name=sample.pdf&pages=1",{
   method:"POST",headers:{"Content-Type":"application/pdf","Content-Length":"8",Origin:origin},body:"%PDF-1.7"
  }),brian,async(sql,...params)=>(await db.query(sql,params)).rows,{
    fetch:async req=>{uploads.push([new URL(req.url).pathname,await req.json()]);return Response.json({id:"synthetic-document"})}
  },{put:async key=>{saved.push(key);return true}},origin);
  assert.equal((await upload("b")).status,403);
  assert.equal(saved.length,0);
  assert.equal((await upload("a")).status,200);
  assert.equal(saved.length,1);
  assert.equal(uploads[0][1].createLink,false);
  assert.equal(uploads[0][1].url,saved[0]);
  assert.deepEqual(uploads[1],["/api/teams/t/datarooms/a/documents",{documentId:"synthetic-document"}]);
  console.log("PASS scoped PDF upload with mocked storage and Papermark, foreign room blocked before write");
  await admin("importKey",{room:"a"});
  operator=superUser;
  await change("remove");
  assert.equal((await fileRequest("/irg-dealroom-staging-files/t/d/doc.pdf")).status,403);
  assert((await db.query("SELECT expires<=now() expired FROM investor.imports WHERE operator=$1",[brian])).rows[0].expired);
  await change("suspend");
  operator=brian;
  await admin("setupRoom",project,403);
  assert.deepEqual((await admin("rooms")).rooms,[]);
  operator=superUser;
  await change("reinstate");
  operator=brian;
  assert.deepEqual((await admin("rooms")).rooms,[]);
  operator=superUser;
  assert.deepEqual((await admin("adminAccess",{room:"a"})).history.map(r=>r.operation).sort(),["assign","created","reinstate","remove","suspend"]);
  console.log("PASS super admin assignment, creator rights, same-team denial, restricted files, suspension, key expiry and audited reinstatement");
  const job=await admin("beginPreview",{room:"a",doc:"d",file:"t/d/doc.pdf",pages:1});
  const pub={room:"a",doc:"d",rev:job.revision,page:1};
  env.FILES.list=async ({prefix})=>({objects:[{key:prefix+"1.jpg"}]});
  await admin("publish",{...pub,room:"b",doc:"e"},409);
  await admin("publish",{...pub,rev:crypto.randomUUID()},409);
  await admin("publish",pub);
  await admin("publish",pub,409);
  console.log("PASS server preview binding, foreign room, forgery and replay denial");
  signedIn = false;
  await admin("setupRoom", project, 401);
  assert.deepEqual(created,[{team:"t",name:"Example"},{team:"t",name:"Example"}]);
  assert.equal(mailCount,0);
  await admin(
    "invite",
    { room: "a", email: externalEmail, expires, downloads: false },
    401,
  );
  signedIn = true;
  for (const invalid of [
    "",
    "a@b",
    "a..b@example.org",
    "a@b.com,c@d.com",
    "a@b.com\r\nBcc: x@x.co",
    ["a@example.org"],
    "name <a@example.org>",
  ]) {
    await admin(
      "invite",
      { room: "a", email: invalid, expires, downloads: false },
      400,
    );
  }
  await admin(
    "invite",
    { room: "x", email: externalEmail, expires, downloads: false },
    403,
  );
  await admin("invite", { room: "a", email: externalEmail, expires }, 400);
  await admin(
    "invite",
    { room: "a", email: externalEmail, expires: new Date(0), downloads: false },
    400,
  );
  assert.equal(mailCount, 0);
  await call("list", {}, 403);
  const agree = async () => {
    const a = await call("agreement");
    assert.ok(a.version && !a.signed);
    const payload = {
      version: a.version, digest: a.digest, date: a.date, viewed: a.viewed,
      signer: "Demo Investor", title: "Partner", organization: "Demo", address: "1 Test Street",
      agree: true, signature: png,
    };
    await call("sign", { ...payload, agree: false }, 400);
    await call("sign", { ...payload, signer: " " }, 400);
    await call("sign", { ...payload, signer: "\u5f20\u4f1f" }, 400);
    await call("sign", { ...payload, title: "" }, 400);
    await call("sign", { ...payload, signature: "data:image/png;base64,AAAA" }, 400);
    await call("sign", { ...payload, version: "other" }, 409);
    await call("sign", { ...payload, digest: "other" }, 409);
    await call("sign", { ...payload, date: "January 1, 2020" }, 409);
    sealing = () => 500;
    await call("sign", payload, 503);
    await call("list", {}, 428);
    sealing = null;
    await call("sign", payload);
    const count = sealed;
    await call("sign", payload);
    assert.equal(sealed, count);
    return payload;
  };
  const signIn = async (who) => {
    await seed("UPDATE investor.signins SET challenged=now()-interval '2 minutes'");
    await call("code", who);
    await call("verify", { ...who, code: mail.match(/\d{8}/)[0] });
  };
  for (const [room, doc, downloads] of [
    ["a", "d", false],
    ["b", "e", true],
  ]) {
    await seed(
      "update investor.grants set created=now()-interval '3 minutes'",
    );
    gateway = room === "a";
    email = gateway ? externalEmail : env.ALLOWED_RECIPIENT;
    const pdfs=[doc+"@"+(await db.query("SELECT revision FROM investor.previews WHERE room=$1",[room])).rows[0].revision];
    await admin("invite", {
      room,pdfs,
      email: " " + email.toUpperCase() + " ",
      expires,
      downloads,
    });
    await admin("invite", { room, email, expires, downloads,pdfs }, 429);
    assert.ok(
      mail.includes(
        (room === "a" ? "https://dealroom.irgdata.com" : origin) + "/investor#",
      ),
    );
    const ticket = mail.split("#")[1].slice(0, 64);
    current = room;
    if (gateway) {
      gateway = false;
      await call("code", { ticket }, 403);
      gateway = true;
    }
    await call("code", { ticket: "f".repeat(64) }, 403);
    // Unknown mailboxes get the same answer, and no mail.
    let count = mailCount;
    await call("code", { email: "stranger@example.net" }, gateway ? 200 : 403);
    await call("code", { email: "not an email" }, 400);
    assert.equal(mailCount, count);
    await call("code", { email: " " + email.toUpperCase() });
    assert.equal(mailCount, ++count);
    await call("code", { email });
    assert.equal(mailCount, count);
    const code = mail.match(/\d{8}/)[0];
    await call(
      "verify",
      { email, code: code === "11111111" ? "22222222" : "11111111" },
      403,
    );
    await call("verify", { email: "stranger@example.net", code }, 403);
    if (gateway) {
      gateway = false;
      await call("verify", { ticket, code }, 403);
      gateway = true;
    }
    await call("verify", { ticket, code });
    // Signed in without any NDA: the list of rooms, and nothing from inside one.
    const lobby = (await call("rooms")).rooms;
    assert.deepEqual(lobby.map((r) => [r.id, r.signed]), [[room, false]]);
    assert.equal(JSON.stringify(lobby).includes(doc === "d" ? "One" : "Two"), false);
    await call("list", {}, 428);
    await call("view", { doc }, 428);
    for (const action of ["download", "page", "stream", "nda"])
      await call(action, { doc, event: 1, page: 1 }, 428, false, true);
    await call("ping", { doc, event: 1, page: 1 }, 428);
    for (const other of [room === "a" ? "b" : "a", "x", "", "missing"])
      for (const action of ["list", "agreement", "sign", "view"]) await call(action, { room: other, doc }, 403);
    if (room === "a") {
      assert.equal((await call("agreement")).terms, null);
      const pub = {
        room,
        previous: 0,
        confirmed: true,
        terms: "Sample terms for {{recipient}} at {{address}} on {{deal}}.",
        signatory: "Pat Example",
        signatoryTitle: "Manager",
        signatoryImage: png,
      };
      await admin("publishNda", { ...pub, confirmed: false }, 403);
      await admin("publishNda", { ...pub, terms: "No deal named {{recipient}}" }, 400);
      await admin("publishNda", { ...pub, terms: pub.terms + "{{other}}" }, 400);
      await admin("publishNda", { ...pub, signatory: "" }, 400);
      await admin("publishNda", pub);
      await admin("publishNda", pub, 409);
      await admin("publishNda", { ...pub, previous: 1, signatoryImage: undefined }, 409);
      await admin("publishNda", { ...pub, previous: 1, signatoryImage: "data:image/svg+xml;base64,AAAA" }, 400);
      // The image goes on the PDF only. Investors never receive it by itself.
      assert.equal(JSON.stringify(await call("agreement")).includes("image/png"), false);
      const payload = await agree();
      const audit = (await admin("report", { room })).signed[0];
      assert.equal(audit.email, email);
      assert.match(await call("signedNda", { room, id: audit.id }, 200, true, true), /Sample terms for Demo at 1 Test Street on A\./);
      assert.match(await call("signedNda", { room, id: audit.id, part: "certificate" }, 200, true, true), /^cert/);
      await call("signedNda", { room: "b", id: audit.id }, 404, true, true);
      assert.match(await call("nda", {}, 200, false, true), /Sample terms for Demo/);
      await call("list");
      // A new version published while someone is signing the old one must not let them in.
      const next = (terms, previous) => admin("publishNda", { ...pub, signatoryImage: undefined, previous, terms: pub.terms + terms });
      await next(" Revised.", 1);
      await call("list", {}, 428);
      const now = await call("agreement");
      sealing = async () => { await next(" Revised again.", 2); };
      await call("sign", { ...payload, version: now.version, digest: now.digest }, 409);
      sealing = null;
      await call("list", {}, 428);
    }
    await agree();
    assert.equal((await call("rooms")).rooms[0].signed, true);

    if (gateway) {
      gateway = false;
      await call("list", {}, 403);
      gateway = true;
    }
    await call("verify", { ticket, code }, 403);
    assert.deepEqual(
      (await call("list")).files.map((f) => f.id),
      [doc],
    );
    const version=pdfs[0].split("@")[1];
    await db.query("UPDATE investor.previews SET revision=gen_random_uuid() WHERE room=$1",[room]);
    assert.deepEqual((await call("list")).files,[]);
    await call("view",{doc},403);
    await db.query("UPDATE investor.previews SET revision=$1 WHERE room=$2",[version,room]);
    console.log("PASS replaced PDF excluded from previous grant and direct view");
    await call("view", { doc: doc === "d" ? "e" : "d" }, 403);
    const { event } = await call("view", { doc });
    await call("page", { doc, event, page: 1 }, 200, false, true);
    await call("page", { doc, event, page: 2 }, 403, false, true);
    await call("download", { doc }, downloads ? 200 : 403, false, true);
    await db.query(
      "update investor.events set last_ping=clock_timestamp()-interval '60 seconds'",
    );
    await call("ping", { event, doc, page: 2 }, 400);
    await call("ping", { event, doc, page: 1 });
    await call("thumbnail", { room, doc }, 200, true, true);
    await call(
      "thumbnail",
      { room, doc: doc === "d" ? "e" : "d" },
      404,
      true,
      true,
    );
    const report = await admin("report", { room });
    assert.deepEqual(report.pages, [
      { id: doc, page: 1, seconds: 10, visitors: 1, views: 1 },
    ]);
    if (doc === "d")
      assert.deepEqual(
        report.files[0].versions.map((x) => x.number),
        [2, 1],
      );
    const p = report.people[0];
    assert.equal(report.days.at(-1).views, 1);
    assert.equal(report.documents[0].id, doc);
    assert.equal(report.documents[0].seconds, 10);
    await admin("welcome", { room, welcome: "", cover: "../invalid" }, 400);
    await admin("welcome", { room, welcome: "Room " + room, cover: "plant" });
    assert.equal((await call("list")).cover, "plant");
    assert.equal((await call("list")).welcome, "Room " + room);
    assert.equal(p.views, 1);
    assert.equal(p.downloads_count, Number(downloads));
    assert.equal(p.seconds, 10);
    assert.ok((await call("agreement")).signed);
    const old = cookie;
    await call("logout");
    cookie = old;
    await call("list", {}, 403);
    await call("rooms", {}, 403);
    // Signed once per deal: a new sign-in goes straight to the documents.
    await signIn({ email });
    await call("list");

    await admin("revoke", { room: "x", id: p.id }, 403);
    if (downloads)
      await seed(
        "update investor.grants set expires=now()-interval '1 second'",
      );
    else await admin("revoke", { room, id: p.id });
    await call("list", {}, 403);
    await call("page", { doc, event, page: 1 }, 403, false, true);
    assert.deepEqual((await call("rooms")).rooms, []);
    const silent = mailCount;
    await seed("UPDATE investor.signins SET challenged=now()-interval '2 minutes'");
    await call("code", { ticket });
    assert.equal(mailCount, silent);
  }
  gateway = true;
  email = externalEmail;
  current = "a";
  const params = { room: "a", email, expires, downloads: true,pdfs:["d@"+(await db.query("SELECT revision FROM investor.previews WHERE room='a'")).rows[0].revision] };
  const age = () =>
    seed("update investor.grants set created=now()-interval '3 minutes'");
  await age();
  await admin("invite", params);
  const old = mail.split("#")[1].slice(0, 64);
  await age();
  failMail = true;
  await admin("invite", params, 502);
  failMail = false;
  // A failed send must not delay the next attempt.
  await admin("invite", { ...params, downloads: false });
  await admin("invite", params, 429);
  assert.equal(
    (await admin("report", { room: "a" })).people.filter((p) => !p.revoked)
      .length,
    1,
  );

  const auth = await admin("importKey", { room: "a" });
  const bytes = Buffer.from("test");
  const sha = await hash(bytes);
  const bucket = {
    head: async () => ({
      size: 4,
      checksums: { toJSON: () => ({ sha256: sha }) },
    }),
    get: async (key, options) => ({ body: bytes, size: 4 }),
  };
  env.VAULT={...bucket,put:env.VAULT.put};
  const signedCopies = env.REPLICA;
  env.REPLICA={fetch:async req=>(await req.clone().json()).size===4?replica.fetch(req,{PRIMARY:bucket,RECOVERY:{head:bucket.head}}):signedCopies.fetch(req)};
  const ingestTest = async (data, expected = 200) => {
    const body = JSON.stringify(data);
    const res = await ingest(
      new Request(origin + "/access?action=ingest", {
        method: "POST",
        headers: {
          "Content-Length": String(Buffer.byteLength(body)),
          "X-IRG-Import": auth.key,
        },
        body,
      }),
      env,
      query,
      hash,administrators,
    );
    if (err) throw err;
    assert.equal(res.status, expected);
  };
  for (const folder of ["GT1", "GT2", "Hold"]) {
    await ingestTest({
      source: folder,
      name: folder + ".xlsx",
      folder,
      sha,
      size: 4,
      kind: "xlsx",
      sources: [{ path: folder, id: folder, hash: sha }],
      packs: [{ hash: sha, sizes: [4] }],
    });
  }
  assert.equal((await admin("report", { room: "a" })).imports.length, 0);
  await ingestTest({
    source: "Video", name: "Tour.mp4", folder: "Video", sha, size: 4, kind: "mp4",
    sources: [{ path: "Tour.mp4", id: "Video", hash: sha }],
    packs: [{ hash: sha, sizes: [4] }],
  });
  // Web pages and GIS files are accepted, and only ever leave as attachments.
  const typed = (name, kind) => ({
    source: "Map", name, folder: "Video", sha, size: 4, kind,
    sources: [{ path: name, id: "Map", hash: sha }], packs: [{ hash: sha, sizes: [4] }],
  });
  await ingestTest(typed("Map.svg", "svg"), 400);
  await ingestTest(typed("Map.html", "html"));
  const page = { room: "a", sha, name: "Map.html", kind: "html", pages: 1, packs: [] };
  const mapFile = await sourceResponse(new Request(origin), env, page, "download");
  assert.equal(mapFile.headers.get("Content-Type"), "application/octet-stream");
  assert.match(mapFile.headers.get("Content-Disposition"), /^attachment;/);
  await assert.rejects(sourceResponse(new Request(origin), env, page, "stream"), (r) => r.status === 403);
  await assert.rejects(sourceResponse(new Request(origin), env, { ...page, kind: "kml" }, "map"), (r) => r.status === 403);
  await ingestTest({ seal: 5 });
  await ingestTest({ seal: 3 }, 403);
  const assets = (await admin("report", { room: "a" })).imports;
  assert.equal(assets.length, 5);
  const video = assets.find((a) => a.kind === "mp4").id;
  const doc = assets[0].id;
  const map = assets.find((a) => a.kind === "html").id;
  await call(
    "source",
    { room: "a", doc, mode: "page", page: 1 },
    200,
    true,
    true,
  );
  await call("source", { room: "b", doc, mode: "download" }, 404, true, true);
  await age();
  await admin("invite", { ...params, folders: ["GT1"] }, 400);
  for (const x of assets.slice(0, 2))
    await admin("review", { room: "a", docs: [x.id], approved: true });
  await admin("review", { room: "a", docs: [video], approved: true });
  const chosenIds=assets.slice(0,2).filter(a=>a.folder==="GT1").map(a=>a.id).concat(video);
  await admin("invite", { ...params, folders: ["GT1", "Video"], imports:[video], downloads: false },409);
  await admin("invite", { ...params, folders: ["GT1", "Video"], imports:chosenIds, downloads: false });
  const next = mail.split("#")[1].slice(0, 64);
  await signIn({ ticket: next });
  console.log(
    "PASS email sign-in, room list, one signed NDA per deal, signature isolation and protected content",
  );

  assert.deepEqual(
    (await call("list")).files.filter((x) => x.kind).map((x) => x.id),
    [doc, video],
  );
  await call("view", { doc: assets[1].id }, 403);
  await call("view", { doc: assets[2].id }, 403);
  const open = await call("view", { doc });
  await call("page", { doc, event: open.event, page: 1 }, 200, false, true);
  await call("download", { doc }, 403, false, true);
  const stream = (event, status) => call("stream", { doc: video, event }, status, false, true);
  await stream(open.event, 403);
  const played = await call("view", { doc: video });
  assert.equal(await stream(played.event, 200), "test");
  await seed("UPDATE investor.events SET at=now()-interval '7 seconds' WHERE id=$1", [played.event]);
  for (const playedMs of [5000, 5000, 2000])
    await call("ping", {doc: video, event: played.event, playedMs});
  await call("ping", {doc: video, event: played.event, playedMs: -1}, 400);
  assert.equal((await db.query("SELECT seconds FROM investor.events WHERE id=$1",[played.event])).rows[0].seconds,5);
  await call("download", { doc: video }, 403, false, true);
  await call("stream", { doc, event: open.event }, 403, false, true);
  await admin("review", { room: "a", docs: [video], approved: false });
  await stream(played.event, 403);
  console.log("PASS view-only video, download denial, event binding and withdrawal");
  await admin("review", { room: "a", docs: [doc], approved: false });
  await call("page", { doc, event: open.event, page: 1 }, 403, false, true);
  await admin("review", { room: "a", docs: [doc], approved: true });
  await call("view", { doc }, 403);
  console.log(
    "PASS private import, folder permissions, view-only, isolation, withdrawal, no automatic re-grant",
  );

  await admin("review", { room: "a", docs: [video], approved: true });
  await age();
  await admin("invite", { ...params, folders: ["Video"],imports:[video] });
  const ticket = mail.split("#")[1].slice(0, 64);
  await signIn({ ticket });
  await stream(played.event, 403);
  const replay = await call("view", { doc: video });
  await stream(replay.event, 200);
  await call("download", { doc: video }, 200, false, true);
  console.log("PASS explicit video download permission and session isolation");
  // The invitation above picked specific files. Sharing more must not widen it.
  await admin("review", { room: "a", docs: assets.map((a) => a.id), approved: true });
  const listed = async () => (await call("list")).files.map((f) => f.id).sort();
  assert.deepEqual(await listed(), ["d", video].sort());
  await call("view", { doc: assets[2].id }, 403);
  await call("map", { doc: map }, 403, false, true);
  // A whole-room invitation sees every shared file, and follows later changes both ways.
  await age();
  await admin("invite", { ...params, all: true }, 400);
  await admin("invite", { room: "a", email, expires, downloads: false, all: true });
  const whole = mail.split("#")[1].slice(0, 64);
  await signIn({ ticket: whole });
  assert.deepEqual(await listed(), ["d", ...assets.map((a) => a.id)].sort());
  await call("view", { doc: "e" }, 403);
  // The room map: framed only by this portal, sandboxed, and gone the moment it is private or the visitor is.
  const mapHeaders = (cookies = cookie) => servePortal(new Request(
    origin + "/investor?" + new URLSearchParams({ action: "map", room: "a", doc: map }),
    { headers: { "X-IRG-Entry": "https://dealroom.irgdata.com", "X-IRG-Gateway": key, Cookie: cookies } },
  ), env, room, origin, false);
  const shown = await mapHeaders();
  assert.equal(shown.status, 200);
  assert.equal(shown.headers.get("Content-Type"), "text/html; charset=utf-8");
  assert.match(shown.headers.get("Content-Security-Policy"), /^sandbox allow-scripts; default-src 'none';/);
  assert.doesNotMatch(shown.headers.get("Content-Security-Policy"), /allow-same-origin/);
  assert.equal(shown.headers.get("X-Frame-Options"), "SAMEORIGIN");
  const refused = await mapHeaders("");
  assert.equal(refused.status, 403);
  assert.equal(refused.headers.get("X-Frame-Options"), "DENY");
  await call("map", { doc }, 403, false, true);
  await call("map", { doc: map, room: "b" }, 403, false, true);
  await admin("review", { room: "a", docs: [map], approved: false });
  await call("map", { doc: map }, 403, false, true);
  await admin("review", { room: "a", docs: [map], approved: true });
  await call("map", { doc: map }, 200, false, true);
  assert.equal((await admin("review", { room: "a", docs: [assets[1].id, assets[2].id], approved: false })).changed, 2);
  await call("view", { doc: assets[2].id }, 403);
  assert.deepEqual(await listed(), ["d", ...assets.filter((a, i) => i !== 1 && i !== 2).map((a) => a.id)].sort());
  await admin("review", { room: "a", docs: [assets[2].id], approved: true });
  await call("view", { doc: assets[2].id });
  await admin("review", { room: "b", docs: [assets[2].id], approved: false }, 404);
  await admin("review", { room: "a", docs: [], approved: true }, 400);
  await admin("unpublish", { room: "a", docs: ["e"] }, 404);
  await admin("unpublish", { room: "x", docs: ["d"] }, 403);
  await admin("unpublish", { room: "a", docs: ["d"] });
  await call("view", { doc: "d" }, 403);
  assert.equal((await db.query("SELECT count(*)::int n FROM investor.previews WHERE room='b'")).rows[0].n, 1);
  const again = await admin("beginPreview", { room: "a", doc: "d", file: "t/d/doc.pdf", pages: 1 });
  await admin("publish", { room: "a", doc: "d", rev: again.revision, page: 1 });
  await call("view", { doc: "d" });
  assert.equal((await admin("report", { room: "a" })).people.find((p) => !p.revoked).all_files, true);
  console.log("PASS bulk share and private, whole-room invitations, specific-file invitations stay fixed");
  // A second deal for the same mailbox needs its own signature, and signing it opens nothing else.
  await admin("invite", { room: "b", email, expires, downloads: false, all: true });
  assert.deepEqual((await call("rooms")).rooms.map((r) => [r.id, r.signed]).sort(), [["a", true], ["b", false]]);
  current = "b";
  await call("list", {}, 428);
  await call("view", { doc: "e" }, 428);
  await call("nda", {}, 428, false, true);
  await call("map", { doc: map }, 428, false, true);
  // Renaming: the usual name rules, no duplicates, and nobody signs for a name they did not see.
  const look = { welcome: "", cover: "hero" };
  const rename = (room, name, status) => admin("welcome", { room, name, ...look }, status);
  for (const bad of ["", "   ", "x".repeat(91), "a\u202eb", 7]) await rename("b", bad, 400);
  await rename("b", " \uff21 ", 409);
  await rename("x", "Mine", 403);
  const draft = await call("agreement");
  const signature = { version: draft.version, digest: draft.digest, date: draft.date, viewed: draft.viewed,
    signer: "Demo Investor", title: "Partner", organization: "Demo", address: "1 Test Street", agree: true, signature: png };
  await rename("b", "  Project   Five ");
  assert.equal((await call("rooms")).rooms.find((r) => r.id === "b").name, "Project Five");
  await call("sign", signature, 409);
  const seen = await call("agreement");
  assert.equal(seen.name, "Project Five");
  sealing = async () => { await rename("b", "Project Six"); };
  await call("sign", { ...signature, digest: seen.digest }, 409);
  sealing = null;
  await call("list", {}, 428);
  await agree();
  await rename("b", "Project Seven");
  await call("list");
  assert.equal((await call("rooms")).rooms.find((r) => r.id === "b").signed, true);
  const kept = (await db.query("SELECT deal,terms FROM investor.nda_signatures WHERE room='b' AND email=$1", [email])).rows;
  assert.equal(kept.length, 1);
  assert.equal(kept[0].deal, "Project Six");
  assert.match(kept[0].terms, /on Project Six\./);
  await admin("welcome", { room: "b", ...look });
  // Own cover photo: cleaned on the server, tied to its room, shown to invited investors only.
  const segment = (marker, data) => Buffer.concat([Buffer.from([255, marker, (data.length + 2) >> 8, (data.length + 2) & 255]), data]);
  const jpeg = (w, h) => Buffer.concat([Buffer.from([255, 216]), segment(0xe0, Buffer.from("JFIF\0")), segment(0xe1, Buffer.from("Exif\0\0GPS-SECRET")),
    segment(0xfe, Buffer.from("GPS-COMMENT")), segment(0xc0, Buffer.from([8, h >> 8, h & 255, w >> 8, w & 255, 3])), segment(0xda, Buffer.from([1])), Buffer.from([1, 2, 3, 255, 217])]);
  const covers = new Map(), files = env.FILES;
  env.FILES = { ...files, put: async (k, v) => covers.set(k, v), head: async (k) => covers.has(k) ? {} : null, get: async (k) => covers.has(k) ? { body: covers.get(k) } : null };
  const uploadCover = async (id, body, status = 200) => {
    const res = await servePortal(new Request(origin + "/access?" + new URLSearchParams({ action: "cover", room: id }), { method: "POST", body,
      headers: { Origin: origin, "Content-Type": "image/jpeg", "Content-Length": String(body.length), "X-IRG-Entry": "https://dealroom.irgdata.com", "X-IRG-Gateway": key } }), env, room, origin, true);
    assert.equal(res.status, status);
    return res.json();
  };
  for (const bad of [Buffer.from("<svg/>"), Buffer.from([255, 216, 255]), jpeg(200, 100), jpeg(9000, 5000), jpeg(1600, 900).subarray(0, 40), Buffer.alloc(3000001, 255)]) await uploadCover("b", bad, 400);
  await uploadCover("x", jpeg(1600, 900), 403);
  const { cover } = await uploadCover("b", jpeg(1600, 900));
  assert.match(cover, /^[0-9a-f]{64}$/);
  assert.equal(covers.size, 1);
  assert.doesNotMatch(Buffer.from([...covers.values()][0]).toString("latin1"), /GPS|Exif/);
  await admin("welcome", { room: "a", welcome: "", cover }, 400);
  await admin("welcome", { room: "b", welcome: "", cover: "f".repeat(64) }, 400);
  await admin("welcome", { room: "b", welcome: "", cover, color: "red" }, 400);
  await admin("welcome", { room: "b", welcome: "", cover, color: "navy" });
  await admin("welcome", { room: "b", welcome: "", cover });
  const painted = await call("list", { room: "b" });
  assert.deepEqual([painted.color, painted.cover], ["navy", cover]);
  assert.equal((await call("rooms")).rooms.find((r) => r.id === "b").cover, cover);
  await call("cover", { room: "b" }, 200, false, true);
  await call("cover", { room: "a" }, 404, false, true);
  await call("cover", { room: "x" }, 403, false, true);
  await call("cover", { room: "b" }, 200, true, true);
  await admin("welcome", { room: "b", ...look });
  await call("cover", { room: "b" }, 404, false, true);
  env.FILES = files;
  console.log("PASS own cover photo: format, size, metadata removed, room boundaries, invited investors only");
  assert.equal((await call("rooms")).rooms.find((r) => r.id === "b").name, "Project Seven");
  assert.equal((await admin("adminAccess", { room: "b" })).history.filter((h) => h.operation === "renamed")[0].target, "Project Six → Project Seven");
  await db.query("SAVEPOINT s");
  await assert.rejects(db.query(`UPDATE "Dataroom" SET name='x'`), /permission denied/);
  await db.query("ROLLBACK TO s");
  assert.equal((await db.query("SELECT investor.rename_room('b','b',gen_random_uuid(),'Other') r")).rows[0].r, "denied");
  console.log("PASS rename: name rules, duplicates, permissions, unsigned investors review again, signed NDAs keep their name");
  await call("map", { doc: map }, 403, false, true);
  assert.deepEqual((await call("list")).files.map((f) => f.id), ["e"]);
  await call("view", { doc: "d" }, 403);
  current = "a";
  await call("list");
  // The application cannot rewrite or remove evidence.
  for (const sql of ["UPDATE investor.nda_signatures SET signer='x'", "DELETE FROM investor.nda_signatures", "DELETE FROM investor.nda_acceptances"]) {
    await db.query("SAVEPOINT s");
    await assert.rejects(db.query(sql), /permission denied/);
    await db.query("ROLLBACK TO s");
  }
  assert.deepEqual(await earlier(), receipts);
  // Five wrong codes end that code, even for the right mailbox.
  await seed("UPDATE investor.signins SET challenged=now()-interval '2 minutes'");
  await call("code", { email });
  const right = mail.match(/\d{8}/)[0];
  for (let n = 0; n < 5; n++) await call("verify", { email, code: right === "00000000" ? "00000001" : "00000000" }, 403);
  await call("verify", { email, code: right }, 403);
  console.log("PASS separate signature for each deal, permanent evidence, earlier acceptances untouched, code attempts limited");
  const grant = (await admin("report", {room:"a"})).people.find(p=>!p.revoked);
  await seed(`INSERT INTO investor.events(grant_id,kind,at,title)
    SELECT $1,'View',now()-interval '4 days','History '||n FROM generate_series(1,503) n`, [grant.id]);
  await seed(`INSERT INTO investor.events(grant_id,kind,at,last_ping,seconds)
    VALUES ($1,'View',now()-interval '7 days',now()-interval '6 days',23)`, [grant.id]);
  const complete = await admin("report", {room:"a"});
  const overnight = complete.days.find(d=>d.day===new Date(Date.now()-6*86400000).toISOString().slice(0,10));
  assert.equal(overnight.visitors,1);
  assert.equal(overnight.views,0);
  assert.equal(overnight.seconds,0);
  const activityDay = complete.days.find(d=>d.views===503);
  assert.equal(activityDay.visitors,1);
  assert.equal(activityDay.visits,0);
  assert.equal(complete.events.length,250);
  assert.ok(complete.older);
  await admin("activity", {room:"x",before:complete.older},403);
  assert.equal((await admin("activity",{room:"b",before:complete.older})).events.length,0);
  const all = [...complete.events];
  let before = complete.older;
  while (before) {
    const batch = await admin("activity",{room:"a",before});
    assert.notEqual(batch.older,before);
    all.push(...batch.events);
    before=batch.older;
  }
  assert.equal(new Set(all.filter(e=>e.title?.startsWith("History ")).map(e=>e.title)).size,503);
  assert.equal(new Set(all.map(e=>e.cursor)).size,all.length);
  console.log("PASS same-time pagination, room boundaries, active visitors and cumulative playback");
  console.log(
    "PASS: external delivery, recipient binding, staging restrictions, reinvite, failed delivery,  room boundaries, mailbox challenges, replay, views, downloads, engagement, history, expiry, revocation",
  );
} finally {
  await db.query("ROLLBACK");
  await db.end();
}
