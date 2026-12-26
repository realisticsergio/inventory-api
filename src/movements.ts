import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "./db/client.ts";
import { items, movements } from "./db/schema.ts";
import {
  fitsUnit,
  fromThousandths,
  quantitySchema,
  toThousandths,
} from "./quantities.ts";
import { bodySchema } from "./request-body.ts";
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

/** Returns the recorded Receipt, or the reason why nothing was recorded. */
export function recordReceipt(
  db: Db,
  {
    itemId,
    worker,
    now,
    quantity,
    comment,
  }: NewMovement & { itemId: number; worker: Worker; now: () => number },
): Movement | "no_such_item" | "fractional_pieces" {
  return db.transaction(
    (tx) => {
      const item = tx
        .select({ unit: items.unit })
        .from(items)
        .where(eq(items.id, itemId))
        .get();
      if (!item) {
        return "no_such_item";
      }
      if (!fitsUnit(quantity, item.unit)) {
        return "fractional_pieces";
      }
      const row = tx
        .insert(movements)
        .values({
          itemId,
          type: "receipt",
          quantityThousandths: toThousandths(quantity),
          workerId: worker.id,
          recordedAt: new Date(now()),
          comment,
        })
        .returning()
        .get();
      return presentMovement(row, worker.username);
    },
    // Takes the write lock before reading, so that the Item cannot change or
    // disappear between the checks and the recording.
    { behavior: "immediate" },
  );
}
