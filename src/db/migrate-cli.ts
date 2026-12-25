import { loadConfig } from "../config.ts";
import { migrateDatabase, openDatabase } from "./client.ts";

const db = openDatabase(loadConfig(process.env).DATABASE_PATH);
migrateDatabase(db);
db.$client.close();
