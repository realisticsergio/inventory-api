import assert from "node:assert/strict";
import { scryptSync } from "node:crypto";
import { beforeEach, describe, it } from "node:test";
import { type Db, migrateDatabase, openDatabase } from "../src/db/client.ts";
import { workers } from "../src/db/schema.ts";
import { changeRole, createWorker, WorkerError } from "../src/workers.ts";

const PASSWORD = "correct horse battery";

describe("createWorker", () => {
  let db: Db;

  beforeEach(() => {
    db = openDatabase(":memory:");
    migrateDatabase(db);
  });

  it("creates a Worker with a lowercase username", async () => {
    const worker = await createWorker(db, {
      username: "Olena.K",
      role: "admin",
      password: PASSWORD,
    });

    assert.deepEqual(worker, { id: 1, username: "olena.k", role: "admin" });
  });

  /** Expects a rejection with a message for people and no Worker created. */
  async function assertRejected(
    input: Partial<Parameters<typeof createWorker>[1]>,
    message: RegExp,
  ) {
    const valid = { username: "olena", role: "admin", password: PASSWORD };
    await assert.rejects(createWorker(db, { ...valid, ...input }), (err) => {
      assert.ok(err instanceof WorkerError);
      assert.match(err.message, message);
      return true;
    });
    assert.equal(await db.$count(workers), 0);
  }

  for (const username of ["a.1", "x_-", "a".repeat(32)]) {
    it(`accepts the username ${username}`, async () => {
      const worker = await createWorker(db, {
        username,
        role: "storekeeper",
        password: PASSWORD,
      });
      assert.equal(worker.username, username);
    });
  }

  const invalidUsernames = [
    "",
    "ab",
    "a".repeat(33),
    "olena k",
    "olena\n",
    "olena@home",
    "\u043elena", // Cyrillic "о"
    "\u212aate", // the Kelvin sign, which lowercases to a Latin "k"
  ];
  for (const username of invalidUsernames) {
    it(`rejects the username ${JSON.stringify(username)}`, () =>
      assertRejected({ username }, /username/i));
  }

  for (const role of ["", "Admin", "manager"]) {
    it(`rejects the Role ${JSON.stringify(role)}`, () =>
      assertRejected({ role }, /^Role must be admin or storekeeper\.$/));
  }

  for (const length of [12, 128]) {
    it(`accepts a password of ${length} identical characters`, async () => {
      const password = "a".repeat(length);
      await createWorker(db, { username: "olena", role: "admin", password });
    });
  }

  for (const length of [0, 11, 129]) {
    it(`rejects a password of ${length} characters`, () =>
      assertRejected({ password: "a".repeat(length) }, /password/i));
  }

  it("counts an emoji in a password as one character", () =>
    assertRejected({ password: "\u{1f600}".repeat(11) }, /password/i));

  it("rejects a username that differs only in letter case", async () => {
    const input = { role: "admin", password: PASSWORD };
    await createWorker(db, { ...input, username: "Olena" });

    await assert.rejects(
      createWorker(db, { ...input, username: "oLENA" }),
      (err) => {
        assert.ok(err instanceof WorkerError);
        assert.equal(err.message, 'The username "olena" is already taken.');
        return true;
      },
    );
    assert.equal(await db.$count(workers), 1);
  });

  it("stores a salted scrypt hash with its cost instead of the password", async () => {
    const input = { role: "storekeeper", password: PASSWORD };
    await createWorker(db, { ...input, username: "olena" });
    await createWorker(db, { ...input, username: "taras" });

    const rows = db.select().from(workers).all();
    assert.equal(rows.length, 2);
    assert.doesNotMatch(JSON.stringify(rows), new RegExp(PASSWORD));
    assert.notEqual(rows[0]?.passwordHash, rows[1]?.passwordHash);
    for (const { passwordHash } of rows) {
      const [name, N, r, p, salt = "", key = ""] = passwordHash.split("$");
      assert.equal(name, "scrypt");
      const expected = scryptSync(PASSWORD, Buffer.from(salt, "base64"), 32, {
        N: Number(N),
        r: Number(r),
        p: Number(p),
        maxmem: 2 ** 27,
      });
      assert.equal(key, expected.toString("base64"));
    }
  });
});

describe("changeRole", () => {
  let db: Db;

  beforeEach(async () => {
    db = openDatabase(":memory:");
    migrateDatabase(db);
    for (const username of ["olena", "taras"]) {
      await createWorker(db, {
        username,
        role: "storekeeper",
        password: PASSWORD,
      });
    }
  });

  const roles = () =>
    db
      .select({ username: workers.username, role: workers.role })
      .from(workers)
      .orderBy(workers.username)
      .all();

  it("changes only the named Worker, in any letter case", () => {
    const worker = changeRole(db, { username: "OLENA", role: "admin" });

    assert.deepEqual(worker, { id: 1, username: "olena", role: "admin" });
    assert.deepEqual(roles(), [
      { username: "olena", role: "admin" },
      { username: "taras", role: "storekeeper" },
    ]);
  });

  it("accepts the Role the Worker already has", () => {
    const worker = changeRole(db, { username: "olena", role: "storekeeper" });
    assert.equal(worker.role, "storekeeper");
  });

  const rejected = [
    {
      name: "an unknown Worker",
      input: { username: "Petro", role: "admin" },
      message: 'There is no Worker with the username "petro".',
    },
    {
      name: "an invalid Role",
      input: { username: "olena", role: "manager" },
      message: "Role must be admin or storekeeper.",
    },
  ];
  for (const { name, input, message } of rejected) {
    it(`rejects ${name} and changes nothing`, () => {
      const before = roles();
      assert.throws(
        () => changeRole(db, input),
        (err) => {
          assert.ok(err instanceof WorkerError);
          assert.equal(err.message, message);
          return true;
        },
      );
      assert.deepEqual(roles(), before);
    });
  }
});
