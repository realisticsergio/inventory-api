import { sql } from "drizzle-orm";
import { movements } from "./db/schema.ts";

/** Stock in thousandths, for a query that groups Movements by Item. */
export const stockThousandths = sql<number>`coalesce(sum(case ${movements.type} when 'receipt' then ${movements.quantityThousandths} when 'write_off' then -${movements.quantityThousandths} end), 0)`;
