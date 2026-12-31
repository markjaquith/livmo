import { create, type Font } from 'fontkit';
import { familyKey, googleFamily, isGoogleFont, variant } from '../google-fonts';
import { resolveFontCss, type RichLine, type RichSegment } from '../label';
import { escapeXml } from '../label-render';
import { measurePrintedText } from './text-measure';

export class GooglePrintError extends Error {}

// Ask for a complete static face. Only catalog entries enter the URL, never label text.
async function download(url: string, limit: number) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'Livmo' }, redirect: 'error', signal: AbortSignal.timeout(15000)
  });
  if (!response.ok || !response.body) throw Error('Font unavailable');
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw Error('Font too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function loadFont(key: string): Promise<Font> {
  const css = await download(`https://fonts.googleapis.com/css2?family=${key}`, 256 * 1024);
  const sources = [...css.toString().matchAll(/url\(["']?(https:\/\/fonts\.gstatic\.com\/[^"')\s]+)/g)];
  if (sources.length !== 1) throw Error('Expected a complete font');
  const url = new URL(sources[0][1]);
  if (url.origin !== 'https://fonts.gstatic.com') throw Error('Unexpected font source');
  const font = create(await download(url.href, 24 * 1024 * 1024));
  if (!('layout' in font)) throw Error('Expected a single face');
  return font;
}

const keyOf = (s: RichSegment) => JSON.stringify([s.fontFamily, s.bold, s.italic, s.text]);

// Outlines keep the archived SVG and PDF independent of network and installed fonts.
function outline(font: Font, text: string) {
  const run = font.layout(text);
  const em = font.unitsPerEm;
  let x = 0;
  const paths = run.glyphs.map((glyph, i) => {
    if (!glyph.id) throw new GooglePrintError('The selected Google font lacks a character. Choose a different font.');
    const { xOffset, yOffset, xAdvance } = run.positions[i];
    const d = glyph.path.toSVG();
    const path = d ? `<path transform="translate(${x + xOffset} ${yOffset})" d="${escapeXml(d)}"/>` : '';
    x += xAdvance;
    return path;
  }).join('');
  const left = Math.min(0, run.bbox.minX);
  const width = (Math.max(x, run.bbox.maxX) - left) / em;
  if (!Number.isFinite(width)) throw Error('Invalid font metrics');
  return { width, svg: `<g transform="scale(${1 / em} ${-1 / em}) translate(${-left} 0)">${paths}</g>` };
}

export async function googlePrintLayout(lines: RichLine[], directory: string, load = loadFont) {
  const faces = new Map<string, Font>();
  const outlines = new Map<string, ReturnType<typeof outline>>();
  const local = lines.map(line => ({ ...line, segments: line.segments.filter(s => !isGoogleFont(s.fontFamily)) }));
  for (const line of lines) {
    for (const segment of line.segments) {
      if (!isGoogleFont(segment.fontFamily) || outlines.has(keyOf(segment))) continue;
      const family = googleFamily(segment.fontFamily);
      if (!family) throw new GooglePrintError('This Google font is no longer available.');
      const key = familyKey(family, variant(family, segment.bold, segment.italic));
      if (!faces.has(key) && faces.size >= 32) throw new GooglePrintError('Too many Google font styles.');
      try {
        const font = faces.get(key) ?? await load(key);
        faces.set(key, font);
        outlines.set(keyOf(segment), outline(font, segment.text));
      } catch (cause) {
        if (cause instanceof GooglePrintError) throw cause;
        throw new GooglePrintError(`Couldn’t render ${family} from Google Fonts. Check your connection or choose another font.`);
      }
    }
  }
  const installed = await measurePrintedText(local, directory);
  const measure = (s: RichSegment) => outlines.get(keyOf(s))?.width ?? installed(s);
  function renderLine(segments: RichSegment[], size: number, y: number) {
    if (!segments.some(s => isGoogleFont(s.fontFamily))) return;
    let x = -segments.reduce((sum, s) => sum + measure(s), 0) / 2;
    const runs = segments.map(s => {
      const svg = outlines.get(keyOf(s))?.svg ??
        `<text xml:space="preserve" font-size="1" font-family="${escapeXml(resolveFontCss(s.fontFamily))}" font-weight="${s.bold ? 700 : 400}" font-style="${s.italic ? 'italic' : 'normal'}">${escapeXml(s.text)}</text>`;
      const result = `<g transform="translate(${x} 0)">${svg}</g>`;
      x += measure(s);
      return result;
    });
    return `<g fill="#111827" transform="translate(0 ${y + size * 0.32}) scale(${size})">${runs.join('')}</g>`;
  }
  return { measure, renderLine };
}
