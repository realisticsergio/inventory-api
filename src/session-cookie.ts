import type { Request, Response } from "express";

const COOKIE_NAME = "session";

export function setSessionCookie(
  res: Response,
  session: { token: string; expiresAt: Date },
  secure: boolean,
): void {
  res.cookie(COOKIE_NAME, session.token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure,
    expires: session.expiresAt,
  });
}

export function readSessionToken(req: Request): string | undefined {
  const prefix = `${COOKIE_NAME}=`;
  // Tokens are base64url, so the value needs no decoding.
  return req.headers.cookie
    ?.split(";")
    .map((pair) => pair.trim())
    .find((pair) => pair.startsWith(prefix))
    ?.slice(prefix.length);
}
