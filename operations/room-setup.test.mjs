import assert from "node:assert/strict";
import { test } from "node:test";

import { createProjectRoom } from "./room-setup.mjs";

function workspace() {
  const values = new Map(),
    rooms = [];
  let tail = Promise.resolve();
  const store = {
    transaction(fn) {
      const op = tail.then(() =>
        fn({
          get: (k) => values.get(k),
          put: (k, v) => values.set(k, v),
          delete: (k) => values.delete(k),
        }),
      );
      tail = op.catch(() => {});
      return op;
    },
  };
  const request = async (path, data) => {
    const teamId = path.split("/")[3];
    if (!data) {
      assert.match(path, /\/datarooms\?simple=true$/);
      return Response.json({
        datarooms: rooms.filter((r) => r.teamId === teamId),
      });
    }
    assert.deepEqual(Object.keys(data), ["name"]);
    const dataroom = { ...data, id: "r" + rooms.length, teamId };
    rooms.push(dataroom);
    return Response.json({ dataroom }, { status: 201 });
  };
  return { request, values, rooms, store };
}

for (const names of [
  ["Atlas One", "  ＡTLAS    One "],
  ["  ＡTLAS    One ", "Atlas One"],
]) {
  test(
    "simultaneous confirmations in order " + JSON.stringify(names),
    { timeout: 4000 },
    async () => {
      const { store, request, rooms, values } = workspace();
      // Hold whichever caller reaches the API until BOTH lock decisions finish.
      // Neither digest, acquisition, nor winner is ordered by the test.
      const gate = Promise.withResolvers();
      const transact = store.transaction;
      let decisions = 0;
      store.transaction = async (fn) => {
        const result = await transact(fn);
        if (++decisions === 2) gate.resolve();
        return result;
      };
      const results = await Promise.all(
        names.map((name) =>
          createProjectRoom(
            store,
            async (...args) => {
              await gate.promise;
              return request(...args);
            },
            "a",
            name,
          ),
        ),
      );
      const winner = results.findIndex((r) => r.created === "r0");
      assert.notEqual(winner, -1);
      assert.deepEqual(results[winner], { created: "r0" });
      assert.deepEqual(results[1 - winner], { busy: true });
      assert.deepEqual(rooms, [{ id: "r0", name: names[winner], teamId: "a" }]);
      assert.deepEqual(
        await createProjectRoom(store, request, "a", "atlas ONE"),
        {
          existing: "r0",
        },
      );
      assert.deepEqual(
        await createProjectRoom(store, request, "b", "Atlas One"),
        {
          created: "r1",
        },
      );
      assert.equal(rooms.length, 2);
      assert.equal(values.size, 0);
    },
  );
}

test("list errors fail closed and an interrupted creation can be checked again", async () => {
  const { store, request, rooms, values } = workspace();
  await assert.rejects(
    createProjectRoom(
      store,
      async () => new Response(null, { status: 503 }),
      "a",
      "Test",
    ),
    /list/,
  );
  assert.equal(values.size, 0);
  await assert.rejects(
    createProjectRoom(
      store,
      async (path, data) => {
        const result = await request(path, data);
        if (data) throw Error("interrupted");
        return result;
      },
      "a",
      "Test",
    ),
    /interrupted/,
  );
  assert.deepEqual(await createProjectRoom(store, request, "a", "Test"), {
    existing: "r0",
  });
  assert.equal(rooms.length, 1);
  assert.equal(values.size, 0);
});

test("legacy room responses and invalid team responses", async () => {
  const { store } = workspace();
  const legacy = async (path, data) =>
    Response.json(data ? { ...data, teamId: "a", id: "new" } : []);
  assert.deepEqual(await createProjectRoom(store, legacy, "a", "Test"), {
    created: "new",
  });
  await assert.rejects(
    createProjectRoom(store, legacy, "b", "Test"),
    /Unexpected/,
  );
});
