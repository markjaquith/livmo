import { error, redirect } from '@sveltejs/kit';
import { libraryEntry } from '#lib/label-library.js';
import { desc } from 'drizzle-orm';
import { db } from '#lib/server/db.js';
import { labels } from '#lib/server/schema.js';

export async function load({ params }) {
  const id = Number(params.id);
  const missing = params.kind === 'label' ? 'Label not found' : 'Template not found';
  if (!Number.isSafeInteger(id) || id < 1) error(404, missing);

  const library = await db.select().from(labels).orderBy(desc(labels.updatedAt));
  const index = library.findIndex(item => item.id === id);
  if (index === -1) error(404, missing);
  const { label } = libraryEntry(library[index]);
  // Saved links remain valid after adding or removing the last variable.
  if (label.kind !== params.kind) redirect(307, `/${label.kind}/${id}`);
  library[index] = label;

  return {
    labels: library,
    selectedLabelId: params.kind === 'label' ? id : null,
    selectedTemplateId: params.kind === 'template' ? id : null,
    newLabel: false
  };
}
