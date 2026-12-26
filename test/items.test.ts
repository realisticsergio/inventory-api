import assert from "node:assert/strict";
import { before, beforeEach, describe, it } from "node:test";
import type { Express } from "express";
import { pino } from "pino";
import type { Response } from "supertest";
import { createApp } from "../src/app.ts";
import { type Db, migrateDatabase, openDatabase } from "../src/db/client.ts";
import { items } from "../src/db/schema.ts";
import { addWorker, startSession, withCookie } from "./helpers.ts";

const CABLE = { name: "Copper cable", sku: "CAB-01", unit: "m" };

describe("Items", () => {
  let db: Db;
  let app: Express;
  let admin: ReturnType<typeof withCookie>;
  let storekeeper: ReturnType<typeof withCookie>;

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

  beforeEach(() => {
    db.delete(items).run();
  });

  const create = (fields: object = {}) =>
    admin.post("/items").send({ ...CABLE, ...fields });

  const createRaw = (body: string) =>
    admin.post("/items").set("Content-Type", "application/json").send(body);

  function assertError(res: Response, status: number, code: string) {
    assert.equal(res.status, status);
    assert.equal(res.body.error.code, code);
    assert.equal(typeof res.body.error.message, "string");
  }

  it("lets an Admin create an Item that every Worker can view", async () => {
    const created = await create({ minStock: 20 });
    assert.equal(created.status, 201);
    const { id, ...fields } = created.body;
    assert.ok(Number.isInteger(id));
    assert.deepEqual(fields, {
      name: "Copper cable",
      sku: "CAB-01",
      unit: "m",
      minStock: 20,
      stock: 0,
      needsReorder: true,
    });

    for (const worker of [admin, storekeeper]) {
      const viewed = await worker.get(`/items/${id}`);
      assert.equal(viewed.status, 200);
      assert.deepEqual(viewed.body, created.body);
    }
  });

  it("forbids creating to a Storekeeper before reading the body", async () => {
    const send = () => storekeeper.post("/items");
    assertError(await send().send(CABLE), 403, "forbidden");
    const malformed = await send()
      .set("Content-Type", "application/json")
      .send('{"broken":');
    assertError(malformed, 403, "forbidden");
  });

  it("applies the defaults of an Item without Minimum Stock", async () => {
    const res = await create().expect(201);
    assert.equal(res.body.minStock, 0);
    assert.equal(res.body.needsReorder, false);
  });

  it("trims the name and lets it repeat", async () => {
    for (const sku of ["A", "B"]) {
      const res = await create({ sku, name: "  Copper  cable\n" }).expect(201);
      assert.equal(res.body.name, "Copper  cable");
    }
  });

  const validFields = {
    "a name of 1 character": { name: "x" },
    "a name of 200 characters": { name: "x".repeat(200) },
    "a name of 200 characters after trimming": {
      name: ` ${"x".repeat(200)} `,
    },
    "a name of 200 characters outside the basic plane": {
      name: "\u{1f529}".repeat(200),
    },
    "a SKU of 1 character": { sku: "X" },
    "a SKU of 64 characters": { sku: "X".repeat(64) },
    "a SKU of 64 characters after composition": {
      sku: "\u0438\u0306".repeat(64),
    },
    pieces: { unit: "pcs", minStock: 3 },
    kilograms: { unit: "kg", minStock: 0.5 },
    litres: { unit: "l", minStock: 0.25 },
    metres: { unit: "m", minStock: 0.125 },
  };
  for (const [name, fields] of Object.entries(validFields)) {
    it(`accepts ${name}`, async () => {
      await create(fields).expect(201);
    });
  }

  const normalizedSkus = [
    ["  cab 01\t", "CAB 01"],
    ["кабель-йї", "КАБЕЛЬ-ЙЇ"],
    ["\u0438\u0306", "\u0419"], // A decomposed "й".
    ["stra\u00dfe", "STRASSE"],
  ];
  for (const [sku, stored] of normalizedSkus) {
    it(`stores the SKU ${JSON.stringify(sku)} as ${stored}`, async () => {
      const res = await create({ sku }).expect(201);
      assert.equal(res.body.sku, stored);
    });
  }

  const sameSkus = [
    ["CAB-01", " cab-01 "],
    ["КАБЕЛЬ", "кабель"],
    ["\u0439", "\u0438\u0306"],
  ];
  for (const [first, second] of sameSkus) {
    it(`takes the SKUs ${first} and ${second} for the same one`, async () => {
      const { body } = await create({ sku: first }).expect(201);
      const res = await create({ sku: second, name: "Other" });
      assertError(res, 409, "sku_taken");
      const kept = await admin.get(`/items/${body.id}`).expect(200);
      assert.equal(kept.body.name, "Copper cable");
    });
  }

  it("tells look-alike Cyrillic and Latin SKUs apart", async () => {
    await create({ sku: "\u0410" }).expect(201);
    await create({ sku: "A" }).expect(201);
  });

  // Each survives multiplying by 1000 only if the result is rounded.
  for (const minStock of [0.001, 1.005, 0.29, 999_999.999, 1_000_000]) {
    it(`keeps the Minimum Stock ${minStock} exactly`, async () => {
      const { body } = await create({ minStock }).expect(201);
      assert.equal(body.minStock, minStock);
      const viewed = await admin.get(`/items/${body.id}`).expect(200);
      assert.equal(viewed.body.minStock, minStock);
    });
  }

  // Not visible through the API until quantities are summed.
  it("stores Minimum Stock as whole thousandths", async () => {
    await create({ minStock: 1.005 }).expect(201);
    assert.equal(db.select().from(items).get()?.minStockThousandths, 1005);
  });

  const invalidFields = {
    "a missing name": { name: undefined },
    "a name that is not text": { name: 1 },
    "a blank name": { name: "  " },
    "a name of 201 characters": { name: "x".repeat(201) },
    "a missing SKU": { sku: undefined },
    "a SKU that is not text": { sku: null },
    "a blank SKU": { sku: " \t" },
    "a SKU of 65 characters": { sku: "X".repeat(65) },
    "a SKU of 66 characters after uppercasing": { sku: "\u00df".repeat(33) },
    "a SKU with a tab": { sku: "CAB\t01" },
    "a SKU with a line break": { sku: "CAB\n01" },
    "a SKU with a C1 control character": { sku: "CAB\u008501" },
    "a name that is not valid Unicode": { name: "Cable \ud800" },
    "a SKU that is not valid Unicode": { sku: "CAB\ud800" },
    "a missing Unit": { unit: undefined },
    "an unknown Unit": { unit: "box" },
    "a Unit in capitals": { unit: "KG" },
    "a negative Minimum Stock": { minStock: -1 },
    "a Minimum Stock over the limit": { minStock: 1_000_000.001 },
    "a Minimum Stock with 4 decimal places": { minStock: 1.0005 },
    "a tiny Minimum Stock": { minStock: 1e-10 },
    "a Minimum Stock that is null": { minStock: null },
    "a Minimum Stock that is text": { minStock: "5" },
    "a fractional Minimum Stock of pieces": { unit: "pcs", minStock: 1.5 },
    "an unknown field": { stock: 5 },
  };
  for (const [name, fields] of Object.entries(invalidFields)) {
    it(`rejects ${name} and creates nothing`, async () => {
      assertError(await create(fields), 400, "invalid_request");
      assert.equal(await db.$count(items), 0);
    });
  }

  for (const body of ['{"name":', "", "null", "[]", "{}"]) {
    it(`rejects the body ${JSON.stringify(body)}`, async () => {
      assertError(await createRaw(body), 400, "invalid_request");
    });
  }

  it("names every problem in the message", async () => {
    const { body } = await create({ name: "", unit: "box" }).expect(400);
    assert.match(body.error.message, /name/i);
    assert.match(body.error.message, /unit/i);
  });

  it("returns 404 for an id that matches no Item", async () => {
    const { body } = await create().expect(201);
    const ids = [
      String(body.id + 1),
      "0",
      "-1",
      "abc",
      "99999999999999999999",
      `${body.id}.0`,
      `${body.id}e0`,
      `0x${body.id.toString(16)}`,
      `0${body.id}`,
      `%20${body.id}`,
      "%ZZ",
    ];
    for (const id of ids) {
      assertError(await admin.get(`/items/${id}`), 404, "not_found");
    }
  });

  it("does not reuse the id of a deleted Item", async () => {
    const deleted = await create().expect(201);
    db.delete(items).run();
    const res = await create().expect(201);
    assert.ok(res.body.id > deleted.body.id);
  });

  it("requires a Session", async () => {
    const anyone = withCookie(app, "");
    assertError(await anyone.post("/items"), 401, "unauthenticated");
    assertError(await anyone.get("/items/1"), 401, "unauthenticated");
  });
});
