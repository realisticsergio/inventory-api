import type { RequestHandler } from "express";
import { z } from "zod";
import type { Db } from "../db/client.ts";
import { sendError } from "../errors.ts";
import { currentWorker } from "../middleware/authentication.ts";
import { setSessionCookie } from "../session-cookie.ts";
import { createSession } from "../sessions.ts";
import { verifyCredentials } from "../workers.ts";

// Only the shape: credentials that break the rules are simply wrong.
const credentialsSchema = z.object({
  username: z.string(),
  password: z.string(),
});

export function loginHandler({
  db,
  now,
  cookieSecure,
}: {
  db: Db;
  now: () => number;
  cookieSecure: boolean;
}): RequestHandler {
  return async (req, res) => {
    const credentials = credentialsSchema.safeParse(req.body);
    if (!credentials.success) {
      sendError(
        res,
        400,
        "invalid_request",
        "Send username and password as text in a JSON object.",
      );
      return;
    }
    const worker = await verifyCredentials(db, credentials.data);
    if (!worker) {
      sendError(
        res,
        401,
        "invalid_credentials",
        "The username or password is wrong.",
      );
      return;
    }
    setSessionCookie(res, createSession(db, worker.id, now()), cookieSecure);
    res.json({ username: worker.username, role: worker.role });
  };
}

export const meHandler: RequestHandler = (_req, res) => {
  const { username, role } = currentWorker(res);
  res.json({ username, role });
};
