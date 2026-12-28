import { expect, test } from 'bun:test';
import { readFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { execFileSync } from 'node:child_process';
import UPNG from '@pdf-lib/upng';
import { printLabel } from './printer';

// Same installed font and template content as Basic Label. Rasterize using the
// actual print renderer, not the estimated layout or a browser's font engine.
test.each([['plain', false], ['styled zero-ink', true]] as const)('Basic Label CR1220 ink stays inside the DYMO printable area (%s)', async (_name, withZeroInk) => {
  const content = { type: 'doc', content: [{ type: 'paragraph', content: [{
    type: 'text', text: 'CR1220', marks: [
      { type: 'textStyle', attrs: { fontFamily: 'Avenir Next', fontSize: 24 } }, { type: 'bold' }
    ]
  }, ...(withZeroInk ? [
    { type: 'text', text: '\u200b', marks: [{ type: 'italic' }] },
    { type: 'text', text: '\u200d', marks: [{ type: 'bold' }] }
  ] : [])] }] };
  const result = await printLabel({ content, fitMode: 'auto' }, true);
  try {
    expect(result.dryRun).toBe(true);
    const svg = readFileSync(result.svgPath, 'utf8');
    expect(svg).not.toContain('id="measure"');
    expect(svg).not.toContain('width="0.01"');
    expect(svg.match(/<rect\b/g)).toHaveLength(2); // Background and printable-area guide only.
    const pngPath = join(dirname(result.svgPath), 'ink.png');
    execFileSync('rsvg-convert', ['-f', 'png', '-d', '300', '-p', '300', '-o', pngPath, result.svgPath]);
    const bytes = readFileSync(pngPath);
    const image = UPNG.decode(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
    const pixels = new Uint8Array(UPNG.toRGBA8(image)[0]);
    let minY = image.height;
    let maxY = -1;
    for (let y = 0; y < image.height; y++) {
      for (let x = 0; x < image.width; x++) {
        const i = 4 * (y * image.width + x);
        // Exclude the light-gray guide and antialiasing fringe.
        if (pixels[i + 3] > 128 && pixels[i] < 100 && pixels[i + 1] < 100 && pixels[i + 2] < 100) {
          minY = Math.min(minY, y);
          maxY = Math.max(maxY, y);
        }
      }
    }
    expect(maxY).toBeGreaterThan(minY);
    // Landscape left/right are portrait top/bottom after the label's rotation.
    // The DYMO w79h252 PPD excludes 16.56 pt at the portrait top.
    expect(minY * 72 / 300).toBeGreaterThanOrEqual(16.56);
    expect((image.height - 1 - maxY) * 72 / 300).toBeGreaterThanOrEqual(14.4);
  } finally { rmSync(dirname(result.svgPath), { recursive: true, force: true }); }
});
