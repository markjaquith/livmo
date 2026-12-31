import { describe, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { createPrintHistoryRepository } from './print-history';

const snapshot = () => ({ name: 'Old template', text: 'Hello Ada', content: { type: 'doc', content: [] }, fitMode: 'shrink' as const, quantity: 3, slot: 'Right' as const, sourceKind: 'template' as const, source: { kind: 'template' as const, id: 7, name: 'Old template', updatedAt: 'version-one', content: { type: 'doc', content: [{ type: 'text', text: 'Hello {{name}}' }] }, values: { name: 'Ada' } }, svg: Buffer.from('<svg>old</svg>'), pdf: Buffer.from('%PDF-frozen') });

describe('immutable print archive', () => {
 test('summaries preserve optional stock IDs and exclude nested snapshots', () => {
  const db = new Database(':memory:');
  const repo = createPrintHistoryRepository(db);
  const printedAt = '2026-01-01T00:00:00.000Z';
  const input = {...snapshot(), printedAt};
  input.source.values.name = 'x'.repeat(100_000);
  const legacy = repo.pending(input);
  const current = repo.pending({...input, stockId:'custom'});
  repo.submitted(legacy);
  repo.submitted(current);
  const summary = {name:'Old template', text:'Hello Ada', quantity:3, slot:'Right', printedAt, sourceKind:'template'} as const;
  expect(repo.list()).toStrictEqual([{...summary, id:current, stockId:'custom'}, {...summary, id:legacy}]);
  expect(repo.get(current)?.source).toEqual(input.source);
  db.close();
 });
 test('single artifact reads skip the other blob and the snapshot', () => {
  const db = new Database(':memory:');
  const repo = createPrintHistoryRepository(db);
  const id = repo.pending(snapshot());
  expect(repo.artifact(id, 'svg')).toBeNull();
  repo.submitted(id);
  // SQLite raises a malformed JSON error if any unrequested column is evaluated.
  db.exec('ALTER TABLE print_history RENAME TO archive');
  for (const kind of ['svg', 'pdf'] as const) {
   const other = kind === 'svg' ? 'pdf' : 'svg';
   db.exec(`CREATE VIEW print_history AS SELECT id, status, printed_at, ${kind},
    json_extract('invalid', '$') AS ${other}, json_extract('invalid', '$') AS entry_json FROM archive`);
   expect(Buffer.from(repo.artifact(id, kind)!)).toEqual(snapshot()[kind]);
   db.exec('DROP VIEW print_history');
  }
  db.close();
 });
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
