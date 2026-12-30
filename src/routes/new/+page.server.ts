import { desc } from 'drizzle-orm';
import { error } from '@sveltejs/kit';
import { productionPrintHistory } from '#lib/server/print-history.js';
import { db } from '#lib/server/db.js';
import { labels } from '#lib/server/schema.js';

export async function load({ url, setHeaders }) {
  setHeaders({ 'Cache-Control': 'private, no-store' });
  const historyId = url.searchParams.get('history');
  let historyEntry = null;
  if (historyId !== null) {
    if (!/^[1-9]\d*$/.test(historyId) || !Number.isSafeInteger(Number(historyId))) error(404, 'Print not found');
    historyEntry = (await productionPrintHistory()).get(Number(historyId));
    if (!historyEntry) error(404, 'Print not found');
  }
  return {
    historyEntry,
    labels: await db.select().from(labels).orderBy(desc(labels.updatedAt)),
    selectedLabelId: null,
    selectedTemplateId: null,
    newLabel: true
  };
}
