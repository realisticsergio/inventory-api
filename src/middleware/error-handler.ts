import type { ErrorRequestHandler } from "express";
import { sendError } from "../errors.ts";

/** Whether the body parser blames the request, not the server. */
function isUnreadableBody(err: unknown): boolean {
  return (
    err instanceof Error &&
    // Only body parser errors have a type, such as "entity.parse.failed".
    "type" in err &&
    typeof err.type === "string" &&
    "status" in err &&
    typeof err.status === "number" &&
    err.status >= 400 &&
    err.status < 500
  );
}

/**
 * Answers a request whose body could not be read with `400`. Logs any other failure
 * and answers without revealing its details.
 */
export const handleError: ErrorRequestHandler = (err, req, res, next) => {
  if (isUnreadableBody(err) && !res.headersSent) {
    // Not logged: the error can carry the raw body, and so a password.
    sendError(
      res,
      400,
      "invalid_request",
      "The request body could not be read.",
    );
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
