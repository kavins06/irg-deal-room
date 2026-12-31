import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import pg from "pg";

import { bridge } from "./bridge.mjs";

const env = process.env;
throw new Error(
  "Native server disabled pending verified host and infrastructure review",
);
function required(name) {
  if (!env[name]) throw Error("Missing " + name);
  return env[name];
}
const buckets = ["VAULT", "BACKUP"].map(required);
if (buckets[0] === buckets[1]) throw Error("Expected separate vaults");
const endpoint = required("R2_ENDPOINT");
if (!/^https:\/\/[a-f0-9]{32}\.r2\.cloudflarestorage\.com$/.test(endpoint))
  throw Error("Check R2 endpoint");
const s3 = new S3Client({
  endpoint,
  region: "auto",
  forcePathStyle: true,
  credentials: {
    accessKeyId: required("R2_ID"),
    secretAccessKey: required("R2_SECRET"),
  },
});
const handle = bridge({
  key: required("ROOM_KEY"),
  pool: new pg.Pool({
    connectionString: required("ROOM_DATABASE_URL"),
    max: 6,
    connectionTimeoutMillis: 4000,
    statement_timeout: 10000,
  }),
  vaults: buckets.map((Bucket) => ({
    async putVerified(Key, Body) {
      await s3.send(
        new PutObjectCommand({ Bucket, Key, Body, IfNoneMatch: "*" }),
      );
      const obj = await s3.send(new GetObjectCommand({ Bucket, Key }));
      const h = createHash("sha256");
      for await (const part of obj.Body) h.update(part);
      if (h.digest("hex") !== Key.split("/")[1])
        throw Error("Verification failed");
    },
  })),
  orphan: (room) =>
    console.error(
      "Reconcile private storage prefix against committed rooms",
      room,
    ),
});
let active = 0,
  jobs = 0;
createServer(async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.url !== "/native" || req.method !== "POST" || active >= 6) {
    res.writeHead(503).end();
    return;
  }
  active++;
  try {
    let n = 0;
    const chunks = [];
    for await (const chunk of req) {
      if ((n += chunk.length) > 17000000) {
        res.writeHead(413).end();
        return;
      }
      chunks.push(chunk);
    }
    const body = Buffer.concat(chunks);
    // Reserve DB and HTTP capacity for status reads during conversion.
    const job = JSON.parse(body.toString()).action === "commit";
    if (job && jobs >= 3) {
      res.writeHead(503).end();
      return;
    }
    if (job) jobs++;
    try {
      const request = new Request("http://localhost/native", {
        method: "POST",
        headers: { "x-irg-signature": req.headers["x-irg-signature"] || "" },
        body,
      });
      const accepted = Promise.withResolvers();
      const completion = handle(request, accepted.resolve);
      const reply = await Promise.race([completion, accepted.promise]);
      res
        .writeHead(reply.status, { "content-type": "application/json" })
        .end(Buffer.from(await reply.arrayBuffer()));
      await completion;
    } finally {
      if (job) jobs--;
    }
  } catch {
    if (!res.headersSent) res.writeHead(503).end();
  } finally {
    active--;
  }
}).listen(39862, "127.0.0.1");
