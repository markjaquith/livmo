import { describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { createPrintHistoryRepository } from './print-history';

const snapshot = () => ({ name: 'Old template', text: 'Hello Ada', content: { type: 'doc', content: [] }, fitMode: 'shrink' as const, quantity: 3, slot: 'Right' as const, sourceKind: 'template' as const, source: { kind: 'template' as const, id: 7, name: 'Old template', updatedAt: 'version-one', content: { type: 'doc', content: [{ type: 'text', text: 'Hello {{name}}' }] }, values: { name: 'Ada' } }, svg: Buffer.from('<svg>old</svg>'), pdf: Buffer.from('%PDF-frozen') });

describe('immutable print archive', () => {
 test('caps listing at 200 newest entries without deleting older archives', () => {
  const db = new Database(':memory:'); const repo = createPrintHistoryRepository(db);
  for (let i=0;i<205;i++) { const id=repo.pending({...snapshot(),printedAt:'2026-01-01T00:00:00.000Z'});repo.submitted(id); }
  expect(repo.list(1000)).toHaveLength(200);
  expect(repo.list(2).map(e=>e.id)).toEqual([205,204]);
  expect(repo.get(1)?.id).toBe(1);
  expect(db.query('SELECT COUNT(*) AS n FROM print_history').get()).toEqual({n:205});
  expect(createPrintHistoryRepository(db).list(2)).toEqual(repo.list(2));
  db.close();
 });
 test('snapshots survive edits and deletion of the source record', () => {
  const db = new Database(':memory:'); const repo = createPrintHistoryRepository(db);
  db.exec('CREATE TABLE labels (id INTEGER PRIMARY KEY, content TEXT)');
  db.query('INSERT INTO labels VALUES (7,?)').run(JSON.stringify(snapshot().source.content));
  const id=repo.pending(snapshot());repo.submitted(id);
  const before=repo.get(id);const bytes=repo.artifacts(id);
  db.query('UPDATE labels SET content=? WHERE id=7').run('{"changed":true}');
  expect(repo.get(id)).toEqual(before);
  db.exec('DELETE FROM labels WHERE id=7');
  expect(repo.get(id)).toEqual(before);expect(repo.artifacts(id)).toEqual(bytes);
  db.close();
 });
 test('freezes source version, result and artifacts; only submitted rows are visible', () => {
  const db = new Database(':memory:');
  const repo = createPrintHistoryRepository(db);
  const original = snapshot();
  const id = repo.pending(original);
  original.source.values.name = 'Grace'; original.pdf.fill(0);
  expect(repo.list(200)).toEqual([]);
  expect(repo.get(id)).toBeUndefined();
  repo.submitted(id);
  expect(repo.get(id)?.source).toMatchObject({ updatedAt: 'version-one', values: { name: 'Ada' } });
  expect(Buffer.from(repo.artifacts(id)!.pdf).toString()).toBe('%PDF-frozen');
  expect(repo.get(id)?.text).toBe('Hello Ada');
  const failed = repo.pending(snapshot()); repo.failed(failed);
  expect(repo.list(2).map(e => e.id)).toEqual([id]);
  db.close();
 });
});
