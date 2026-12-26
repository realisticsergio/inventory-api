import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { pino } from "pino";
import request, { type Response } from "supertest";
import { createApp } from "../src/app.ts";
import { type Db, migrateDatabase, openDatabase } from "../src/db/client.ts";

describe("default protection", () => {
  let db: Db;

  beforeEach(() => {
    db = openDatabase(":memory:");
    migrateDatabase(db);
  });

  const buildApp = () => createApp({ db, logger: pino({ enabled: false }) });

  function assertUnauthenticated(res: Response) {
    assert.equal(res.status, 401);
    assert.deepEqual(res.body, {
      error: { code: "unauthenticated", message: "A Session is required." },
    });
  }

  it("rejects an unknown address", async () => {
    assertUnauthenticated(await request(buildApp()).get("/unknown"));
  });

  it("rejects other methods on the health address", async () => {
    assertUnauthenticated(await request(buildApp()).post("/health"));
    assertUnauthenticated(await request(buildApp()).options("/health"));
  });

  it("rejects other methods on the login address", async () => {
    assertUnauthenticated(await request(buildApp()).get("/auth/login"));
    assertUnauthenticated(await request(buildApp()).options("/auth/login"));
  });

  it("rejects a malformed body before parsing it", async () => {
    const res = await request(buildApp())
      .post("/unknown")
      .set("Content-Type", "application/json")
      .send('{"broken":');
    assertUnauthenticated(res);
  });

  it("protects a newly added endpoint without any extra step", async () => {
    const app = buildApp();
    app.get("/new", (_req, res) => {
      res.json({ secret: true });
    });
    assertUnauthenticated(await request(app).get("/new"));
  });
});
