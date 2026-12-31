import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const url = new URL('/print', process.argv[2] ?? 'http://127.0.0.1:4321').href;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  for (const mode of ['unsupported', 'denied', 'rejected', 'prompt']) {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(mode => {
      window.fontQueries = 0;
      navigator.permissions.query = async ({ name }) => {
        if (name !== 'local-fonts') throw Error(name);
        return { state: sessionStorage.granted ? 'granted' : mode === 'rejected' ? 'prompt' : mode };
      };
      window.queryLocalFonts = mode === 'unsupported' ? undefined : async () => {
        window.fontQueries++;
        // Chrome can resolve with an empty list when site access is blocked.
        if (mode === 'denied') return [];
        if (mode === 'rejected') throw new DOMException('Denied', 'NotAllowedError');
        sessionStorage.granted = 'yes';
        return ['  Rockwell  ', 'Rockwell', 'rockwell', 'Times', 'Helvetica', 'Courier',
          'Arial   Black', '.hidden', '', 'bad;style', '123 Test', '明朝'].map(family => ({ family }));
      };
      const createURL = URL.createObjectURL;
      URL.createObjectURL = blob => {
        if (blob.type === 'image/svg+xml') window.printSvg = blob.text();
        return createURL(blob);
      };
    }, mode);
    const edit = page.locator('.tiptapProse');
    const useFonts = page.getByRole('button', { name: 'Use local fonts…' });
    const picker = page.locator('select[aria-label="Font family"]');
    const options = picker.locator('option');
    const curated = ['Helvetica', 'Times', 'Courier'];
    await page.goto(url);
    await edit.fill('Wide WWW');
    assert.equal(await page.evaluate(() => window.fontQueries), 0);
    assert.deepEqual(await options.allTextContents(), curated);
    if (mode === 'unsupported') {
      assert.equal(await useFonts.count(), 0);
    } else {
      await useFonts.click();
      assert.equal(await page.evaluate(() => window.fontQueries), 1);
      if (mode === 'denied' || mode === 'rejected') {
        await page.getByText(mode === 'denied' ? /No additional fonts found/ : /Local fonts unavailable/).waitFor();
        assert.deepEqual(await options.allTextContents(), curated);
        assert.ok(await useFonts.isEnabled());
      } else {
        await useFonts.waitFor({ state: 'detached' });
        const families = [...curated, ...['Rockwell', 'Arial Black', '123 Test', '明朝'].sort((a,b) => a.localeCompare(b))];
        assert.deepEqual(await options.allTextContents(), families);
        await edit.selectText();
        await picker.waitFor();
        await picker.selectOption({ label: '123 Test' });
        assert.match(await edit.innerHTML(), /123 Test/);
        await edit.selectText();
        await picker.selectOption({ label: 'Arial Black' });
        await page.getByPlaceholder('Untitled label').fill('Font example');
        await page.getByRole('button', { name: 'Save Label', exact: true }).click();
        await page.getByText('Font example', { exact: true }).first().waitFor();
        await page.reload();
        await edit.waitFor();
        await options.nth(6).waitFor({ state: 'attached' });
        assert.equal(await page.evaluate(() => window.fontQueries), 1);
        assert.deepEqual(await options.allTextContents(), families);
        assert.match(await edit.locator('span').first().evaluate(el => getComputedStyle(el).fontFamily), /Arial Black/);
        await edit.selectText();
        await picker.waitFor();
        assert.equal(await picker.inputValue(), 'Arial Black');
        await page.getByRole('button', { name: 'Try a virtual printer' }).click();
        await page.waitForSelector('#printer canvas');
        await page.evaluate(() => document.addEventListener('livmo:printed', () => window.printed = true, true));
        await page.locator('.printButton').click();
        await page.waitForFunction(() => window.printed, null, { timeout: 30000 });
        assert.match(await page.evaluate(() => window.printSvg), /font-family="Arial Black"/);
      }
    }
    assert.deepEqual(errors, []);
    await page.close();
  }
  console.log('Hosted local fonts passed');
} finally {
  await browser.close();
}
