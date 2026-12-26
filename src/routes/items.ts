import type { RequestHandler, Response } from "express";
import type { Db } from "../db/client.ts";
import { sendError, sendInvalidInput } from "../errors.ts";
import {
  changeItem,
  createItem,
  deleteItem,
  FRACTIONAL_MIN_STOCK_MESSAGE,
  findItem,
  itemChangesSchema,
  itemsQuerySchema,
  listItems,
  newItemSchema,
} from "../items.ts";
import { currentWorker } from "../middleware/authentication.ts";
import {
  idempotencyKeySchema,
  listMovements,
  type MovementType,
  movementsQuerySchema,
  newMovementSchema,
  recordMovement,
} from "../movements.ts";

/** Returns undefined for anything but the form in which the API sends ids. */
function parseId(text: string): number | undefined {
  return /^[1-9]\d*$/.test(text) ? Number(text) : undefined;
}

function sendNoSuchItem(res: Response): void {
  sendError(res, 404, "not_found", "There is no such Item.");
}

function sendSkuTaken(res: Response, sku: string | undefined): void {
  sendError(
    res,
    409,
    "sku_taken",
    `Another Item already has the SKU "${sku}".`,
  );
}

function sendItemHasMovements(res: Response, consequence: string): void {
  sendError(
    res,
    409,
    "item_has_movements",
    `The Item has Movements, so ${consequence}.`,
  );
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
      sendSkuTaken(res, input.data.sku);
      return;
    }
    res.status(201).json(item);
  };
}

export function listItemsHandler(db: Db): RequestHandler {
  return (req, res) => {
    const query = itemsQuerySchema.safeParse(req.query);
    if (!query.success) {
      sendInvalidInput(res, query.error);
      return;
    }
    res.json(listItems(db, query.data));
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

export function changeItemHandler(db: Db): RequestHandler<{ id: string }> {
  return (req, res) => {
    const input = itemChangesSchema.safeParse(req.body);
    if (!input.success) {
      sendInvalidInput(res, input.error);
      return;
    }
    const id = parseId(req.params.id);
    const result =
      id === undefined ? "no_such_item" : changeItem(db, id, input.data);
    switch (result) {
      case "no_such_item":
        sendNoSuchItem(res);
        return;
      case "fractional_min_stock":
        sendError(res, 400, "invalid_request", FRACTIONAL_MIN_STOCK_MESSAGE);
        return;
      case "item_has_movements":
        sendItemHasMovements(res, "its Unit cannot change");
        return;
      case "sku_taken":
        sendSkuTaken(res, input.data.sku);
        return;
      default:
        res.json(result);
    }
  };
}

export function deleteItemHandler(db: Db): RequestHandler<{ id: string }> {
  return (req, res) => {
    const id = parseId(req.params.id);
    const refusal = id === undefined ? "no_such_item" : deleteItem(db, id);
    if (refusal === "no_such_item") {
      sendNoSuchItem(res);
      return;
    }
    if (refusal === "item_has_movements") {
      sendItemHasMovements(res, "it cannot be deleted");
      return;
    }
    res.status(204).end();
  };
}

export function listMovementsHandler(db: Db): RequestHandler<{ id: string }> {
  return (req, res) => {
    const query = movementsQuerySchema.safeParse(req.query);
    if (!query.success) {
      sendInvalidInput(res, query.error);
      return;
    }
    const itemId = parseId(req.params.id);
    const page =
      itemId === undefined ? undefined : listMovements(db, itemId, query.data);
    if (!page) {
      sendNoSuchItem(res);
      return;
    }
    res.json(page);
  };
}

export function recordMovementHandler({
  type,
  db,
  now,
}: {
  type: MovementType;
  db: Db;
  now: () => number;
}): RequestHandler<{ id: string }> {
  return (req, res) => {
    const key = idempotencyKeySchema.safeParse(req.get("Idempotency-Key"));
    if (!key.success) {
      sendInvalidInput(res, key.error);
      return;
    }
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
    const result = recordMovement(db, {
      type,
      itemId,
      worker,
      now,
      idempotencyKey: key.data,
      ...input.data,
    });
    if (result === "idempotency_key_reused") {
      sendError(
        res,
        409,
        "idempotency_key_reused",
        "This Idempotency-Key was already used for a different Movement.",
      );
      return;
    }
    if (result === "no_such_item") {
      sendNoSuchItem(res);
      return;
    }
    if (result === "fractional_pieces") {
      sendError(res, 400, "invalid_request", "quantity must be whole for pcs.");
      return;
    }
    if ("availableStock" in result) {
      const { availableStock, unit } = result;
      sendError(
        res,
        409,
        "insufficient_stock",
        `The Write-off is larger than Stock. Available: ${availableStock} ${unit}.`,
      );
      return;
    }
    res.status(201).json(result);
  };
}
