import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { SCHEMA_SQL } from "./schema";
import { runMigrations } from "./migrations";

export type DB = Database.Database;

const g = globalThis as unknown as { __restroDb?: DB; __restroDbPath?: string };

export function defaultDbPath(): string {
  return process.env.DATABASE_PATH || path.join(process.cwd(), "data", "restro.db");
}

export function createDb(dbPath: string): DB {
  if (dbPath !== ":memory:") {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new Database(dbPath);
  db.pragma("foreign_keys = ON");
  if (dbPath !== ":memory:") db.pragma("journal_mode = WAL");
  db.pragma("busy_timeout = 5000");
  db.exec(SCHEMA_SQL);
  runMigrations(db);
  return db;
}

export function getDb(): DB {
  const dbPath = defaultDbPath();
  if (!g.__restroDb || g.__restroDbPath !== dbPath) {
    g.__restroDb?.close();
    g.__restroDb = createDb(dbPath);
    g.__restroDbPath = dbPath;
  }
  return g.__restroDb;
}

export function resetDbForTests(dbPath = ":memory:"): DB {
  g.__restroDb?.close();
  g.__restroDb = createDb(dbPath);
  g.__restroDbPath = dbPath;
  return g.__restroDb;
}

export function closeDb(): void {
  g.__restroDb?.close();
  g.__restroDb = undefined;
  g.__restroDbPath = undefined;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function newId(): string {
  return crypto.randomUUID();
}

export function tx<T>(db: DB, fn: () => T): T {
  const wrapped = db.transaction(fn);
  return wrapped();
}
