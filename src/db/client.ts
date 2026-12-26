import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";

const MIGRATIONS_FOLDER = join(import.meta.dirname, "../../drizzle");

export type Db = ReturnType<typeof openDatabase>;

/** What both a database and an open transaction can do. */
export type Queries = Pick<Db, "select" | "insert" | "update" | "delete">;

export function openDatabase(path: string) {
  if (path !== ":memory:") {
    // better-sqlite3 creates the file but not its parent directory.
    mkdirSync(dirname(path), { recursive: true });
  }
  const sqlite = new Database(path);
  // SQLite leaves foreign keys unenforced unless each connection opts in.
  sqlite.pragma("foreign_keys = ON");
  return drizzle({ client: sqlite });
}

export function migrateDatabase(db: Db): void {
  migrate(db, { migrationsFolder: MIGRATIONS_FOLDER });
}
