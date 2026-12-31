import { expect, test } from 'bun:test';
import { searchCommands } from './command-search';
import type { LabelRecord } from './label';
import { libraryEntry, parseStoredContent } from './label-library';

const template: LabelRecord = {
  id: 1, kind: 'template', name: 'Parcel', text: '{{fallback}}', fontFamily: 'Helvetica',
  contentJson: null, createdAt: '', updatedAt: ''
};

test('preview and API variables follow rich text node boundaries and retain the full record', () => {
  const doc = { type: 'doc', content: [{ type: 'paragraph', content: [
    { type: 'text', text: '{{spl' },
    { type: 'text', text: 'it}} {{zip}} {{city}} {{zip}}', marks: [{ type: 'bold' }] }
  ] }] };
  const record = { ...template, text: '{{split}} {{zip}} {{city}} {{zip}}', contentJson: JSON.stringify(doc) };
  const entry = libraryEntry(record);
  expect(entry.label).toBe(record);
  expect(entry.variables).toEqual(['city', 'zip']);
  expect(entry.preview).toBe('{{city}} {{zip}}');
  expect(parseStoredContent(entry.label)).toEqual(doc);
});

test('legacy lines supply variables and malformed or missing JSON falls back to text', () => {
  const contentJson = JSON.stringify([{ text: '{{legacy}}' }]);
  expect(libraryEntry({ ...template, contentJson }).preview).toBe('{{legacy}}');
  for (const value of [null, '{']) {
    expect(libraryEntry({ ...template, contentJson: value }).variables).toEqual(['fallback']);
  }
});

test('existing records are grouped by variables without changing the stored object', () => {
  const fixed = { ...template, text: 'Fragile' };
  expect(libraryEntry(fixed).label).toEqual({ ...fixed, kind: 'label' });
  expect(fixed.kind).toBe('template');
  expect(libraryEntry({ ...template, kind: 'label' }).label.kind).toBe('template');
});

test('palette searches beyond 120 characters for labels and legacy variable-free templates', () => {
  const text = 'x'.repeat(160) + ' Café';
  for (const kind of ['label', 'template'] as const) {
    const { preview } = libraryEntry({ ...template, kind, text });
    const results = searchCommands([{
      id: kind, group: kind === 'label' ? 'Labels' : 'Templates', title: template.name, detail: preview
    }], 'cafe', 'All');
    expect(results[0]?.detail).toEqual([161, 162, 163, 164]);
  }
});
