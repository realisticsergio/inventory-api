import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, lte } from "drizzle-orm";
import type { Db } from "./db/client.ts";
import { sessions, workers } from "./db/schema.ts";
import { type Worker, workerColumns } from "./workers.ts";

const SESSION_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
const TOKEN_BYTES = 32;

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Starts a Session. The returned token cannot be read back later. */
export function createSession(db: Db, workerId: number, now: number) {
  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  const expiresAt = new Date(now + SESSION_LIFETIME_MS);
  db.insert(sessions)
    .values({ tokenHash: hashToken(token), workerId, expiresAt })
    .run();
  return { token, expiresAt };
}

/** Ends the Session with this token, if there is one. */
export function deleteSession(db: Db, token: string): void {
  db.delete(sessions)
    .where(eq(sessions.tokenHash, hashToken(token)))
    .run();
}

/** Removes the rows of Sessions that `findSessionWorker` no longer accepts. */
export function deleteExpiredSessions(db: Db, now: number): void {
  db.delete(sessions)
    .where(lte(sessions.expiresAt, new Date(now)))
    .run();
}

/**
 * Returns the Worker, with their current Role, if the Session is still valid
 * and the Worker is not Deactivated.
 */
export function findSessionWorker(
  db: Db,
  token: string,
  now: number,
): Worker | undefined {
  return db
    .select(workerColumns)
    .from(sessions)
    .innerJoin(workers, eq(workers.id, sessions.workerId))
    .where(
      and(
        eq(sessions.tokenHash, hashToken(token)),
        gt(sessions.expiresAt, new Date(now)),
        eq(workers.deactivated, false),
      ),
    )
    .get();
}
