import { error } from '@sveltejs/kit';
import { desc, eq } from 'drizzle-orm';
import { db } from '#lib/server/db.js';
import { labels } from '#lib/server/schema.js';

export async function load({ params }) {
  const selectedTemplateId = Number(params.id);
  if (!Number.isInteger(selectedTemplateId) || selectedTemplateId < 1) error(404, 'Template not found');

  const [template] = await db.select().from(labels).where(eq(labels.id, selectedTemplateId)).limit(1);
  if (!template || template.kind !== 'template') error(404, 'Template not found');

  return {
    labels: await db.select().from(labels).orderBy(desc(labels.updatedAt)),
    selectedLabelId: null,
    selectedTemplateId,
    newLabel: false
  };
}
