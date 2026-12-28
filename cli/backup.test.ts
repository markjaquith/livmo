import { Database } from 'bun:sqlite';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { backup } from './backup';

let root: string;
let source: string;
let destination: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'livmo-backup-'));
  source = join(root, 'source.sqlite');
  destination = join(root, 'backup.sqlite');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function openWalDatabase() {
  const db = new Database(source);
  db.run('PRAGMA journal_mode = WAL');
  db.run('PRAGMA wal_autocheckpoint = 0');
  db.run('CREATE TABLE items (id INTEGER PRIMARY KEY)');
  db.run('INSERT INTO items VALUES (1)');
  return db;
}

function snapshotRows() {
  const db = new Database(destination, { readonly: true });
  try {
    return db.query('SELECT id FROM items ORDER BY id').all();
  } finally {
    db.close();
  }
}

test('backs up a closed WAL database without sidecars', () => {
  const db = openWalDatabase();
  db.run('PRAGMA wal_checkpoint(TRUNCATE)');
  db.close();
  // Some SQLite builds retain sidecars even after a clean shutdown.
  rmSync(`${source}-wal`, { force: true });
  rmSync(`${source}-shm`, { force: true });
  expect(readdirSync(root)).toEqual(['source.sqlite']);
  expect(backup(source, root, destination)).toBe(destination);
  expect(snapshotRows()).toEqual([{ id: 1 }]);
});

test('includes committed WAL rows while the writer remains open', () => {
  const db = openWalDatabase();
  try {
    db.run('PRAGMA wal_checkpoint(TRUNCATE)');
    db.run('INSERT INTO items VALUES (2)');
    expect(readFileSync(`${source}-wal`).length).toBeGreaterThan(32);
    db.run('BEGIN');
    db.run('INSERT INTO items VALUES (3)');
    backup(source, root, destination);
    expect(snapshotRows()).toEqual([{ id: 1 }, { id: 2 }]);
  } finally {
    db.close();
  }
});

test('never creates a missing source or a backup for it', () => {
  expect(() => backup(source, root, destination)).toThrow();
  expect(readdirSync(root)).toEqual([]);
});

test('preserves an existing destination and cleans up the temporary snapshot', () => {
  openWalDatabase().close();
  writeFileSync(destination, 'keep me');
  expect(() => backup(source, root, destination)).toThrow(/EEXIST|exists/i);
  expect(readFileSync(destination, 'utf8')).toBe('keep me');
  expect(readdirSync(root).some(name => name.startsWith('.livmo-'))).toBe(false);
});
