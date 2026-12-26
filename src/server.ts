import { pino } from "pino";
import { createApp } from "./app.ts";
import { readConfig } from "./config.ts";
import { migrateDatabase, openDatabase } from "./db/client.ts";
import { deleteExpiredSessions } from "./sessions.ts";

const config = readConfig();
const logger = pino();
const db = openDatabase(config.DATABASE_PATH);
migrateDatabase(db);
deleteExpiredSessions(db, Date.now());

const server = createApp({
  db,
  logger,
  cookieSecure: config.COOKIE_SECURE,
  trustProxy: config.TRUST_PROXY,
}).listen(config.PORT, config.HOST, (err) => {
  // Express 5 reports listen failures (such as a port in use) here.
  if (err) {
    logger.fatal({ err }, "could not start server");
    process.exitCode = 1;
    db.$client.close();
    return;
  }
  logger.info({ host: config.HOST, port: config.PORT }, "server listening");
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    logger.info({ signal }, "shutting down");
    server.close(() => db.$client.close());
  });
}
