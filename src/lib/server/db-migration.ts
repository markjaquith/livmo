import { Database } from 'bun:sqlite';
import { chmodSync, closeSync, fsyncSync, mkdtempSync, openSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { historyDDL } from './print-history';

// Append only: user_version is the number of completed migrations.
const migrations = [
  function initialize(sqlite: Database) {
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS labels (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        kind TEXT NOT NULL DEFAULT 'label',
        name TEXT NOT NULL,
        text TEXT NOT NULL,
        font_family TEXT NOT NULL DEFAULT 'Helvetica-Bold',
        content_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )
    `);
    const columns = sqlite.query<{ name: string }, []>('PRAGMA table_info(labels)').all();
    if (!columns.some((column) => column.name === 'content_json')) {
      sqlite.exec('ALTER TABLE labels ADD COLUMN content_json TEXT');
    }
    if (!columns.some((column) => column.name === 'kind')) {
      sqlite.exec("ALTER TABLE labels ADD COLUMN kind TEXT NOT NULL DEFAULT 'label'");
    }
    sqlite.exec(historyDDL);
  },
  function rollSettings(sqlite: Database) {
    sqlite.exec(`CREATE TABLE roll_stock (
      slot TEXT PRIMARY KEY CHECK(slot IN ('Left','Right')),
      stock_id TEXT NOT NULL
    );
    INSERT INTO roll_stock VALUES ('Left','30252'), ('Right','30252');`);
  },
  function addPrintRequests(sqlite: Database) {
    sqlite.exec(`
      CREATE TABLE print_requests (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        key_hash TEXT NOT NULL UNIQUE,
        fingerprint TEXT NOT NULL,
        expires_at INTEGER NOT NULL,
        success_json TEXT
      );
      CREATE INDEX print_requests_expiry ON print_requests(expires_at);
    `);
  }
];

function backup(sqlite: Database, version: number) {
  const { file } = sqlite.query<{ file: string }, []>('PRAGMA database_list').get()!;
  if (!file || !sqlite.query('SELECT 1 FROM main.sqlite_schema LIMIT 1').get()) return;

  // VACUUM INTO creates its own file. Keep it private from creation onward.
  const dir = mkdtempSync(`${file}.backup-v${version}-`);
  const path = join(dir, 'backup.sqlite');
  try {
    // The migration holds the writer lock. A separate reader can run VACUUM
    // outside that transaction and includes committed pages still in the WAL.
    const reader = new Database(file, { readonly: true });
    try {
      reader.query('VACUUM INTO ?').run(path);
    } finally {
      reader.close();
    }
    chmodSync(path, 0o600);
    const fd = openSync(path, 'r+');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }
}

export function migrate(sqlite: Database) {
  sqlite.transaction(() => {
    const { user_version: version } = sqlite.query<{ user_version: number }, []>('PRAGMA user_version').get()!;
    if (version < 0 || version > migrations.length) {
      throw new Error(`Unsupported database version ${version}; latest supported is ${migrations.length}`);
    }
    if (version === migrations.length) return;
    backup(sqlite, version);
    for (const apply of migrations.slice(version)) apply(sqlite);
    sqlite.exec(`PRAGMA user_version = ${migrations.length}`);
  }).immediate();
}
