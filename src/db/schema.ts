// Run `npm run db:generate` after changing the tables.
import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const ROLES = ["admin", "storekeeper"] as const;

export const workers = sqliteTable("workers", {
  id: integer().primaryKey(),
  /** Always lowercase, so that uniqueness ignores letter case. */
  username: text().notNull().unique(),
  passwordHash: text("password_hash").notNull(),
  role: text({ enum: ROLES }).notNull(),
});
