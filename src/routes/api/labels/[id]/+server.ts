import { eq } from 'drizzle-orm';
import { db } from '#lib/server/db.js';
import { labels } from '#lib/server/schema.js';
import { normalizeFont, normalizeRichLines, plainTextFromLines } from '#lib/label.js';

function labelKind(value: unknown) {
  return value === 'template' ? 'template' : 'label';
}

export async function GET({ params }) {
  const [label] = await db.select().from(labels).where(eq(labels.id, Number(params.id)));
  if (!label) return Response.json({ error: 'Label not found.' }, { status: 404 });
  return Response.json(label);
}

export async function PUT({ params, request }) {
  const body = await request.json();
  const id = Number(params.id);
  const richLines = normalizeRichLines(body.content ?? body.lines, body.text, body.fontFamily);
  const text = plainTextFromLines(richLines);
  const name = String(body.name || '').trim() || text.slice(0, 40) || 'Untitled label';
  const fontFamily = normalizeFont(body.fontFamily);
  const kind = labelKind(body.kind);

  if (!text) return Response.json({ error: 'Text is required.' }, { status: 400 });

  const [label] = await db
    .update(labels)
    .set({ kind, name, text, fontFamily, contentJson: JSON.stringify(body.content ?? richLines), updatedAt: new Date().toISOString() })
    .where(eq(labels.id, id))
    .returning();
  if (!label) return Response.json({ error: 'Label not found.' }, { status: 404 });
  return Response.json(label);
}

export async function DELETE({ params }) {
  const [label] = await db.delete(labels).where(eq(labels.id, Number(params.id))).returning();
  if (!label) return Response.json({ error: 'Label not found.' }, { status: 404 });
  return Response.json({ ok: true });
}
