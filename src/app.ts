import express, { type Express } from "express";
import type { Logger } from "pino";
import { pinoHttp } from "pino-http";
import type { Db } from "./db/client.ts";
import { requireSession } from "./middleware/authentication.ts";
import { handleError } from "./middleware/error-handler.ts";
import { healthHandler } from "./routes/health.ts";

/** Log paths of the headers that carry Session tokens. */
const SECRET_HEADERS = ["req.headers.cookie", 'res.headers["set-cookie"]'];

export function createApp({ db, logger }: { db: Db; logger: Logger }): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(pinoHttp({ logger: logger.child({}, { redact: SECRET_HEADERS }) }));

  // Public endpoints. Register them directly on the app: a nested Router
  // answers OPTIONS requests itself, before they reach the guard.
  app.get("/health", healthHandler(db));

  // Everything registered below the guard requires a Session.
  app.use(requireSession);

  // Keep this last: Express only passes on errors from handlers above it.
  app.use(handleError);
  return app;
}
