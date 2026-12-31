import { and, eq } from 'drizzle-orm';
import {
  extractTemplateVariables,
  hasTemplateValue,
  normalizeFont,
  plainTextFromLines,
  renderTemplateContent,
  richLinesFromTipTapDoc,
  richLinesFromText,
  type TemplateValues,
  type TipTapDoc
} from '#lib/label.js';
import { printAssigned, printRequestError, printSlot, type PrintSlot } from './printer';
import { labels, type LabelRow } from './schema';

function parseContent(contentJson: string | null, fallbackText: string, fallbackFont: string): TipTapDoc {
  if (contentJson) {
    try {
      const parsed = JSON.parse(contentJson) as TipTapDoc;
      if (parsed && parsed.type === 'doc') return parsed;
    } catch {
      // Fall back to plain text below.
    }
  }

  return {
    type: 'doc',
    content: richLinesFromText(fallbackText, fallbackFont).map((line) => ({
      type: 'paragraph',
      content: line.segments.map((segment) => ({
        type: 'text',
        text: segment.text,
        marks: [
          segment.bold ? { type: 'bold' } : null,
          segment.italic ? { type: 'italic' } : null,
          { type: 'textStyle', attrs: { fontFamily: segment.fontFamily } }
        ].filter(Boolean)
      }))
    }))
  };
}

export { printQuantity } from '#lib/label.js';

export { printSlot };

export async function templateById(id: number) {
  const { db } = await import('./db');
  const [template] = await db.select().from(labels).where(and(eq(labels.id, id), eq(labels.kind, 'template')));
  return template;
}

export async function labelById(id: number) {
  const { db } = await import('./db');
  const [label] = await db.select().from(labels).where(eq(labels.id, id));
  return label;
}

export async function templateByName(name: string) {
  const { db } = await import('./db');
  const [template] = await db.select().from(labels).where(and(eq(labels.name, name), eq(labels.kind, 'template')));
  return template;
}

export async function printTemplate(template: LabelRow, values: TemplateValues, dryRun: boolean, quantity: number, slot: PrintSlot, print = printAssigned, stockId?: string) {
  const content = parseContent(template.contentJson, template.text, template.fontFamily);
  const variables = extractTemplateVariables(content);
  const missing = variables.filter((variable) => !hasTemplateValue(values, variable));
  if (missing.length > 0) return { error: 'Missing template values.', missing } as const;

  const renderedContent = renderTemplateContent(content, values);
  const lines = richLinesFromTipTapDoc(renderedContent, template.text, template.fontFamily);
  const text = plainTextFromLines(lines);
  if (!text.trim()) return { error: 'Text is required.', missing: [] } as const;
  const result = await print({ stockId, text, content: renderedContent, lines, fontFamily: normalizeFont(template.fontFamily) }, dryRun, quantity, slot, {
    name: template.name,
    source: { kind: 'template', id: template.id, name: template.name, content, values: structuredClone(values), updatedAt: template.updatedAt }
  }).catch(printRequestError);
  if ('error' in result) return result;

  return { ok: true, template: { id: template.id, name: template.name }, variables, quantity, slot, ...result } as const;
}
