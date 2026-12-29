import { readFileSync, writeFileSync } from 'node:fs';

const roll = readFileSync('website/public/roll.svg', 'utf8').trim();

// The nested SVG centers its original viewBox. A 70-unit white canvas keeps
// the 48 × 40 roll's artwork inside the maskable icon's 40%-radius safe zone.
function square(padding: number) {
  const side = 48 + 2 * padding;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}">
${padding ? '  <rect width="100%" height="100%" fill="white"/>\n' : ''}  <g transform="translate(${padding} ${padding + 4})">
    ${roll.replace('<svg ', '<svg width="48" height="40" ')}
  </g>
</svg>\n`;
}

function png(svg: string, size: number) {
  const result = Bun.spawnSync(['rsvg-convert', '-w', String(size), '-h', String(size)], {
    stdin: Buffer.from(svg)
  });
  if (!result.success) throw new Error(result.stderr.toString());
  return result.stdout;
}

function emit(name: string, data: string | Buffer) {
  const path = `static/${name}`;
  if (Bun.argv.includes('--check')) {
    if (!readFileSync(path).equals(Buffer.from(data))) throw new Error(`Regenerate ${path} with bun run icons`);
  } else {
    writeFileSync(path, data);
  }
}

const home = square(11);
emit('apple-touch-icon.svg', home);
for (const size of [120, 180]) {
  const name = size === 120 ? 'apple-touch-icon-120x120' : 'apple-touch-icon';
  const image = png(home, size);
  emit(`${name}.png`, image);
  emit(`${name}-precomposed.png`, image);
}
for (const size of [192, 512]) emit(`icon-${size}.png`, png(home, size));

const favicon = square(0);
emit('favicon.svg', favicon);

// ICO: six-byte header, one 16-byte directory entry per PNG, then the PNGs.
const sizes = [16, 32, 48];
const directory = Buffer.alloc(6 + sizes.length * 16);
directory.writeUInt16LE(1, 2);
directory.writeUInt16LE(sizes.length, 4);
let offset = directory.length;
const images = sizes.map((size, index) => {
  const image = png(favicon, size);
  const entry = 6 + index * 16;
  directory[entry] = directory[entry + 1] = size;
  directory.writeUInt16LE(1, entry + 4);
  directory.writeUInt16LE(32, entry + 6);
  directory.writeUInt32LE(image.length, entry + 8);
  directory.writeUInt32LE(offset, entry + 12);
  offset += image.length;
  return image;
});
emit('favicon.ico', Buffer.concat([directory, ...images]));
