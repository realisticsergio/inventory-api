import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import express, { type RequestHandler } from "express";
import { pino } from "pino";
import request from "supertest";
import { createApp } from "../src/app.ts";
import { type Db, migrateDatabase, openDatabase } from "../src/db/client.ts";
import { requireSession } from "../src/middleware/authentication.ts";
import { requireAdmin } from "../src/middleware/authorization.ts";
import { changeRole, createWorker } from "../src/workers.ts";

const PASSWORD = "correct horse battery";

describe("Roles", () => {
  let db: Db;
  let app: express.Express;

  beforeEach(async () => {
    db = openDatabase(":memory:");
    migrateDatabase(db);
    await createWorker(db, {
      username: "olena",
      role: "admin",
      password: PASSWORD,
    });
    await createWorker(db, {
      username: "taras",
      role: "storekeeper",
      password: PASSWORD,
    });

    // The real app ends with a 404 handler, so the test routes go before it.
    const ok: RequestHandler = (_req, res) => {
      res.json({ ok: true });
    };
    const session = requireSession(db, Date.now);
    app = express();
    app.get("/admins-only", session, requireAdmin, ok);
    app.get("/every-worker", session, ok);
    app.use(createApp({ db, logger: pino({ enabled: false }) }));
  });

  /** Logs in and returns the `Cookie` header a browser would send back. */
  const logIn = async (username: string) => {
    const res = await request(app)
      .post("/auth/login")
      .send({ username, password: PASSWORD })
      .expect(200);
    const header = res.get("Set-Cookie")?.[0];
    assert.ok(header, "expected a Set-Cookie header");
    const [cookie = ""] = header.split(";");
    return cookie;
  };

  const get = (path: string, cookie: string) =>
    request(app).get(path).set("Cookie", cookie);

  it("lets an Admin through to a restricted endpoint", async () => {
    const res = await get("/admins-only", await logIn("olena"));
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { ok: true });
  });

  it("forbids a restricted endpoint to a Storekeeper", async () => {
    const res = await get("/admins-only", await logIn("taras"));
    assert.equal(res.status, 403);
    assert.deepEqual(res.body, {
      error: { code: "forbidden", message: "Only an Admin may do this." },
    });
  });

  it("asks for a Session before looking at the Role", async () => {
    const res = await request(app).get("/admins-only");
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, "unauthenticated");
  });

  it("leaves an endpoint without the guard open to every Worker", async () => {
    for (const username of ["olena", "taras"]) {
      const res = await get("/every-worker", await logIn(username));
      assert.equal(res.status, 200);
    }
  });

  it("applies a Role change to the next request of the same Session", async () => {
    const cookie = await logIn("taras");
    await get("/admins-only", cookie).expect(403);

    changeRole(db, { username: "taras", role: "admin" });
    await get("/admins-only", cookie).expect(200);

    changeRole(db, { username: "taras", role: "storekeeper" });
    await get("/admins-only", cookie).expect(403);
  });
});
