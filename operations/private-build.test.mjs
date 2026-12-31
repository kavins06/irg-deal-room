import { transformSync } from "esbuild";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "private-routes-"));
try {
  const names = [
    "pages/api/auth/[...nextauth].ts",
    ...["datarooms", "documents", "datarooms/[id]/documents"].map(
      (k) => "pages/api/teams/[teamId]/" + k + "/index.ts",
    ),
  ];
  execFileSync("tar", [
    "-xzf",
    "../opensource/public/source.tar.gz",
    "-C",
    dir,
    ...names,
  ]);
  execFileSync("python3", ["private-build.py", dir]);
  const [auth, rooms, docs] = names.map((n) =>
    readFileSync(join(dir, n), "utf8"),
  );
  assert(!auth.includes("upsert(") && auth.includes("user.findUnique("));
  const calls = [];
  const tx = {
    dataroom: {
      create: async ({ data }) => {
        assert(!data.links);
        return { id: "room", ...data };
      },
    },
    $queryRaw: async (parts, ...args) => {
      assert.match(parts[0], /investor.bind_creator/);
      calls.push(args);
    },
  };
  const prisma = {
    team: { findUnique: async () => ({}) },
    folder: { findUnique: async () => null },
    $transaction: (fn) => fn(tx),
    document: {
      create: async ({ data }) => {
        assert(!data.links);
        assert.equal(data.versions.create.file, "t/pdf");
        return { id: "doc", versions: [{ id: "v" }] };
      },
    },
  };
  for (const source of [rooms, docs]) {
    const code = transformSync(source, { loader: "ts", format: "cjs" }).code;
    const mod = { exports: {} };
    const deps = {
      getServerSession: async () => ({ user: { id: "subject" } }),
      getTeamWithUsersAndDocument: async () => true,
      newId: () => "fake",
      getTriggerClient: () => null,
    };
    new Function("module", "require", code)(mod, (path) =>
      path === "@/lib/prisma" ? prisma : deps,
    );
    let status;
    await mod.exports.default(
      {
        method: "POST",
        query: { teamId: "t" },
        body: { name: "New", type: "pdf", url: "t/pdf" },
      },
      {
        status(n) {
          status = n;
          return this;
        },
        json() {},
      },
    );
    assert.equal(status, 201);
  }
  assert.deepEqual(calls, [["room", "subject"]]);
  console.log(
    "PASS patched archive handlers with mocked Prisma, no automatic links, transactional creator binding, no account upsert",
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
