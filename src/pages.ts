import { z } from "zod";

const MAX_LIMIT = 200;
const DEFAULT_LIMIT = 50;
const LIMIT_MESSAGE = `limit must be a whole number from 1 to ${MAX_LIMIT}.`;
const CURSOR_MESSAGE = "cursor must be the nextCursor of the previous page.";

/** Hides the position, so that clients do not rely on what it contains. */
function encodeCursor(position: string): string {
  return Buffer.from(position).toString("base64url");
}

function decodeCursor(cursor: string): string {
  return Buffer.from(cursor, "base64url").toString();
}

/**
 * The query parameters of a list in pages. The cursor holds the position of
 * the last row already sent: the value that the list is sorted by.
 */
export function pageQuerySchema<Position>(
  positionSchema: z.ZodType<Position, string>,
) {
  return z.object({
    limit: z
      .string(LIMIT_MESSAGE)
      .regex(/^[1-9]\d*$/, LIMIT_MESSAGE)
      .transform(Number)
      .pipe(z.number(LIMIT_MESSAGE).max(MAX_LIMIT, LIMIT_MESSAGE))
      .default(DEFAULT_LIMIT),
    cursor: z
      .string(CURSOR_MESSAGE)
      // Decoding skips or replaces what is invalid instead of failing.
      .refine(
        (cursor) => encodeCursor(decodeCursor(cursor)) === cursor,
        CURSOR_MESSAGE,
      )
      .transform((cursor, context) => {
        const position = positionSchema.safeParse(decodeCursor(cursor));
        if (!position.success) {
          context.addIssue(CURSOR_MESSAGE);
          return z.NEVER;
        }
        return position.data;
      })
      .optional(),
  });
}

export type PageQuery<Position> = z.output<
  ReturnType<typeof pageQuerySchema<Position>>
>;

/**
 * Makes a page from the rows after the cursor. Select `limit + 1` of them:
 * the extra one is not sent but tells that there is another page.
 */
export function toPage<Row>(
  rows: Row[],
  limit: number,
  positionOf: (row: Row) => string,
): { rows: Row[]; nextCursor: string | null } {
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  const hasMore = rows.length > limit;
  return {
    rows: page,
    nextCursor: hasMore && last ? encodeCursor(positionOf(last)) : null,
  };
}
