// Run `npm run db:generate` after changing the tables.
import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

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

export const UNITS = ["pcs", "kg", "l", "m"] as const;

export const items = sqliteTable("items", {
  // AUTOINCREMENT, so that the id of a deleted Item is never reused.
  id: integer().primaryKey({ autoIncrement: true }),
  name: text().notNull(),
  /** Always normalized, so that uniqueness ignores letter case. */
  sku: text().notNull().unique(),
  unit: text({ enum: UNITS }).notNull(),
  minStockThousandths: integer("min_stock").notNull().default(0),
});

/** `src/stock.ts` decides how each type changes Stock. */
export const MOVEMENT_TYPES = ["receipt", "write_off"] as const;

/** Rows are never changed or deleted, see docs/adr/0001-immutable-movements.md. */
export const movements = sqliteTable(
  "movements",
  {
    id: integer().primaryKey(),
    itemId: integer("item_id")
      .notNull()
      .references(() => items.id),
    type: text({ enum: MOVEMENT_TYPES }).notNull(),
    quantityThousandths: integer("quantity").notNull(),
    workerId: integer("worker_id")
      .notNull()
      .references(() => workers.id),
    recordedAt: integer("recorded_at", { mode: "timestamp_ms" }).notNull(),
    comment: text(),
    /** Null if the Worker sent none. Nulls do not count as repeated. */
    idempotencyKey: text("idempotency_key"),
  },
  (table) => [
    index("movements_item_id_index").on(table.itemId),
    uniqueIndex("movements_worker_id_idempotency_key_unique").on(
      table.workerId,
      table.idempotencyKey,
    ),
  ],
);
