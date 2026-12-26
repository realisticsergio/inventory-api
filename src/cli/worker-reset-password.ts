import { readConfig } from "../config.ts";
import { resetPassword } from "../workers.ts";
import { readPassword, readUsername, runWorkerCommand } from "./command.ts";

const USAGE = `Usage: npm run worker:reset-password <username>
The new password is asked for separately.`;

const username = readUsername(USAGE);
const config = readConfig();
const password = await readPassword("New password: ");

await runWorkerCommand(config.DATABASE_PATH, async (db) => {
  const worker = await resetPassword(db, { username, password });
  return `Reset the password of Worker "${worker.username}" and ended their Sessions.`;
});
