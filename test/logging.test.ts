import assert from "node:assert/strict";
import { createInterface } from "node:readline";
import { PassThrough } from "node:stream";
import { beforeEach, describe, it } from "node:test";
import express from "express";
import { type LoggerOptions, pino } from "pino";
import request from "supertest";
import { createApp } from "../src/app.ts";
import { type Db, migrateDatabase, openDatabase } from "../src/db/client.ts";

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

  it("redacts the cookie and set-cookie headers", async () => {
    const { logger, nextLine } = captureLogs();
    // No endpoint sets a cookie yet, so set one in front of the real app.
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
