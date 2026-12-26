import { z } from "zod";
import type { UNITS } from "./db/schema.ts";

/** Quantities are stored as whole thousandths, so that sums are exact. */
const SCALE = 1000;
const MAX_QUANTITY = 1_000_000;

/** Rounds away the floating-point error: 1.005 * 1000 is not quite 1005. */
export function toThousandths(quantity: number): number {
  return Math.round(quantity * SCALE);
}

export function fromThousandths(thousandths: number): number {
  return thousandths / SCALE;
}

/** A quantity up to the limit that can be stored without rounding. */
export function quantitySchema(
  field: string,
  { allowZero }: { allowZero: boolean },
) {
  const range = allowZero
    ? `from 0 to ${MAX_QUANTITY}`
    : `above 0 and at most ${MAX_QUANTITY}`;
  const message = `${field} must be a number ${range} with at most 3 decimal places.`;
  const number = z.number(message);
  return (allowZero ? number.min(0, message) : number.positive(message))
    .max(MAX_QUANTITY, message)
    .refine(
      (quantity) => fromThousandths(toThousandths(quantity)) === quantity,
      message,
    );
}

/** Pieces cannot be divided; every other Unit can. */
export function fitsUnit(
  quantity: number,
  unit: (typeof UNITS)[number],
): boolean {
  return unit !== "pcs" || Number.isInteger(quantity);
}
