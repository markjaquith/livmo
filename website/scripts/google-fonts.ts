// Run with `bun scripts/google-fonts.ts` in website/. Only keep family and face IDs.
const response = await fetch('https://fonts.google.com/metadata/fonts');
if (!response.ok) throw Error(`Google Fonts metadata: ${response.status}`);
const { familyMetadataList } = await response.json() as {
  familyMetadataList: { family: string; fonts: Record<string, unknown> }[];
};
const catalog: Record<string, string> = {};
for (const { family, fonts } of familyMetadataList) {
  const variants = Object.keys(fonts).sort();
  if (!/^[A-Za-z0-9 ]{1,65}$/.test(family) || !variants.length || variants.some(v => !/^\d+i?$/.test(v)))
    throw Error(`Review family or variants: ${family}`);
  catalog[family] = variants.join(' ');
}
if (Object.keys(catalog).length < 1900) throw Error('Incomplete Google Fonts catalog');
await Bun.write(new URL('../src/google-fonts.json', import.meta.url), JSON.stringify(catalog, null, 2) + '\n');
