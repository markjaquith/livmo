import { error } from '@sveltejs/kit';
import { desc, eq } from 'drizzle-orm';
import { db } from '#lib/server/db.js';
import { labels } from '#lib/server/schema.js';

export async function load({ params }) {
  const selectedLabelId = Number(params.id);
  if (!Number.isInteger(selectedLabelId) || selectedLabelId < 1) error(404, 'Label not found');

  const [label] = await db.select().from(labels).where(eq(labels.id, selectedLabelId)).limit(1);
  if (!label || label.kind !== 'label') error(404, 'Label not found');

  return {
    labels: await db.select().from(labels).orderBy(desc(labels.updatedAt)),
    selectedLabelId,
    selectedTemplateId: null,
    newLabel: false
  };
}
