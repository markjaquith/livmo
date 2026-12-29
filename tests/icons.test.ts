import { expect, test } from 'bun:test';
import UPNG from '@pdf-lib/upng';

test('home screen PNGs are opaque and match their declared sizes', async () => {
  const manifest = await Bun.file('static/site.webmanifest').json();
  const apple = (await Bun.file('src/app.html').text()).match(/<link rel="apple-touch-icon"[^>]+>/)?.[0];
  expect(apple).toContain('href="/apple-touch-icon.png"');
  expect(apple).toContain('sizes="180x180"');
  expect(manifest.icons.map((icon: { sizes: string }) => icon.sizes)).toEqual(['192x192', '512x512']);

  for (const { src, sizes } of [...manifest.icons, { src: '/apple-touch-icon.png', sizes: '180x180' }]) {
    const image = UPNG.decode(await Bun.file(`static${src}`).arrayBuffer());
    expect(`${image.width}x${image.height}`).toBe(sizes);
    const pixels = new Uint8Array(UPNG.toRGBA8(image)[0]);
    expect(pixels.every((value, i) => i % 4 !== 3 || value === 255)).toBe(true);
    expect(new Set(new Uint32Array(pixels.buffer)).size).toBeGreaterThan(1);
  }
});
