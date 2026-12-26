import { parseArgs } from "node:util";
import { type Db, migrateDatabase, openDatabase } from "../db/client.ts";
import { WorkerError } from "../workers.ts";
import { promptHidden } from "./prompt.ts";

/** Ends the command with a message for people and a non-zero exit code. */
export function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

/** Reads exactly `count` arguments, or fails with the usage text. */
function readArguments(count: number, usage: string): string[] {
  try {
    const { positionals } = parseArgs({ allowPositionals: true });
    if (positionals.length === count) {
      return positionals;
    }
  } catch {
    // An unknown option. Not repeated back, in case it contains a password.
  }
  return fail(usage);
}

/** Reads the argument `<username>`, or fails with the usage text. */
export function readUsername(usage: string): string {
  const [username = ""] = readArguments(1, usage);
  return username;
}

/** Reads the arguments `<username> <role>`, or fails with the usage text. */
export function readUsernameAndRole(usage: string) {
  const [username = "", role = ""] = readArguments(2, usage);
  return { username, role };
}

/** Asks for a password at a hidden prompt, or fails if that is impossible. */
export async function readPassword(label: string): Promise<string> {
  if (!process.stdin.isTTY) {
    // Without a terminal to control, the password could be shown while typed.
    fail("The password can only be typed in an interactive terminal.");
  }
  return (await promptHidden(label)) ?? fail("Cancelled.");
}

/**
 * Runs an action on the migrated database and prints the message it returns.
 * A `WorkerError` is shown to the person and gives a non-zero exit code.
 */
export async function runWorkerCommand(
  databasePath: string,
  action: (db: Db) => string | Promise<string>,
): Promise<void> {
  const db = openDatabase(databasePath);
  try {
    migrateDatabase(db);
    console.log(await action(db));
  } catch (err) {
    if (!(err instanceof WorkerError)) {
      throw err;
    }
    console.error(err.message);
    process.exitCode = 1;
  } finally {
    db.$client.close();
  }
}
