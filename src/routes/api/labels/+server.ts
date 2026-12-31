import { desc } from 'drizzle-orm';
import { db } from '#lib/server/db.js';
import { labels } from '#lib/server/schema.js';
import { normalizeFont, normalizeRichLines, plainTextFromLines } from '#lib/label.js';
import { kindFromLines, libraryEntry } from '#lib/label-library.js';

export async function GET() {
  const rows = await db.select().from(labels).orderBy(desc(labels.updatedAt));
  return Response.json(rows.map(row => libraryEntry(row).label));
}

export async function POST({ request }) {
  const body = await request.json();
  const richLines = normalizeRichLines(body.content ?? body.lines, body.text, body.fontFamily);
  const text = plainTextFromLines(richLines);
  const name = String(body.name || '').trim() || text.slice(0, 40) || 'Untitled label';
  const fontFamily = normalizeFont(body.fontFamily);
  const kind = kindFromLines(richLines);

  if (!text) return Response.json({ error: 'Text is required.' }, { status: 400 });

  const now = new Date().toISOString();
  const [label] = await db
    .insert(labels)
    .values({ kind, name, text, fontFamily, contentJson: JSON.stringify(body.content ?? richLines), createdAt: now, updatedAt: now })
    .returning();

  return Response.json(label, { status: 201 });
}
