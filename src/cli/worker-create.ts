import { readConfig } from "../config.ts";
import { ROLES } from "../db/schema.ts";
import { createWorker } from "../workers.ts";
import {
  readPassword,
  readUsernameAndRole,
  runWorkerCommand,
} from "./command.ts";

const USAGE = `Usage: npm run worker:create <username> <${ROLES.join("|")}>
The password is asked for separately.`;

const { username, role } = readUsernameAndRole(USAGE);
const config = readConfig();
const password = await readPassword("Password: ");

await runWorkerCommand(config.DATABASE_PATH, async (db) => {
  const worker = await createWorker(db, { username, role, password });
  return `Created Worker "${worker.username}" with Role ${worker.role}.`;
});
