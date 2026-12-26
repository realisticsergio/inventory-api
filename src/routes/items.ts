import type { RequestHandler } from "express";
import type { Db } from "../db/client.ts";
import { sendError } from "../errors.ts";
import { createItem, findItem, newItemSchema } from "../items.ts";

/** Returns undefined for anything but the form in which the API sends ids. */
function parseId(text: string): number | undefined {
  return /^[1-9]\d*$/.test(text) ? Number(text) : undefined;
}

export function createItemHandler(db: Db): RequestHandler {
  return (req, res) => {
    const input = newItemSchema.safeParse(req.body);
    if (!input.success) {
      const messages = input.error.issues.map((issue) => issue.message);
      sendError(res, 400, "invalid_request", messages.join(" "));
      return;
    }
    const item = createItem(db, input.data);
    if (!item) {
      sendError(
        res,
        409,
        "sku_taken",
        `Another Item already has the SKU "${input.data.sku}".`,
      );
      return;
    }
    res.status(201).json(item);
  };
}

export function viewItemHandler(db: Db): RequestHandler<{ id: string }> {
  return (req, res) => {
    const id = parseId(req.params.id);
    const item = id === undefined ? undefined : findItem(db, id);
    if (!item) {
      sendError(res, 404, "not_found", "There is no such Item.");
      return;
    }
    res.json(item);
  };
}
