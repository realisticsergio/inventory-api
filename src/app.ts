import express, { type Express } from "express";
import type { Logger } from "pino";
import { pinoHttp } from "pino-http";
import type { Db } from "./db/client.ts";
import { sendNoSuchAddress } from "./errors.ts";
import { requireSession } from "./middleware/authentication.ts";
import { requireAdmin } from "./middleware/authorization.ts";
import { handleError } from "./middleware/error-handler.ts";
import { jsonBody } from "./middleware/json-body.ts";
import { loginHandler, logoutHandler, meHandler } from "./routes/auth.ts";
import { healthHandler } from "./routes/health.ts";
import {
  changeItemHandler,
  createItemHandler,
  deleteItemHandler,
  listItemsHandler,
  listMovementsHandler,
  recordMovementHandler,
  viewItemHandler,
} from "./routes/items.ts";

/** Log paths of the headers that carry Session tokens. */
const SECRET_HEADERS = ["req.headers.cookie", 'res.headers["set-cookie"]'];

export function createApp({
  db,
  logger,
  cookieSecure = true,
  trustProxy = 0,
  now = Date.now,
}: {
  db: Db;
  logger: Logger;
  /** Turn off only for local HTTP. */
  cookieSecure?: boolean;
  /** How many reverse proxies are in front of the server. */
  trustProxy?: number;
  /** The current time in milliseconds; tests pass their own clock. */
  now?: () => number;
}): Express {
  const app = express();
  app.disable("x-powered-by");
  // A count, not `true`, which would let clients forge their IP address.
  app.set("trust proxy", trustProxy);
  app.use(pinoHttp({ logger: logger.child({}, { redact: SECRET_HEADERS }) }));

  // Public endpoints. Register them directly on the app: a nested Router
  // answers OPTIONS requests itself, before they reach the guard.
  app.get("/health", healthHandler(db));
  app.post("/auth/login", jsonBody, loginHandler({ db, now, cookieSecure }));

  // Everything registered below the guard requires a Session.
  app.use(requireSession(db, now));
  app.get("/auth/me", meHandler);
  app.post("/auth/logout", logoutHandler({ db, cookieSecure }));
  app.post("/items", requireAdmin, jsonBody, createItemHandler(db));
  app.get("/items", listItemsHandler(db));
  app.get("/items/:id", viewItemHandler(db));
  app.patch("/items/:id", requireAdmin, jsonBody, changeItemHandler(db));
  app.delete("/items/:id", requireAdmin, deleteItemHandler(db));
  app.get("/items/:id/movements", listMovementsHandler(db));
  app.post(
    "/items/:id/receipts",
    jsonBody,
    recordMovementHandler({ type: "receipt", db, now }),
  );
  app.post(
    "/items/:id/write-offs",
    jsonBody,
    recordMovementHandler({ type: "write_off", db, now }),
  );

  app.use((_req, res) => {
    sendNoSuchAddress(res);
  });

  // Keep this last: Express only passes on errors from handlers above it.
  app.use(handleError);
  return app;
}
