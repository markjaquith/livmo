export const labelStock = {
  id: 'w79h252',
  name: 'DYMO 30252 Address',
  widthPt: 78.96,
  heightPt: 252,
  widthIn: 1.0967,
  heightIn: 3.5,
  physicalMarginsMm: {
    top: 5,
    right: 1.5,
    bottom: 3,
    left: 0.5
  }
} as const;

// Landscape/text coordinates: the printer's portrait page is rotated 90°.
// Keep the nominal 3.5-inch stock size (88.9 mm) for archived PDFs and USB output.
export const labelSafeArea = {
  horizontalInsetPt: 0.2 * 72,
  verticalInsetPt: 6
} as const;

export const fonts = [
  { id: 'Helvetica', label: 'Helvetica', css: 'Helvetica, Arial, sans-serif', pdf: 'Helvetica' },
  { id: 'Helvetica-Bold', label: 'Helvetica Bold', css: 'Helvetica, Arial, sans-serif', pdf: 'Helvetica-Bold' },
  { id: 'Times-Roman', label: 'Times', css: 'Times New Roman, serif', pdf: 'Times-Roman' },
  { id: 'Courier', label: 'Courier', css: 'Courier New, monospace', pdf: 'Courier' }
] as const;

export const richTextFonts = [
  { id: 'Helvetica', label: 'Helvetica', css: 'Helvetica, Arial, sans-serif' },
  { id: 'Times-Roman', label: 'Times', css: 'Times New Roman, serif' },
  { id: 'Courier', label: 'Courier', css: 'Courier New, monospace' }
] as const;

export type FontId = string;

export type RichSegment = {
  text: string;
  fontFamily: FontId;
  bold: boolean;
  italic: boolean;
  fontSize?: number;
};

export type RichLine = {
  text: string;
  fontFamily: FontId;
  bold: boolean;
  italic: boolean;
  fontSize?: number;
  segments: RichSegment[];
};

export type TipTapDoc = Record<string, unknown>;

export type TemplateValues = Record<string, string | number | boolean | null | undefined>;
export type LabelFitMode = 'auto' | 'shrink' | 'none';

export function printQuantity(value: unknown) {
  const quantity = Number(value ?? 1);
  return Number.isFinite(quantity) ? Math.min(Math.max(Math.trunc(quantity), 1), 99) : 1;
}

export type LabelInput = {
  text?: string;
  fontFamily?: FontId;
  lines?: RichLine[];
  content?: TipTapDoc;
  fitMode?: LabelFitMode;
};

export type LabelRecord = {
  id: number;
  kind: 'label' | 'template';
  name: string;
  text: string;
  fontFamily: FontId;
  contentJson: string | null;
  createdAt: string;
  updatedAt: string;
};

export function normalizeFont(fontFamily: string | undefined): FontId {
  return fonts.some((font) => font.id === fontFamily) ? (fontFamily as FontId) : 'Helvetica-Bold';
}

function sanitizeFontFamily(fontFamily: string | undefined) {
  const trimmed = String(fontFamily ?? '').trim();
  const family = trimmed.startsWith('"') && trimmed.endsWith('"') ? trimmed.slice(1, -1) : trimmed;
  return /^[\p{L}\p{M}\p{N}_ .,'-]{1,80}$/u.test(family) ? trimmed : 'Helvetica';
}

export function normalizeRichFont(fontFamily: string | undefined): FontId {
  const normalized = sanitizeFontFamily(fontFamily);
  return normalized === 'Helvetica-Bold' ? 'Helvetica' : normalized;
}

export function resolveFontCss(fontFamily: FontId) {
  return fonts.find((item) => item.id === fontFamily)?.css ?? fontFamily;
}

export function plainTextFromLines(lines: RichLine[]) {
  return lines.map((line) => line.text).join('\n').trim();
}

function makeLine(segments: RichSegment[], fallbackFont = 'Helvetica'): RichLine {
  const normalizedSegments = segments.filter((segment) => segment.text.length > 0);
  const fallbackSegment: RichSegment = {
    text: '',
    fontFamily: normalizeRichFont(fallbackFont),
    bold: false,
    italic: false,
    fontSize: 24
  };
  const first = normalizedSegments[0] ?? fallbackSegment;
  return {
    text: normalizedSegments.map((segment) => segment.text).join('').trim(),
    fontFamily: first.fontFamily,
    bold: first.bold,
    italic: first.italic,
    fontSize: first.fontSize ?? 24,
    segments: normalizedSegments.length > 0 ? normalizedSegments : [fallbackSegment]
  };
}

function normalizeTextFontSize(value: unknown) {
  const size = Number(value ?? 24);
  return Number.isFinite(size) ? Math.max(5, Math.min(72, Math.trunc(size))) : 24;
}

function segmentFromText(text: string, fontFamily: string | undefined, bold = false, italic = false, fontSize: unknown = 24): RichSegment {
  return {
    text,
    fontFamily: normalizeRichFont(fontFamily),
    bold,
    italic,
    fontSize: normalizeTextFontSize(fontSize)
  };
}

export function richLinesFromText(text: string | undefined, fontFamily: string | undefined): RichLine[] {
  const normalizedFont = normalizeRichFont(fontFamily);
  const bold = normalizeFont(fontFamily) === 'Helvetica-Bold';
  const lines = (text ?? '')
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => makeLine([segmentFromText(line, normalizedFont, bold, false)], normalizedFont));

  return lines;
}

function lineFromUnknownLine(item: Record<string, unknown>, fallbackFont?: string) {
  const rawSegments = Array.isArray(item.segments) ? item.segments : null;
  if (rawSegments) {
    const segments = rawSegments
      .map((segment) => {
        if (!segment || typeof segment !== 'object') return null;
        const raw = segment as Record<string, unknown>;
        const text = String(raw.text ?? '');
        if (!text) return null;
        return segmentFromText(text, String(raw.fontFamily ?? fallbackFont ?? 'Helvetica'), Boolean(raw.bold), Boolean(raw.italic), raw.fontSize);
      })
      .filter((segment): segment is RichSegment => segment !== null);
    return segments.length > 0 ? makeLine(segments, fallbackFont) : null;
  }

  const text = String(item.text ?? '').trim();
  if (!text) return null;
  return makeLine(
    [segmentFromText(text, String(item.fontFamily ?? fallbackFont ?? 'Helvetica'), Boolean(item.bold), Boolean(item.italic), item.fontSize)],
    fallbackFont
  );
}

function marksToStyle(marks: unknown[] | undefined, fallbackFont?: string) {
  let fontFamily = normalizeRichFont(fallbackFont ?? 'Helvetica');
  let bold = false;
  let italic = false;
  let fontSize = 24;

  for (const mark of marks ?? []) {
    if (!mark || typeof mark !== 'object') continue;
    const item = mark as Record<string, unknown>;
    if (item.type === 'bold') bold = true;
    if (item.type === 'italic') italic = true;
    if (item.type === 'textStyle' && item.attrs && typeof item.attrs === 'object') {
      const attrs = item.attrs as Record<string, unknown>;
      fontFamily = normalizeRichFont(String(attrs.fontFamily ?? fontFamily));
      fontSize = normalizeTextFontSize(attrs.fontSize ?? fontSize);
    }
  }

  return { fontFamily, bold, italic, fontSize };
}

function tiptapNodeToLines(node: Record<string, unknown>, fallbackFont?: string): RichLine[] {
  if (!Array.isArray(node.content)) return [];

  const lines: RichLine[] = [];
  let segments: RichSegment[] = [];

  const flushLine = () => {
    if (segments.length > 0) {
      lines.push(makeLine(segments, fallbackFont));
      segments = [];
    }
  };

  for (const child of node.content) {
    if (!child || typeof child !== 'object') continue;
    const item = child as Record<string, unknown>;
    if (item.type === 'text') {
      const style = marksToStyle(Array.isArray(item.marks) ? item.marks : undefined, fallbackFont);
      segments.push(segmentFromText(String(item.text ?? ''), style.fontFamily, style.bold, style.italic, style.fontSize));
    } else if (item.type === 'hardBreak') {
      flushLine();
    } else if (Array.isArray(item.content)) {
      for (const nestedLine of tiptapNodeToLines(item, fallbackFont)) {
        segments.push(...nestedLine.segments);
      }
    }
  }

  flushLine();
  return lines;
}

export function richLinesFromTipTapDoc(doc: unknown, fallbackText?: string, fallbackFont?: string): RichLine[] {
  if (!doc || typeof doc !== 'object') return richLinesFromText(fallbackText, fallbackFont);
  const root = doc as Record<string, unknown>;
  if (root.type !== 'doc' || (root.content !== undefined && !Array.isArray(root.content))) return richLinesFromText(fallbackText, fallbackFont);

  const lines = (root.content ?? []).flatMap((node) =>
    node && typeof node === 'object' ? tiptapNodeToLines(node as Record<string, unknown>, fallbackFont) : []
  );

  return lines;
}

export function normalizeRichLines(lines: unknown, fallbackText?: string, fallbackFont?: string): RichLine[] {
  if (lines && typeof lines === 'object' && !Array.isArray(lines)) return richLinesFromTipTapDoc(lines, fallbackText, fallbackFont);
  if (!Array.isArray(lines)) return richLinesFromText(fallbackText, fallbackFont);

  const normalized = lines
    .map((line) => {
      if (!line || typeof line !== 'object') return null;
      const item = line as Record<string, unknown>;
      return lineFromUnknownLine(item, fallbackFont);
    })
    .filter((line): line is RichLine => line !== null);

  return normalized.length > 0 ? normalized : richLinesFromText(fallbackText, fallbackFont);
}

export function parseStoredRichLines(contentJson: string | null | undefined, fallbackText: string, fallbackFont: string) {
  if (!contentJson) return richLinesFromText(fallbackText, fallbackFont);
  try {
    return normalizeRichLines(JSON.parse(contentJson), fallbackText, fallbackFont);
  } catch {
    return richLinesFromText(fallbackText, fallbackFont);
  }
}

export function richLinesFromInput(input: LabelInput) {
  if (input.content) return richLinesFromTipTapDoc(input.content, input.text, input.fontFamily);
  return normalizeRichLines(input.lines, input.text, input.fontFamily);
}

function isTipTapNode(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object');
}

export function extractTemplateVariables(content: unknown) {
  const variables = new Set<string>();
  const visit = (node: unknown) => {
    if (!isTipTapNode(node)) return;
    if (node.type === 'text') {
      for (const match of String(node.text ?? '').matchAll(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g)) {
        variables.add(match[1]);
      }
    }
    if (Array.isArray(node.content)) {
      for (const child of node.content) visit(child);
    }
  };

  visit(content);
  return [...variables].sort();
}

export function hasTemplateValue(values: TemplateValues, key: string) {
  if (!Object.hasOwn(values, key)) return false;
  const value = values[key];
  return value !== undefined && value !== null && String(value).trim().length > 0;
}

function renderTemplateText(text: string, values: TemplateValues) {
  return text.replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g, (placeholder, key: string) => {
    return hasTemplateValue(values, key) ? String(values[key]) : placeholder;
  });
}

export function renderTemplateContent(content: unknown, values: TemplateValues): TipTapDoc {
  const renderNode = (node: unknown): unknown => {
    if (!isTipTapNode(node)) return node;
    const copy: Record<string, unknown> = { ...node };
    if (copy.type === 'text') copy.text = renderTemplateText(String(copy.text ?? ''), values);
    if (Array.isArray(copy.content)) copy.content = copy.content.map(renderNode);
    return copy;
  };

  const rendered = renderNode(content);
  return isTipTapNode(rendered) ? rendered : { type: 'doc', content: [{ type: 'paragraph' }] };
}

export function svgTextMetrics(text: string, fontFamily: FontId) {
  const font = fonts.find((item) => item.id === fontFamily) ?? fonts[1];
  return {
    font,
    textLength: Math.max(1, text.length)
  };
}

export function normalizeLabelLines(text: string) {
  const lines = text
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

  return lines;
}

export function averageGlyphWidth(fontFamily: FontId, bold = false, italic = false) {
  const base = fontFamily === 'Courier' ? 0.62 : 0.54;
  return base + (bold ? 0.03 : 0) + (italic ? 0.02 : 0);
}

// Optional renderer-specific measurement returns segment width at font size 1.
export function getLabelTextLayout(input: LabelInput, measureSegmentWidth?: (segment: RichSegment) => number) {
  const lines = richLinesFromInput(input);
  const availableAlongText = labelStock.heightPt - labelSafeArea.horizontalInsetPt * 2;
  const availableAcrossText = labelStock.widthPt - labelSafeArea.verticalInsetPt * 2;
  const lineHeightRatio = 1.12;
  const widthSafetyFactor = 1.08;
  const lineWidths = lines.map((line) =>
    Math.max(
      line.segments.reduce(
        (total, segment) => total + (measureSegmentWidth
          ? measureSegmentWidth(segment)
          : segment.text.length * averageGlyphWidth(segment.fontFamily, segment.bold, segment.italic)) * widthSafetyFactor,
        0
      ),
      1
    )
  );
  const fitMode = input.fitMode ?? 'auto';
  const requestedLineFontSizes = lines.map((line) => Math.max(5, Math.min(72, Number(line.fontSize ?? 24))));
  const maxWidthScale = Math.min(...requestedLineFontSizes.map((size, index) => availableAlongText / Math.max(1, lineWidths[index] * size)));
  const totalRequestedHeight = requestedLineFontSizes.reduce((total, size) => total + size * lineHeightRatio, 0);
  const maxHeightScale = availableAcrossText / Math.max(1, totalRequestedHeight);
  const maxScale = Math.min(maxWidthScale, maxHeightScale);
  const scale = fitMode === 'auto' ? maxScale : fitMode === 'shrink' ? Math.min(1, maxScale) : 1;
  const lineFontSizes = requestedLineFontSizes.map((size) => Math.max(5, size * scale));
  const layoutLines = lines.map((line, index) => ({
    ...line,
    fontSize: lineFontSizes[index],
    lineHeight: lineFontSizes[index] * lineHeightRatio
  }));
  const fontSize = Math.max(...lineFontSizes, 5);
  const lineHeight = fontSize * lineHeightRatio;
  const blockHeight = layoutLines.reduce((total, line) => total + line.lineHeight, 0);

  return {
    lines: layoutLines,
    fontSize,
    lineHeight,
    blockHeight,
    lineHeightRatio
  };
}

export function estimateFontSize(text: string, fontFamily: FontId) {
  return getLabelTextLayout({ text, fontFamily }).fontSize;
}

export function tiptapDocFromLines(lines: RichLine[]) {
  return {
    type: 'doc',
    content: lines.map((line) => ({
      type: 'paragraph',
      content: line.segments.map((segment) => ({
        type: 'text',
        text: segment.text,
        marks: [
          segment.bold ? { type: 'bold' } : null,
          segment.italic ? { type: 'italic' } : null,
          { type: 'textStyle', attrs: { fontFamily: segment.fontFamily, fontSize: segment.fontSize ?? 24 } }
        ].filter(Boolean)
      }))
    }))
  };
}
