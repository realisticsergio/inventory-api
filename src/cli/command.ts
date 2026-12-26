import { parseArgs } from "node:util";
import { type Db, migrateDatabase, openDatabase } from "../db/client.ts";
import { WorkerError } from "../workers.ts";

/** Ends the command with a message for people and a non-zero exit code. */
export function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

/** Reads the arguments `<username> <role>`, or fails with the usage text. */
export function readUsernameAndRole(usage: string) {
  try {
    const { positionals } = parseArgs({ allowPositionals: true });
    const [username, role, ...rest] = positionals;
    if (username !== undefined && role !== undefined && rest.length === 0) {
      return { username, role };
    }
  } catch {
    // An unknown option. Not repeated back, in case it contains a password.
  }
  return fail(usage);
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
