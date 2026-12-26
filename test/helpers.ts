import assert from "node:assert/strict";
import type { Express } from "express";
import request, { type Response } from "supertest";
import type { Db } from "../src/db/client.ts";
import { createWorker, type Worker } from "../src/workers.ts";

export const PASSWORD = "correct horse battery";

/** Creates a Worker whose password is `PASSWORD`. */
export const addWorker = (db: Db, username: string, role: Worker["role"]) =>
  createWorker(db, { username, role, password: PASSWORD });

/** Sends a login request, by default with the right password. */
export const logIn = (app: Express, username: string, password = PASSWORD) =>
  request(app).post("/auth/login").send({ username, password });

/** The `Set-Cookie` header of a response that must have one. */
export function setCookieHeader(res: Response): string {
  const header = res.get("Set-Cookie")?.[0];
  assert.ok(header, "expected a Set-Cookie header");
  return header;
}

/** The `Cookie` header a browser would send back after this response. */
export function sessionCookie(res: Response): string {
  const [cookie = ""] = setCookieHeader(res).split(";");
  assert.match(cookie, /^session=./);
  return cookie;
}

/** Logs in and returns the `Cookie` header a browser would send back. */
export const startSession = async (app: Express, username: string) =>
  sessionCookie(await logIn(app, username).expect(200));

/** Checks for an error in the shape that every endpoint shares. */
export function assertError(res: Response, status: number, code: string) {
  assert.equal(res.status, status);
  assert.equal(res.body.error.code, code);
  assert.equal(typeof res.body.error.message, "string");
}

/** Sends requests that carry this `Cookie` header. */
export const withCookie = (app: Express, cookie: string) => ({
  get: (path: string) => request(app).get(path).set("Cookie", cookie),
  post: (path: string) => request(app).post(path).set("Cookie", cookie),
  patch: (path: string) => request(app).patch(path).set("Cookie", cookie),
  delete: (path: string) => request(app).delete(path).set("Cookie", cookie),
});
