import type { RequestHandler } from "express";
import { sendError } from "../errors.ts";

/** Rejects callers without a Session. Nobody can log in yet, so that is everyone. */
export const requireSession: RequestHandler = (_req, res) => {
  sendError(res, 401, "unauthenticated", "A Session is required.");
};
