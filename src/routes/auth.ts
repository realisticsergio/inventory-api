import type { Request, RequestHandler } from "express";
import { z } from "zod";
import type { Db, Queries } from "../db/client.ts";
import { sendError } from "../errors.ts";
import { LoginAttempts } from "../login-attempts.ts";
import { currentWorker } from "../middleware/authentication.ts";
import {
  clearSessionCookie,
  readSessionToken,
  setSessionCookie,
} from "../session-cookie.ts";
import {
  createSession,
  deleteExpiredSessions,
  deleteSession,
} from "../sessions.ts";
import { withVerifiedWorker } from "../workers.ts";

// Only the shape: credentials that break the rules are simply wrong.
const credentialsSchema = z.object({
  username: z.string(),
  password: z.string(),
});

/** Ends the Session whose cookie the request carries, if there is one. */
function endCurrentSession(db: Queries, req: Request): void {
  const token = readSessionToken(req);
  if (token) {
    deleteSession(db, token);
  }
}

export function loginHandler({
  db,
  now,
  cookieSecure,
}: {
  db: Db;
  now: () => number;
  cookieSecure: boolean;
}): RequestHandler {
  const attempts = new LoginAttempts();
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
    const { username } = credentials.data;
    // Express leaves the address out only if the client is already gone.
    const ip = req.ip ?? "";
    if (!attempts.tryStart(username, ip, now())) {
      sendError(
        res,
        429,
        "too_many_attempts",
        "Too many failed login attempts. Try again later.",
      );
      return;
    }
    const login = await withVerifiedWorker(
      db,
      credentials.data,
      (tx, worker) => {
        const loginTime = now();
        deleteExpiredSessions(tx, loginTime);
        endCurrentSession(tx, req);
        return { worker, session: createSession(tx, worker.id, loginTime) };
      },
    );
    if (!login) {
      sendError(
        res,
        401,
        "invalid_credentials",
        "The username or password is wrong.",
      );
      return;
    }
    attempts.clear(username, ip);
    const { worker, session } = login;
    setSessionCookie(res, session, cookieSecure);
    res.json({ username: worker.username, role: worker.role });
  };
}

export function logoutHandler({
  db,
  cookieSecure,
}: {
  db: Db;
  cookieSecure: boolean;
}): RequestHandler {
  return (req, res) => {
    endCurrentSession(db, req);
    clearSessionCookie(res, cookieSecure);
    res.status(204).end();
  };
}

export const meHandler: RequestHandler = (_req, res) => {
  const { username, role } = currentWorker(res);
  res.json({ username, role });
};
