// Run with `bun scripts/google-fonts.ts` in website/.
const response = await fetch('https://fonts.google.com/metadata/fonts');
if (!response.ok) throw Error(`Google Fonts metadata: ${response.status}`);
const { familyMetadataList } = await response.json() as {
  familyMetadataList: {
    family: string; fonts: Record<string, unknown>; category: string; popularity: number; trending: number;
  }[];
};
const catalog: Record<string, string> = {};
const categories = new Map<string, string[]>();
for (const { family, fonts, category, popularity, trending } of familyMetadataList) {
  if (!category || !Number.isFinite(popularity) || !Number.isFinite(trending))
    throw Error(`Missing filter metadata: ${family}`);
  if (!categories.has(category)) categories.set(category, []);
  categories.get(category)!.push(family);
  const variants = Object.keys(fonts).sort();
  if (!/^[A-Za-z0-9 ]{1,65}$/.test(family) || !variants.length || variants.some(v => !/^\d+i?$/.test(v)))
    throw Error(`Review family or variants: ${family}`);
  catalog[family] = variants.join(' ');
}
if (Object.keys(catalog).length < 1900) throw Error('Incomplete Google Fonts catalog');
function top(rank: 'popularity' | 'trending') {
  return familyMetadataList.toSorted((a, b) => a[rank] - b[rank]).slice(0, 100).map(item => item.family);
}
const groups = { Popular: top('popularity'), Trending: top('trending'), ...Object.fromEntries(categories) };
await Bun.write(new URL('../../src/lib/google-fonts.json', import.meta.url), JSON.stringify({ catalog, groups }, null, 2) + '\n');
