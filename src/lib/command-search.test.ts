import { expect, test } from 'bun:test';
import { fragments, navigationStep, searchCommands, type SearchItem } from './command-search';

const items: SearchItem[] = [
  { id: 'save', group: 'Actions', title: 'Save label' },
  { id: 'staff', group: 'Labels', title: 'Staff badges', detail: 'Café team' },
  { id: 'sale', group: 'Templates', title: 'Sale', detail: '{{price}}' },
  { id: 'history', group: 'History', title: 'Sale rack', detail: 'Clearance' }
];

test('Ctrl+N and Ctrl+P match the arrows and ignore other modifier combinations', () => {
  const plain = { ctrlKey: false, metaKey: false, altKey: false, shiftKey: false };
  for (const [key, arrow, step] of [['n', 'ArrowDown', 1], ['p', 'ArrowUp', -1]] as const) {
    const ctrl = { ...plain, key, ctrlKey: true };
    expect(navigationStep({ ...plain, key: arrow })).toBe(step);
    expect(navigationStep(ctrl)).toBe(step);
    expect(navigationStep({ ...plain, key })).toBe(0);
    expect(navigationStep({ ...plain, key, metaKey: true })).toBe(0);
    for (const modifier of ['metaKey', 'altKey', 'shiftKey']) {
      expect(navigationStep({ ...ctrl, [modifier]: true })).toBe(0);
    }
  }
});

test('exact matches lead other groups, and scope excludes unrelated hits', () => {
  expect(searchCommands(items, ' sale ', 'All').map(({ item }) => item.id)).toEqual(['sale', 'history', 'save']);
  expect(searchCommands(items, 'sale', 'Labels')).toEqual([]);
  expect(searchCommands(items, 'PRC', 'Templates')[0].detail).toEqual([2, 3, 5]);
});

test('highlight offsets preserve the original accents, emoji and punctuation', () => {
  const [row] = searchCommands(items, 'cafe', 'All');
  expect(fragments(row.item.detail!, row.detail)).toEqual([
    { text: 'Café', marked: true }, { text: ' team', marked: false }
  ]);
  const title = '🍎 / box';
  const [fruit] = searchCommands([{ ...items[1], title }], '🍎bx', 'All');
  const parts = fragments(title, fruit.title);
  expect(parts.map((part) => part.text).join('')).toBe(title);
  expect(parts.filter((part) => part.marked).map((part) => part.text)).toEqual(['🍎', 'b', 'x']);
});

test('All previews groups, scopes preserve recency and search beyond the sidebar page', () => {
  const library = Array.from({ length: 300 }, (_, i) => ({
    ...items[1], id: `${i}`, title: `Batch ${i}`
  }));
  expect(searchCommands(library, ' ', 'All').map(({ item }) => item.id)).toEqual(['0', '1', '2', '3']);
  expect(searchCommands(library, '', 'Labels')).toHaveLength(300);
  expect(searchCommands(library, 'batch 299', 'All')[0].item.id).toBe('299');
});

test('All limits matching rows per group while scoped search returns every match', () => {
  const labels = Array.from({ length: 10 }, (_, i) => ({
    ...items[1], id: `label-${i}`, title: `Sale ${i}`
  }));
  const results = searchCommands([...labels, items[2]], 'sale', 'All');
  expect(results.map(({ item }) => item.id)).toEqual([
    'sale', ...labels.slice(0, 8).map(({ id }) => id)
  ]);
  expect(searchCommands(labels, 'sale', 'Labels')).toHaveLength(10);
});
