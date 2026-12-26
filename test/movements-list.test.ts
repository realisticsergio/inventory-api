import assert from "node:assert/strict";
import { before, beforeEach, describe, it } from "node:test";
import type { Express } from "express";
import { pino } from "pino";
import { createApp } from "../src/app.ts";
import { type Db, migrateDatabase, openDatabase } from "../src/db/client.ts";
import { items, movements } from "../src/db/schema.ts";
import { createItem } from "../src/items.ts";
import { deactivateWorker } from "../src/workers.ts";
import { addWorker, assertError, startSession, withCookie } from "./helpers.ts";

const START = Date.parse("2026-12-26T10:15:00.000Z");

describe("List of an Item's Movements", () => {
  let db: Db;
  let app: Express;
  let time: number;
  let admin: ReturnType<typeof withCookie>;
  let storekeeper: ReturnType<typeof withCookie>;
  let itemId: number;

  // Logging in is slow on purpose, so the tests share the Sessions.
  before(async () => {
    time = START;
    db = openDatabase(":memory:");
    migrateDatabase(db);
    app = createApp({
      db,
      logger: pino({ enabled: false }),
      now: () => time,
    });
    await addWorker(db, "olena", "admin");
    await addWorker(db, "taras", "storekeeper");
    admin = withCookie(app, await startSession(app, "olena"));
    storekeeper = withCookie(app, await startSession(app, "taras"));
  });

  beforeEach(() => {
    time = START;
    db.delete(movements).run();
    db.delete(items).run();
    itemId = addItem("CAB-01");
  });

  function addItem(sku: string): number {
    const fields = { name: "Copper cable", unit: "m", minStock: 0 } as const;
    const item = createItem(db, { ...fields, sku });
    assert.ok(item);
    return item.id;
  }

  /** Records a Movement and returns it as the API did. */
  async function record(
    type: "receipts" | "write-offs",
    body: { quantity: number; comment?: string },
    { client = storekeeper, id = itemId } = {},
  ) {
    const res = await client.post(`/items/${id}/${type}`).send(body);
    assert.equal(res.status, 201);
    return res.body;
  }

  const list = (query: object = {}, id: number | string = itemId) =>
    storekeeper.get(`/items/${id}/movements`).query(query);

  const idsOf = (body: { movements: { id: number }[] }) =>
    body.movements.map((movement) => movement.id);

  it("shows every Worker the Item's Movements as when recorded", async () => {
    const other = addItem("CAB-02");
    const receipt = await record(
      "receipts",
      { quantity: 12.5, comment: "Invoice 118" },
      { client: admin },
    );
    const otherReceipt = await record(
      "receipts",
      { quantity: 7 },
      { id: other },
    );
    time += 60_000;
    const writeOff = await record("write-offs", { quantity: 0.001 });

    for (const worker of [admin, storekeeper]) {
      const { body } = await worker
        .get(`/items/${itemId}/movements`)
        .expect(200);
      assert.deepEqual(body, {
        movements: [writeOff, receipt],
        nextCursor: null,
      });
    }
    const { body } = await list({}, other).expect(200);
    assert.deepEqual(body.movements, [otherReceipt]);
  });

  it("sorts by the order of recording, not by time", async () => {
    const recorded: number[] = [];
    // The clock stands still and then goes back.
    for (const step of [0, 0, -60_000]) {
      time += step;
      recorded.push((await record("receipts", { quantity: 1 })).id);
    }
    const { body } = await list().expect(200);
    assert.deepEqual(idsOf(body), recorded.toReversed());
  });

  it("names a Worker who has since been Deactivated", async () => {
    await addWorker(db, "petro", "storekeeper");
    const client = withCookie(app, await startSession(app, "petro"));
    const receipt = await record("receipts", { quantity: 1 }, { client });
    deactivateWorker(db, "petro");
    const { body } = await list().expect(200);
    assert.equal(receipt.recordedBy, "petro");
    assert.deepEqual(body.movements, [receipt]);
  });

  it("returns an empty list if the Item has no Movements", async () => {
    const { body } = await list().expect(200);
    assert.deepEqual(body, { movements: [], nextCursor: null });
  });

  it("returns 404 for an id that matches no Item", async () => {
    for (const id of [itemId + 1, 0, "abc", `0${itemId}`]) {
      assertError(await list({}, id), 404, "not_found");
    }
  });

  it("requires a Session", async () => {
    const res = await withCookie(app, "").get(`/items/${itemId}/movements`);
    assertError(res, 401, "unauthenticated");
  });

  it("divides the list into pages without gaps or repeats", async () => {
    const other = addItem("CAB-02");
    const recorded: number[] = [];
    for (let n = 0; n < 6; n++) {
      recorded.push((await record("receipts", { quantity: 1 })).id);
      await record("receipts", { quantity: 1 }, { id: other });
    }
    const [a, b, c, d, e, f] = recorded;

    const first = await list({ limit: 2 }).expect(200);
    assert.deepEqual(idsOf(first.body), [f, e]);
    // Recorded while the client is reading pages.
    await record("write-offs", { quantity: 1 });
    const second = await list({
      limit: 2,
      cursor: first.body.nextCursor,
    }).expect(200);
    assert.deepEqual(idsOf(second.body), [d, c]);
    const third = await list({
      limit: 2,
      cursor: second.body.nextCursor,
    }).expect(200);
    // The last page is exactly full.
    assert.deepEqual(idsOf(third.body), [b, a]);
    assert.equal(third.body.nextCursor, null);
  });

  it("returns 50 Movements by default and up to 200 on request", async () => {
    const { id } = await record("receipts", { quantity: 1 });
    const row = db.select().from(movements).get();
    assert.ok(row);
    const ids = Array.from({ length: 200 }, (_, n) => id + 1 + n);
    db.insert(movements)
      .values(ids.map((id) => ({ ...row, id })))
      .run();
    for (const [query, count] of [
      [{}, 50],
      [{ limit: 1 }, 1],
      [{ limit: 200 }, 200],
    ] as const) {
      const { body } = await list(query).expect(200);
      assert.deepEqual(idsOf(body), ids.toReversed().slice(0, count));
      assert.equal(typeof body.nextCursor, "string");
    }
  });

  const cursorOf = (text: string) => Buffer.from(text).toString("base64url");
  const invalidQueries = {
    "a limit of 0": { limit: "0" },
    "a limit of 201": { limit: "201" },
    "a limit that is not a number": { limit: "abc" },
    "an empty cursor": { cursor: "" },
    "a cursor with other characters": { cursor: "MQ!" },
    "a cursor that is not a number": { cursor: cursorOf("CAB-01") },
    "a cursor of 0": { cursor: cursorOf("0") },
    "a cursor with a leading zero": { cursor: cursorOf("01") },
    "a cursor too large for an id": { cursor: cursorOf("9".repeat(17)) },
    "a cursor too large for a number": { cursor: cursorOf("9".repeat(400)) },
  };
  for (const [name, query] of Object.entries(invalidQueries)) {
    it(`rejects ${name}`, async () => {
      const res = await list(query);
      assertError(res, 400, "invalid_request");
      const [parameter = ""] = Object.keys(query);
      assert.match(res.body.error.message, new RegExp(`^${parameter} must`));
    });
  }
});
