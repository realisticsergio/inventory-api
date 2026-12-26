import type { RequestHandler, Response } from "express";
import type { Db } from "../db/client.ts";
import { sendError } from "../errors.ts";
import { readSessionToken } from "../session-cookie.ts";
import { findSessionWorker } from "../sessions.ts";
import type { Worker } from "../workers.ts";

/** Rejects callers without a valid Session and remembers the Worker of others. */
export function requireSession(db: Db, now: () => number): RequestHandler {
  return (req, res, next) => {
    const token = readSessionToken(req);
    const worker = token && findSessionWorker(db, token, now());
    if (!worker) {
      sendError(res, 401, "unauthenticated", "A Session is required.");
      return;
    }
    res.locals.worker = worker;
    next();
  };
}

/** The Worker who made the request. Only for handlers behind `requireSession`. */
export function currentWorker(res: Response): Worker {
  return res.locals.worker;
}
