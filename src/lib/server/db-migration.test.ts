import { expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { migrate } from './db-migration';

function initialize(path: string) {
  return spawnSync(process.execPath, ['--eval', `await import(${JSON.stringify(new URL('./db.ts', import.meta.url).href)})`], {
    cwd: process.cwd(), env: { ...process.env, LABEL_DB_PATH: path }, encoding: 'utf8'
  });
}

function backups(dir: string) {
  return readdirSync(dir).filter(name => name.includes('.backup-')).map(name => join(dir, name));
}

test('direct initialization creates private database directories and leaves existing ones alone', () => {
  const dir = mkdtempSync(join(tmpdir(), 'livmo-migration-'));
  try {
    const parent = join(dir, 'new');
    expect(initialize(join(parent, 'labels.sqlite')).status).toBe(0);
    expect(statSync(parent).mode & 0o777).toBe(0o700);
    const mode = statSync(dir).mode;
    expect(initialize(join(dir, 'labels.sqlite')).status).toBe(0);
    expect(statSync(dir).mode).toBe(mode);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('production initialization adds history without changing legacy saved labels', () => {
  const dir = mkdtempSync(join(tmpdir(), 'livmo-migration-'));
  const path = join(dir, 'legacy.sqlite');
  const legacy = new Database(path);
  legacy.exec(`CREATE TABLE labels (
    id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, text TEXT NOT NULL,
    font_family TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  )`);
  legacy.query('INSERT INTO labels VALUES (9,?,?,?,?,?)').run('Basic Label', '{{text}}', 'Helvetica-Bold', 'original-created', 'original-updated');
  legacy.exec('PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0');
  legacy.exec("UPDATE labels SET name = 'WAL Label'");
  try {
    expect(statSync(`${path}-wal`).size).toBeGreaterThan(0);
    for (let i = 0; i < 2; i++) {
      const child = initialize(path);
      expect(child.stderr).toBe('');
      expect(child.status).toBe(0);
    }
    expect(backups(dir)).toHaveLength(1);
    const [folder] = backups(dir);
    const snapshot = join(folder, 'backup.sqlite');
    expect(statSync(folder).mode & 0o777).toBe(0o700);
    expect(statSync(snapshot).mode & 0o777).toBe(0o600);
    const before = new Database(snapshot, { readonly: true });
    try {
      expect(before.query('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
      expect(before.query('PRAGMA user_version').get()).toEqual({ user_version: 0 });
      expect(before.query('SELECT * FROM labels').all()).toEqual([{
        id: 9, name: 'WAL Label', text: '{{text}}', font_family: 'Helvetica-Bold',
        created_at: 'original-created', updated_at: 'original-updated'
      }]);
      expect(before.query("SELECT 1 FROM sqlite_schema WHERE name='print_history'").get()).toBeNull();
    } finally { before.close(); }
    const db = new Database(path, { readonly: true });
    try {
      expect(db.query('PRAGMA user_version').get()).toEqual({ user_version: 3 });
      expect(db.query('SELECT * FROM labels').all()).toEqual([{
        id: 9, name: 'WAL Label', text: '{{text}}', font_family: 'Helvetica-Bold',
        created_at: 'original-created', updated_at: 'original-updated', kind: 'label', content_json: null
      }]);
      expect(db.query('SELECT COUNT(*) AS n FROM print_history').get()).toEqual({ n: 0 });
      expect(db.query('PRAGMA integrity_check').get()).toEqual({ integrity_check: 'ok' });
    } finally { db.close(); }
  } finally {
    legacy.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('version one upgrades both rolls once and preserves subsequent assignments', () => {
  const db = new Database(':memory:');
  try {
    db.exec('PRAGMA user_version = 1');
    migrate(db);
    expect(db.query('SELECT * FROM roll_stock ORDER BY slot').all()).toEqual([
      {slot:'Left', stock_id:'30252'}, {slot:'Right', stock_id:'30252'}
    ]);
    db.exec("UPDATE roll_stock SET stock_id='30330' WHERE slot='Right'");
    migrate(db);
    expect(db.query("SELECT stock_id FROM roll_stock WHERE slot='Right'").get()).toEqual({stock_id:'30330'});
  } finally { db.close(); }
});

test('version two gains reservations without resetting stock assignments', () => {
  const db = new Database(':memory:');
  try {
    db.exec(`CREATE TABLE roll_stock (slot TEXT PRIMARY KEY, stock_id TEXT NOT NULL);
      INSERT INTO roll_stock VALUES ('Left','30330'), ('Right','30252');
      PRAGMA user_version = 2`);
    migrate(db);
    expect(db.query('SELECT * FROM print_requests').all()).toEqual([]);
    expect(db.query('SELECT * FROM roll_stock ORDER BY slot').all()).toEqual([
      {slot:'Left', stock_id:'30330'}, {slot:'Right', stock_id:'30252'}
    ]);
  } finally { db.close(); }
});

test('empty databases and populated memory databases need no backup', () => {
  const dir = mkdtempSync(join(tmpdir(), 'livmo-migration-'));
  const memory = new Database(':memory:');
  try {
    const path = join(dir, 'empty.sqlite');
    new Database(path).close();
    expect(initialize(path).status).toBe(0);
    expect(initialize(path).status).toBe(0);
    expect(backups(dir)).toEqual([]);
    memory.exec('CREATE TABLE extra (id INTEGER)');
    migrate(memory);
    expect(memory.query('PRAGMA user_version').get()).toEqual({ user_version: 3 });
  } finally {
    memory.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a failing history index rolls back label changes and retains the backup', () => {
  const dir = mkdtempSync(join(tmpdir(), 'livmo-migration-'));
  const db = new Database(join(dir, 'broken.sqlite'));
  try {
    db.exec('CREATE TABLE labels (id INTEGER); CREATE TABLE print_history (id INTEGER)');
    expect(() => migrate(db)).toThrow(/no such column/);
    expect(db.query('SELECT name FROM pragma_table_info("labels")').all()).toEqual([{ name: 'id' }]);
    expect(db.query('PRAGMA user_version').get()).toEqual({ user_version: 0 });
    expect(backups(dir)).toHaveLength(1);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('backup creation failure prevents any migration', () => {
  const dir = mkdtempSync(join(tmpdir(), 'livmo-migration-'));
  // The DB and its journal fit the 255-byte filename limit; the backup suffix does not.
  const db = new Database(join(dir, 'a'.repeat(244)));
  try {
    db.exec('CREATE TABLE original (id INTEGER)');
    expect(() => migrate(db)).toThrow(/ENAMETOOLONG|name too long/i);
    expect(db.query('PRAGMA user_version').get()).toEqual({ user_version: 0 });
    expect(db.query('SELECT name FROM sqlite_schema').all()).toEqual([{ name: 'original' }]);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('production refuses newer databases before changing schema or journal mode', () => {
  const dir = mkdtempSync(join(tmpdir(), 'livmo-migration-'));
  const path = join(dir, 'future.sqlite');
  const db = new Database(path);
  try {
    db.exec('PRAGMA journal_mode = DELETE; CREATE TABLE future (id INTEGER); PRAGMA user_version = 99');
    const child = initialize(path);
    expect(child.status).not.toBe(0);
    expect(child.stderr).toContain('Unsupported database version 99');
    expect(db.query('PRAGMA user_version').get()).toEqual({ user_version: 99 });
    expect(db.query('PRAGMA journal_mode').get()).toEqual({ journal_mode: 'delete' });
    expect(db.query('SELECT name FROM sqlite_schema').all()).toEqual([{ name: 'future' }]);
    expect(backups(dir)).toEqual([]);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
