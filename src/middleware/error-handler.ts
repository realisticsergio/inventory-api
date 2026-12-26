import type { ErrorRequestHandler } from "express";
import { sendError } from "../errors.ts";

/** Whether Express or its body parser blames the request, not the server. */
function isInvalidRequest(err: unknown): boolean {
  const status = err instanceof Error && "status" in err ? err.status : 500;
  return typeof status === "number" && status >= 400 && status < 500;
}

/**
 * Answers a request that could not be read with `400`. Logs any other failure
 * and answers without revealing its details.
 */
export const handleError: ErrorRequestHandler = (err, req, res, next) => {
  if (isInvalidRequest(err) && !res.headersSent) {
    // Not logged: the error can carry the raw body, and so a password.
    sendError(res, 400, "invalid_request", "The request could not be read.");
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
