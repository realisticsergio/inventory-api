import { and, desc, eq, lt } from "drizzle-orm";
import { z } from "zod";
import type { Db, Queries } from "./db/client.ts";
import {
  items,
  type MOVEMENT_TYPES,
  movements,
  type UNITS,
  workers,
} from "./db/schema.ts";
import { type PageQuery, pageQuerySchema, toPage } from "./pages.ts";
import {
  fitsUnit,
  fromThousandths,
  quantitySchema,
  toThousandths,
} from "./quantities.ts";
import { bodySchema } from "./request-body.ts";
import { stockThousandths } from "./stock.ts";
import type { Worker } from "./workers.ts";

const COMMENT_MESSAGE = "comment must be text of at most 500 characters.";

/** What a Worker sends to record a Movement. */
export const newMovementSchema = bodySchema({
  quantity: quantitySchema("quantity", { allowZero: false }),
  comment: z
    .string(COMMENT_MESSAGE)
    .trim()
    // Refuses \p{Cs}, half of a character: SQLite cannot store it.
    .regex(/^\P{Cs}{0,500}$/u, COMMENT_MESSAGE)
    .nullish()
    .transform((comment) => comment || null),
});

const KEY_MESSAGE =
  "Idempotency-Key must be 1 to 255 visible ASCII characters without spaces.";

/** The optional header that makes recording a Movement safe to repeat. */
export const idempotencyKeySchema = z
  .string()
  // "!" to "~" is the range of visible ASCII characters.
  .regex(/^[!-~]{1,255}$/, KEY_MESSAGE)
  .optional();

/** What a Worker sends to list Movements, which are sorted by id. */
export const movementsQuerySchema = pageQuerySchema(
  z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    // Refuses numbers too large to be exact.
    .pipe(z.int()),
);

export type MovementType = (typeof MOVEMENT_TYPES)[number];

export type NewMovement = z.output<typeof newMovementSchema>;

/** Converts a stored Movement to the form that clients see. */
function presentMovement(
  row: typeof movements.$inferSelect,
  recordedBy: string,
) {
  return {
    id: row.id,
    type: row.type,
    quantity: fromThousandths(row.quantityThousandths),
    comment: row.comment,
    recordedAt: row.recordedAt.toISOString(),
    recordedBy,
  };
}

export type Movement = ReturnType<typeof presentMovement>;

/** Why a Write-off larger than Stock was not recorded. */
export type InsufficientStock = {
  availableStock: number;
  unit: (typeof UNITS)[number];
};

/** Keys belong to Workers: two of them may use the same one. */
function findByIdempotencyKey(
  db: Queries,
  workerId: number,
  idempotencyKey: string,
): typeof movements.$inferSelect | undefined {
  return db
    .select()
    .from(movements)
    .where(
      and(
        eq(movements.workerId, workerId),
        eq(movements.idempotencyKey, idempotencyKey),
      ),
    )
    .get();
}

/** Returns the recorded Movement, or the reason why nothing was recorded. */
export function recordMovement(
  db: Db,
  {
    type,
    itemId,
    worker,
    now,
    quantity,
    comment,
    idempotencyKey,
  }: NewMovement & {
    type: MovementType;
    itemId: number;
    worker: Worker;
    now: () => number;
    /** Repeating a key returns the Movement already recorded with it. */
    idempotencyKey?: string | undefined;
  },
):
  | Movement
  | "idempotency_key_reused"
  | "no_such_item"
  | "fractional_pieces"
  | InsufficientStock {
  return db.transaction(
    (tx) => {
      const quantityThousandths = toThousandths(quantity);
      // Before the other checks: Stock may no longer allow a repeated
      // Write-off that was recorded the first time.
      const original =
        idempotencyKey === undefined
          ? undefined
          : findByIdempotencyKey(tx, worker.id, idempotencyKey);
      if (original) {
        const isRepeat =
          original.itemId === itemId &&
          original.type === type &&
          original.quantityThousandths === quantityThousandths &&
          original.comment === comment;
        return isRepeat
          ? presentMovement(original, worker.username)
          : "idempotency_key_reused";
      }
      const item = tx
        .select({ unit: items.unit, stockThousandths })
        .from(items)
        .leftJoin(movements, eq(movements.itemId, items.id))
        .where(eq(items.id, itemId))
        .groupBy(items.id)
        .get();
      if (!item) {
        return "no_such_item";
      }
      if (!fitsUnit(quantity, item.unit)) {
        return "fractional_pieces";
      }
      if (type === "write_off" && quantityThousandths > item.stockThousandths) {
        return {
          availableStock: fromThousandths(item.stockThousandths),
          unit: item.unit,
        };
      }
      const row = tx
        .insert(movements)
        .values({
          itemId,
          type,
          quantityThousandths,
          workerId: worker.id,
          recordedAt: new Date(now()),
          comment,
          idempotencyKey,
        })
        .returning()
        .get();
      return presentMovement(row, worker.username);
    },
    // Takes the write lock before reading, so that neither the Item nor
    // its Stock can change, nor the key be used, between the checks and the
    // recording.
    { behavior: "immediate" },
  );
}

/** Returns undefined if there is no such Item. */
export function listMovements(
  db: Queries,
  itemId: number,
  { limit, cursor }: PageQuery<number>,
): { movements: Movement[]; nextCursor: string | null } | undefined {
  const item = db
    .select({ id: items.id })
    .from(items)
    .where(eq(items.id, itemId))
    .get();
  if (!item) {
    return undefined;
  }
  const found = db
    .select({ movement: movements, recordedBy: workers.username })
    .from(movements)
    .innerJoin(workers, eq(workers.id, movements.workerId))
    .where(
      and(
        eq(movements.itemId, itemId),
        cursor === undefined ? undefined : lt(movements.id, cursor),
      ),
    )
    // Not by time, which can coincide or go back.
    .orderBy(desc(movements.id))
    .limit(limit + 1)
    .all();
  const { rows, nextCursor } = toPage(found, limit, (row) =>
    String(row.movement.id),
  );
  return {
    movements: rows.map((row) => presentMovement(row.movement, row.recordedBy)),
    nextCursor,
  };
}
