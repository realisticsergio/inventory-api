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
import { items, movements } from "../src/db/schema.ts";
import { changeItem, createItem, deleteItem } from "../src/items.ts";
import { recordMovement } from "../src/movements.ts";
import { addWorker, startSession, withCookie } from "./helpers.ts";

const CABLE = { name: "Copper cable", sku: "CAB-01", unit: "m", minStock: 2.5 };

describe("Changing and deleting Items", () => {
  let db: Db;
  let app: Express;
  let admin: ReturnType<typeof withCookie>;
  let storekeeper: ReturnType<typeof withCookie>;
  let itemId: number;

  // Logging in is slow on purpose, so the tests share the Sessions.
  before(async () => {
    db = openDatabase(":memory:");
    migrateDatabase(db);
    app = createApp({ db, logger: pino({ enabled: false }) });
    await addWorker(db, "olena", "admin");
    await addWorker(db, "taras", "storekeeper");
    admin = withCookie(app, await startSession(app, "olena"));
    storekeeper = withCookie(app, await startSession(app, "taras"));
  });

  beforeEach(async () => {
    db.delete(movements).run();
    db.delete(items).run();
    itemId = await addItem();
  });

  async function addItem(fields: object = {}): Promise<number> {
    const res = await admin.post("/items").send({ ...CABLE, ...fields });
    assert.equal(res.status, 201);
    return res.body.id;
  }

  const change = (body: object, id: number | string = itemId) =>
    admin.patch(`/items/${id}`).send(body);

  const view = async (id = itemId) =>
    (await admin.get(`/items/${id}`).expect(200)).body;

  /** Leaves the Item with Movements but without Stock. */
  async function receiveAndWriteOff() {
    for (const path of ["receipts", "write-offs"]) {
      await storekeeper
        .post(`/items/${itemId}/${path}`)
        .send({ quantity: 4 })
        .expect(201);
    }
  }

  function assertError(res: Response, status: number, code: string) {
    assert.equal(res.status, status);
    assert.equal(res.body.error.code, code);
    assert.equal(typeof res.body.error.message, "string");
  }

  describe("PATCH /items/:id", () => {
    const changes = {
      name: { sent: "  Steel cable ", stored: "Steel cable" },
      sku: { sent: " кабель-й ", stored: "КАБЕЛЬ-Й" },
      unit: { sent: "kg", stored: "kg" },
      minStock: { sent: 1.005, stored: 1.005 },
    };
    for (const [field, { sent, stored }] of Object.entries(changes)) {
      it(`changes only the ${field}`, async () => {
        const original = await view();
        const res = await change({ [field]: sent });
        assert.equal(res.status, 200);
        assert.deepEqual(res.body, {
          ...original,
          [field]: stored,
          needsReorder: true,
        });
        assert.deepEqual(await view(), res.body);
      });
    }

    it("changes only the Item with this id", async () => {
      const other = await addItem({ sku: "CAB-02" });
      const original = await view(other);
      await change({ name: "Steel cable" }).expect(200);
      assert.deepEqual(await view(other), original);
    });

    it("changes all fields but the Unit after the first Movement", async () => {
      await storekeeper
        .post(`/items/${itemId}/receipts`)
        .send({ quantity: 4 })
        .expect(201);
      const res = await change({
        name: "Steel cable",
        sku: "CAB-09",
        minStock: 4.5,
      });
      assert.equal(res.status, 200);
      assert.deepEqual(res.body, {
        id: itemId,
        name: "Steel cable",
        sku: "CAB-09",
        unit: "m",
        minStock: 4.5,
        stock: 4,
        needsReorder: true,
      });
    });

    it("refuses a new Unit after the first Movement, even without Stock", async () => {
      await receiveAndWriteOff();
      const original = await view();
      const res = await change({ name: "Steel cable", unit: "kg" });
      assertError(res, 409, "item_has_movements");
      assert.deepEqual(await view(), original);
    });

    it("accepts the current Unit after the first Movement", async () => {
      await receiveAndWriteOff();
      const res = await change({ name: "Steel cable", unit: "m" }).expect(200);
      assert.equal(res.body.name, "Steel cable");
    });

    it("refuses the SKU of another Item in any letter case", async () => {
      await addItem({ sku: "CAB-02" });
      const original = await view();
      const res = await change({ name: "Steel cable", sku: "cab-02" });
      assertError(res, 409, "sku_taken");
      assert.deepEqual(await view(), original);
    });

    it("accepts the Item's own SKU in any letter case", async () => {
      const res = await change({ sku: "cab-01" }).expect(200);
      assert.equal(res.body.sku, "CAB-01");
    });

    it("refuses pieces while Minimum Stock is fractional", async () => {
      const original = await view();
      const res = await change({ name: "Bolt", unit: "pcs" });
      assertError(res, 400, "invalid_request");
      assert.deepEqual(await view(), original);
    });

    it("changes to pieces together with a whole Minimum Stock", async () => {
      const res = await change({ unit: "pcs", minStock: 3 }).expect(200);
      assert.equal(res.body.unit, "pcs");
      assert.equal(res.body.minStock, 3);
    });

    it("refuses a fractional Minimum Stock of pieces", async () => {
      itemId = await addItem({ sku: "BOLT", unit: "pcs", minStock: 3 });
      assertError(await change({ minStock: 1.5 }), 400, "invalid_request");
      assert.equal((await view()).minStock, 3);
    });

    const invalidFields = {
      "a blank name": { name: " " },
      "a name that is null": { name: null },
      "a SKU with a tab": { sku: "CAB\t01" },
      "an unknown Unit": { unit: "box" },
      "a Minimum Stock with 4 decimal places": { minStock: 1.0005 },
      "a Minimum Stock that is null": { minStock: null },
      "an unknown field": { stock: 5 },
    };
    for (const [name, fields] of Object.entries(invalidFields)) {
      it(`rejects ${name} and changes nothing`, async () => {
        const original = await view();
        const res = await change({
          name: "Steel cable",
          sku: "CAB-09",
          ...fields,
        });
        assertError(res, 400, "invalid_request");
        assert.deepEqual(await view(), original);
      });
    }

    for (const body of ['{"name":', "", "null", "[]", "{}"]) {
      it(`rejects the body ${JSON.stringify(body)}`, async () => {
        const res = await admin
          .patch(`/items/${itemId}`)
          .set("Content-Type", "application/json")
          .send(body);
        assertError(res, 400, "invalid_request");
      });
    }

    it("returns 404 for an id that matches no Item", async () => {
      for (const id of [itemId + 1, 0, "abc", `0${itemId}`]) {
        assertError(await change({ name: "x" }, id), 404, "not_found");
      }
    });

    it("forbids a Storekeeper before reading the body", async () => {
      const original = await view();
      const send = () => storekeeper.patch(`/items/${itemId}`);
      assertError(await send().send({ name: "x" }), 403, "forbidden");
      const malformed = await send()
        .set("Content-Type", "application/json")
        .send('{"broken":');
      assertError(malformed, 403, "forbidden");
      assert.deepEqual(await view(), original);
    });

    it("requires a Session", async () => {
      const res = await withCookie(app, "")
        .patch(`/items/${itemId}`)
        .send({ name: "x" });
      assertError(res, 401, "unauthenticated");
    });
  });

  describe("DELETE /items/:id", () => {
    const remove = (id: number | string = itemId) =>
      admin.delete(`/items/${id}`);

    it("deletes only the Item with this id", async () => {
      const other = await addItem({ sku: "CAB-02" });
      const res = await remove();
      assert.equal(res.status, 204);
      assert.equal(res.text, "");
      assertError(await admin.get(`/items/${itemId}`), 404, "not_found");
      assertError(await remove(), 404, "not_found");
      assert.equal((await view(other)).sku, "CAB-02");
    });

    it("frees the SKU but not the id", async () => {
      await remove().expect(204);
      assert.ok((await addItem()) > itemId);
    });

    it("refuses an Item with Movements, even without Stock", async () => {
      await receiveAndWriteOff();
      const original = await view();
      assertError(await remove(), 409, "item_has_movements");
      assert.deepEqual(await view(), original);
    });

    it("returns 404 for an id that matches no Item", async () => {
      for (const id of [itemId + 1, 0, "abc", `0${itemId}`]) {
        assertError(await remove(id), 404, "not_found");
      }
      await view();
    });

    it("forbids a Storekeeper", async () => {
      const res = await storekeeper.delete(`/items/${itemId}`);
      assertError(res, 403, "forbidden");
      await view();
    });

    it("requires a Session", async () => {
      const res = await withCookie(app, "").delete(`/items/${itemId}`);
      assertError(res, 401, "unauthenticated");
    });
  });
});

it("changing the Unit and deleting take the write lock before reading", async (t) => {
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
  const item = createItem(db, { ...CABLE, unit: "m" });
  assert.ok(item);
  // With a Movement both are refused before they write, so without the lock
  // they would only read and return the reason instead of failing.
  recordMovement(db, {
    type: "receipt",
    itemId: item.id,
    worker,
    quantity: 1,
    comment: null,
    now: Date.now,
  });
  const attempts = [
    () => changeItem(db, item.id, { unit: "kg" }),
    () => deleteItem(db, item.id),
  ];

  // Fail at once instead of waiting for the other connection.
  db.$client.pragma("busy_timeout = 0");
  other.$client.exec("BEGIN IMMEDIATE");
  for (const attempt of attempts) {
    assert.throws(attempt, /database is locked/);
  }
  other.$client.exec("ROLLBACK");
  for (const attempt of attempts) {
    assert.equal(attempt(), "item_has_movements");
  }
});
