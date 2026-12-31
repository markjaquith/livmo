import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const url = new URL('/print', process.argv[2] ?? 'http://127.0.0.1:4321').href;
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  for (const [platform, modifier] of [['Win32', 'Control'], ['MacIntel', 'Meta']]) {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => {
      const request = route.request();
      if (request.method() !== 'GET' || /\/api(\/|$)/.test(new URL(request.url()).pathname)) {
        errors.push(`${request.method()} ${request.url()}`);
        return route.abort();
      }
      return route.continue();
    });
    await page.addInitScript(platform => {
      Object.defineProperty(navigator, 'platform', { value: platform });
      Object.defineProperty(navigator, 'usb', { value: undefined });
      window.jobs = 0;
      window.print = () => window.jobs++;
      document.addEventListener('livmo:printed', () => window.jobs++, true);
    }, platform);

    await page.goto(url);
    const editor = page.locator('.tiptapProse');
    const button = name => page.getByRole('button', { name, exact: true });
    for (const name of ['Orchard North', 'Orchard South']) {
      await page.getByPlaceholder('Untitled label').fill(name);
      await editor.fill(`Parcel for ${name}`);
      await button('Save Label').click();
      await page.locator('.savedRowMain').getByText(name, { exact: true }).waitFor();
      await button('New Label').click();
    }

    // Put the searchable print beyond the two recent entries shown in the sidebar.
    await page.evaluate(() => new Promise((resolve, reject) => {
      const request = indexedDB.open('livmo');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('history', 'readwrite');
        tx.onabort = () => reject(tx.error);
        tx.oncomplete = () => resolve();
        for (const name of ['Juniper archive', 'Recent one', 'Recent two']) {
          tx.objectStore('history').add({
            name, text: `Printed ${name}`, quantity: 1, slot: 'Left',
            printedAt: new Date().toISOString(), sourceKind: 'label'
          });
        }
        db.close();
      };
    }));
    await page.reload();
    await editor.fill('Unprinted draft');
    await button('Try a virtual printer').click();
    await page.waitForSelector('#printer canvas');
    await page.waitForSelector('.printButton:enabled');
    await editor.focus();

    const palette = page.getByRole('dialog', { name: 'Command palette' });
    const search = palette.getByRole('combobox', { name: 'Search commands and labels' });
    const option = name => palette.getByRole('option', { name });
    await page.keyboard.press(`${modifier}+k`);
    await search.waitFor();
    assert.ok(await search.evaluate(input => input === document.activeElement));
    const serverOnly = /\b(?:curl|api|dry run|server|copy (?:label |template )?(?:url|link))\b/i;
    assert.equal(await option(serverOnly).count(), 0);
    await search.fill('juniper');
    await option(/^History: Juniper archive,/).waitFor();
    assert.equal(await option(/Orchard|Recent one|Recent two/).count(), 0);

    // Observe cancellation after all key handlers, even if the palette stops propagation.
    await page.evaluate(() => {
      window.addEventListener('keydown', event => {
        if (event.key === 'p') window.printKey = event;
      }, true);
    });
    await page.keyboard.press('Control+p');
    assert.ok(await page.evaluate(() => window.printKey.defaultPrevented));
    assert.ok(await search.isVisible());
    await page.keyboard.press('Escape');
    await palette.waitFor({ state: 'hidden' });
    assert.equal(await editor.innerText(), 'Unprinted draft');

    await page.keyboard.press(`${modifier}+k`);
    await search.fill('orchard');
    const orchard = /^Labels: (Orchard (?:North|South)),/;
    const matches = option(orchard);
    await matches.nth(1).waitFor();
    const second = (await matches.nth(1).getAttribute('aria-label')).match(orchard)[1];
    assert.equal(await option(/Juniper/).count(), 0);
    await page.keyboard.press('ArrowDown');
    assert.equal(await matches.nth(1).getAttribute('aria-selected'), 'true');
    await Promise.all([
      page.waitForEvent('dialog').then(async dialog => {
        assert.equal(dialog.type(), 'confirm');
        assert.equal(dialog.message(), 'Discard unsaved edits and template values?');
        await dialog.accept();
      }),
      page.keyboard.press('Enter')
    ]);
    await palette.waitFor({ state: 'hidden' });
    await editor.getByText(`Parcel for ${second}`, { exact: true }).waitFor();
    assert.equal(page.url(), url);
    // A selected saved label can expose additional actions in the installed app.
    await page.keyboard.press(`${modifier}+k`);
    await search.waitFor();
    assert.equal(await option(serverOnly).count(), 0);
    assert.equal(await page.evaluate(() => window.jobs), 0);
    assert.deepEqual(errors, []);
    await page.close();
    console.log(platform, 'hosted command palette passed');
  }
} finally {
  await browser.close();
}
