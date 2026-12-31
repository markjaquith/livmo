import { desc } from 'drizzle-orm';
import { libraryEntry } from '#lib/label-library.js';
import { db } from '#lib/server/db.js';
import { labels } from '#lib/server/schema.js';

export async function GET() {
  const rows = await db.select().from(labels).orderBy(desc(labels.updatedAt));
  return Response.json(
    rows
      .map(libraryEntry)
      .filter(entry => entry.variables.length > 0)
      .map(({ label, variables }) => ({ ...label, variables }))
  );
}
