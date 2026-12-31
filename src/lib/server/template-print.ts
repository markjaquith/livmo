import { eq } from 'drizzle-orm';
import { labelKind, parseStoredContent } from '../label-library';
import {
  extractTemplateVariables,
  hasTemplateValue,
  normalizeFont,
  plainTextFromLines,
  renderTemplateContent,
  richLinesFromTipTapDoc,
  type TemplateValues
} from '#lib/label.js';
import { printAssigned, printRequestError, printSlot, type PrintSlot } from './printer';
import { labels, type LabelRow } from './schema';

export { printQuantity } from '#lib/label.js';

export { printSlot };

export async function labelById(id: number) {
  const { db } = await import('./db');
  const [label] = await db.select().from(labels).where(eq(labels.id, id));
  return label;
}

export async function labelsByName(name: string) {
  const { db } = await import('./db');
  return db.select().from(labels).where(eq(labels.name, name)).limit(2);
}

export async function printTemplate(template: LabelRow, values: TemplateValues, dryRun: boolean, quantity: number, slot: PrintSlot, print = printAssigned, stockId?: string) {
  const content = parseStoredContent(template);
  const variables = extractTemplateVariables(content);
  const missing = variables.filter((variable) => !hasTemplateValue(values, variable));
  if (missing.length > 0) return { error: 'Missing template values.', missing } as const;

  const renderedContent = renderTemplateContent(content, values);
  const lines = richLinesFromTipTapDoc(renderedContent, template.text, template.fontFamily);
  const text = plainTextFromLines(lines);
  if (!text.trim()) return { error: 'Text is required.', missing: [] } as const;
  const result = await print({ stockId, text, content: renderedContent, lines, fontFamily: normalizeFont(template.fontFamily) }, dryRun, quantity, slot, {
    name: template.name,
    source: { kind: labelKind(variables), id: template.id, name: template.name, content, values: structuredClone(values), updatedAt: template.updatedAt }
  }).catch(printRequestError);
  if ('error' in result) return result;

  return { ok: true, template: { id: template.id, name: template.name }, variables, quantity, slot, ...result } as const;
}
