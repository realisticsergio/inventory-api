import { eq, gt } from "drizzle-orm";
import { z } from "zod";
import type { Queries } from "./db/client.ts";
import { items, movements, UNITS } from "./db/schema.ts";
import { type PageQuery, pageQuerySchema, toPage } from "./pages.ts";
import {
  fitsUnit,
  fromThousandths,
  quantitySchema,
  toThousandths,
} from "./quantities.ts";
import { bodySchema } from "./request-body.ts";
import { stockThousandths } from "./stock.ts";

const NAME_MESSAGE = "name must be text of 1 to 200 characters.";
const SKU_MESSAGE =
  "sku must be text of 1 to 64 characters, without control characters.";

// The patterns of the SKU and the name refuse \p{Cs}, half of a character:
// SQLite cannot store it.

/** A SKU in the form in which it is stored. */
const storedSkuSchema = z
  .string()
  .regex(/^[^\p{Cc}\p{Cs}]{1,64}$/u, SKU_MESSAGE);

/** What an Admin sends to create an Item. */
export const newItemSchema = bodySchema({
  name: z
    .string(NAME_MESSAGE)
    .trim()
    .regex(/^\P{Cs}{1,200}$/u, NAME_MESSAGE),
  sku: z
    .string(SKU_MESSAGE)
    // Not in SQLite, which changes the case of ASCII letters only.
    .transform((sku) => sku.trim().toUpperCase().normalize("NFC"))
    // Checked last, because normalization can change the length.
    .pipe(storedSkuSchema),
  unit: z.enum(UNITS, `unit must be one of ${UNITS.join(", ")}.`),
  minStock: quantitySchema("minStock", { allowZero: true }).default(0),
}).refine(({ minStock, unit }) => fitsUnit(minStock, unit), {
  error: "minStock must be whole for pcs.",
});

/** What a Worker sends to list Items, which are sorted by SKU. */
export const itemsQuerySchema = pageQuerySchema(storedSkuSchema);

export type NewItem = z.output<typeof newItemSchema>;

/** Converts a stored Item to the form that clients see. */
function presentItem(row: typeof items.$inferSelect, stockThousandths: number) {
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
  return row && presentItem(row, 0);
}

function selectItems(db: Queries) {
  return (
    db
      .select({ item: items, stockThousandths })
      .from(items)
      .leftJoin(movements, eq(movements.itemId, items.id))
      // Unique like the id, but lets a list sorted by SKU stop at its limit
      // instead of first calculating the Stock of every Item.
      .groupBy(items.sku)
  );
}

export function findItem(db: Queries, id: number): Item | undefined {
  const row = selectItems(db).where(eq(items.id, id)).get();
  return row && presentItem(row.item, row.stockThousandths);
}

export function listItems(
  db: Queries,
  { limit, cursor }: PageQuery<string>,
): { items: Item[]; nextCursor: string | null } {
  const found = selectItems(db)
    .where(cursor === undefined ? undefined : gt(items.sku, cursor))
    // SQLite compares UTF-8 bytes, which is the order of code points.
    .orderBy(items.sku)
    .limit(limit + 1)
    .all();
  const { rows, nextCursor } = toPage(found, limit, (row) => row.item.sku);
  return {
    items: rows.map((row) => presentItem(row.item, row.stockThousandths)),
    nextCursor,
  };
}
