import express, { type ErrorRequestHandler } from "express";
import { sendError } from "../errors.ts";

/** Answers `400` if the parser blames the request, not the server. */
const rejectUnreadableBody: ErrorRequestHandler = (err, _req, res, next) => {
  if (err.status >= 400 && err.status < 500) {
    // Not logged: the error can carry the raw body, and so a password.
    sendError(
      res,
      400,
      "invalid_request",
      "The request body could not be read.",
    );
    return;
  }
  next(err);
};

/** Parses a JSON body. Use it instead of `express.json()` alone. */
export const jsonBody = [express.json(), rejectUnreadableBody];
