import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Queries } from "./db/client.ts";
import { items, UNITS } from "./db/schema.ts";
import {
  fitsUnit,
  fromThousandths,
  quantitySchema,
  toThousandths,
} from "./quantities.ts";

const NAME_MESSAGE = "name must be text of 1 to 200 characters.";
const SKU_MESSAGE =
  "sku must be text of 1 to 64 characters, without control characters.";

// Both patterns refuse \p{Cs}, half of a character: SQLite cannot store it.

/** What an Admin sends to create an Item. */
export const newItemSchema = z
  .strictObject(
    {
      name: z
        .string(NAME_MESSAGE)
        .trim()
        .regex(/^\P{Cs}{1,200}$/u, NAME_MESSAGE),
      sku: z
        .string(SKU_MESSAGE)
        // Not in SQLite, which changes the case of ASCII letters only.
        .transform((sku) => sku.trim().toUpperCase().normalize("NFC"))
        // Checked last, because normalization can change the length.
        .pipe(z.string().regex(/^[^\p{Cc}\p{Cs}]{1,64}$/u, SKU_MESSAGE)),
      unit: z.enum(UNITS, `unit must be one of ${UNITS.join(", ")}.`),
      minStock: quantitySchema("minStock").default(0),
    },
    {
      error: (issue) =>
        issue.code === "unrecognized_keys"
          ? `Unknown fields: ${issue.keys.join(", ")}.`
          : "Send a JSON object.",
    },
  )
  .refine(({ minStock, unit }) => fitsUnit(minStock, unit), {
    error: "minStock must be whole for pcs.",
  });

export type NewItem = z.output<typeof newItemSchema>;

/** Converts a stored Item to the form that clients see. */
function presentItem(row: typeof items.$inferSelect) {
  const stockThousandths = 0; // Nothing records Movements yet.
  return {
    id: row.id,
    name: row.name,
    sku: row.sku,
    unit: row.unit,
    minStock: fromThousandths(row.minStockThousandths),
    stock: fromThousandths(stockThousandths),
    needsReorder: stockThousandths < row.minStockThousandths,
  };
}

export type Item = ReturnType<typeof presentItem>;

/** Returns undefined, and creates nothing, if the SKU is already taken. */
export function createItem(
  db: Queries,
  { minStock, ...fields }: NewItem,
): Item | undefined {
  const row = db
    .insert(items)
    .values({ ...fields, minStockThousandths: toThousandths(minStock) })
    .onConflictDoNothing({ target: items.sku })
    .returning()
    .get();
  return row && presentItem(row);
}

export function findItem(db: Queries, id: number): Item | undefined {
  const row = db.select().from(items).where(eq(items.id, id)).get();
  return row && presentItem(row);
}
