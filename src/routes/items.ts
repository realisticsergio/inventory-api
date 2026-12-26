import type { RequestHandler, Response } from "express";
import type { Db } from "../db/client.ts";
import { sendError, sendInvalidInput } from "../errors.ts";
import { createItem, findItem, newItemSchema } from "../items.ts";
import { currentWorker } from "../middleware/authentication.ts";
import { newMovementSchema, recordReceipt } from "../movements.ts";

/** Returns undefined for anything but the form in which the API sends ids. */
function parseId(text: string): number | undefined {
  return /^[1-9]\d*$/.test(text) ? Number(text) : undefined;
}

function sendNoSuchItem(res: Response): void {
  sendError(res, 404, "not_found", "There is no such Item.");
}

export function createItemHandler(db: Db): RequestHandler {
  return (req, res) => {
    const input = newItemSchema.safeParse(req.body);
    if (!input.success) {
      sendInvalidInput(res, input.error);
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
      sendNoSuchItem(res);
      return;
    }
    res.json(item);
  };
}

export function recordReceiptHandler({
  db,
  now,
}: {
  db: Db;
  now: () => number;
}): RequestHandler<{ id: string }> {
  return (req, res) => {
    const input = newMovementSchema.safeParse(req.body);
    if (!input.success) {
      sendInvalidInput(res, input.error);
      return;
    }
    const itemId = parseId(req.params.id);
    if (itemId === undefined) {
      sendNoSuchItem(res);
      return;
    }
    const worker = currentWorker(res);
    const result = recordReceipt(db, { itemId, worker, now, ...input.data });
    if (result === "no_such_item") {
      sendNoSuchItem(res);
      return;
    }
    if (result === "fractional_pieces") {
      sendError(res, 400, "invalid_request", "quantity must be whole for pcs.");
      return;
    }
    res.status(201).json(result);
  };
}
