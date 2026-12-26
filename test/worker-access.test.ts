import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, describe, it } from "node:test";
import { pino } from "pino";
import request from "supertest";
import { createApp } from "../src/app.ts";
import { type Db, migrateDatabase, openDatabase } from "../src/db/client.ts";
import { workers } from "../src/db/schema.ts";
import { createSession } from "../src/sessions.ts";
import {
  createWorker,
  deactivateWorker,
  reactivateWorker,
  resetPassword,
  WorkerError,
  withVerifiedWorker,
} from "../src/workers.ts";

const PASSWORD = "correct horse battery";
const NEW_PASSWORD = "another horse battery";

describe("a Worker's access", () => {
  let db: Db;
  let app: ReturnType<typeof createApp>;

  beforeEach(async () => {
    db = openDatabase(":memory:");
    migrateDatabase(db);
    app = createApp({ db, logger: pino({ enabled: false }) });
    for (const username of ["olena", "taras"]) {
      await createWorker(db, {
        username,
        role: "storekeeper",
        password: PASSWORD,
      });
    }
  });

  const logIn = (username: string, password = PASSWORD) =>
    request(app).post("/auth/login").send({ username, password });

  /** Logs in and returns the `Cookie` header a browser would send back. */
  const startSession = async (username: string) => {
    const res = await logIn(username).expect(200);
    const [cookie = ""] = res.get("Set-Cookie")?.[0]?.split(";") ?? [];
    assert.match(cookie, /^session=./);
    return cookie;
  };

  const getMe = (cookie: string) =>
    request(app).get("/auth/me").set("Cookie", cookie);

  /** Resolves to undefined if the login is refused. */
  const verifyOlena = (action = () => {}) =>
    withVerifiedWorker(
      db,
      { username: "olena", password: PASSWORD },
      (_tx, worker) => {
        action();
        return worker;
      },
    );

  /** Checks for a `WorkerError` with exactly this message. */
  const workerError = (message: string) => (err: unknown) => {
    assert.ok(err instanceof WorkerError);
    assert.equal(err.message, message);
    return true;
  };

  describe("resetPassword", () => {
    it("replaces the password, for a username in any letter case", async () => {
      const worker = await resetPassword(db, {
        username: "OLENA",
        password: NEW_PASSWORD,
      });

      assert.deepEqual(worker, {
        id: 1,
        username: "olena",
        role: "storekeeper",
      });
      await logIn("olena").expect(401);
      await logIn("olena", NEW_PASSWORD).expect(200);
    });

    it("ends all Sessions of that Worker only", async () => {
      const phone = await startSession("olena");
      const computer = await startSession("olena");
      const other = await startSession("taras");

      await resetPassword(db, { username: "olena", password: NEW_PASSWORD });

      await getMe(phone).expect(401);
      await getMe(computer).expect(401);
      await getMe(other).expect(200);
      await logIn("taras").expect(200);
    });

    const PASSWORD_MESSAGE = "Password must be 12 to 128 characters.";
    const rejected = [
      {
        name: "an unknown Worker",
        input: { username: "Petro", password: NEW_PASSWORD },
        message: 'There is no Worker with the username "petro".',
      },
      {
        name: "a password of 11 characters",
        input: { username: "olena", password: "a".repeat(11) },
        message: PASSWORD_MESSAGE,
      },
      {
        name: "a password of 129 characters",
        input: { username: "olena", password: "a".repeat(129) },
        message: PASSWORD_MESSAGE,
      },
    ];
    for (const { name, input, message } of rejected) {
      it(`rejects ${name} and changes nothing`, async () => {
        const cookie = await startSession("olena");
        await assert.rejects(resetPassword(db, input), workerError(message));
        await getMe(cookie).expect(200);
        await logIn("olena").expect(200);
      });
    }

    it("leaves a Deactivated Worker Deactivated", async () => {
      deactivateWorker(db, "olena");
      await resetPassword(db, { username: "olena", password: NEW_PASSWORD });
      await logIn("olena", NEW_PASSWORD).expect(401);

      reactivateWorker(db, "olena");
      await logIn("olena", NEW_PASSWORD).expect(200);
    });

    it("stops a login that was being verified at that moment", async () => {
      const login = verifyOlena();
      // Not `resetPassword`, which could finish after the verification.
      db.update(workers).set({ passwordHash: "replaced" }).run();
      assert.equal(await login, undefined);
    });
  });

  describe("deactivateWorker", () => {
    it("ends all Sessions of that Worker only", async () => {
      const phone = await startSession("olena");
      const computer = await startSession("olena");
      const other = await startSession("taras");

      const worker = deactivateWorker(db, "OLENA");

      assert.equal(worker.username, "olena");
      await getMe(phone).expect(401);
      await getMe(computer).expect(401);
      await getMe(other).expect(200);
      await logIn("taras").expect(200);
    });

    it("makes login fail in the same way as a wrong password", async () => {
      const wrong = await logIn("olena", "wrong horse battery").expect(401);
      deactivateWorker(db, "olena");
      const res = await logIn("olena");
      assert.equal(res.status, 401);
      assert.deepEqual(res.body, wrong.body);
      assert.equal(res.get("Set-Cookie"), undefined);
    });

    it("leaves login as slow as for a wrong password", async () => {
      const timeLogin = async (username: string) => {
        const start = performance.now();
        await logIn(username, "wrong horse battery").expect(401);
        return performance.now() - start;
      };
      deactivateWorker(db, "olena");
      await timeLogin("taras"); // Warm up.
      const active = await timeLogin("taras");
      // A wide margin, as in the login test for unknown usernames.
      assert.ok((await timeLogin("olena")) > active / 4);
    });

    it("makes the guard reject a Session that still exists", async () => {
      const { id } = deactivateWorker(db, "olena");
      const { token } = createSession(db, id, Date.now());
      const res = await getMe(`session=${token}`);
      assert.equal(res.status, 401);
      assert.equal(res.body.error.code, "unauthenticated");
    });

    it("stops a login that was being verified at that moment", async () => {
      const login = verifyOlena();
      deactivateWorker(db, "olena");
      assert.equal(await login, undefined);
    });
  });

  it("cannot be changed by a command while a login starts a Session", async (t) => {
    const root = mkdtempSync(join(tmpdir(), "inventory-api-"));
    const path = join(root, "test.db");
    db = openDatabase(path);
    const command = openDatabase(path);
    t.after(() => {
      command.$client.close();
      db.$client.close();
      rmSync(root, { recursive: true, force: true });
    });
    migrateDatabase(db);
    await createWorker(db, {
      username: "olena",
      role: "storekeeper",
      password: PASSWORD,
    });
    // Fail at once instead of waiting for the login to finish.
    command.$client.pragma("busy_timeout = 0");

    const worker = await verifyOlena(() => {
      assert.throws(
        () => deactivateWorker(command, "olena"),
        /database is locked/,
      );
    });

    assert.equal(worker?.username, "olena");
    deactivateWorker(command, "olena");
    assert.equal(await verifyOlena(), undefined);
  });

  describe("reactivateWorker", () => {
    it("restores the same account and login, but not old Sessions", async () => {
      const old = await startSession("olena");
      const deactivated = deactivateWorker(db, "olena");

      const worker = reactivateWorker(db, "OLENA");

      assert.deepEqual(worker, deactivated);
      await getMe(old).expect(401);
      await getMe(await startSession("olena")).expect(200);
    });

    it("leaves the Sessions of an active Worker alone", async () => {
      const cookie = await startSession("olena");
      reactivateWorker(db, "olena");
      await getMe(cookie).expect(200);
    });
  });

  for (const change of [deactivateWorker, reactivateWorker]) {
    it(`${change.name} accepts a repeated call`, () => {
      assert.deepEqual(change(db, "olena"), change(db, "olena"));
    });

    it(`${change.name} rejects an unknown Worker`, () => {
      assert.throws(
        () => change(db, "Petro"),
        workerError('There is no Worker with the username "petro".'),
      );
    });
  }
});
