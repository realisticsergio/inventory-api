import { and, eq, gt, ne } from "drizzle-orm";
import { z } from "zod";
import type { Db, Queries } from "./db/client.ts";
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

const itemFields = {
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
  minStock: quantitySchema("minStock", { allowZero: true }),
};

export const FRACTIONAL_MIN_STOCK_MESSAGE = "minStock must be whole for pcs.";

/** What an Admin sends to create an Item. */
export const newItemSchema = bodySchema({
  ...itemFields,
  minStock: itemFields.minStock.default(0),
}).refine(({ minStock, unit }) => fitsUnit(minStock, unit), {
  error: FRACTIONAL_MIN_STOCK_MESSAGE,
});

/** What an Admin sends to change an Item: only the fields to change. */
export const itemChangesSchema = bodySchema({
  name: itemFields.name.optional(),
  sku: itemFields.sku.optional(),
  unit: itemFields.unit.optional(),
  minStock: itemFields.minStock.optional(),
}).refine((changes) => Object.keys(changes).length > 0, {
  error: "Send at least one field to change.",
});

/** What a Worker sends to list Items, which are sorted by SKU. */
export const itemsQuerySchema = pageQuerySchema(storedSkuSchema);

export type NewItem = z.output<typeof newItemSchema>;

export type ItemChanges = z.output<typeof itemChangesSchema>;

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

function hasMovements(db: Queries, itemId: number): boolean {
  const movement = db
    .select({ id: movements.id })
    .from(movements)
    .where(eq(movements.itemId, itemId))
    .limit(1)
    .get();
  return movement !== undefined;
}

/** Returns the changed Item, or the reason why nothing was changed. */
export function changeItem(
  db: Db,
  id: number,
  changes: ItemChanges,
):
  | Item
  | "no_such_item"
  | "fractional_min_stock"
  | "item_has_movements"
  | "sku_taken" {
  return db.transaction(
    (tx) => {
      const found = selectItems(tx).where(eq(items.id, id)).get();
      if (!found) {
        return "no_such_item";
      }
      const { item, stockThousandths } = found;
      const {
        name = item.name,
        sku = item.sku,
        unit = item.unit,
        minStock = fromThousandths(item.minStockThousandths),
      } = changes;
      if (!fitsUnit(minStock, unit)) {
        return "fractional_min_stock";
      }
      if (unit !== item.unit && hasMovements(tx, id)) {
        return "item_has_movements";
      }
      const skuOwner = tx
        .select({ id: items.id })
        .from(items)
        .where(and(eq(items.sku, sku), ne(items.id, id)))
        .get();
      if (skuOwner) {
        return "sku_taken";
      }
      const row = tx
        .update(items)
        .set({ name, sku, unit, minStockThousandths: toThousandths(minStock) })
        .where(eq(items.id, id))
        .returning()
        .get();
      return presentItem(row, stockThousandths);
    },
    // Takes the write lock before reading, so that a simultaneous first
    // Movement cannot slip past the check.
    { behavior: "immediate" },
  );
}

/** Returns undefined, or the reason why the Item was not deleted. */
export function deleteItem(
  db: Db,
  id: number,
): "no_such_item" | "item_has_movements" | undefined {
  return db.transaction(
    (tx) => {
      if (hasMovements(tx, id)) {
        return "item_has_movements";
      }
      const { changes } = tx.delete(items).where(eq(items.id, id)).run();
      return changes === 0 ? "no_such_item" : undefined;
    },
    // Takes the write lock before reading, as in `changeItem`.
    { behavior: "immediate" },
  );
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
