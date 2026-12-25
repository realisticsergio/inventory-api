import { sql } from "drizzle-orm";
import { Router } from "express";
import type { Db } from "../db/client.ts";

export function healthRouter(db: Db): Router {
  const router = Router();

  router.get("/health", (req, res) => {
    try {
      db.get(sql`select 1`);
      res.json({ status: "ok" });
    } catch (err) {
      req.log.error({ err }, "health check failed");
      res.status(503).json({ status: "error" });
    }
  });

  return router;
}
