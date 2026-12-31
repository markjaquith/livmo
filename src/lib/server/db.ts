import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { Database } from 'bun:sqlite';
import { drizzle } from 'drizzle-orm/bun-sqlite';
import { labels, printHistory, printRequests, rollStock } from './schema';
import { migrate } from './db-migration';

const dbPath = process.env.LABEL_DB_PATH ?? './data/labels.sqlite';
mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 });

export const sqlite = new Database(dbPath);
try {
  migrate(sqlite);
  sqlite.exec('PRAGMA journal_mode = WAL');
  sqlite.exec('PRAGMA synchronous = FULL');
} catch (error) {
  sqlite.close();
  throw error;
}

export const db = drizzle(sqlite, { schema: { labels, printHistory, printRequests, rollStock } });
