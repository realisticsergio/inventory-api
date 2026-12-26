import { readConfig } from "../config.ts";
import { reactivateWorker } from "../workers.ts";
import { readUsername, runWorkerCommand } from "./command.ts";

const username = readUsername("Usage: npm run worker:reactivate <username>");
await runWorkerCommand(readConfig().DATABASE_PATH, (db) => {
  const worker = reactivateWorker(db, username);
  return `Worker "${worker.username}" may log in again.`;
});
