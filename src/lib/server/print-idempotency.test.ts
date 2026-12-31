import { afterEach, expect, test } from 'bun:test';
import { Database } from 'bun:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrate } from './db-migration';
import { createPrintHistoryRepository } from './print-history';
import { handlePrint } from './print-http';
import { runPrintRequest } from './print-idempotency';

const receipt = { ok: true, historyId: 17, historyWarning: 'Check history',
  quantity: 2, slot: 'Right', stockId: '30252', dryRun: false };
let db: Database;
function open(path = ':memory:') {
  db = new Database(path);
  migrate(db);
}
afterEach(() => db.close());

function send(submit: () => Response | Promise<Response>, key: string | null = 'private-key',
  path = '/api/print?slot=Right', body = '{"text":"sensitive"}', connection = db) {
  const url = new URL(path, 'http://localhost');
  const request = new Request(url, { method: 'POST', body,
    headers: key === null ? {} : { 'Idempotency-Key': key } });
  return runPrintRequest(request, url, submit, async () => connection);
}

test('another connection cannot submit while the first is printing; restart retains success and uncertainty', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'livmo-replay-'));
  const path = join(dir, 'test.sqlite');
  open(path);
  const other = new Database(path);
  try {
    let calls = 0;
    const started = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    const submit = async () => {
      calls++;
      started.resolve();
      if (calls === 1) await gate.promise;
      return Response.json(receipt);
    };
    const first = send(submit);
    await started.promise;
    expect((await send(submit, undefined, undefined, undefined, other)).status).toBe(409);
    gate.resolve();
    expect((await first).status).toBe(200);
    expect((await send(() => { throw new Error('unknown transfer'); }, 'pending')).status).toBe(409);
    other.close();
    db.close();
    open(path);
    expect((await send(submit, 'pending')).status).toBe(409);
    expect(await (await send(submit)).json()).toEqual(receipt);
    expect(calls).toBe(1);
  } finally {
    other.close();
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('replay survives history deletion and reassignment without retaining request or template text', async () => {
  open();
  db.exec("INSERT INTO print_history VALUES (17,'submitted','now','{}',X'00',X'00')");
  let calls = 0;
  const submit = () => {
    calls++;
    return Response.json({ ...receipt, stdout: 'sensitive', command: ['sensitive'], pdfPath: 'sensitive',
      template: { name: 'sensitive' }, variables: ['sensitive'] });
  };
  const path = '/api/templates/print?name=sensitive';
  await send(submit, 'private-key', path);
  expect(createPrintHistoryRepository(db).remove(17)).toBe(true);
  db.exec("UPDATE roll_stock SET stock_id='30330' WHERE slot='Right'");
  expect(await (await send(submit, 'private-key', path)).json()).toEqual(receipt);
  expect(calls).toBe(1);
  expect(db.query('SELECT * FROM print_history').all()).toEqual([]);
  expect(JSON.stringify(db.query('SELECT * FROM print_requests').all())).not.toMatch(/private-key|sensitive/);
});

test('fingerprinting leaves the body readable and validation failures consume the key', async () => {
  open();
  let prints = 0;
  function post(text: string) {
    const url = new URL('http://localhost/api/print');
    const request = new Request(url, { method: 'POST', body: JSON.stringify({ text }),
      headers: { 'Idempotency-Key': text || 'empty' } });
    return runPrintRequest(request, url, () => handlePrint(request, url, async () => {
      prints++;
      return { historyId: 17, dryRun: false, command: [], stdout: '', stderr: '', pdfPath: '', svgPath: '' };
    }), async () => db);
  }
  expect((await post('')).status).toBe(400);
  expect((await post('')).status).toBe(409);
  expect((await post('Label')).status).toBe(200);
  expect(await (await post('Label')).json()).toMatchObject({ historyId: 17 });
  expect(prints).toBe(1);
});

test('route, query and body changes conflict; dry runs replay the same preview', async () => {
  open();
  const preview = { ok: true, dryRun: true, pdfPath: 'a.pdf', svgPath: 'a.svg' };
  const submit = () => Response.json(preview);
  const body = '{"dryRun":true}';
  const path = '/api/templates/1/print?slot=Left';
  await send(submit, 'dry', path, body);
  expect(await (await send(submit, 'dry', path, body)).json()).toEqual(preview);
  expect((await send(submit, 'dry', path.replace('templates', 'history'), body)).status).toBe(409);
  expect((await send(submit, 'dry', path.replace('Left', 'Right'), body)).status).toBe(409);
  expect((await send(submit, 'dry', path, body + ' ')).status).toBe(409);
});

test('storage failure blocks a new submission but cannot reverse success; unkeyed requests bypass storage', async () => {
  open();
  let calls = 0;
  const submit = () => { calls++; return Response.json(receipt); };
  db.exec(`CREATE TRIGGER fail BEFORE UPDATE ON print_requests BEGIN SELECT RAISE(ABORT,'full'); END`);
  expect(await (await send(submit)).json()).toEqual(receipt);
  expect((await send(submit)).status).toBe(409);
  db.exec('DROP TABLE print_requests');
  expect((await send(submit, 'other')).status).toBe(503);
  expect(calls).toBe(1);
  for (const key of ['', 'a b', 'a,b', 'x'.repeat(129)]) expect((await send(submit, key)).status).toBe(400);
  expect((await send(submit, null)).status).toBe(200);
  expect((await send(submit, null)).status).toBe(200);
  expect(calls).toBe(3);
});

test('reservations last 48 hours and expire on the next keyed request', async () => {
  open();
  const start = Date.now();
  const submit = () => Response.json(receipt);
  await send(submit);
  const row = db.query<{ expires_at: number }, []>('SELECT expires_at FROM print_requests').get()!;
  expect(row.expires_at).toBeGreaterThanOrEqual(start + 48 * 3600000);
  db.exec('UPDATE print_requests SET expires_at = 0');
  expect((await send(submit, 'private-key', '/api/print')).status).toBe(200);
});
