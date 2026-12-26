import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { pino } from "pino";
import request from "supertest";
import { createApp } from "../src/app.ts";
import { type Db, migrateDatabase, openDatabase } from "../src/db/client.ts";
import { createWorker } from "../src/workers.ts";

const PASSWORD = "correct horse battery";
const WRONG_PASSWORD = "wrong horse battery";
const FIRST_FAILURE = Date.parse("2026-03-01T08:00:00.000Z");
/** When a window that started at `FIRST_FAILURE` ends. */
const WINDOW_END = Date.parse("2026-03-01T08:15:00.000Z");

describe("login attempt limit", () => {
  let db: Db;
  let now: number;
  let app: ReturnType<typeof createApp>;

  beforeEach(async () => {
    db = openDatabase(":memory:");
    migrateDatabase(db);
    now = FIRST_FAILURE;
    app = buildApp();
    await createWorker(db, {
      username: "olena",
      role: "storekeeper",
      password: PASSWORD,
    });
  });

  const buildApp = (options: { trustProxy?: number } = {}) =>
    createApp({
      db,
      logger: pino({ enabled: false }),
      now: () => now,
      ...options,
    });

  const logIn = ({ username = "olena", password = PASSWORD } = {}) =>
    request(app).post("/auth/login").send({ username, password });

  const fail = (username?: string) =>
    logIn({ username, password: WRONG_PASSWORD });

  async function failTimes(count: number, username?: string) {
    for (let i = 0; i < count; i++) {
      await fail(username).expect(401);
    }
  }

  it("refuses even the right password after 5 failures", async () => {
    await failTimes(5);
    const res = await logIn();
    assert.equal(res.status, 429);
    assert.deepEqual(res.body, {
      error: {
        code: "too_many_attempts",
        message: "Too many failed login attempts. Try again later.",
      },
    });
    assert.equal(res.get("Set-Cookie"), undefined);
  });

  it("allows login again 15 minutes after the first failure", async () => {
    await failTimes(1);
    now = WINDOW_END - 60_000;
    await failTimes(4);
    now = WINDOW_END - 1;
    await logIn().expect(429);
    now = WINDOW_END;
    await logIn().expect(200);
  });

  it("starts a new window with a full count after the old one ends", async () => {
    await failTimes(5);
    now = WINDOW_END;
    await failTimes(5);
    await fail().expect(429);
  });

  it("counts a username in any letter case together", async () => {
    await failTimes(3, "olena");
    await failTimes(2, "OLENA");
    await fail("Olena").expect(429);
  });

  it("clears the count at a successful login", async () => {
    await failTimes(4);
    await logIn().expect(200);
    await failTimes(5);
    await logIn().expect(429);
  });

  it("counts each username separately", async () => {
    await failTimes(5, "taras");
    await logIn().expect(200);
  });

  it("limits unknown usernames in the same way", async () => {
    for (const username of ["taras", "not a username"]) {
      await failTimes(5, username);
      const res = await fail(username);
      assert.equal(res.status, 429);
      assert.equal(res.body.error.code, "too_many_attempts");
    }
  });

  it("lets no more than 5 parallel requests through", async () => {
    const responses = await Promise.all(
      Array.from({ length: 10 }, () => fail()),
    );
    const statuses = responses.map((res) => res.status).sort();
    assert.deepEqual(statuses, [...Array(5).fill(401), ...Array(5).fill(429)]);
  });

  it("refuses without spending time on a password hash", async () => {
    const timeFailure = async (status: number) => {
      const start = performance.now();
      await fail().expect(status);
      return performance.now() - start;
    };
    await failTimes(4);
    const verified = await timeFailure(401);
    // Really around a hundredth. The wide margin keeps the test stable.
    assert.ok((await timeFailure(429)) < verified / 4);
  });

  /** Fails 5 times, each with the header that `forwardedFor` returns. */
  async function failForwarded(forwardedFor: (attempt: number) => string) {
    for (let i = 0; i < 5; i++) {
      await fail().set("X-Forwarded-For", forwardedFor(i)).expect(401);
    }
  }

  it("counts each IP address behind a proxy separately", async () => {
    app = buildApp({ trustProxy: 1 });
    await failForwarded(() => "203.0.113.1");
    await logIn().set("X-Forwarded-For", "203.0.113.1").expect(429);
    await logIn().set("X-Forwarded-For", "203.0.113.2").expect(200);
  });

  it("ignores X-Forwarded-For without a proxy", async () => {
    await failForwarded((i) => `198.51.100.${i}`);
    await logIn().set("X-Forwarded-For", "198.51.100.9").expect(429);
  });

  it("ignores forged addresses in front of the one the proxy adds", async () => {
    app = buildApp({ trustProxy: 1 });
    const forge = (i: number) => `198.51.100.${i}, 203.0.113.1`;
    await failForwarded(forge);
    await logIn().set("X-Forwarded-For", forge(9)).expect(429);
  });

  it("ends the window on time after the clock was set back", async () => {
    now = WINDOW_END;
    await failTimes(1, "taras");
    now = FIRST_FAILURE;
    await failTimes(5);
    now = WINDOW_END;
    await logIn().expect(200);
  });
});
