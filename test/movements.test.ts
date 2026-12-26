import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { before, beforeEach, describe, it } from "node:test";
import type { Express } from "express";
import { pino } from "pino";
import type { Response } from "supertest";
import { createApp } from "../src/app.ts";
import { type Db, migrateDatabase, openDatabase } from "../src/db/client.ts";
import { items, MOVEMENT_TYPES, movements } from "../src/db/schema.ts";
import { createItem } from "../src/items.ts";
import { recordMovement } from "../src/movements.ts";
import { addWorker, startSession, withCookie } from "./helpers.ts";

const START = Date.parse("2026-12-26T10:15:00.000Z");
const CABLE = {
  name: "Copper cable",
  sku: "CAB-01",
  unit: "m",
  minStock: 0,
} as const;

describe("Movements", () => {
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
    itemId = addItem();
  });

  function addItem(fields: Partial<Parameters<typeof createItem>[1]> = {}) {
    const item = createItem(db, { ...CABLE, ...fields });
    assert.ok(item);
    return item.id;
  }

  const receive = (body: object, id: number | string = itemId) =>
    storekeeper.post(`/items/${id}/receipts`).send(body);

  const writeOff = (body: object, id: number | string = itemId) =>
    storekeeper.post(`/items/${id}/write-offs`).send(body);

  const view = async (id = itemId) =>
    (await storekeeper.get(`/items/${id}`).expect(200)).body;

  function assertError(res: Response, status: number, code: string) {
    assert.equal(res.status, status);
    assert.equal(res.body.error.code, code);
    assert.equal(typeof res.body.error.message, "string");
  }

  it("records who made a Receipt and when, for every Role", async () => {
    const workers = [
      { client: admin, username: "olena" },
      { client: storekeeper, username: "taras" },
    ];
    for (const { client, username } of workers) {
      time += 60_000;
      const res = await client
        .post(`/items/${itemId}/receipts`)
        .send({ quantity: 12.5, comment: "Invoice 118" });
      assert.equal(res.status, 201);
      const { id, ...fields } = res.body;
      assert.ok(Number.isInteger(id));
      assert.deepEqual(fields, {
        type: "receipt",
        quantity: 12.5,
        comment: "Invoice 118",
        recordedAt: new Date(time).toISOString(),
        recordedBy: username,
      });
    }
    assert.equal((await view()).stock, 25);
  });

  it("records who made a Write-off and when, for every Role", async () => {
    await receive({ quantity: 30 }).expect(201);
    const workers = [
      { client: admin, username: "olena" },
      { client: storekeeper, username: "taras" },
    ];
    for (const { client, username } of workers) {
      time += 60_000;
      const res = await client
        .post(`/items/${itemId}/write-offs`)
        .send({ quantity: 12.5, comment: "Order 42" });
      assert.equal(res.status, 201);
      const { id, ...fields } = res.body;
      assert.ok(Number.isInteger(id));
      assert.deepEqual(fields, {
        type: "write_off",
        quantity: 12.5,
        comment: "Order 42",
        recordedAt: new Date(time).toISOString(),
        recordedBy: username,
      });
    }
    assert.equal((await view()).stock, 5);
  });

  it("sums the Receipts of each Item exactly", async () => {
    const other = addItem({ sku: "CAB-02" });
    await receive({ quantity: 0.1 }).expect(201);
    await receive({ quantity: 7 }, other).expect(201);
    await receive({ quantity: 0.2 }).expect(201);
    assert.equal((await view()).stock, 0.3);
    assert.equal((await view(other)).stock, 7);
  });

  it("refuses a Write-off larger than Stock and records nothing", async () => {
    // Stock of another Item does not count.
    await receive({ quantity: 100 }, addItem({ sku: "CAB-02" })).expect(201);
    const noStock = await writeOff({ quantity: 0.001 });
    assertError(noStock, 409, "insufficient_stock");
    assert.match(noStock.body.error.message, /\b0 m\b/);
    assert.equal((await view()).stock, 0);

    await receive({ quantity: 12.5 }).expect(201);
    const tooLarge = await writeOff({ quantity: 12.501 });
    assertError(tooLarge, 409, "insufficient_stock");
    assert.match(tooLarge.body.error.message, /\b12\.5 m\b/);
    assert.equal((await view()).stock, 12.5);
  });

  it("writes off exactly all Stock", async () => {
    await receive({ quantity: 0.1 }).expect(201);
    await receive({ quantity: 0.2 }).expect(201);
    await writeOff({ quantity: 0.3 }).expect(201);
    assert.equal((await view()).stock, 0);
  });

  it("limits one Receipt, not Stock", async () => {
    await receive({ quantity: 1_000_000 }).expect(201);
    await receive({ quantity: 1_000_000 }).expect(201);
    assert.equal((await view()).stock, 2_000_000);
  });

  it("needs reordering only while Stock is below Minimum Stock", async () => {
    itemId = addItem({ sku: "CAB-02", minStock: 0.3 });
    const steps = [
      { quantity: 0.299, needsReorder: true },
      { quantity: 0.001, needsReorder: false },
      { quantity: 0.001, needsReorder: false },
    ];
    for (const { quantity, needsReorder } of steps) {
      await receive({ quantity }).expect(201);
      assert.equal((await view()).needsReorder, needsReorder);
    }
    await writeOff({ quantity: 0.001 }).expect(201);
    assert.equal((await view()).needsReorder, false);
    await writeOff({ quantity: 0.001 }).expect(201);
    assert.equal((await view()).needsReorder, true);
  });

  // 1.005 survives multiplying by 1000 only if the result is rounded.
  for (const quantity of [0.001, 1.005, 999_999.999, 1_000_000]) {
    it(`keeps the quantity ${quantity} exactly`, async () => {
      const res = await receive({ quantity }).expect(201);
      assert.equal(res.body.quantity, quantity);
      assert.equal((await view()).stock, quantity);
    });
  }

  for (const path of ["receipts", "write-offs"]) {
    describe(`POST /items/:id/${path}`, () => {
      const STOCK = 5;

      beforeEach(() => receive({ quantity: STOCK }).expect(201));

      const record = (body: object, id: number | string = itemId) =>
        storekeeper.post(`/items/${id}/${path}`).send(body);

      it("accepts only whole pieces", async () => {
        itemId = addItem({ sku: "BOLT", unit: "pcs" });
        // Larger than Stock too, but no Stock would make it valid.
        assertError(await record({ quantity: 1.5 }), 400, "invalid_request");
        assert.equal((await view()).stock, 0);
        await receive({ quantity: 2 }).expect(201);
        await record({ quantity: 2 }).expect(201);
      });

      const comments: [string, unknown, string | null][] = [
        ["a missing comment", undefined, null],
        ["a comment that is null", null, null],
        ["an empty comment", "", null],
        ["a blank comment", " \n", null],
        ["a comment with spaces around it", "  Two\nlines ", "Two\nlines"],
        [
          "a comment of 500 characters after trimming",
          ` ${"x".repeat(500)} `,
          "x".repeat(500),
        ],
        [
          "a comment of 500 characters outside the basic plane",
          "\u{1f529}".repeat(500),
          "\u{1f529}".repeat(500),
        ],
      ];
      for (const [name, comment, stored] of comments) {
        it(`accepts ${name}`, async () => {
          const res = await record({ quantity: 1, comment }).expect(201);
          assert.equal(res.body.comment, stored);
        });
      }

      const invalidFields = {
        "a missing quantity": { quantity: undefined },
        "a quantity that is null": { quantity: null },
        "a quantity that is text": { quantity: "5" },
        "a zero quantity": { quantity: 0 },
        "a negative quantity": { quantity: -1 },
        "a quantity over the limit": { quantity: 1_000_000.001 },
        "a quantity with 4 decimal places": { quantity: 1.0005 },
        "a tiny quantity": { quantity: 1e-10 },
        "a comment that is not text": { comment: 118 },
        "a comment of 501 characters": { comment: "x".repeat(501) },
        "a comment that is not valid Unicode": { comment: "Invoice \ud800" },
        "an unknown field": { recordedAt: "2020-01-01T00:00:00.000Z" },
      };
      for (const [name, fields] of Object.entries(invalidFields)) {
        it(`rejects ${name} and records nothing`, async () => {
          const res = await record({ quantity: 1, ...fields });
          assertError(res, 400, "invalid_request");
          assert.equal((await view()).stock, STOCK);
        });
      }

      it("names a problem once even if it breaks several rules", async () => {
        // Both over the limit and too precise.
        const { body } = await record({ quantity: 1_000_000.0001 }).expect(400);
        assert.equal(body.error.message.match(/quantity/g)?.length, 1);
      });

      for (const body of ['{"quantity":', "", "null", "[]", "{}"]) {
        it(`rejects the body ${JSON.stringify(body)}`, async () => {
          const res = await storekeeper
            .post(`/items/${itemId}/${path}`)
            .set("Content-Type", "application/json")
            .send(body);
          assertError(res, 400, "invalid_request");
        });
      }

      it("returns 404 for an id that matches no Item", async () => {
        for (const id of [itemId + 1, 0, "abc", `0${itemId}`]) {
          assertError(await record({ quantity: 1 }, id), 404, "not_found");
        }
        assert.equal((await view()).stock, STOCK);
      });

      it("requires a Session", async () => {
        const res = await withCookie(app, "")
          .post(`/items/${itemId}/${path}`)
          .send({ quantity: 1 });
        assertError(res, 401, "unauthenticated");
      });
    });
  }
});

it("recording a Movement takes the write lock before reading", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "inventory-api-"));
  const path = join(root, "test.db");
  const db = openDatabase(path);
  const other = openDatabase(path);
  t.after(() => {
    other.$client.close();
    db.$client.close();
    rmSync(root, { recursive: true, force: true });
  });
  migrateDatabase(db);
  const worker = await addWorker(db, "taras", "storekeeper");
  const item = createItem(db, CABLE);
  assert.ok(item);
  // Fail at once instead of waiting for the Movement to be recorded.
  other.$client.pragma("busy_timeout = 0");

  for (const type of MOVEMENT_TYPES) {
    let checked = false;
    recordMovement(db, {
      type,
      itemId: item.id,
      worker,
      quantity: 1,
      comment: null,
      // Runs after the checks and before the first write, when a transaction
      // that had only read would still let another one take the lock.
      now: () => {
        assert.throws(
          () => other.$client.exec("BEGIN IMMEDIATE"),
          /database is locked/,
        );
        checked = true;
        return START;
      },
    });
    assert.ok(checked);
  }
});
