import { expect, test } from 'bun:test';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { richLinesFromText } from '#lib/label.js';
import { measurePrintedText } from './text-measure';

test('printer font measurements distinguish glyphs, retain whitespace and clean temporary samples', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'livmo-metrics-'));
  const lines = richLinesFromText('IIIIII\nWWWWWW\nA & <B>\nWide text', 'Helvetica');
  const prototype = lines[0].segments[0];
  const space = { ...prototype, text: ' ' };
  lines[0].segments.push(space);
  try {
    const width = await measurePrintedText(lines, directory);
    expect(width(lines[1].segments[0])).toBeGreaterThan(width(lines[0].segments[0]) * 2);
    expect(width(space)).toBeGreaterThan(0.1);
    expect(width(lines[2].segments[0])).toBeGreaterThan(0);
    expect(() => width({ ...prototype, text: 'Unmeasured' })).toThrow('Missing print font measurement');
    expect(readdirSync(directory)).toEqual([]);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

// These are not JS whitespace: raw ink samples must still be safe to crop.
// Braille blank also has a real advance, which must not be discarded.
test.each([['U+200B', '\u200b'], ['U+200D', '\u200d'], ['U+2800', '\u2800']])('measures standalone zero-ink glyph %s without losing advance', async (_name, text) => {
  const directory = mkdtempSync(join(tmpdir(), 'livmo-metrics-'));
  const lines = richLinesFromText(text, 'Helvetica');
  try {
    const width = await measurePrintedText(lines, directory);
    const measured = width(lines[0].segments[0]);
    expect(Number.isFinite(measured)).toBe(true);
    expect(measured).toBeGreaterThanOrEqual(0);
    if (text === '\u2800') expect(measured).toBeGreaterThan(0.1);
    else expect(measured).toBeLessThan(0.001);
    expect(readdirSync(directory)).toEqual([]);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('cleans measurement samples after a real converter failure', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'livmo-metrics-'));
  try {
    // NUL is invalid XML, so librsvg rejects a sample after it was written.
    await expect(measurePrintedText(richLinesFromText('CR1220\u0000', 'Helvetica'), directory)).rejects.toThrow('rsvg-convert');
    expect(readdirSync(directory)).toEqual([]);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});
