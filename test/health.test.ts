import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { pino } from "pino";
import request from "supertest";
import { createApp } from "../src/app.ts";
import { type Db, migrateDatabase, openDatabase } from "../src/db/client.ts";

describe("GET /health", () => {
  let db: Db;

  beforeEach(() => {
    db = openDatabase(":memory:");
    migrateDatabase(db);
  });

  const getHealth = () =>
    request(createApp({ db, logger: pino({ enabled: false }) })).get("/health");

  it("returns 200 when the database answers", async () => {
    const res = await getHealth();
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { status: "ok" });
  });

  it("returns 503 without error details when the database fails", async () => {
    db.$client.close();
    const res = await getHealth();
    assert.equal(res.status, 503);
    assert.deepEqual(res.body, { status: "error" });
  });
});
