import type { Response } from "express";
import type { z } from "zod";

/** Sends an error in the shape shared by every endpoint except `GET /health`. */
export function sendError(
  res: Response,
  status: number,
  code: string,
  message: string,
): void {
  res.status(status).json({ error: { code, message } });
}

/** The answer to input that breaks the rules, naming every problem once. */
export function sendInvalidInput(res: Response, error: z.ZodError): void {
  // One value can break several rules that share a message.
  const messages = new Set(error.issues.map((issue) => issue.message));
  sendError(res, 400, "invalid_request", [...messages].join(" "));
}

/** The answer for an address where there is nothing. */
export function sendNoSuchAddress(res: Response): void {
  sendError(res, 404, "not_found", "There is nothing at this address.");
}
