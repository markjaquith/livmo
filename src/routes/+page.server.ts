import { fail } from '@sveltejs/kit';
import { desc, eq } from 'drizzle-orm';
import { db } from '#lib/server/db.js';
import { labels } from '#lib/server/schema.js';
import { normalizeFont, normalizeRichLines, plainTextFromLines } from '#lib/label.js';
import { printAssigned } from '#lib/server/printer.js';
import { kindFromLines } from '#lib/label-library.js';

function parseLines(value: FormDataEntryValue | null) {
  try {
    return JSON.parse(String(value || '[]'));
  } catch {
    return [];
  }
}

export async function load() {
  return {
    labels: await db.select().from(labels).orderBy(desc(labels.updatedAt)),
    selectedLabelId: null,
    selectedTemplateId: null,
    newLabel: false
  };
}

export const actions = {
  save: async ({ request }) => {
    const data = await request.formData();
    const id = Number(data.get('id') || 0);
    const content = parseLines(data.get('content'));
    const richLines = normalizeRichLines(content, String(data.get('text') || ''), String(data.get('fontFamily') || ''));
    const text = plainTextFromLines(richLines);
    const name = String(data.get('name') || '').trim() || text.slice(0, 40) || 'Untitled label';
    const fontFamily = normalizeFont(String(data.get('fontFamily') || ''));

    if (!text) return fail(400, { message: 'Text is required.' });

    const now = new Date().toISOString();
    const kind = kindFromLines(richLines);
    if (id > 0) {
      await db.update(labels).set({ kind, name, text, fontFamily, contentJson: JSON.stringify(content), updatedAt: now }).where(eq(labels.id, id));
      return { message: 'Label saved.', id };
    }

    const [label] = await db
      .insert(labels)
      .values({ kind, name, text, fontFamily, contentJson: JSON.stringify(content), createdAt: now, updatedAt: now })
      .returning();
    return { message: 'Label saved.', id: label.id };
  },
  print: async ({ request }) => {
    const data = await request.formData();
    const content = parseLines(data.get('content'));
    const richLines = normalizeRichLines(content, String(data.get('text') || ''), String(data.get('fontFamily') || ''));
    const text = plainTextFromLines(richLines);
    const fontFamily = normalizeFont(String(data.get('fontFamily') || ''));
    const dryRun = data.get('dryRun') !== 'false';

    if (!text) return fail(400, { message: 'Text is required.' });

    const result = await printAssigned({ text, fontFamily, lines: richLines, content }, dryRun);
    return { message: dryRun ? 'Dry run PDF generated.' : 'Print submitted.', result };
  }
};
