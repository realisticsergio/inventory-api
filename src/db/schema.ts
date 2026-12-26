// Run `npm run db:generate` after changing the tables.
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const ROLES = ["admin", "storekeeper"] as const;

export const workers = sqliteTable("workers", {
  id: integer().primaryKey(),
  /** Always lowercase, so that uniqueness ignores letter case. */
  username: text().notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  role: text({ enum: ROLES }).notNull(),
  /** A Deactivated Worker keeps the account but may not log in. */
  deactivated: integer({ mode: "boolean" }).notNull().default(false),
});

export const sessions = sqliteTable("sessions", {
  /** SHA-256 of the token, in hex. The token itself is never stored. */
  tokenHash: text("token_hash").primaryKey(),
  workerId: integer("worker_id")
    .notNull()
    .references(() => workers.id),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
});
