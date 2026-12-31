import { expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkDataPermissions } from './serve';

test('startup checks existing modes through a custom path without changing data or permissions', () => {
  const root = mkdtempSync(join(tmpdir(), 'livmo-privacy-'));
  try {
    const data = join(root, 'shared data');
    symlinkSync('.', data);
    const db = join(data, 'labels.sqlite');
    const warnings: string[] = [];
    const check = () => checkDataPermissions(data, db, message => warnings.push(message));
    check();
    expect(warnings).toEqual([]);
    const files = [db, `${db}-wal`, `${db}-shm`, `${db}-journal`];
    for (const path of files) writeFileSync(path, 'private contents', { mode: 0o600 });
    check();
    expect(warnings).toEqual([]);

    chmodSync(root, 0o710);
    for (const path of files) chmodSync(path, 0o604);
    check();
    expect(warnings).toHaveLength(5);
    expect(warnings[0]).toContain('0710');
    expect(warnings[0]).toContain('0700');
    expect(statSync(root).mode & 0o777).toBe(0o710);
    for (const path of files) {
      const warning = warnings.find(line => line.includes(JSON.stringify(path)));
      expect(warning).toContain('0604');
      expect(warning).toContain('0600');
      expect(statSync(path).mode & 0o777).toBe(0o604);
      expect(readFileSync(path, 'utf8')).toBe('private contents');
    }
    expect(warnings.join('')).not.toContain('private contents');

    warnings.length = 0;
    const loop = join(root, 'loop');
    symlinkSync(loop, loop);
    checkDataPermissions(root, loop, message => warnings.push(message));
    expect(warnings).toHaveLength(2);
    expect(warnings[1]).toContain('could not check permissions');
    expect(warnings[1]).toContain('ELOOP');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
