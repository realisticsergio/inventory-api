import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "./db/client.ts";
import { ROLES, sessions, workers } from "./db/schema.ts";
import { DUMMY_HASH, hashPassword, verifyPassword } from "./passwords.ts";

/** The columns the rest of the application may see: no password hash. */
export const workerColumns = {
  id: workers.id,
  username: workers.username,
  role: workers.role,
};

export type Worker = Pick<
  typeof workers.$inferSelect,
  keyof typeof workerColumns
>;

/** A request that cannot be carried out, with a message meant for people. */
export class WorkerError extends Error {}

const PASSWORD_MESSAGE = "Password must be 12 to 128 characters.";

// Checked before lowercasing: some other letters have a Latin lowercase form.
const usernameSchema = z
  .string()
  .regex(
    /^[A-Za-z0-9._-]{3,32}$/,
    'Username must be 3 to 32 characters: Latin letters, digits, ".", "_" or "-".',
  )
  .transform((username) => username.toLowerCase());

const newWorkerSchema = z.object({
  username: usernameSchema,
  role: z.enum(ROLES, `Role must be ${ROLES.join(" or ")}.`),
  password: z.string().min(12, PASSWORD_MESSAGE).max(128, PASSWORD_MESSAGE),
});

const roleChangeSchema = newWorkerSchema.pick({ username: true, role: true });

const passwordResetSchema = newWorkerSchema.pick({
  username: true,
  password: true,
});

/** Returns the checked input, or throws a `WorkerError` listing its problems. */
function parseInput<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new WorkerError(
      result.error.issues.map((issue) => issue.message).join("\n"),
    );
  }
  return result.data;
}

export async function createWorker(
  db: Db,
  input: { username: string; role: string; password: string },
) {
  const { username, role, password } = parseInput(newWorkerSchema, input);
  const worker = db
    .insert(workers)
    .values({
      username,
      role,
      passwordHash: await hashPassword(password),
    })
    .onConflictDoNothing({ target: workers.username })
    .returning(workerColumns)
    .get();
  if (!worker) {
    throw new WorkerError(`The username "${username}" is already taken.`);
  }
  return worker;
}

/** Updates the Worker with this username, or throws a `WorkerError`. */
function updateWorker(
  db: Pick<Db, "update">,
  username: string,
  changes: Partial<typeof workers.$inferInsert>,
): Worker {
  const worker = db
    .update(workers)
    .set(changes)
    .where(eq(workers.username, username))
    .returning(workerColumns)
    .get();
  if (!worker) {
    throw new WorkerError(
      `There is no Worker with the username "${username}".`,
    );
  }
  return worker;
}

/** Updates the Worker and ends all their Sessions, or does neither. */
function updateWorkerAndEndSessions(
  db: Db,
  username: string,
  changes: Partial<typeof workers.$inferInsert>,
): Worker {
  return db.transaction((tx) => {
    const worker = updateWorker(tx, username, changes);
    tx.delete(sessions).where(eq(sessions.workerId, worker.id)).run();
    return worker;
  });
}

/** Takes effect on the Worker's next request; their Sessions continue. */
export function changeRole(
  db: Db,
  input: { username: string; role: string },
): Worker {
  const { username, role } = parseInput(roleChangeSchema, input);
  return updateWorker(db, username, { role });
}

/** Replaces a forgotten password and ends all Sessions of the Worker. */
export async function resetPassword(
  db: Db,
  input: { username: string; password: string },
): Promise<Worker> {
  const { username, password } = parseInput(passwordResetSchema, input);
  const passwordHash = await hashPassword(password);
  return updateWorkerAndEndSessions(db, username, { passwordHash });
}

/** Cuts the Worker off at once but keeps the account. */
export function deactivateWorker(db: Db, username: string): Worker {
  return updateWorkerAndEndSessions(db, parseInput(usernameSchema, username), {
    deactivated: true,
  });
}

/** Lets a Deactivated Worker log in again, with the password they had. */
export function reactivateWorker(db: Db, username: string): Worker {
  return updateWorker(db, parseInput(usernameSchema, username), {
    deactivated: false,
  });
}

/**
 * Returns the Worker with this username and password, if there is one and they
 * are not Deactivated. Takes as long for an unknown username or a Deactivated
 * Worker, so that timing does not reveal who exists.
 */
export async function verifyCredentials(
  db: Db,
  { username, password }: { username: string; password: string },
): Promise<Worker | undefined> {
  const parsed = usernameSchema.safeParse(username);
  const found = parsed.success
    ? db.select().from(workers).where(eq(workers.username, parsed.data)).get()
    : undefined;
  const matches = await verifyPassword(
    password,
    found?.passwordHash ?? DUMMY_HASH,
  );
  if (!found || !matches) {
    return undefined;
  }
  // Read again: during the verification, a command may have reset the password
  // or deactivated the Worker, and the login must not outlive that.
  return db
    .select(workerColumns)
    .from(workers)
    .where(
      and(
        eq(workers.id, found.id),
        eq(workers.passwordHash, found.passwordHash),
        eq(workers.deactivated, false),
      ),
    )
    .get();
}
