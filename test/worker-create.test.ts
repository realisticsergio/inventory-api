import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { promisify } from "node:util";
import { pino } from "pino";
import { createApp } from "../src/app.ts";
import { openDatabase } from "../src/db/client.ts";
import { logIn, PASSWORD } from "./helpers.ts";

const COMMAND = join(import.meta.dirname, "../src/cli/worker-create.ts");
// The command only asks for a password in a terminal, and a test has none.
const PRETEND_TERMINAL = "data:text/javascript,process.stdin.isTTY=true";

/** Runs `worker:create` as its own process and types `PASSWORD`. */
function runWorkerCreate(databasePath: string, username: string, role: string) {
  const running = promisify(execFile)(
    process.execPath,
    ["--import", PRETEND_TERMINAL, COMMAND, username, role],
    {
      env: { ...process.env, DATABASE_PATH: databasePath },
      timeout: 30_000,
    },
  );
  running.child.stdin?.end(`${PASSWORD}\n`);
  return running;
}

it("lets a Worker created with worker:create log in", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "inventory-api-"));
  t.after(() => rmSync(directory, { recursive: true }));
  // The file does not exist yet, as on a fresh installation.
  const databasePath = join(directory, "inventory.db");

  const { stdout, stderr } = await runWorkerCreate(
    databasePath,
    "olena",
    "admin",
  );
  assert.equal(stdout, 'Created Worker "olena" with Role admin.\n');
  assert.ok(!stderr.includes(PASSWORD), "the password was shown");

  const db = openDatabase(databasePath);
  try {
    const app = createApp({ db, logger: pino({ enabled: false }) });
    const res = await logIn(app, "olena");
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { username: "olena", role: "admin" });
    const wrong = await logIn(app, "olena", "wrong horse battery");
    assert.equal(wrong.status, 401);
  } finally {
    // Windows cannot delete the file while it is open.
    db.$client.close();
  }
});
