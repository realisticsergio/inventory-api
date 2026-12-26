import type { CookieOptions, Request, Response } from "express";

const COOKIE_NAME = "session";

/** Shared, because browsers may ignore a clearing cookie that differs. */
function cookieAttributes(secure: boolean): CookieOptions {
  return { httpOnly: true, sameSite: "lax", path: "/", secure };
}

export function setSessionCookie(
  res: Response,
  session: { token: string; expiresAt: Date },
  secure: boolean,
): void {
  res.cookie(COOKIE_NAME, session.token, {
    ...cookieAttributes(secure),
    expires: session.expiresAt,
  });
}

export function clearSessionCookie(res: Response, secure: boolean): void {
  res.clearCookie(COOKIE_NAME, cookieAttributes(secure));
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
