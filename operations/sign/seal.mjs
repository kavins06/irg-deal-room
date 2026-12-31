// Runs a private, unmodified OpenSign and its database in this container, and signs one agreement per request.
// The container keeps nothing: the caller stores the signed PDF and certificate.
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import http from "node:http";
import { agreementPDF } from "./pdf.mjs";

const app = "http://localhost:8080/app";
const key = randomBytes(24).toString("hex");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, check, seconds = 90) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await wait(150)) {
    const value = await check().catch(() => null);
    if (value) return value;
  }
  throw Error("Timed out: " + what);
}
async function parse(path, body, headers = {}, method = body ? "POST" : "GET") {
  const res = await fetch(app + path, {
    method,
    headers: { "Content-Type": "application/json", "X-Parse-Application-Id": "opensign",
      // OpenSign ignores the signed-in user when the master key is present.
      ...(headers["X-Parse-Session-Token"] ? {} : { "X-Parse-Master-Key": key }), ...headers },
    body: body && JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw Error(path.split("?")[0] + ": " + (data.error?.message ?? data.error ?? res.status));
  return data;
}
const pointer = (className, objectId) => ({ __type: "Pointer", className, objectId });

const mongo = spawn("mongod", ["--dbpath", "/srv/db", "--bind_ip", "127.0.0.1", "--wiredTigerCacheSizeGB", "0.25", "--quiet"], { stdio: "ignore" });
const opensign = spawn("node", ["index.js"], {
  cwd: "/usr/src/app",
  stdio: ["ignore", "ignore", "inherit"],
  env: {
    PATH: process.env.PATH, HOME: "/tmp", NODE_ENV: "production", PORT: "8080", TZ: "UTC",
    MONGODB_URI: "mongodb://127.0.0.1:27017/OpenSignDB", MASTER_KEY: key, PARSE_MOUNT: "/app", SERVER_URL: app,
    USE_LOCAL: "true", PFX_BASE64: process.env.PFX_BASE64 ?? "", PASS_PHRASE: process.env.PASS_PHRASE ?? "",
  },
});
for (const child of [mongo, opensign]) child.on("exit", () => { if (!stopping) process.exit(1); });
let stopping = false;
async function stop() {
  stopping = true;
  opensign.kill("SIGKILL");
  await new Promise((r) => { mongo.on("exit", r); mongo.kill("SIGTERM"); });
  process.exit(0);
}
process.on("SIGTERM", stop);

const field = "IsSendMail"; // added by the last OpenSign migration
await until("OpenSign", async () => (await parse("/schemas/contracts_Document")).fields[field], 240);
if (process.argv[2] === "init") {
  await wait(3000);
  await stop();
}

// One service account owns the documents. Its password never leaves this process.
const service = { email: "dealroom@irgdata.com", password: randomBytes(24).toString("hex") };
let owner;
async function account({ name, title }) {
  if (!owner) {
    await parse("/functions/addadmin", { userDetails: { ...service, name, company: "IRG Data, LLC", jobTitle: title, timezone: "UTC" } });
    const user = await parse("/login", { username: service.email, password: service.password });
    const [ext] = (await parse("/classes/contracts_Users?where=" + encodeURIComponent(JSON.stringify({ Email: service.email })))).results;
    owner = { user: user.objectId, token: user.sessionToken, ext: ext.objectId };
  }
  await parse("/classes/contracts_Users/" + owner.ext, { Name: name, JobTitle: title, DateFormat: "MMM DD, YYYY" }, {}, "PUT");
  return owner;
}
const fetchFile = async (url) => {
  const { result } = await parse("/functions/getsignedurl", { url }, { "X-Parse-Session-Token": owner.token });
  const res = await fetch(result);
  if (!res.ok) throw Error("Signed file unavailable");
  return Buffer.from(await res.arrayBuffer());
};
async function seal(input) {
  const { title, recipient, irg, ip, viewed, email } = input;
  const png = (value) => value?.replace(/^data:image\/png;base64,/, "");
  const image = png(recipient.image);
  const draft = await agreementPDF({ ...input, recipient: { ...recipient, image }, irg: irg && { ...irg, image: png(irg.image) } });
  const me = await account(irg ?? { name: "IRG Data, LLC", title: "" });
  const as = { "X-Parse-Session-Token": me.token, "X-Real-IP": ip || "not recorded" };
  const contact = await parse("/classes/contracts_Contactbook", {
    Name: recipient.name, Email: email, UserRole: "contracts_Guest", IsDeleted: false,
    CreatedBy: pointer("_User", me.user), UserId: pointer("_User", me.user),
  });
  const signer = pointer("contracts_Contactbook", contact.objectId);
  const doc = await parse("/classes/contracts_Document", {
    Name: title.slice(0, 100), URL: app + "/files/none.pdf", OriginIp: "IRG Deal Room",
    ExtUserPtr: pointer("contracts_Users", me.ext), CreatedBy: pointer("_User", me.user),
    Signers: [signer], IsEnableOTP: true, IsSendMail: false, SentToOthers: true, SendinOrder: false,
    Placeholders: [{ signerPtr: signer, signerObjId: contact.objectId, Role: "", email, placeHolder: [] }],
    AuditTrail: [{ UserPtr: signer, Activity: "Viewed", ViewedOn: viewed }],
  });
  await parse("/functions/signPdf", {
    docId: doc.objectId, userId: contact.objectId, pdfFile: draft.toString("base64"),
    signature: image ? "data:image/png;base64," + image : "",
  }, as);
  const done = await until("certificate", async () => {
    const d = await parse("/classes/contracts_Document/" + doc.objectId);
    return d.IsCompleted && d.CertificateUrl && d;
  }, 30);
  const [pdf, certificate] = await Promise.all([fetchFile(done.SignedUrl), fetchFile(done.CertificateUrl)]);
  const digest = createHash("sha256").update(pdf).digest("hex");
  if (digest !== done.DocumentHash) throw Error("Signed file does not match its certificate");
  return { document: doc.objectId, digest, pdf: pdf.toString("base64"), certificate: certificate.toString("base64") };
}
let queue = Promise.resolve(); // one signature at a time: OpenSign names its temporary key files at random
http.createServer(async (req, res) => {
  const reply = (status, data) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(data));
  if (req.method === "GET") return reply(200, { ready: true });
  try {
    let text = "";
    for await (const chunk of req) if ((text += chunk).length > 600000) return reply(413, {});
    const input = JSON.parse(text);
    const job = queue.then(() => seal(input));
    queue = job.catch(() => {});
    reply(200, await job);
  } catch (e) {
    console.error("Signing failed:", e.message);
    reply(500, { error: "Signing failed" });
  }
}).listen(8081, "0.0.0.0", () => console.error("ready"));
