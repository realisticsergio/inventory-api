import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { migrateDatabase, openDatabase } from "../src/db/client.ts";

it("creates the database file in a missing directory and migrates it repeatedly", (t) => {
  const root = mkdtempSync(join(tmpdir(), "inventory-api-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const path = join(root, "nested", "test.db");

  const db = openDatabase(path);
  try {
    migrateDatabase(db);
    migrateDatabase(db);
    assert.ok(existsSync(path));
  } finally {
    db.$client.close();
  }
});
