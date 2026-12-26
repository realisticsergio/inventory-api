import assert from "node:assert/strict";
import { before, beforeEach, describe, it } from "node:test";
import { eq } from "drizzle-orm";
import type { Express } from "express";
import { pino } from "pino";
import { createApp } from "../src/app.ts";
import { type Db, migrateDatabase, openDatabase } from "../src/db/client.ts";
import { items, movements } from "../src/db/schema.ts";
import { addWorker, startSession, withCookie } from "./helpers.ts";

describe("List of Items", () => {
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
    db.delete(movements).run();
    db.delete(items).run();
  });

  async function addItem(sku: string, minStock = 0): Promise<number> {
    const res = await admin
      .post("/items")
      .send({ name: "Copper cable", sku, unit: "m", minStock })
      .expect(201);
    return res.body.id;
  }

  const record = (id: number, type: string, quantity: number) =>
    storekeeper.post(`/items/${id}/${type}`).send({ quantity }).expect(201);

  const skusOf = (body: { items: { sku: string }[] }) =>
    body.items.map((item) => item.sku);

  /** Reads every page and returns the SKUs in each. */
  async function readPages(limit: number): Promise<string[][]> {
    const pages: string[][] = [];
    let cursor: string | null = null;
    do {
      const query: object = cursor === null ? { limit } : { limit, cursor };
      const { body } = await storekeeper.get("/items").query(query).expect(200);
      pages.push(skusOf(body));
      cursor = body.nextCursor;
      assert.ok(pages.length < 10, "expected the pages to end");
    } while (cursor !== null);
    return pages;
  }

  it("shows every Worker all Items as when viewed alone", async () => {
    const inStock = await addItem("A", 12);
    await record(inStock, "receipts", 10);
    await record(inStock, "receipts", 5.5);
    await record(inStock, "write-offs", 3.5);
    const writtenOff = await addItem("B", 1);
    await record(writtenOff, "receipts", 2);
    await record(writtenOff, "write-offs", 2);
    const withoutMovements = await addItem("C");

    for (const worker of [admin, storekeeper]) {
      const { body } = await worker.get("/items").expect(200);
      const summary = body.items.map(
        (item: { id: number; stock: number; needsReorder: boolean }) => [
          item.id,
          item.stock,
          item.needsReorder,
        ],
      );
      assert.deepEqual(summary, [
        [inStock, 12, false],
        [writtenOff, 0, true],
        [withoutMovements, 0, false],
      ]);
      for (const item of body.items) {
        const viewed = await worker.get(`/items/${item.id}`).expect(200);
        assert.deepEqual(item, viewed.body);
      }
    }
  });

  it("returns an empty list if there are no Items", async () => {
    const { body } = await storekeeper.get("/items").expect(200);
    assert.deepEqual(body, { items: [], nextCursor: null });
  });

  it("sorts by the code points of the stored SKU", async () => {
    // The last two would change places if sorted by UTF-16 code units.
    const sorted = ["10", "9", "A B", "AB", "B", "Є", "А", "Я", "Ґ"];
    sorted.push("\uff21", "\u{1f529}");
    for (const sku of sorted.toReversed()) {
      await addItem(sku.toLowerCase());
    }
    const { body } = await storekeeper.get("/items").expect(200);
    assert.deepEqual(skusOf(body), sorted);
  });

  it("divides the list into pages without gaps or repeats", async () => {
    for (const sku of ["Я 1", "B", "\u{1f529}", "А", "C+/?&"]) {
      await record(await addItem(sku), "receipts", 1);
    }
    assert.deepEqual(await readPages(2), [
      ["B", "C+/?&"],
      ["А", "Я 1"],
      ["\u{1f529}"],
    ]);
  });

  it("ends with a page that is exactly full", async () => {
    for (const sku of ["A", "B", "C", "D"]) {
      await addItem(sku);
    }
    assert.deepEqual(await readPages(2), [
      ["A", "B"],
      ["C", "D"],
    ]);
  });

  it("continues after an Item that has since been deleted", async () => {
    for (const sku of ["A", "B", "C"]) {
      await addItem(sku);
    }
    const first = await storekeeper.get("/items?limit=2").expect(200);
    db.delete(items).where(eq(items.sku, "B")).run();
    const { nextCursor: cursor } = first.body;
    const second = await storekeeper.get("/items").query({ cursor });
    assert.deepEqual(skusOf(second.body), ["C"]);
  });

  it("returns 50 Items by default and up to 200 on request", async () => {
    const row = { name: "Copper cable", unit: "m" } as const;
    const skus = Array.from({ length: 201 }, (_, n) => String(1000 + n));
    db.insert(items)
      .values(skus.map((sku) => ({ ...row, sku })))
      .run();
    for (const [query, count] of [
      ["", 50],
      ["?limit=1", 1],
      ["?limit=200", 200],
    ] as const) {
      const { body } = await storekeeper.get(`/items${query}`).expect(200);
      assert.deepEqual(skusOf(body), skus.slice(0, count));
      assert.equal(typeof body.nextCursor, "string");
    }
  });

  const invalidQueries = {
    "an empty limit": "limit=",
    "a limit of 0": "limit=0",
    "a limit of 201": "limit=201",
    "a limit too large for a number": `limit=${"9".repeat(400)}`,
    "a negative limit": "limit=-1",
    "a fractional limit": "limit=1.5",
    "a limit that is not a number": "limit=abc",
    "a limit in another notation": "limit=1e2",
    "a repeated limit": "limit=1&limit=2",
    // Cursors are base64url: "QQ" stands for the SKU "A".
    "an empty cursor": "cursor=",
    "a cursor with other characters": "cursor=QQ!",
    "a cursor that is not valid Unicode": "cursor=_w",
    "a cursor that cannot be a SKU": "cursor=AAAA",
    "a repeated cursor": "cursor=QQ&cursor=Qg",
  };
  for (const [name, query] of Object.entries(invalidQueries)) {
    it(`rejects ${name}`, async () => {
      const res = await storekeeper.get(`/items?${query}`);
      assert.equal(res.status, 400);
      assert.equal(res.body.error.code, "invalid_request");
      const [parameter = ""] = query.split("=");
      assert.match(res.body.error.message, new RegExp(`^${parameter} must`));
    });
  }

  it("requires a Session", async () => {
    const res = await withCookie(app, "").get("/items");
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, "unauthenticated");
  });
});
