import { pino } from "pino";
import { createApp } from "./app.ts";
import { type Config, loadConfig } from "./config.ts";
import { migrateDatabase, openDatabase } from "./db/client.ts";

function readConfig(): Config {
  try {
    return loadConfig(process.env);
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}

const config = readConfig();
const logger = pino();
const db = openDatabase(config.DATABASE_PATH);
migrateDatabase(db);

const server = createApp({ db, logger }).listen(
  config.PORT,
  config.HOST,
  (err) => {
    // Express 5 reports listen failures (such as a port in use) here.
    if (err) {
      logger.fatal({ err }, "could not start server");
      process.exitCode = 1;
      db.$client.close();
      return;
    }
    logger.info({ host: config.HOST, port: config.PORT }, "server listening");
  },
);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    logger.info({ signal }, "shutting down");
    server.close(() => db.$client.close());
  });
}
