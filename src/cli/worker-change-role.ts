import { readConfig } from "../config.ts";
import { ROLES } from "../db/schema.ts";
import { changeRole } from "../workers.ts";
import { readUsernameAndRole, runWorkerCommand } from "./command.ts";

const USAGE = `Usage: npm run worker:change-role <username> <${ROLES.join("|")}>`;

const { username, role } = readUsernameAndRole(USAGE);
await runWorkerCommand(readConfig().DATABASE_PATH, (db) => {
  const worker = changeRole(db, { username, role });
  return `Worker "${worker.username}" now has the Role ${worker.role}.`;
});
