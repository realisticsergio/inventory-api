import { parseArgs } from "node:util";
import { readConfig } from "../config.ts";
import { migrateDatabase, openDatabase } from "../db/client.ts";
import { ROLES } from "../db/schema.ts";
import { createWorker, WorkerError } from "../workers.ts";
import { promptHidden } from "./prompt.ts";

const USAGE = `Usage: npm run worker:create <username> <${ROLES.join("|")}>
The password is asked for separately.`;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function readArguments() {
  try {
    const { positionals } = parseArgs({ allowPositionals: true });
    const [username, role, ...rest] = positionals;
    if (username !== undefined && role !== undefined && rest.length === 0) {
      return { username, role };
    }
  } catch {
    // An unknown option. Not repeated back, in case it contains a password.
  }
  return fail(USAGE);
}

const { username, role } = readArguments();
const config = readConfig();
if (!process.stdin.isTTY) {
  // Without a terminal to control, the password could be shown while typed.
  fail("The password can only be typed in an interactive terminal.");
}
const password = await promptHidden("Password: ");
if (password === undefined) {
  fail("Cancelled.");
}

const db = openDatabase(config.DATABASE_PATH);
try {
  migrateDatabase(db);
  const worker = await createWorker(db, { username, role, password });
  console.log(`Created Worker "${worker.username}" with Role ${worker.role}.`);
} catch (err) {
  if (!(err instanceof WorkerError)) {
    throw err;
  }
  console.error(err.message);
  process.exitCode = 1;
} finally {
  db.$client.close();
}
