import { readConfig } from "../config.ts";
import { ROLES } from "../db/schema.ts";
import { createWorker } from "../workers.ts";
import { fail, readUsernameAndRole, runWorkerCommand } from "./command.ts";
import { promptHidden } from "./prompt.ts";

const USAGE = `Usage: npm run worker:create <username> <${ROLES.join("|")}>
The password is asked for separately.`;

const { username, role } = readUsernameAndRole(USAGE);
const config = readConfig();
if (!process.stdin.isTTY) {
  // Without a terminal to control, the password could be shown while typed.
  fail("The password can only be typed in an interactive terminal.");
}
const password = await promptHidden("Password: ");
if (password === undefined) {
  fail("Cancelled.");
}

await runWorkerCommand(config.DATABASE_PATH, async (db) => {
  const worker = await createWorker(db, { username, role, password });
  return `Created Worker "${worker.username}" with Role ${worker.role}.`;
});
