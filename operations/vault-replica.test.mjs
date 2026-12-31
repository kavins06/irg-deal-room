import assert from "node:assert/strict";

import { hash } from "./portal.mjs";
import replica from "./vault-replica.mjs";

const bytes = new TextEncoder().encode("synthetic");
const sha = await hash(bytes),
  size = bytes.length,
  room = "fixture";
const metadata = { size, checksums: { toJSON: () => ({ sha256: sha }) } };
let copy = null,
  writes = 0;
const PRIMARY = {
  head: async () => metadata,
  get: async () => ({ ...metadata, body: bytes }),
};
const RECOVERY = {
  head: async () => copy,
  put: async (key, body, opts) => {
    assert.equal(key, room + "/" + sha);
    assert.equal(await hash(body), sha);
    assert.deepEqual(opts, { sha256: sha, onlyIf: { etagDoesNotMatch: "*" } });
    writes++;
    copy = metadata;
  },
};
const request = (method = "POST", extra = {}, env = { PRIMARY, RECOVERY }) =>
  replica.fetch(
    new Request("https://replica.invalid/ensure", {
      method,
      body:
        method === "POST"
          ? JSON.stringify({ room, size, sha, ...extra })
          : undefined,
    }),
    env,
  );
for (const method of ["DELETE", "PUT", "GET", "HEAD"])
  assert.equal((await request(method)).status, 403);
assert.equal((await request("POST", { room: "../foreign" })).status, 400);
assert.equal(
  (await request("POST", {}, { PRIMARY, RECOVERY: PRIMARY })).status,
  503,
);
assert.equal((await request("POST", { size: size + 1 })).status, 409);
assert.equal((await request()).status, 204);
assert.equal((await request()).status, 204);
copy = { ...metadata, size: 1 };
assert.equal((await request()).status, 409);
assert.equal(writes, 1);
console.log(
  "PASS synthetic replica copies once, denies retrieval, overwrite, deletion, invalid key and size mismatch",
);
