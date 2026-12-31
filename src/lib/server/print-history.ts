import type { Database } from 'bun:sqlite';
import type { PrintHistoryEntry, PrintHistorySummary } from '#lib/print-history.js';

export type ArchiveInput = Omit<PrintHistoryEntry, 'id' | 'printedAt'> & { svg: Uint8Array; pdf: Uint8Array; printedAt?: string };
export const historyDDL = `CREATE TABLE IF NOT EXISTS print_history (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 status TEXT NOT NULL CHECK(status IN ('pending','submitted','failed')),
 printed_at TEXT NOT NULL,
 entry_json TEXT NOT NULL,
 svg BLOB NOT NULL,
 pdf BLOB NOT NULL
);
CREATE INDEX IF NOT EXISTS print_history_recent ON print_history(status, printed_at DESC, id DESC);`;

export function createPrintHistoryRepository(sqlite: Database) {
 sqlite.exec(historyDDL);
 const decode = (row: unknown): PrintHistoryEntry | undefined => {
  if (!row) return undefined;
  const r = row as {id: number; entry_json: string; printed_at: string};
  return { ...JSON.parse(r.entry_json), id: r.id, printedAt: r.printed_at };
 };
 return {
  pending(input: ArchiveInput) {
   const { svg, pdf, printedAt = new Date().toISOString(), ...entry } = input;
   return Number(sqlite.query("INSERT INTO print_history(status,printed_at,entry_json,svg,pdf) VALUES ('pending',?,?,?,?)").run(printedAt, JSON.stringify(entry), svg, pdf).lastInsertRowid);
  },
  submitted(id: number) { sqlite.query("UPDATE print_history SET status='submitted' WHERE id=? AND status='pending'").run(id); },
  failed(id: number) { sqlite.query("UPDATE print_history SET status='failed' WHERE id=? AND status='pending'").run(id); },
  remove(id: number) {
   return sqlite.query("DELETE FROM print_history WHERE id=? AND status='submitted'").run(id).changes === 1;
  },
  get(id: number) { return decode(sqlite.query("SELECT id,entry_json,printed_at FROM print_history WHERE id=? AND status='submitted'").get(id)); },
  artifact(id: number, kind: 'svg' | 'pdf') {
   const column = kind === 'svg' ? 'svg' : 'pdf';
   return sqlite.query<{ bytes: Uint8Array<ArrayBuffer> }, [number]>(
    `SELECT ${column} AS bytes FROM print_history WHERE id=? AND status='submitted'`
   ).get(id)?.bytes ?? null;
  },
  artifacts(id: number) { return sqlite.query("SELECT svg,pdf FROM print_history WHERE id=? AND status='submitted'").get(id) as {svg: Uint8Array; pdf: Uint8Array} | null; },
  list(limit = 200): PrintHistorySummary[] {
   const cap = Number.isFinite(limit) ? Math.min(200, Math.max(1, Math.trunc(limit))) : 200;
   type Row = Omit<PrintHistorySummary, 'stockId'> & { stockId: string | null };
   return sqlite.query<Row, [number]>(`
    SELECT id, printed_at AS printedAt,
           json_extract(entry_json, '$.name') AS name,
           json_extract(entry_json, '$.text') AS text,
           json_extract(entry_json, '$.quantity') AS quantity,
           json_extract(entry_json, '$.slot') AS slot,
           json_extract(entry_json, '$.sourceKind') AS sourceKind,
           json_extract(entry_json, '$.stockId') AS stockId
    FROM print_history WHERE status='submitted'
    ORDER BY printed_at DESC, id DESC LIMIT ?
   `).all(cap).map(({stockId, ...summary}) => stockId ? {...summary, stockId} : summary);
  }
 };
}
export type PrintHistoryRepository = ReturnType<typeof createPrintHistoryRepository>;

export async function productionPrintHistory() {
 // Importing the printer or running dry-run tests must never open the live DB.
 const { sqlite } = await import('./db');
 return createPrintHistoryRepository(sqlite);
}
