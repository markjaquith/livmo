import { desc } from 'drizzle-orm';
import { extractTemplateVariables } from '#lib/label.js';
import { db } from '#lib/server/db.js';
import { labels } from '#lib/server/schema.js';

function parseContent(contentJson: string | null) {
  if (!contentJson) return null;
  try {
    return JSON.parse(contentJson);
  } catch {
    return null;
  }
}

export async function GET() {
  const rows = await db.select().from(labels).orderBy(desc(labels.updatedAt));
  return Response.json(
    rows
      .map((label) => {
        const content = parseContent(label.contentJson);
        const variables = extractTemplateVariables(content ?? label.text);
        return { ...label, variables };
      })
      .filter((label) => label.variables.length > 0)
  );
}
