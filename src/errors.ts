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
