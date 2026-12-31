import { richLinesFromInput, type LabelInput, type RichSegment } from '../../src/lib/label';
import { rasterize30252 } from '../../src/lib/webusb';
import { catalog, groups } from './google-fonts.json';

// Stable, CSS-safe TipTap mark, distinct even if the same family is installed.
export const families = Object.keys(catalog);
export const fontGroups: Record<string, string[]> = { All: families, ...groups };
const prefix = 'LivmoGoogle_';
export const isGoogleFont = (id: string) => id.startsWith(prefix);
export const alias = (family: string) => prefix + family.replaceAll(' ', '_');
const names = new Map(families.map(name => [alias(name), name]));
export const googleFamily = (id: string) => names.get(id);

function variant(family: string, bold: boolean, italic: boolean) {
  const variants = catalog[family as keyof typeof catalog].split(' ');
  const cost = (v: string) => (v.endsWith('i') === italic ? 0 : 1000)
    + Math.abs(parseInt(v) - (bold ? 700 : 400));
  return variants.reduce((best, v) => cost(v) < cost(best) ? v : best);
}

function cached<T>(load: (key: string) => Promise<T>) {
  const cache = new Map<string, Promise<T>>();
  return (key: string) => {
    const pending = cache.get(key) ?? load(key).catch(error => {
      cache.delete(key);
      throw error;
    });
    cache.set(key, pending);
    return pending;
  };
}

async function download(url: string, signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(15000);
  const response = await fetch(url, {
    credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout
  });
  if (!response.ok) throw Error(`HTTP ${response.status}`);
  return response;
}

// Parse the CDN's unicode shards without installing its stylesheet. Only family
// and variant go into the request. Match characters to ranges entirely locally.
async function readFaces(key: string, signal?: AbortSignal) {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(await (await download(`https://fonts.googleapis.com/css2?family=${key}`, signal)).text());
  const faces = [];
  for (const rule of sheet.cssRules) {
    if (!(rule instanceof CSSFontFaceRule)) continue;
    const url = /url\(["']?(https:\/\/fonts\.gstatic\.com\/[^"')\s]+)/.exec(rule.style.getPropertyValue('src'))?.[1];
    if (!url) throw Error('Unexpected font source');
    const unicodeRange = rule.style.getPropertyValue('unicode-range') || 'U+0-10FFFF';
    const ranges = unicodeRange.split(',').map(range => {
      const [start, end = start] = range.trim().slice(2).split('-');
      return [parseInt(start.replaceAll('?', '0'), 16), parseInt(end.replaceAll('?', 'F'), 16)];
    });
    faces.push({ url, unicodeRange, ranges });
  }
  if (!faces.length) throw Error('Missing face');
  return faces;
}
const stylesheet = cached(readFaces);

function familyKey(family: string, v: string) {
  return `${family.replaceAll(' ', '+')}:ital,wght@${v.endsWith('i') ? 1 : 0},${parseInt(v)}`;
}

export const standardSample = 'The quick brown fox jumps over the lazy dog. 0123456789';

// Browse faces are temporary and separate from the fonts used to measure and print labels.
export async function browseFace(family: string, bold: boolean, italic: boolean, signal: AbortSignal) {
  const v = variant(family, bold, italic);
  // Only catalog data and the fixed sample can enter the text parameter.
  const chars = [...new Set(family + standardSample + standardSample.toUpperCase())].sort().join('');
  const key = `${familyKey(family, v)}&text=${encodeURIComponent(chars)}`;
  const faces = await readFaces(key, signal);
  const id = `Browse_${alias(family)}_${v}`;
  return Promise.all(faces.filter(face => face.ranges.some(([lo, hi]) =>
    [...chars].some(c => c.codePointAt(0)! >= lo && c.codePointAt(0)! <= hi)
  )).map(async ({ url, unicodeRange }) => {
    const bytes = await (await download(url, signal)).arrayBuffer();
    return new FontFace(id, bytes, {
      weight: String(parseInt(v)), style: v.endsWith('i') ? 'italic' : 'normal', unicodeRange
    }).load();
  }));
}

const fontData = cached(async url => {
  const bytes = await (await download(url)).arrayBuffer();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([bytes], { type: 'application/octet-stream' }));
  });
});

// Install exactly the same faces for canvas measurement and standalone SVG.
const install = cached(async key => {
  const [id, url, weight, style, unicodeRange]: string[] = JSON.parse(key);
  const src = `url(${await fontData(url)})`;
  const face = new FontFace(id, src, { weight, style, unicodeRange });
  document.fonts.add(await face.load());
  return `@font-face{font-family:${id};font-weight:${weight};font-style:${style};unicode-range:${unicodeRange};src:${src}}`;
});

type Run = Pick<RichSegment, 'fontFamily' | 'text' | 'bold' | 'italic'>;
export async function prepareFonts(runs: Run[]) {
  const requests = new Map<string, { family: string; variant: string; points: Set<number> }>();
  for (const run of runs) {
    const family = googleFamily(run.fontFamily);
    if (!family) {
      if (isGoogleFont(run.fontFamily)) throw Error('This Google font is no longer available.');
      continue;
    }
    const v = variant(family, run.bold, run.italic);
    const key = familyKey(family, v);
    const request = requests.get(key) ?? { family, variant: v, points: new Set<number>() };
    for (const char of run.text) request.points.add(char.codePointAt(0)!);
    requests.set(key, request);
  }
  const required = new Map<string, string>();
  // Bound work even for pasted documents or large CJK character sets.
  const limit = 32;
  if (requests.size > limit) throw Error('Too many Google font styles. Simplify the label.');
  for (const [key, { family, variant: v, points }] of requests) {
    const faces = await stylesheet(key).catch(() => unavailable(family));
    const chars = [...points];
    const before = required.size;
    for (const { url, unicodeRange, ranges } of faces) {
      if (!chars.some(p => ranges.some(([lo, hi]) => p >= lo && p <= hi))) continue;
      required.set(JSON.stringify([alias(family), url, String(parseInt(v)), v.endsWith('i') ? 'italic' : 'normal', unicodeRange]), family);
    }
    if (required.size === before) throw Error(`${family} has no Google Fonts subset for this text. Choose another font.`);
    if (required.size > limit) throw Error('Too many Google font subsets. Simplify the label.');
  }
  const rules = await Promise.all([...required].map(([key, family]) => install(key).catch(() => unavailable(family))));
  return rules.join('\n');
}

function unavailable(family: string): never {
  throw Error(`Couldn’t load ${family} from Google Fonts. Check your connection or choose another font.`);
}

export async function rasterizeHosted(input: LabelInput) {
  const css = await prepareFonts(richLinesFromInput(input).flatMap(line => line.segments));
  return rasterize30252(input, css);
}
