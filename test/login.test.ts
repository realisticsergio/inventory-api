import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { beforeEach, describe, it } from "node:test";
import { pino } from "pino";
import request from "supertest";
import { createApp } from "../src/app.ts";
import { type Db, migrateDatabase, openDatabase } from "../src/db/client.ts";
import { sessions, workers } from "../src/db/schema.ts";
import { createWorker } from "../src/workers.ts";

const PASSWORD = "correct horse battery";
const LOGIN_TIME = Date.parse("2026-03-01T08:00:00.123Z");
/** When a Session started at `LOGIN_TIME` ends. */
const EXPIRY_TIME = Date.parse("2026-03-08T08:00:00.123Z");

describe("login and logout", () => {
  let db: Db;
  let now: number;
  let app: ReturnType<typeof createApp>;

  beforeEach(async () => {
    db = openDatabase(":memory:");
    migrateDatabase(db);
    now = LOGIN_TIME;
    app = buildApp();
    await createWorker(db, {
      username: "olena",
      role: "storekeeper",
      password: PASSWORD,
    });
  });

  const buildApp = (options: { cookieSecure?: boolean } = {}) =>
    createApp({
      db,
      logger: pino({ enabled: false }),
      now: () => now,
      ...options,
    });

  const logIn = (body: object = { username: "olena", password: PASSWORD }) =>
    request(app).post("/auth/login").send(body);

  const setCookie = (res: request.Response) => {
    const header = res.get("Set-Cookie")?.[0];
    assert.ok(header, "expected a Set-Cookie header");
    return header;
  };

  /** The `Cookie` header a browser would send back after this response. */
  const sessionCookie = (res: request.Response) => {
    const [cookie = ""] = setCookie(res).split(";");
    return cookie;
  };

  const startSession = async () => sessionCookie(await logIn().expect(200));

  const getMe = (cookie: string) =>
    request(app).get("/auth/me").set("Cookie", cookie);

  const logOut = (cookie: string) =>
    request(app).post("/auth/logout").set("Cookie", cookie);

  it("starts a Session that tells who is logged in", async () => {
    const res = await logIn();
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { username: "olena", role: "storekeeper" });

    const me = await getMe(await startSession());
    assert.equal(me.status, 200);
    assert.deepEqual(me.body, { username: "olena", role: "storekeeper" });
  });

  it("accepts the username in any letter case", async () => {
    const res = await logIn({ username: "OLENA", password: PASSWORD });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { username: "olena", role: "storekeeper" });
  });

  const wrongCredentials = {
    "a wrong password": { username: "olena", password: "wrong horse battery" },
    "a password that breaks the rules": { username: "olena", password: "" },
    "an unknown username": { username: "taras", password: PASSWORD },
    "a username that breaks the rules": { username: "", password: PASSWORD },
  };
  for (const [name, body] of Object.entries(wrongCredentials)) {
    it(`answers ${name} with the same 401`, async () => {
      const res = await logIn(body);
      assert.equal(res.status, 401);
      assert.deepEqual(res.body, {
        error: {
          code: "invalid_credentials",
          message: "The username or password is wrong.",
        },
      });
      assert.equal(res.get("Set-Cookie"), undefined);
    });
  }

  it("does not take a non-Latin letter for its Latin lowercase form", async () => {
    await createWorker(db, {
      username: "kate",
      role: "admin",
      password: PASSWORD,
    });
    // The Kelvin sign lowercases to a Latin "k".
    const res = await logIn({ username: "\u212aate", password: PASSWORD });
    assert.equal(res.status, 401);
  });

  it("spends as long on an unknown username as on a wrong password", async () => {
    const timeLogin = async (username: string) => {
      const start = performance.now();
      await logIn({ username, password: "wrong horse battery" }).expect(401);
      return performance.now() - start;
    };
    await timeLogin("olena"); // Warm up.
    const known = await timeLogin("olena");
    // Without a scrypt verification this would be around a hundredth. The wide
    // margin keeps the test stable on a busy machine.
    assert.ok((await timeLogin("taras")) > known / 4);
    assert.ok((await timeLogin("not a username")) > known / 4);
  });

  function assertInvalidRequest(res: request.Response) {
    assert.equal(res.status, 400);
    assert.equal(res.body.error.code, "invalid_request");
    assert.equal(typeof res.body.error.message, "string");
  }

  const invalidBodies = [
    '{"username":"olena","password":',
    "",
    "null",
    "[]",
    "{}",
    '{"username":"olena"}',
    '{"password":"correct horse battery"}',
    '{"username":1,"password":"correct horse battery"}',
    '{"username":"olena","password":null}',
  ];
  for (const body of invalidBodies) {
    it(`rejects the body ${JSON.stringify(body)}`, async () => {
      assertInvalidRequest(
        await request(app)
          .post("/auth/login")
          .set("Content-Type", "application/json")
          .send(body),
      );
    });
  }

  it("rejects a body that is not JSON", async () => {
    assertInvalidRequest(
      await request(app)
        .post("/auth/login")
        .type("form")
        .send({ username: "olena", password: PASSWORD }),
    );
  });

  it("rejects an oversized body", async () => {
    assertInvalidRequest(
      await logIn({ username: "olena", password: "a".repeat(110_000) }),
    );
  });

  it("rejects a body that cannot be decompressed", async () => {
    assertInvalidRequest(
      await request(app)
        .post("/auth/login")
        .set("Content-Type", "application/json")
        .set("Content-Encoding", "gzip")
        .send('{"username":"olena","password":"not compressed"}'),
    );
  });

  it("returns 404 for an unknown address with a valid Session", async () => {
    const cookie = await startSession();
    const res = await request(app).get("/unknown").set("Cookie", cookie);
    assert.equal(res.status, 404);
    assert.equal(res.body.error.code, "not_found");
  });

  it("ends the Session exactly seven days after login, even if used", async () => {
    const cookie = await startSession();

    now = Date.parse("2026-03-07T08:00:00.123Z");
    await getMe(cookie).expect(200);
    now = EXPIRY_TIME - 1;
    await getMe(cookie).expect(200);
    now = EXPIRY_TIME;
    const res = await getMe(cookie);
    assert.equal(res.status, 401);
    assert.equal(res.body.error.code, "unauthenticated");
  });

  it("sets a protected cookie that expires with the Session", async () => {
    const [value = "", ...attributes] = setCookie(await logIn()).split("; ");
    // 32 bytes are 43 characters in base64url.
    assert.match(value, /^session=[\w-]{43}$/);
    assert.deepEqual(attributes.sort(), [
      "Expires=Sun, 08 Mar 2026 08:00:00 GMT",
      "HttpOnly",
      "Path=/",
      "SameSite=Lax",
      "Secure",
    ]);
  });

  it("leaves out Secure when it is turned off", async () => {
    app = buildApp({ cookieSecure: false });
    assert.doesNotMatch(setCookie(await logIn()), /Secure/i);
  });

  it("stores only the SHA-256 hash of the token", async () => {
    const token = (await startSession()).replace("session=", "");
    const rows = db.select().from(sessions).all();
    assert.equal(rows.length, 1);
    assert.equal(
      rows[0]?.tokenHash,
      createHash("sha256").update(token).digest("hex"),
    );
    assert.ok(!JSON.stringify(rows).includes(token));
  });

  it("reports the current Role, not the one at login", async () => {
    const cookie = await startSession();
    db.update(workers).set({ role: "admin" }).run();
    const res = await getMe(cookie).expect(200);
    assert.equal(res.body.role, "admin");
  });

  it("keeps several Sessions of one Worker working", async () => {
    const first = await startSession();
    const second = await startSession();
    assert.notEqual(first, second);
    await getMe(first).expect(200);
    await getMe(second).expect(200);
  });

  it("finds the Session among other cookies", async () => {
    const cookie = await startSession();
    await getMe(`theme=dark; ${cookie}; my-session=x`).expect(200);
  });

  for (const cookie of ["", "session=", "session=made-up", "other=1"]) {
    it(`rejects the cookie ${JSON.stringify(cookie)}`, async () => {
      const res = await getMe(cookie);
      assert.equal(res.status, 401);
      assert.equal(res.body.error.code, "unauthenticated");
    });
  }

  it("ends the Session on the server at logout", async () => {
    const cookie = await startSession();
    const res = await logOut(cookie);
    assert.equal(res.status, 204);
    assert.equal(res.text, "");
    assert.equal(db.select().from(sessions).all().length, 0);
    await getMe(cookie).expect(401);
  });

  it("clears the cookie at logout", async () => {
    const res = await logOut(await startSession());
    const [value, ...attributes] = setCookie(res).split("; ");
    assert.equal(value, "session=");
    assert.deepEqual(attributes.sort(), [
      "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
      "HttpOnly",
      "Path=/",
      "SameSite=Lax",
      "Secure",
    ]);
  });

  it("clears the cookie without Secure when it is turned off", async () => {
    app = buildApp({ cookieSecure: false });
    const res = await logOut(await startSession());
    assert.doesNotMatch(setCookie(res), /Secure/i);
  });

  it("leaves the Worker's other Sessions working at logout", async () => {
    const phone = await startSession();
    const computer = await startSession();
    await logOut(phone).expect(204);
    await getMe(phone).expect(401);
    await getMe(computer).expect(200);
  });

  it("rejects logout without a valid Session", async () => {
    const expired = await startSession();
    now = EXPIRY_TIME;
    for (const cookie of ["", "session=made-up", expired]) {
      const res = await logOut(cookie);
      assert.equal(res.status, 401);
      assert.equal(res.body.error.code, "unauthenticated");
    }
  });

  const logInWith = (cookie: string, body?: object) =>
    logIn(body).set("Cookie", cookie);

  it("replaces the Session that a successful login arrives with", async () => {
    const old = await startSession();
    const other = await startSession();
    const res = await logInWith(old).expect(200);
    const replacement = sessionCookie(res);
    await getMe(old).expect(401);
    await getMe(replacement).expect(200);
    await getMe(other).expect(200);
  });

  it("replaces the Session of another Worker on the same device", async () => {
    const credentials = { username: "taras", password: PASSWORD };
    await createWorker(db, { ...credentials, role: "admin" });
    const old = await startSession();
    const res = await logInWith(old, credentials).expect(200);
    const replacement = sessionCookie(res);
    await getMe(old).expect(401);
    const me = await getMe(replacement).expect(200);
    assert.equal(me.body.username, "taras");
  });

  it("keeps the Session that a failed login arrives with", async () => {
    const cookie = await startSession();
    const wrong = { username: "olena", password: "wrong horse battery" };
    await logInWith(cookie, wrong).expect(401);
    await logInWith(cookie, {}).expect(400);
    await getMe(cookie).expect(200);
  });

  // Expired Sessions are rejected anyway, so only the table shows this.
  it("deletes expired Sessions at a successful login only", async () => {
    const countSessions = () => db.select().from(sessions).all().length;
    await startSession();
    now += 1;
    const valid = await startSession();
    now = EXPIRY_TIME;

    await logIn({ username: "olena", password: "" }).expect(401);
    assert.equal(countSessions(), 2);
    await logIn().expect(200);
    assert.equal(countSessions(), 2);
    await getMe(valid).expect(200);
    now += 1;
    await logIn().expect(200);
    assert.equal(countSessions(), 2);
  });
});
