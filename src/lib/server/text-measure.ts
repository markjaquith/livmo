import { execFile } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { PDFDocument } from 'pdf-lib';
import { resolveFontCss, type RichLine, type RichSegment } from '#lib/label.js';
import { escapeXml } from '../label-render';

const execFileAsync = promisify(execFile);
const keyFor = (segment: RichSegment) => JSON.stringify([segment.text, segment.fontFamily, segment.bold, segment.italic]);

// Measure with librsvg itself, so printing uses the same installed fonts,
// fallback, shaping and kerning as the final PDF rather than average glyphs.
export async function measurePrintedText(lines: RichLine[], directory: string) {
  const segments = [...new Map(lines.flatMap(line => line.segments).map(segment => [keyFor(segment), segment])).values()];
  const files: string[] = [];
  const widths = new Map<string, number>();
  const samples: { segment: RichSegment; raw: number | null; padded: number; reference: number }[] = [];
  const references = new Map<string, number>();
  const pdfPath = join(directory, 'font-metrics.pdf');
  function sample(segment: RichSegment, text: string) {
    const path = join(directory, `font-metrics-${files.length}.svg`);
    const index = files.length;
    // Export the group, not text alone: arbitrary glyphs can have no ink.
    // A measurement-only white sentinel keeps both crop dimensions nonzero;
    // 0.01 survives librsvg's geometry rounding (0.001 can round to zero).
    writeFileSync(path, `<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="200"><g id="measure"><rect x="0" y="100" width="0.01" height="0.01" fill="white"/><text x="0" y="100" xml:space="preserve" font-size="100" font-family="${escapeXml(resolveFontCss(segment.fontFamily))}" font-weight="${segment.bold ? '700' : '400'}" font-style="${segment.italic ? 'italic' : 'normal'}">${escapeXml(text)}</text></g></svg>`);
    files.push(path);
    return index;
  }
  try {
    for (const segment of segments) {
      const styleKey = JSON.stringify([segment.fontFamily, segment.bold, segment.italic]);
      let reference = references.get(styleKey);
      if (reference === undefined) {
        reference = sample(segment, 'HH');
        references.set(styleKey, reference);
      }
      samples.push({
        segment, reference,
        // Bookends retain whitespace advances that cropped ink bounds omit.
        padded: sample(segment, `H${segment.text}H`),
        raw: segment.text.trim() ? sample(segment, segment.text) : null
      });
    }
    if (files.length) {
      // At 72 DPI, the 100px sample's PDF points equal its SVG user units.
      // --export-id crops each page to the element's real rendered extents.
      await execFileAsync('rsvg-convert', ['--dpi-x=72', '--dpi-y=72', '--format=pdf', '--export-id=measure', '--output', pdfPath, ...files]);
      const pdf = await PDFDocument.load(readFileSync(pdfPath));
      if (pdf.getPageCount() !== files.length) throw new Error('Could not measure print fonts.');
      for (const { segment, raw, padded, reference } of samples) {
        const advance = pdf.getPage(padded).getWidth() - pdf.getPage(reference).getWidth();
        const ink = raw === null ? 0 : pdf.getPage(raw).getWidth();
        const width = Math.max(advance, ink, 0) / 100;
        if (!Number.isFinite(width)) throw new Error('Invalid print font measurement.');
        widths.set(keyFor(segment), width);
      }
    }
    return (segment: RichSegment) => {
      const width = widths.get(keyFor(segment));
      if (width === undefined) throw new Error('Missing print font measurement.');
      return width;
    };
  } finally {
    for (const path of [...files, pdfPath]) rmSync(path, { force: true });
  }
}
