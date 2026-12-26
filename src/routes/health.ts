import { sql } from "drizzle-orm";
import type { RequestHandler } from "express";
import type { Db } from "../db/client.ts";

export function healthHandler(db: Db): RequestHandler {
  return (req, res) => {
    try {
      db.get(sql`select 1`);
      res.json({ status: "ok" });
    } catch (err) {
      req.log.error({ err }, "health check failed");
      res.status(503).json({ status: "error" });
    }
  };
}
