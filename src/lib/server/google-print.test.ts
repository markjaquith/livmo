import { expect, test } from 'bun:test';
import { create } from 'fontkit';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { richLinesFromText } from '../label';
import { renderLabelSvg } from '../label-render';
import { googlePrintLayout } from './google-print';

test('Google glyphs become paths, mixed local text stays escaped and downloads omit label content', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'livmo-font-'));
  try {
    const lines = richLinesFromText('Secret\nWWW', 'LivmoGoogle_Lobster');
    lines[0].segments.push(...richLinesFromText(' & <A>', 'Helvetica')[0].segments);
    const calls: string[] = [];
    const { measure, renderLine } = await googlePrintLayout(lines, dir, async key => {
      calls.push(key);
      const face = create(readFileSync('/System/Library/Fonts/Supplemental/Arial.ttf'));
      if (!('layout' in face)) throw Error('Expected a single font');
      return face;
    });
    expect(calls).toEqual(['Lobster:ital,wght@0,400']);
    const svg = renderLabelSvg({ lines }, measure, renderLine);
    expect(svg).toContain('<path ');
    expect(svg).toContain('&amp; &lt;A&gt;');
    expect(svg).not.toMatch(/Secret|LivmoGoogle|NaN|Infinity/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('missing Google fonts fail before submission without falling back', async () => {
  const offline = async () => { throw Error('offline'); };
  await expect(googlePrintLayout(richLinesFromText('Hello', 'LivmoGoogle_Lobster'), tmpdir(), offline))
    .rejects.toThrow('Couldn’t render Lobster');
  await expect(googlePrintLayout(richLinesFromText('Hello', 'LivmoGoogle_NoSuchFamily'), tmpdir(), offline))
    .rejects.toThrow('no longer available');
});
