import { describe, expect, test } from 'bun:test';
import {
  extractTemplateVariables,
  getLabelTextLayout,
  hasTemplateValue,
  averageGlyphWidth,
  labelSafeArea,
  labelStock,
  normalizeLabelLines,
  normalizeRichLines,
  parseStoredRichLines,
  plainTextFromLines,
  printQuantity,
  renderTemplateContent,
  richLinesFromInput,
  richLinesFromText,
  richLinesFromTipTapDoc,
  type TemplateValues
} from './label';

describe('label safe area', () => {
  test('reserves 0.2 inches at both ends of the landscape label', () => {
    expect(labelSafeArea.horizontalInsetPt / 72).toBeCloseTo(0.2);
    const text = 'A long line of text that must fit between the safe margins';
    for (const fitMode of ['auto', 'shrink'] as const) {
      const layout = getLabelTextLayout({ text, fontFamily: 'Helvetica', fitMode });
      const estimatedWidth = text.length * averageGlyphWidth('Helvetica') * 1.08 * layout.fontSize;
      const availableWidth = labelStock.heightPt - labelSafeArea.horizontalInsetPt * 2;
      expect(estimatedWidth).toBeCloseTo(availableWidth);
      expect((labelStock.heightPt - estimatedWidth) / 2 / 72).toBeCloseTo(0.2);
    }
  });

  test('preserves the existing top and bottom text-fitting space', () => {
    const layout = getLabelTextLayout({ text: 'Short', fontFamily: 'Helvetica' });
    expect(layout.blockHeight).toBeCloseTo(labelStock.widthPt - 12);
  });

  test('fits wider measured fonts without clipping the preview', () => {
    const input = { text: '3500k 8W', fontFamily: 'Avenir Next' };
    const measureWidth = (segment: { text: string }) => segment.text.length * 0.75;
    for (const fitMode of ['auto', 'shrink'] as const) {
      const layout = getLabelTextLayout({ ...input, fitMode }, measureWidth);
      const availableWidth = labelStock.heightPt - labelSafeArea.horizontalInsetPt * 2;
      expect(measureWidth({ text: input.text }) * layout.fontSize).toBeLessThanOrEqual(availableWidth);
      expect(layout.fontSize).toBeLessThanOrEqual(getLabelTextLayout({ ...input, fitMode }).fontSize);
    }
  });

  test('uses the supplied measurement and preserves no-fit sizing', () => {
    const measured: string[] = [];
    const layout = getLabelTextLayout({ text: '3500k 8W', fitMode: 'none' }, (segment) => {
      measured.push(segment.text);
      return 100;
    });
    expect(measured).toEqual(['3500k 8W']);
    expect(layout.fontSize).toBe(24);
  });
});

describe('empty label normalization', () => {
  test.each([undefined, '', ' \t\r\n '])('does not invent text for %j', (text) => {
    expect(plainTextFromLines(richLinesFromText(text, 'Helvetica'))).toBe('');
    expect(plainTextFromLines(richLinesFromInput({ text }))).toBe('');
    expect(normalizeLabelLines(text ?? '')).toEqual([]);
    expect(Number.isFinite(getLabelTextLayout({ text }).fontSize)).toBe(true);
  });

  test.each([
    { type: 'doc' },
    { type: 'doc', content: [] },
    { type: 'doc', content: [{ type: 'paragraph' }] },
    { type: 'doc', content: [{ type: 'paragraph', content: [] }] },
    { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: ' \t ' }] }] }
  ])('empty document is authoritative: %j', (content) => {
    expect(plainTextFromLines(richLinesFromTipTapDoc(content, 'Stale text'))).toBe('');
    expect(plainTextFromLines(normalizeRichLines(content, 'Stale text'))).toBe('');
    expect(plainTextFromLines(richLinesFromInput({ content, text: 'Stale text' }))).toBe('');
    expect(plainTextFromLines(parseStoredRichLines(JSON.stringify(content), 'Stale text', 'Helvetica'))).toBe('');
  });

  test('missing or invalid content still uses fallback text', () => {
    for (const content of [undefined, null, {}, { type: 'paragraph' }, { type: 'doc', content: 'invalid' }]) {
      expect(plainTextFromLines(richLinesFromTipTapDoc(content, 'Fallback'))).toBe('Fallback');
    }
    expect(plainTextFromLines(parseStoredRichLines('{invalid', 'Fallback', 'Helvetica'))).toBe('Fallback');
  });

  test('normal text keeps line trimming, filtering and styles', () => {
    const lines = richLinesFromText(' First \r\n\r Second \n\n', 'Helvetica-Bold');
    expect(plainTextFromLines(lines)).toBe('First\nSecond');
    expect(normalizeLabelLines(' First \r\n\r Second \n\n')).toEqual(['First', 'Second']);
    expect(lines[0].segments).toEqual([
      { text: 'First', fontFamily: 'Helvetica', bold: true, italic: false, fontSize: 24 }
    ]);
    const content = {
      type: 'doc',
      content: [{ type: 'paragraph', content: [{
        type: 'text', text: 'Styled', marks: [
          { type: 'bold' }, { type: 'italic' },
          { type: 'textStyle', attrs: { fontFamily: 'Courier', fontSize: 18 } }
        ]
      }] }]
    };
    expect(richLinesFromTipTapDoc(content, 'Stale')[0].segments).toEqual([
      { text: 'Styled', fontFamily: 'Courier', bold: true, italic: true, fontSize: 18 }
    ]);
  });
});

describe('printQuantity', () => {
  test.each([
    [undefined, 1], [null, 1], [NaN, 1], [Infinity, 1], [-Infinity, 1],
    ['invalid', 1], ['NaN', 1], ['Infinity', 1], [{}, 1], ['', 1],
    [0, 1], [-5, 1], [1, 1], [2.9, 2], ['3.9', 3], [99, 99], [100, 99]
  ])('normalizes %j to %j', (value, expected) => {
    expect(printQuantity(value)).toBe(expected);
  });
});

describe('template values', () => {
  const content = {
    type: 'doc',
    content: [{ type: 'paragraph', content: [{ type: 'text', text: '{{ value }}' }] }]
  };
  const renderedText = (values: TemplateValues) =>
    plainTextFromLines(richLinesFromTipTapDoc(renderTemplateContent(content, values)));

  test.each([undefined, null, '', ' \t\n '])('treats %j as missing in validation and substitution', (value) => {
    const values = { value };
    expect(extractTemplateVariables(content).filter((key) => !hasTemplateValue(values, key))).toEqual(['value']);
    expect(renderedText(values)).toBe('{{ value }}');
  });

  test.each([0, false, 'text'])('retains %j', (value) => {
    expect(hasTemplateValue({ value }, 'value')).toBe(true);
    expect(renderedText({ value })).toBe(String(value));
  });

  test('ignores inherited values including Object.prototype names', () => {
    const values: TemplateValues = Object.create({ value: 'inherited' });
    expect(hasTemplateValue(values, 'value')).toBe(false);
    expect(renderedText(values)).toBe('{{ value }}');
    for (const key of ['toString', 'constructor', '__proto__']) {
      expect(hasTemplateValue({}, key)).toBe(false);
      const doc = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: `{{${key}}}` }] }] };
      expect(renderTemplateContent(doc, {})).toEqual(doc);
    }
  });

  test('supports null-prototype maps and own properties that shadow prototypes', () => {
    const values: TemplateValues = Object.assign(Object.create(null), { value: false });
    expect(hasTemplateValue(values, 'value')).toBe(true);
    expect(renderedText(values)).toBe('false');
    expect(hasTemplateValue(JSON.parse('{"__proto__":0,"hasOwnProperty":false}'), '__proto__')).toBe(true);
    expect(hasTemplateValue({ hasOwnProperty: false }, 'hasOwnProperty')).toBe(true);
  });

  test('substitution preserves value whitespace and leaves the original document unchanged', () => {
    const rendered = renderTemplateContent(content, { value: ' text ' });
    expect(rendered).toEqual({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: ' text ' }] }] });
    expect(renderedText({})).toBe('{{ value }}');
  });
});
