import { json } from '@sveltejs/kit';
import { desc } from 'drizzle-orm';
import { extractTemplateVariables } from '$lib/label';
import { db } from '$lib/server/db';
import { labels } from '$lib/server/schema';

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
  return json(
    rows
      .map((label) => {
        const content = parseContent(label.contentJson);
        const variables = extractTemplateVariables(content ?? label.text);
        return { ...label, variables };
      })
      .filter((label) => label.variables.length > 0)
  );
}
