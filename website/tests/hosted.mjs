import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const url = process.argv[2] ?? 'http://127.0.0.1:4321';
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  async function checkPrintWidth() {
    const print = page.locator('.printButton');
    const idle = await print.boundingBox();
    assert.equal(idle.width, 180);
    assert.equal((await print.locator('svg').boundingBox()).width, 30);
    // A mocked USB job can finish before the next Playwright round trip.
    await print.evaluate(button => {
      window.printBounds = null;
      const observer = new MutationObserver(() => {
        if (button.textContent.trim() !== 'Printing') return;
        window.printBounds = button.getBoundingClientRect().toJSON();
        observer.disconnect();
      });
      observer.observe(button, { subtree: true, characterData: true, childList: true });
    });
    await print.click();
    const printing = await page.evaluate(() => window.printBounds);
    assert.equal(printing.width, idle.width);
    assert.equal(printing.x, idle.x);
  }
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (request.url().includes('/api/') || request.method() !== 'GET') errors.push(request.url());
  });
  await page.addInitScript(() => {
    const usb = new EventTarget();
    window.writes = [];
    window.picks = 0;
    window.product = 34;
    usb.requestDevice = async () => {
      window.picks++;
      return window.device = {
        productId: window.product, vendorId: 0x0922,
        configuration: { interfaces: [{ interfaceNumber: 0, alternate: {
          interfaceClass: 7, endpoints: ['out','in'].map(direction => ({ type: 'bulk', direction, endpointNumber: 1 }))
        } }] },
        async open() { this.opened = true; },
        async close() { this.opened = false; },
        async claimInterface() {}, async releaseInterface() {},
        async transferIn() { return { status: 'ok', data: new DataView(Uint8Array.of(3).buffer) }; },
        async transferOut(_, bytes) {
          window.writes.push([...bytes]);
          return { status: 'ok', bytesWritten: bytes.length };
        }
      };
    };
    Object.defineProperty(navigator, 'usb', { value: usb });
  });
  const button = name => page.getByRole('button', { name, exact: true });
  const edit = page.locator('.tiptapProse');
  await page.goto(url);
  await page.locator('#printer canvas').first().waitFor();
  assert.equal(await page.evaluate(() => window.picks), 0);
  await page.locator('nav a[href="/print"]').click();
  await edit.waitFor();
  assert.equal(await page.evaluate(() => window.picks), 0);
  assert.equal(await page.locator('.shell').evaluate(el => getComputedStyle(el).display), 'grid');
  await page.getByPlaceholder('Untitled label').fill('USB test');
  await edit.fill('Hello from Chrome');
  await button('Save Label').click();
  await page.getByText('USB test', { exact: true }).first().waitFor();
  await page.reload();
  await edit.waitFor();
  assert.match(await edit.innerText(), /Hello from Chrome/);
  const connect = await button('Connect Printer').boundingBox();
  const trial = await button('Try a virtual printer').boundingBox();
  assert.ok(trial.y + trial.height < connect.y);
  assert.ok(Math.abs(trial.x + trial.width - connect.x - connect.width) < 1);
  const quantity = page.locator('.quantityValue strong');
  for (let i = 1; i < 7; i++) await button('Increase print quantity').click();
  await button('Try a virtual printer').click();
  await page.waitForSelector('#printer canvas');
  assert.equal(await quantity.innerText(), '7');
  await button('Increase print quantity').click();
  await button('Exit virtual printer').click();
  assert.equal(await quantity.innerText(), '8');
  await page.reload();
  await edit.waitFor();
  assert.equal(await quantity.innerText(), '8');
  for (let i = 8; i > 1; i--) await button('Decrease print quantity').click();
  await button('Disconnected').click();
  await button('Right').click();
  const toast = await page.locator('.toast').first().boundingBox();
  const actions = await page.locator('.buttonRow').boundingBox();
  assert.ok(toast.x >= 282 && toast.x + toast.width < actions.x);
  assert.deepEqual(await button('Print').boundingBox(), connect);
  assert.deepEqual(await page.evaluate(() => window.writes), [[27,65]]);
  await button('Increase print quantity').click();
  await checkPrintWidth();
  await page.locator('.recentPrint').first().waitFor();
  const writes = await page.evaluate(() => window.writes);
  assert.deepEqual(writes[3].slice(-3), [27,113,50]);
  assert.ok(writes[5].length > 5000);
  assert.deepEqual(writes[5], writes[7]);
  assert.deepEqual(writes[8], [27,69]);
  await page.reload();
  await button('Connect Printer').click();
  await page.locator('.recentPrint').first().click();
  await page.locator('.snapshotImage').waitFor();
  assert.match(await page.locator('.snapshotImage').getAttribute('src'), /^data:image\/png/);
  await button('Reprint 1 label').click();
  await page.getByText('1 label submitted.', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => window.writes[5]), writes[5]);
  await button('Use as new label').click();
  await edit.fill('Hi {{name}}');
  await page.getByPlaceholder('Untitled label').fill('Greeting');
  await button('Save Template').click();
  await page.getByText('Greeting', { exact: true }).first().waitFor();
  const greeting = page.locator('.savedRowMain').filter({ hasText: 'Greeting' });
  const saveWidth = (await button('Save Template').boundingBox()).width;
  await page.locator('.compactList').getByText('Greeting', { exact: true }).waitFor();
  await edit.fill('Hello');
  assert.ok((await button('Save Label').boundingBox()).width < saveWidth);
  await button('Save Label').click();
  await page.locator('.savedList:not(.compactList)').getByText('Greeting', { exact: true }).waitFor();
  assert.equal(await greeting.count(), 1);
  await edit.fill('Hi {{name}}');
  await button('Save Template').click();
  await page.locator('.compactList').getByText('Greeting', { exact: true }).waitFor();
  assert.equal(await greeting.count(), 1);
  await page.getByLabel('Value for name').fill('Sam');
  const hoverColors = async locator => {
    await locator.hover();
    return locator.evaluate(el => {
      const style = getComputedStyle(el);
      return [style.backgroundColor, style.borderColor, style.color];
    });
  };
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    const reset = await hoverColors(page.locator('.templateVarsReset'));
    assert.deepEqual(await hoverColors(page.locator('.tryPrinter')), reset);
  }
  await page.evaluate(() => {
    navigator.usb.dispatchEvent(Object.assign(new Event('disconnect'), { device: window.device }));
    window.product = 32;
  });
  await button('Connect Printer').click();
  await page.locator('.printButton').waitFor();
  await page.locator('.slotToggle').waitFor({ state: 'detached' });
  assert.equal(await page.locator('.slotToggle').count(), 0);
  await page.locator('.printButton').click();
  await page.locator('.recentPrint').getByText('Hi Sam', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.writes.at(-4).length), 11);
  const before = await page.evaluate(() => [window.picks, window.writes.length]);
  await button('Try a virtual printer').click();
  await page.locator('#printer canvas').waitFor();
  const selector = page.locator('.titleActions .model-tabs');
  async function checkPrinterCenter(view) {
    await view.waitForFunction(() => {
      const tabs = document.querySelector('.model-tabs').getBoundingClientRect();
      const printer = document.querySelector('#printer').getBoundingClientRect();
      return Math.abs(tabs.x + tabs.width / 2 - printer.x - printer.width / 2) < 1;
    });
  }
  await checkPrinterCenter(page);
  const tabs = await selector.boundingBox();
  const save = await button('Save Template').boundingBox();
  assert.equal(tabs.y, save.y);
  assert.equal(tabs.height, save.height);
  assert.ok(tabs.x > save.x + save.width);
  assert.ok(await selector.evaluate(el => {
    const style = getComputedStyle(document.querySelector('.titleSaveButton'));
    return getComputedStyle(el).borderRadius === style.borderRadius &&
      getComputedStyle(el.querySelector('button')).font === style.font &&
      getComputedStyle(el, '::before').transitionProperty.includes('left');
  }));
  assert.equal((await button('Print').boundingBox()).y, connect.y);
  assert.equal(await page.locator('.torn-label').count(), 0);
  await page.click('#tab-turbo');
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme });
    const [background, , text] = await hoverColors(page.locator('.templateVarsReset'));
    const inactive = page.locator('#tab-twin');
    await inactive.hover();
    await inactive.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
    const colors = await hoverColors(inactive);
    assert.equal(colors[0], background);
    assert.equal(colors[2], text);
    assert.equal(await page.getAttribute('#tab-turbo', 'aria-selected'), 'true');
  }
  assert.equal(await page.locator('.slotToggle').count(), 0);
  await page.click('#tab-twin');
  await checkPrinterCenter(page);
  assert.equal((await button('Print').boundingBox()).y, connect.y);
  await button('Right').click();
  await button('Increase print quantity').click();
  const tear = await button('Tear it off').boundingBox();
  const exit = await button('Exit virtual printer').boundingBox();
  assert.ok(exit.y > tear.y + tear.height);
  assert.ok(Math.abs(exit.x - tear.x) < 1);
  await checkPrintWidth();
  await button('Print').waitFor();
  assert.match(await page.getAttribute('#printer canvas', 'aria-label'), /Hi Sam/);
  await button('Left').click();
  await button('Print').click();
  await button('Print').waitFor();
  await page.waitForSelector('#tear:enabled');
  assert.match(await page.getAttribute('#printer canvas', 'aria-label'), /left: .*Hi Sam.*right: .*Hi Sam/);
  const layout = () => page.evaluate(() => [document.documentElement.scrollHeight,
    document.querySelector('.printButton').getBoundingClientRect().top + scrollY]);
  const beforeTear = await layout();
  await button('Tear it off').click();
  await page.locator('.torn-label').nth(1).waitFor();
  assert.deepEqual(await layout(), beforeTear);
  const clear = await button('Clear pile').boundingBox();
  assert.ok(Math.abs(clear.x + clear.width / 2 - 700) < 1);
  assert.ok(Math.abs(clear.y + clear.height + await page.evaluate(() => scrollY) - beforeTear[0]) < 45);
  await button('Clear pile').click();
  assert.deepEqual(await layout(), beforeTear);
  assert.equal(await page.locator('.torn-label').count(), 0);
  await page.locator('.recentPrint').first().click();
  await button('Reprint virtually').click();
  await page.waitForSelector('#tear:enabled');
  const size = page.locator('.previewMeta');
  async function loadStock(sku) {
    await size.click();
    await page.getByRole('menuitemradio', { name: new RegExp(sku) }).click();
    await page.locator('.previewMeta:enabled').filter({hasText:sku}).waitFor();
  }
  // This reprint hangs on Left. Print a wide two-label strip on Right,
  // then change only that roll and check that the original is still there.
  await button('Right').click();
  await loadStock('30256');
  await page.getByLabel('Value for name').fill('Large');
  await button('Increase print quantity').click();
  await button('Print').click();
  assert.ok(await size.isDisabled());
  await button('Print').waitFor();
  const attached = () => page.getAttribute('#printer canvas', 'aria-label');
  assert.match(await attached(), /left: .*Hi Sam.*right: .*Hi Large/);
  await loadStock('30330');
  assert.match(await attached(), /showing “Hi Sam”$/);
  assert.equal(await page.locator('.torn-label').count(), 1);
  await button('Print').click();
  await button('Print').waitFor();
  await button('Left').click();
  assert.match(await size.innerText(), /30252/);
  await loadStock('30336');
  assert.match(await attached(), /showing “Hi Large”$/);
  assert.equal(await page.locator('.torn-label').count(), 2);
  await button('Right').click();
  assert.match(await size.innerText(), /30330/);
  await page.getByLabel('Value for name').fill('Sam');
  assert.deepEqual(await page.evaluate(() => [window.picks, window.writes.length]), before);
  await button('Exit virtual printer').click();
  await button('Print').waitFor();
  assert.match(await size.innerText(), /30252/);
  await page.locator('.slotToggle').waitFor({ state: 'detached' });
  assert.equal((await button('Print').boundingBox()).y, connect.y);
  assert.equal(await page.locator('.label-pile, .attached-label, .slotToggle').count(), 0);
  assert.equal(await page.getByLabel('Value for name').inputValue(), 'Sam');
  assert.deepEqual(await page.evaluate(() => [window.picks, window.writes.length]), before);
  await button('Try a virtual printer').click();
  await page.waitForSelector('#printer canvas');
  assert.match(await size.innerText(), /30330/);
  await page.click('#tab-twin');
  await button('Left').click();
  assert.match(await size.innerText(), /30336/);
  await button('Exit virtual printer').click();
  await page.locator('.historySection .deleteIcon').first().click();
  await page.locator('.recentPrint').filter({ hasText: 'Hi Sam' }).waitFor({state:'detached'});
  await page.reload();
  await page.locator('.recentPrint').first().waitFor();
  assert.equal(await page.locator('.recentPrint').filter({hasText:'Hi Sam'}).count(), 0);
  assert.ok(await page.getByLabel('Value for name').isVisible());
  assert.deepEqual(errors, []);
  const unsupported = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await unsupported.addInitScript(() => {
    Object.defineProperty(navigator, 'usb', { value: undefined });
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function(type, ...args) {
      return type === 'webgl2' ? null : get.call(this, type, ...args);
    };
  });
  unsupported.setDefaultTimeout(6000);
  await unsupported.goto(`${url}/print`);
  await unsupported.getByText('USB printing unavailable.').waitFor({ timeout: 6000 });
  assert.equal(await unsupported.getByText('Connect Printer').count(), 0);
  assert.ok(await unsupported.locator('.tiptapProse').isEditable());
  await unsupported.getByText('Try a virtual printer').click();
  await unsupported.waitForSelector('#printer canvas');
  await checkPrinterCenter(unsupported);
  const mobileTabs = await unsupported.locator('.titleActions .model-tabs').boundingBox();
  const mobileSave = await unsupported.locator('.titleSaveButton').first().boundingBox();
  assert.ok(mobileTabs.y >= mobileSave.y + mobileSave.height);
  assert.equal(mobileTabs.height, mobileSave.height);
  await unsupported.locator('.previewMeta').click();
  await unsupported.getByRole('menuitemradio', {name:/30323/}).click();
  await unsupported.locator('.previewMeta:enabled').filter({hasText:'30323'}).waitFor();
  await unsupported.getByRole('button', { name: 'Print', exact: true }).click();
  await unsupported.waitForSelector('#tear:enabled');
  const mobileHeight = await unsupported.evaluate(() => document.documentElement.scrollHeight);
  await unsupported.click('#tear');
  await unsupported.waitForFunction(() => {
    const paper = document.querySelector('.torn-label');
    return paper && paper.getBoundingClientRect().bottom + scrollY > document.body.offsetHeight - 60;
  });
  assert.equal(await unsupported.evaluate(() => document.documentElement.scrollHeight), mobileHeight);
  await unsupported.click('#clear-pile');
  assert.equal(await unsupported.locator('.torn-label').count(), 0);
  await unsupported.getByText('Exit virtual printer').click();
  await unsupported.getByText('USB printing unavailable.').waitFor();
  assert.equal(await unsupported.evaluate(() => document.documentElement.scrollWidth), 390);
  console.log('Hosted editor: library, USB, virtual printing and reprints, dual rolls, mobile fallback and pile passed.');
} finally {
  await browser.close();
}
