import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const url = new URL('/print', process.argv[2] ?? 'http://127.0.0.1:4321').href;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  for (const [platform, modifier] of [['MacIntel', 'Meta'], ['Win32', 'Control'], ['Linux x86_64', 'Control']]) {
    const page = await browser.newPage();
    page.setDefaultTimeout(10000);
    await page.addInitScript(platform => {
      Object.defineProperty(navigator, 'platform', { value: platform });
      window.jobs = 0;
      document.addEventListener('livmo:printed', () => window.jobs++, true);
    }, platform);
    await page.goto(url);
    const editor = page.locator('.tiptapProse');
    await editor.fill('Shortcut test');
    await page.evaluate(() => {
      window.canceled = [];
      window.addEventListener('keydown', e => {
        if (e.key === 'p') window.canceled.push(e.defaultPrevented);
      });
    });
    await page.keyboard.press(`${modifier}+p`);
    await page.getByText('Connect the printer before printing.').waitFor();
    await page.click('.tryPrinter');
    await page.waitForSelector('#printer canvas');
    await page.evaluate(() => document.body.appendChild(document.createElement('dialog')).showModal());
    await page.keyboard.press(`${modifier}+p`);
    await page.evaluate(() => document.querySelector('dialog[open]').remove());
    assert.ok(await page.locator('.printButton').isEnabled());
    await editor.focus();
    await page.keyboard.down(modifier);
    await page.keyboard.down('p');
    await page.waitForFunction(() => window.jobs === 1);
    await page.waitForSelector('.printButton:enabled');
    // Holding P past completion must not enqueue another job.
    await page.keyboard.down('p');
    await page.keyboard.up('p');
    await page.keyboard.up(modifier);
    assert.deepEqual(await page.evaluate(() => window.canceled), [true, true, true, true]);
    assert.ok(await page.locator('.printButton').isEnabled());
    assert.equal(await page.evaluate(() => window.jobs), 1);
    await page.close();
    console.log(platform, 'print shortcut passed');
  }
} finally {
  await browser.close();
}
