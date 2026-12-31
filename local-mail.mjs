// Local Resend endpoint for development. Keep only the last message in memory-backed storage.
import { createServer } from "node:http";
import { writeFileSync, readFileSync, statSync } from "node:fs";
import { randomUUID, createHash } from "node:crypto";

createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/temporary-inbox") {
    const digest = createHash("sha256").update(req.headers.authorization || "").digest("hex");
    if (digest !== process.env.INBOX_AUTH_HASH) return res.writeHead(403).end();
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    try {
      if (Date.now() - statSync("/tmp/latest.txt").mtimeMs < 900000) {
        return res.end(readFileSync("/tmp/latest.txt"));
      }
    } catch {}
    return res.end("Request a Papermark email code, then refresh this page.");
  }
  if (req.method !== "POST" || req.url !== "/emails" ||
      req.headers.authorization !== "Bearer " + process.env.RESEND_API_KEY) {
    return res.writeHead(403).end();
  }
  try {
    let body = "";
    for await (const chunk of req.setEncoding("utf8")) {
      body += chunk;
      if (body.length > 2000000) return res.writeHead(413).end();
    }
    const { subject, text, to } = JSON.parse(body);
    if (subject === "Login for Papermark") writeFileSync("/tmp/latest.txt", subject + "\nTo " + to + "\n" + text + "\n", { mode: 0o600 });
    res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify({ id: randomUUID() }));
  } catch {
    res.writeHead(400).end();
  }
}).listen(8301);
