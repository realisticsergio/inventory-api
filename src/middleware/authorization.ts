import type { RequestHandler } from "express";
import { sendError } from "../errors.ts";
import { currentWorker } from "./authentication.ts";

/** Rejects Workers who are not Admins. Only for use behind `requireSession`. */
export const requireAdmin: RequestHandler = (_req, res, next) => {
  if (currentWorker(res).role !== "admin") {
    sendError(res, 403, "forbidden", "Only an Admin may do this.");
    return;
  }
  next();
};
