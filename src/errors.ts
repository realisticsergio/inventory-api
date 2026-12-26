import type { Response } from "express";

/** Sends an error in the shape shared by every endpoint except `GET /health`. */
export function sendError(
  res: Response,
  status: number,
  code: string,
  message: string,
): void {
  res.status(status).json({ error: { code, message } });
}

/** The answer for an address where there is nothing. */
export function sendNoSuchAddress(res: Response): void {
  sendError(res, 404, "not_found", "There is nothing at this address.");
}
