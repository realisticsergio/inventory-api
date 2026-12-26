import { readConfig } from "../config.ts";
import { migrateDatabase, openDatabase } from "./client.ts";

const db = openDatabase(readConfig().DATABASE_PATH);
migrateDatabase(db);
db.$client.close();
