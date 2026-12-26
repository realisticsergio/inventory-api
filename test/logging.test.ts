import assert from "node:assert/strict";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import { beforeEach, describe, it } from "node:test";
import express from "express";
import { type LoggerOptions, pino } from "pino";
import request from "supertest";
import { createApp } from "../src/app.ts";
import { type Db, migrateDatabase, openDatabase } from "../src/db/client.ts";
import { createWorker } from "../src/workers.ts";

/** A logger whose output can be read back, one line at a time. */
function captureLogs(options: LoggerOptions = {}) {
  const stream = new PassThrough();
  const logger = pino(options, stream);
  const lines = createInterface({ input: stream })[Symbol.asyncIterator]();
  const nextLine = async () => {
    const { value } = await lines.next();
    assert.ok(value, "expected another log line");
    return value;
  };
  return { logger, nextLine };
}

describe("logging", () => {
  let db: Db;

  beforeEach(() => {
    db = openDatabase(":memory:");
    migrateDatabase(db);
  });

  it("returns 500 without internal details and logs the cause", async () => {
    // The health check handles its own errors, so make its error logging throw
    // to get an unexpected failure out of a real endpoint.
    const { logger, nextLine } = captureLogs({
      hooks: {
        logMethod(args, method) {
          if (args.at(1) === "health check failed") {
            throw new Error("internal detail");
          }
          method.apply(this, args);
        },
      },
    });
    db.$client.close();

    const res = await request(createApp({ db, logger })).get("/health");

    assert.equal(res.status, 500);
    assert.deepEqual(res.body, {
      error: { code: "internal_error", message: "Something went wrong." },
    });
    const logged = JSON.parse(await nextLine());
    assert.equal(logged.msg, "unexpected failure");
    assert.equal(logged.err.message, "internal detail");
  });

  it("logs neither the password nor the token at login", async () => {
    const password = "correct horse battery";
    await createWorker(db, { username: "olena", role: "admin", password });
    const { logger, nextLine } = captureLogs();
    const app = createApp({ db, logger });

    const login = await request(app)
      .post("/auth/login")
      .send({ username: "olena", password })
      .expect(200);
    const [cookie = ""] = login.get("Set-Cookie")?.[0]?.split(";") ?? [];
    const token = cookie.replace("session=", "");
    assert.ok(token);
    await request(app).get("/auth/me").set("Cookie", cookie).expect(200);
    // Broken JSON: the parser's error carries the raw body.
    await request(app)
      .post("/auth/login")
      .set("Content-Type", "application/json")
      .send(`{"username":"olena","password":"${password}"`)
      .expect(400);

    for (const url of ["/auth/login", "/auth/me", "/auth/login"]) {
      const line = await nextLine();
      assert.equal(JSON.parse(line).req.url, url);
      assert.ok(!line.includes(password));
      assert.ok(!line.includes(token));
    }
  });

  it("redacts the cookie and set-cookie headers", async () => {
    const { logger, nextLine } = captureLogs();
    // Set a cookie with a known value in front of the real app.
    const app = express();
    app.use((_req, res, next) => {
      res.setHeader("Set-Cookie", "session=response-secret; HttpOnly");
      next();
    });
    app.use(createApp({ db, logger }));

    await request(app).get("/health").set("Cookie", "session=request-secret");

    const line = await nextLine();
    const logged = JSON.parse(line);
    assert.equal(logged.req.headers.cookie, "[Redacted]");
    assert.equal(logged.res.headers["set-cookie"], "[Redacted]");
    assert.doesNotMatch(line, /secret/);
  });
});
