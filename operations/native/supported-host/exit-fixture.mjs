// Deliberately terminate a receipt consumer before or after its commit.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import pg from "pg";

import { broker } from "./broker.mjs";

const host = process.env.TEST_SOCKET;
assert.match(host, /^\/tmp\/tmp\.[a-zA-Z0-9]+\/socket$/);
const db = new pg.Client({
  host,
  user: "postgres",
  database: "postgres",
  options: "-c role=fixture_a",
});
await db.connect();
const connection = {};
const scope = await broker(
  new Map([["u", db]]),
  new WeakMap([[connection, { account: "db-u", id: "adapter-u" }]]),
).bind({
  subject: "u",
  site: "synthetic",
  account: "db-u",
  email: "admin@example.test",
  connection,
});
if (process.argv[2] === "before") await db.query("BEGIN");
await scope.consume(readFileSync(0, "utf8"), "create_private_room");
process.kill(process.pid, "SIGKILL");
