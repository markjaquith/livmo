import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { catalog, groups } from '../../src/lib/google-fonts.json';

const url = new URL('/print', process.argv[2] ?? 'http://127.0.0.1:4321').href;
const live = process.env.LIVE_FONTS === '1';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  page.setDefaultTimeout(10000);
  const errors = [], requests = [];
  page.on('pageerror', e => errors.push(e.message));
  let offline = false;
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, route => {
    const request = route.request();
    requests.push(request.url());
    if (request.headers().referer || request.method() !== 'GET') errors.push('Unexpected font request');
    if (offline && (live || request.url().includes('gstatic'))) return route.abort();
    if (live) return route.continue();
    if (request.url().includes('googleapis')) return route.fulfill({
      contentType: 'text/css',
      body: ['U+0400-04FF', 'U+0000-00FF'].map((range, i) =>
        `@font-face{font-family:Lobster;src:url(https://fonts.gstatic.com/s/${i}.woff2);unicode-range:${range}}`).join('')
    });
    return route.fulfill({ path: 'node_modules/@fontsource-variable/archivo/files/archivo-latin-standard-normal.woff2' });
  });
  await page.addInitScript(() => {
    navigator.permissions.query = async () => ({ state: 'granted' });
    window.queryLocalFonts = async () => [{ family: 'Lobster' }, { family: 'PrivateFont' }];
    window.writes = [];
    const usb = new EventTarget();
    usb.requestDevice = async () => ({
      productId: 34, vendorId: 0x0922,
      configuration: { interfaces: [{ interfaceNumber: 0, alternate: {
        interfaceClass: 7, endpoints: ['out','in'].map(direction => ({ type: 'bulk', direction, endpointNumber: 1 }))
      } }] },
      async open() { this.opened = true; }, async close() { this.opened = false; },
      async claimInterface() {}, async releaseInterface() {},
      async transferIn() { return { status: 'ok', data: new DataView(Uint8Array.of(3).buffer) }; },
      async transferOut(_, bytes) {
        window.writes.push([...bytes]);
        return { status: 'ok', bytesWritten: bytes.length };
      }
    });
    Object.defineProperty(navigator, 'usb', { value: usb });
    const createURL = URL.createObjectURL;
    URL.createObjectURL = blob => {
      if (blob.type === 'image/svg+xml') window.printSvg = blob.text();
      return createURL(blob);
    };
    const put = CanvasRenderingContext2D.prototype.putImageData;
    CanvasRenderingContext2D.prototype.putImageData = function(data, ...args) {
      if (data.width === 329 && data.height === 1050) window.printPixels = data.data;
      return put.call(this, data, ...args);
    };
    document.addEventListener('livmo:printed', () => window.printed = true, true);
  });
  const button = name => page.getByRole('button', { name, exact: true });
  const edit = page.locator('.tiptapProse');
  const search = page.getByLabel('Search Google Fonts');
  const select = page.getByLabel('Google font family', { exact: true });
  const apply = button('Apply');
  const print = page.locator('.printButton');
  await page.goto(url);
  await edit.fill('Private WWW label');
  assert.deepEqual(requests, []);
  await edit.selectText();
  await button('Bold').waitFor();
  await page.keyboard.press('Escape');
  await button('Bold').waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => window.getSelection().toString()), 'Private WWW label');
  await page.keyboard.press('Shift+ArrowLeft');
  await button('Bold').waitFor();
  await button('Bold').focus();
  await page.keyboard.press('Escape');
  await button('Bold').waitFor({ state: 'hidden' });
  await page.waitForFunction(() => document.activeElement.matches('.tiptapProse'));
  const dialog = page.getByRole('dialog', { name: 'Google Fonts' });
  await edit.selectText();
  await page.locator('.selectionMenu').getByRole('button', { name: 'Google Fonts…' }).click();
  assert.ok(await search.evaluate(input => document.activeElement === input));
  const close = button('Close Google Fonts');
  assert.ok(await close.evaluate(button => {
    const box = button.getBoundingClientRect();
    const icon = button.querySelector('path').getBoundingClientRect();
    return Math.abs(icon.x + icon.width / 2 - box.x - box.width / 2) < .5 &&
      Math.abs(icon.y + icon.height / 2 - box.y - box.height / 2) < .5;
  }));
  await close.click();
  await dialog.waitFor({ state: 'hidden' });
  await edit.selectText();
  await button('Google Fonts…').click();
  await page.keyboard.type('Roboto');
  assert.equal(await search.inputValue(), 'Roboto');
  await page.mouse.click(8, 8);
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await edit.innerText(), 'Private WWW label');
  await edit.selectText();
  await button('Google Fonts…').click();
  const rows = select.getByRole('option');
  const selected = () => select.locator('[aria-selected=true]').getAttribute('aria-label');
  await rows.first().locator('.sentence').waitFor();
  assert.ok(await rows.count() < 10);
  assert.ok(requests.length < 40);
  await select.evaluate(el => { el.scrollTop = el.scrollHeight; });
  await select.getByRole('option', { name: Object.keys(catalog).at(-1), exact: true }).waitFor();
  assert.ok(await rows.count() < 10);
  const layout = () => Promise.all([dialog, search, select, apply].map(item => item.boundingBox()));
  const initialLayout = await layout();
  assert.ok(initialLayout[0].width >= 1000);
  const group = page.getByLabel('Filter Google Fonts');
  const all = Object.keys(catalog);
  const categories = [];
  for (const name of ['Popular', 'Trending', 'Sans Serif', 'Serif', 'Display', 'Handwriting', 'Monospace']) {
    await group.selectOption(name);
    const names = groups[name];
    await select.getByRole('option', { name: names[0], exact: true }).waitFor();
    assert.equal(await rows.first().getAttribute('aria-setsize'), String(names.length));
    if (name === 'Popular' || name === 'Trending') {
      assert.equal(new Set(names).size, 100);
      assert.ok(names.every(family => all.includes(family)));
    } else {
      assert.ok(names.length);
      categories.push(...names);
    }
  }
  assert.deepEqual(categories.sort(), [...all].sort());
  await search.fill('Lobster');
  assert.equal(await rows.count(), 0);
  await group.selectOption('Display');
  assert.equal(await selected(), 'Lobster');
  const dark = await page.evaluate(() => document.documentElement.dataset.theme === 'dark');
  assert.match(await select.locator('[aria-selected=true]').evaluate(el => getComputedStyle(el).boxShadow),
    dark ? /rgb\(112, 219, 224\)/ : /rgb\(0, 101, 115\)/);
  await search.clear();
  await group.selectOption('All');
  assert.deepEqual(await layout(), initialLayout);
  const labelRequests = () => requests.filter(r => r.includes('googleapis.com') && !r.includes('text='));
  assert.deepEqual(labelRequests(), []);
  await search.fill('no such family');
  assert.ok(await apply.isDisabled());
  await search.fill('lObSTer');
  assert.deepEqual(await layout(), initialLayout);
  assert.equal(await selected(), 'Lobster');
  const toggle = button('Favorite');
  const star = toggle.locator('svg');
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  assert.equal(await star.getAttribute('fill'), 'none');
  await toggle.click();
  assert.ok(await dialog.isVisible());
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  assert.ok(await star.evaluate(el => getComputedStyle(el).fill === getComputedStyle(el).color));
  const samples = dialog.locator('.sample');
  await samples.first().waitFor();
  assert.deepEqual(await layout(), initialLayout);
  const standard = 'The quick brown fox jumps over the lazy dog. 0123456789';
  assert.deepEqual(await samples.allTextContents(), ['Private WWW label']);
  const lobster = select.getByRole('option', { name: 'Lobster', exact: true });
  const sentence = lobster.locator('.sentence');
  await sentence.waitFor();
  assert.equal(await sentence.textContent(), standard);
  assert.ok(await lobster.evaluate(el => {
    const font = getComputedStyle(el.querySelector('.name')).fontFamily;
    return font.startsWith('Browse_') && font === getComputedStyle(el.querySelector('.sentence')).fontFamily;
  }));
  const beforeUppercase = requests.length;
  await button('Uppercase sample').click();
  assert.equal(await sentence.textContent(), standard.toUpperCase());
  assert.equal(await lobster.locator('.name').textContent(), 'Lobster');
  assert.equal(requests.length, beforeUppercase);
  assert.ok(await samples.evaluateAll(nodes => nodes.every(el => getComputedStyle(el).fontFamily === 'LivmoGoogle_Lobster')));
  assert.ok(await samples.evaluateAll(nodes => nodes.every(el => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return parseFloat(getComputedStyle(el).fontSize) >= 30 && range.getClientRects().length === 1;
  })));
  const preview = dialog.locator('.previews');
  assert.ok(await preview.evaluate(el => el.scrollHeight === el.clientHeight));
  assert.equal(labelRequests().length, 1);
  for (const url of requests) {
    const params = new URL(url).searchParams;
    if (!params.has('text')) continue;
    const name = params.get('family').split(':')[0];
    assert.ok(Object.hasOwn(catalog, name));
    assert.equal(params.get('text'), [...new Set(name + standard + standard.toUpperCase())].sort().join(''));
  }
  await apply.click();
  await edit.locator('[style*="LivmoGoogle_Lobster"]').waitFor();
  await edit.selectText();
  const picker = page.getByLabel('Font family', { exact: true });
  const googleOption = picker.locator('optgroup[label="Google Fonts"] option[value="LivmoGoogle_Lobster"]');
  await picker.waitFor();
  assert.equal(await picker.locator('optgroup[label="Basic"] option').count(), 3);
  assert.equal(await googleOption.count(), 1);
  assert.equal(await picker.locator('option[value="LivmoGoogle_Lobster"]').count(), 1);
  assert.equal(await picker.inputValue(), 'LivmoGoogle_Lobster');
  assert.equal(await picker.locator('option:checked').innerText(), 'Lobster');
  assert.equal(await picker.locator('option[value="Lobster"]').count(), 1);
  await page.getByPlaceholder('Untitled label').fill('Font example');
  await button('Save Label').click();
  await page.getByText('Font example', { exact: true }).first().waitFor();
  await page.reload();
  await edit.locator('[style*="LivmoGoogle_Lobster"]').waitFor();
  await edit.selectText();
  await googleOption.waitFor({ state: 'attached' });
  await picker.selectOption('Helvetica');
  await edit.selectText();
  await picker.selectOption('LivmoGoogle_Lobster');
  await edit.selectText();
  await button('Google Fonts…').click();
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true');
  await toggle.click();
  assert.ok(await dialog.isVisible());
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false');
  assert.equal(await star.getAttribute('fill'), 'none');
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  // Removing a favorite still leaves the current font visible until it changes.
  await edit.selectText();
  assert.equal(await googleOption.innerText(), 'Lobster');
  await edit.locator('[style*="LivmoGoogle_Lobster"]').waitFor();
  await button('Connect Printer').click();
  await print.click();
  await page.locator('.recentPrint').first().waitFor();
  const bytes = await page.evaluate(() => window.writes.find(write => write.length > 5000));
  assert.ok(bytes);
  const fit = await page.evaluate(async () => {
    const svg = new DOMParser().parseFromString(await window.printSvg, 'image/svg+xml');
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = '400 100px LivmoGoogle_Lobster';
    const expected = (252 - 2 * 14.4) / (ctx.measureText('Private WWW label').width / 100 * 1.08);
    return {
      expected, actual: Number(svg.querySelector('text').getAttribute('font-size')),
      editor: parseFloat(getComputedStyle(document.querySelector('.tiptapProse p')).fontSize) * 78.96 /
        document.querySelector('.labelPreview').getBoundingClientRect().height
    };
  });
  assert.ok(Math.abs(fit.actual - fit.expected) < .01 && Math.abs(fit.editor - fit.expected) < .01, JSON.stringify(fit));

  // Compare the actual thresholded raster with the identical SVG rendered
  // without its font. Renaming the embedded family rules out a document face.
  async function checkPixels() {
    const pixels = await page.evaluate(async () => {
      const svg = (await window.printSvg).replaceAll('LivmoGoogle_Lobster', 'IsolatedTestFace');
      async function difference(source) {
        const image = new Image();
        image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(source);
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = 329; canvas.height = 1050;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(image, 0, 0, 329, 1050);
        const data = ctx.getImageData(0, 0, 329, 1050).data;
        let diff = 0;
        for (let i = 1; i < data.length; i += 4)
          if ((data[i] < 128) !== (window.printPixels[i] < 128)) diff++;
        return diff;
      }
      return [await difference(svg), await difference(svg.replace(/<style>.*?<\/style>/s, ''))];
    });
    assert.equal(pixels[0], 0);
    assert.ok(pixels[1] > 1000);
    console.log(`Embedded ${live ? 'CDN Lobster' : 'mock Archivo'} vs fallback: ${pixels[1]} different dots`);
  }
  await checkPixels();
  await button('Try a virtual printer').click();
  await page.waitForSelector('#printer canvas');
  await page.evaluate(() => { window.printSvg = window.printPixels = null; });
  await print.click();
  await page.waitForFunction(() => window.printed, null, { timeout: 30000 });
  await checkPixels();
  assert.equal(labelRequests().length, 2);
  offline = true;
  await page.reload();
  await page.getByText(/Couldn’t load Lobster/).first().waitFor();
  await button('Connect Printer').click();
  await print.click();
  await page.locator('.toast').filter({ hasText: /Couldn’t load Lobster/ }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.writes), [[27,65]]);
  const count = requests.length;
  await page.locator('.recentPrint').first().click();
  await button('Reprint 1 label').click();
  await page.getByText('1 label submitted.', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.writes.find(write => write.length > 5000)), bytes);
  assert.equal(requests.length, count);
  await page.keyboard.press('Escape');
  offline = false;
  await button('Retry').click();
  await button('Retry').waitFor({ state: 'detached' });
  await edit.click();
  await edit.press('ControlOrMeta+a');
  await picker.selectOption('Helvetica');
  await googleOption.waitFor({ state: 'detached' });
  await edit.fill('Hello {{name}}');
  await page.setViewportSize({ width: 360, height: 760 });
  await page.getByLabel('Value for name').fill('The New Yorker');
  await page.locator('.templateValuePreview').click();
  await button('Google Fonts…').waitFor();
  const toolbar = await page.locator('.selectionMenu').boundingBox();
  assert.ok(toolbar.x >= 0 && toolbar.x + toolbar.width <= 360);
  await button('Google Fonts…').click();
  const mobileLayout = await layout();
  await search.fill('Lobster');
  await samples.first().waitFor();
  assert.equal(await samples.first().innerText(), 'The New Yorker');
  assert.deepEqual(await layout(), mobileLayout);
  await apply.click();
  await page.getByPlaceholder('Untitled label').fill('Font template');
  await button('Save Template').click();
  await page.getByText('Saved template "Font template".', { exact: true }).waitFor();
  await page.reload();
  await page.getByLabel('Value for name').fill('Sam');
  await page.waitForFunction(() => [...document.fonts].some(f => f.family === 'LivmoGoogle_Lobster' && f.status === 'loaded'));
  assert.match(await page.locator('.templateValuePreview').evaluate(el => getComputedStyle(el).fontFamily), /LivmoGoogle_Lobster/);
  assert.equal(await edit.locator('[style*="LivmoGoogle_Lobster"]').first().evaluate(el => el.textContent.includes('Hello')), false);
  await page.setViewportSize({ width: 1400, height: 900 });
  await edit.fill('One Two');
  await edit.press('Home');
  await page.keyboard.down('Shift');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  await page.keyboard.up('Shift');
  for (const name of ['Bold', 'Italic']) {
    await button(name).waitFor();
    if (!await button(name).evaluate(el => el.classList.contains('active'))) await button(name).click();
  }
  await button('Google Fonts…').click();
  await search.fill('Roboto');
  const roboto = select.getByRole('option', { name: 'Roboto', exact: true });
  await roboto.click();
  await samples.first().waitFor();
  assert.equal(await samples.first().textContent(), 'One');
  for (const [toggle, variant] of [['', '0,400'], ['Bold', '0,700'], ['Italic', '1,700'], ['Bold', '1,400']]) {
    if (toggle) await button(`${toggle} sample`).click();
    await roboto.locator('.sentence').waitFor();
    assert.ok(requests.some(url => url.includes(`Roboto:ital,wght@${variant}&text=`)));
  }
  await apply.click();
  assert.equal(await edit.locator('[style*="LivmoGoogle_Roboto"]').innerText(), 'One');
  assert.ok(requests.some(url => url.endsWith('Roboto:ital,wght@1,700')), JSON.stringify([requests, await edit.innerHTML()]));
  await button('Connect Printer').click();
  await print.click();
  await page.waitForFunction(() => window.printSvg);
  assert.match(await page.evaluate(() => window.printSvg), /font-family="LivmoGoogle_Roboto" font-weight="700" font-style="italic">One/);
  await edit.selectText();
  await button('Google Fonts…').click();
  await search.fill('Lobster');
  await select.focus();
  await page.keyboard.press('ArrowDown');
  assert.equal(await selected(), 'Lobster Two');
  await dialog.locator('.specimens[style*="LivmoGoogle_Lobster_Two"]').waitFor();
  await page.keyboard.press('ArrowDown');
  assert.equal(await selected(), 'Lobster Two');
  await page.keyboard.press('ArrowUp');
  assert.equal(await selected(), 'Lobster');
  await samples.first().waitFor();
  assert.equal(await samples.first().evaluate(el => getComputedStyle(el).fontFamily), 'LivmoGoogle_Lobster');
  assert.ok(await select.evaluate(el => el === document.activeElement));
  await close.click();
  const sizePicker = page.locator('.previewMeta');
  for (const [sku, feed, stride] of [['30321',1046,49], ['30330',600,25], ['30336',638,34], ['30323',1191,76], ['30256',1200,84]]) {
    await sizePicker.click();
    await page.getByRole('menuitemradio', { name: new RegExp(sku) }).click();
    await page.evaluate(() => { window.writes = []; });
    await print.click();
    await page.waitForFunction(() => window.writes.some(bytes => bytes[0] === 27 && bytes[1] === 69));
    const header = await page.evaluate(() => window.writes.find(bytes => bytes[0] === 27 && bytes[1] === 76).slice(0, 10));
    assert.deepEqual(header, [27,76,feed >> 8,feed & 255,27,66,0,27,68,stride]);
  }
  await page.reload();
  await page.getByRole('button', {name:/Label size.*30256/}).waitFor();
  await button('Try a virtual printer').click();
  await page.getByRole('button', {name:/Label size.*30252/}).waitFor();
  await page.locator('.previewMeta:enabled').waitFor();
  assert.deepEqual(errors, []);
  console.log('Hosted Google Fonts passed');
} finally {
  await browser.close();
}
