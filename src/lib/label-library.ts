import {
  extractTemplateVariables, normalizeRichLines, tiptapDocFromLines, type LabelRecord, type TipTapDoc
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

export function libraryEntry(label: LabelRecord) {
  const variables = label.kind === 'template' ? extractTemplateVariables(parseStoredContent(label)) : [];
  // The palette searches the entire preview. Only truncate visually in the sidebar.
  const preview = variables.map((key) => `{{${key}}}`).join(' ') || label.text;
  return { label, variables, preview };
}

export type LibraryEntry = ReturnType<typeof libraryEntry>;
