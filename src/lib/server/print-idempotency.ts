import type { RequestHandler } from '@sveltejs/kit';
import type { Database } from 'bun:sqlite';
import { createHash } from 'node:crypto';
import type { PrintResult } from './printer';

const retention = 48 * 60 * 60 * 1000;
const productionDatabase = async () => (await import('./db')).sqlite;
const uncertain = () => Response.json({
  error: 'Print in progress or outcome uncertain. Check history and printer output before printing again.'
}, { status: 409 });

function reserve(db: Database, keyHash: string, fingerprint: string) {
  // Commit before entering any handler. A crash leaves a blocking reservation.
  return db.transaction(() => {
    const now = Date.now();
    db.query('DELETE FROM print_requests WHERE expires_at <= ?').run(now);
    const prior = db.query<{ fingerprint: string; success_json: string | null }, [string]>(
      'SELECT fingerprint, success_json FROM print_requests WHERE key_hash = ?'
    ).get(keyHash);
    if (prior) {
      if (prior.fingerprint !== fingerprint) {
        return Response.json({ error: 'Idempotency-Key already used for a different request.' }, { status: 409 });
      }
      return prior.success_json ? Response.json(JSON.parse(prior.success_json)) : uncertain();
    }
    const insert = db.query('INSERT INTO print_requests(key_hash, fingerprint, expires_at) VALUES (?, ?, ?)')
      .run(keyHash, fingerprint, now + retention);
    if (insert.changes !== 1) throw new Error('Missing print reservation');
    return insert.lastInsertRowid;
  }).immediate();
}

export async function runPrintRequest(request: Request, url: URL, submit: () => Response | Promise<Response>,
  database = productionDatabase): Promise<Response> {
  const key = request.headers.get('Idempotency-Key');
  if (key === null) return submit();
  if (!/^[A-Za-z0-9._:-]{1,128}$/.test(key)) {
    return Response.json({ error: 'Invalid Idempotency-Key.' }, { status: 400 });
  }

  let db, reservation;
  try {
    const keyHash = createHash('sha256').update(key).digest('hex');
    const fingerprint = createHash('sha256').update(JSON.stringify([url.pathname, url.search]))
      .update(new Uint8Array(await request.clone().arrayBuffer())).digest('hex');
    db = await database();
    reservation = reserve(db, keyHash, fingerprint);
    if (reservation instanceof Response) return reservation;
  } catch {
    return Response.json({ error: 'Cannot reserve print request. No new job started.' }, { status: 503 });
  }

  let response;
  try {
    response = await submit();
  } catch {
    return uncertain();
  }
  if (!response.ok) return response;

  try {
    // Exclude template names, variables, command output and physical job paths.
    const { ok, quantity, slot, stockId, dryRun, historyId, historyWarning, pdfPath, svgPath } =
      await response.clone().json() as PrintResult & { ok: boolean; quantity: number; slot: string };
    const receipt = JSON.stringify({ ok, quantity, slot, stockId, dryRun, historyId, historyWarning,
      ...(dryRun ? { pdfPath, svgPath } : {}) });
    // AUTOINCREMENT prevents a late completion from overwriting a reused key.
    const result = db.query('UPDATE print_requests SET success_json = ? WHERE id = ?').run(receipt, reservation);
    if (result.changes !== 1) throw new Error('Expired reservation');
  } catch {
    console.warn('Print succeeded but replay receipt was not saved. Do not retry.');
  }
  return response;
}

export function idempotentPrint(handler: RequestHandler): RequestHandler {
  return event => runPrintRequest(event.request, event.url, () => handler(event));
}
