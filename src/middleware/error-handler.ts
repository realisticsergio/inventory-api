import type { ErrorRequestHandler } from "express";
import { sendError } from "../errors.ts";

/** Logs an unexpected failure and answers without revealing its details. */
export const handleError: ErrorRequestHandler = (err, req, res, next) => {
  req.log.error({ err }, "unexpected failure");
  if (res.headersSent) {
    // Too late for an error body: let Express close the connection.
    next(err);
    return;
  }
  sendError(res, 500, "internal_error", "Something went wrong.");
};
