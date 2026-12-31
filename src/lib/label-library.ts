import {
  extractTemplateVariables, normalizeRichLines, tiptapDocFromLines, type LabelRecord, type RichLine, type TipTapDoc
} from './label.js';

export function parseStoredContent({ contentJson, text, fontFamily }: LabelRecord): TipTapDoc {
  if (contentJson) {
    try {
      const parsed = JSON.parse(contentJson);
      if (parsed?.type === 'doc') return parsed;
      return tiptapDocFromLines(normalizeRichLines(parsed, text, fontFamily));
    } catch {
      // Recover malformed records from their plain text.
    }
  }
  return tiptapDocFromLines(normalizeRichLines(null, text, fontFamily));
}

export function labelKind(variables: string[]): LabelRecord['kind'] {
  return variables.length ? 'template' : 'label';
}

export function kindFromLines(lines: RichLine[]) {
  return labelKind(extractTemplateVariables(tiptapDocFromLines(lines)));
}

export function libraryEntry(record: LabelRecord) {
  // Legacy records had a manually chosen kind. Only parse possible placeholders.
  const variables = record.text.includes('{{') || record.contentJson?.includes('{{')
    ? extractTemplateVariables(parseStoredContent(record)) : [];
  const kind = labelKind(variables);
  const label = record.kind === kind ? record : { ...record, kind };
  // The palette searches the entire preview. Only truncate visually in the sidebar.
  const preview = variables.map((key) => `{{${key}}}`).join(' ') || label.text;
  return { label, variables, preview };
}

export type LibraryEntry = ReturnType<typeof libraryEntry>;
