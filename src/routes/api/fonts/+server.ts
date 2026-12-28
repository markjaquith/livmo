import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { json } from '@sveltejs/kit';

const execFileAsync = promisify(execFile);
let cachedFonts: string[] | null = null;
let pendingFonts: Promise<string[]> | null = null;

const excludedFamilies = new Set(['Apple Braille', 'Apple Color Emoji', 'GB18030 Bitmap', 'STIX Two Math']);

type FontTypeface = {
  enabled?: string;
  family?: string;
};

type FontEntry = {
  enabled?: string;
  typefaces?: FontTypeface[];
};

function parseFontFamilies(stdout: string) {
  const parsed = JSON.parse(stdout) as { SPFontsDataType?: FontEntry[] };
  const families = new Set<string>();

  for (const entry of parsed.SPFontsDataType ?? []) {
    if (entry.enabled && entry.enabled !== 'yes') continue;
    for (const typeface of entry.typefaces ?? []) {
      if (typeface.enabled && typeface.enabled !== 'yes') continue;
      const family = String(typeface.family ?? '').trim();
      if (family && !family.startsWith('.') && !excludedFamilies.has(family)) families.add(family);
    }
  }

  return [...families].sort((a, b) => a.localeCompare(b));
}

export async function GET() {
  if (cachedFonts) return json({ fonts: cachedFonts });

  try {
    pendingFonts ??= execFileAsync('system_profiler', ['SPFontsDataType', '-json'], { maxBuffer: 1024 * 1024 * 32 })
      .then(({ stdout }) => (cachedFonts = parseFontFamilies(stdout)))
      .finally(() => { pendingFonts = null; });
    return json({ fonts: await pendingFonts });
  } catch (error) {
    return json({ fonts: [], error: error instanceof Error ? error.message : 'Could not load system fonts.' });
  }
}
