import { error } from '@sveltejs/kit';
import { desc } from 'drizzle-orm';
import { db } from '#lib/server/db.js';
import { labels } from '#lib/server/schema.js';

export async function load({ params }) {
  const id = Number(params.id);
  const missing = params.kind === 'label' ? 'Label not found' : 'Template not found';
  if (!Number.isSafeInteger(id) || id < 1) error(404, missing);

  const library = await db.select().from(labels).orderBy(desc(labels.updatedAt));
  if (!library.some((item) => item.id === id && item.kind === params.kind)) error(404, missing);

  return {
    labels: library,
    selectedLabelId: params.kind === 'label' ? id : null,
    selectedTemplateId: params.kind === 'template' ? id : null,
    newLabel: false
  };
}
