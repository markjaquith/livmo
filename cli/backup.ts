import { Database } from 'bun:sqlite';
import { chmodSync, linkSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export function backup(dbPath: string, dataDir: string, destination?: string) {
  if (dbPath === ':memory:') throw new Error('Cannot back up an in-memory server database.');
  const path = resolve(destination ?? join(dataDir, 'backups', `livmo-${new Date().toISOString().replaceAll(':', '-')}.sqlite`));
  // SQLite may need to recreate WAL sidecars after shutdown. Never create the source.
  const source = new Database(dbPath, { readwrite: true, create: false });
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    const dir = mkdtempSync(join(dirname(path), '.livmo-'));
    try {
      // Include committed WAL pages and publish only a complete snapshot, without clobbering.
      const snapshot = join(dir, 'snapshot.sqlite');
      source.run('VACUUM INTO ?', [snapshot]);
      chmodSync(snapshot, 0o600);
      linkSync(snapshot, path);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  } finally {
    source.close();
  }
  return path;
}
