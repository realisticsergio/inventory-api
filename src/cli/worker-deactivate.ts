import { readConfig } from "../config.ts";
import { deactivateWorker } from "../workers.ts";
import { readUsername, runWorkerCommand } from "./command.ts";

const username = readUsername("Usage: npm run worker:deactivate <username>");
await runWorkerCommand(readConfig().DATABASE_PATH, (db) => {
  const worker = deactivateWorker(db, username);
  return `Worker "${worker.username}" is now Deactivated and their Sessions have ended.`;
});
