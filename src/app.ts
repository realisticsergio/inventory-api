import express, { type Express } from "express";
import type { Logger } from "pino";
import { pinoHttp } from "pino-http";
import type { Db } from "./db/client.ts";
import { healthRouter } from "./routes/health.ts";

export function createApp({ db, logger }: { db: Db; logger: Logger }): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(pinoHttp({ logger }));
  app.use(healthRouter(db));
  return app;
}
