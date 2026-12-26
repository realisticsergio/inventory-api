import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "./db/client.ts";
import { ROLES, workers } from "./db/schema.ts";
import { DUMMY_HASH, hashPassword, verifyPassword } from "./passwords.ts";

/** What the rest of the application may know about a Worker. */
export type Worker = Pick<
  typeof workers.$inferSelect,
  "id" | "username" | "role"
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

export async function createWorker(
  db: Db,
  input: { username: string; role: string; password: string },
) {
  const result = newWorkerSchema.safeParse(input);
  if (!result.success) {
    throw new WorkerError(
      result.error.issues.map((issue) => issue.message).join("\n"),
    );
  }
  const { username, role, password } = result.data;
  const worker = db
    .insert(workers)
    .values({
      username,
      role,
      passwordHash: await hashPassword(password),
    })
    .onConflictDoNothing({ target: workers.username })
    .returning({
      id: workers.id,
      username: workers.username,
      role: workers.role,
    })
    .get();
  if (!worker) {
    throw new WorkerError(`The username "${username}" is already taken.`);
  }
  return worker;
}

/**
 * Returns the Worker with this username and password, if there is one. Takes
 * as long for an unknown username, so that timing does not reveal who exists.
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
  return { id: found.id, username: found.username, role: found.role };
}
