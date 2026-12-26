import type { ErrorRequestHandler } from "express";
import { sendError } from "../errors.ts";

/**
 * Logs an unexpected failure and answers without revealing its details. An
 * address that cannot be decoded is not a failure: nothing can be there.
 */
export const handleError: ErrorRequestHandler = (err, req, res, next) => {
  if (err instanceof URIError && "status" in err && err.status === 400) {
    // Express could not decode a parameter in the address, such as "%ZZ".
    sendError(res, 404, "not_found", "There is nothing at this address.");
    return;
  }
  req.log.error({ err }, "unexpected failure");
  if (res.headersSent) {
    // Too late for an error body: let Express close the connection.
    next(err);
    return;
  }
  sendError(res, 500, "internal_error", "Something went wrong.");
};
