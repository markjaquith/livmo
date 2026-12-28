import { json } from '@sveltejs/kit';
import { desc } from 'drizzle-orm';
import { db } from '$lib/server/db';
import { labels } from '$lib/server/schema';
import { normalizeFont, normalizeRichLines, plainTextFromLines } from '$lib/label';

function labelKind(value: unknown) {
  return value === 'template' ? 'template' : 'label';
}

export async function GET() {
  return json(await db.select().from(labels).orderBy(desc(labels.updatedAt)));
}

export async function POST({ request }) {
  const body = await request.json();
  const richLines = normalizeRichLines(body.content ?? body.lines, body.text, body.fontFamily);
  const text = plainTextFromLines(richLines);
  const name = String(body.name || '').trim() || text.slice(0, 40) || 'Untitled label';
  const fontFamily = normalizeFont(body.fontFamily);
  const kind = labelKind(body.kind);

  if (!text) return json({ error: 'Text is required.' }, { status: 400 });

  const now = new Date().toISOString();
  const [label] = await db
    .insert(labels)
    .values({ kind, name, text, fontFamily, contentJson: JSON.stringify(body.content ?? richLines), createdAt: now, updatedAt: now })
    .returning();

  return json(label, { status: 201 });
}
