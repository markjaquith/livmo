import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 1800, height: 1200 } });

test.beforeEach(async ({ page }) => {
  await page.route('**/api/printer/status', route => route.fulfill({ json: {
    ok: true, status: 'Idle', jobCount: 0, model: 'LabelWriter 450 Twin Turbo',
    rollCount: 2, slots: ['Left', 'Right'], rolls: { Left: '30252', Right: '30252' }
  } }));
  await page.goto('/new');
  await expect(page.locator('.tiptapProse')).toHaveText('');
  await page.locator('.tiptapProse').click();
});

test('Save fits its caption and Print keeps a large icon on desktop and mobile', async ({ page }) => {
  const save = page.locator('.titleSaveButton');
  const editor = page.locator('.tiptapProse');
  for (const width of [1400, 360]) {
    await page.setViewportSize({ width, height: 850 });
    await expect(page.locator('.printButton svg')).toHaveCSS('width', '30px');
    await editor.fill('Parcel');
    await expect(save).toHaveText('Save Label');
    const labelWidth = (await save.boundingBox())!.width;
    await editor.fill('Parcel {{name}}');
    await expect(save).toHaveText('Save Template');
    await expect.poll(async () => (await save.boundingBox())!.width).toBeGreaterThan(labelWidth);
  }
});

test('blank label accepts clicks across the stock and starts at the first character size', async ({ page }) => {
  const editor = page.locator('.tiptapProse');
  const label = page.locator('.labelPreview');
  const { width, height } = (await label.boundingBox())!;
  const line = () => editor.locator('p').evaluate(p => [parseFloat(getComputedStyle(p).fontSize), p.getBoundingClientRect().height]);
  const initial = await line();
  expect(initial[1]).toBeGreaterThan(height * 0.7);
  for (const [x, y] of [[width / 2, height * 0.28], [width / 2, height * 0.64], [8, 8], [width - 8, height - 8]]) {
    await page.locator('.titleInput').focus();
    await label.click({ position: { x, y } });
    await expect(editor).toBeFocused();
    await page.keyboard.type('A');
    await expect(editor).toHaveText('A');
    expect(await line()).toEqual(initial);
    await page.keyboard.press('Backspace');
    await expect(editor).toHaveText('');
    expect(await line()).toEqual(initial);
  }
  await page.getByRole('combobox', { name: /^Fit/ }).selectOption('none');
  await label.click({ position: { x: 10, y: 10 } });
  await expect(editor).toBeFocused();
  const fixed = await line();
  expect(fixed[1]).toBeLessThan(initial[1]);
  await page.keyboard.type('A');
  expect(await line()).toEqual(fixed);
});

async function recordMeasurements(page: Page) {
  const calls = await page.evaluateHandle(() => {
    const measured: string[] = [];
    const original = CanvasRenderingContext2D.prototype.measureText;
    CanvasRenderingContext2D.prototype.measureText = function (text) {
      if (this.font.includes('100px')) measured.push(text);
      return original.call(this, text);
    };
    return measured;
  });
  return () => calls.evaluate(texts => texts.splice(0));
}

test('cursor motion reuses layout and typing measures the current document once', async ({ page }) => {
  await page.keyboard.insertText('abcdefgh');
  const measurements = await recordMeasurements(page);
  for (let i = 0; i < 8; i++) await page.keyboard.press('ArrowLeft');
  expect(await measurements()).toEqual([]);
  await page.keyboard.type('1234');
  await expect(page.locator('.tiptapProse')).toHaveText('1234abcdefgh');
  expect(await measurements()).toEqual(['1abcdefgh', '12abcdefgh', '123abcdefgh', '1234abcdefgh']);
});

test('repeated variables keep their widgets while selection moves between occurrences', async ({ page }) => {
  await page.keyboard.insertText('{{id}} and {{id}}');
  const field = page.getByLabel('Value for id');
  await field.fill('Longer than the placeholder');
  const widgets = page.locator('.templateValuePreview');
  await expect(widgets).toHaveCount(2);
  const original = await widgets.last().evaluateHandle(el => el);
  const measurements = await recordMeasurements(page);
  await widgets.first().click();
  await expect(widgets.first()).toHaveClass(/selectedVariable/);
  await widgets.last().click();
  await expect(widgets.first()).not.toHaveClass(/selectedVariable/);
  await expect(widgets.last()).toHaveClass(/selectedVariable/);
  await field.focus();
  await expect(page.locator('.selectedVariable')).toHaveCount(0);
  expect(await widgets.last().evaluate((el, previous) => el === previous, original)).toBe(true);
  expect(await measurements()).toEqual([]);
});

test('widget size follows value, fit, stock and zoom after an empty paragraph', async ({ page }) => {
  await page.keyboard.press('Enter');
  await page.keyboard.insertText('Code {{id}}');
  const field = page.getByLabel('Value for id');
  await field.fill('A');
  const widget = page.locator('.templateValuePreview');
  await expect(page.locator('.tiptapProse p').last()).toHaveAttribute('style', /font-size:/);
  const size = () => widget.evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  const initial = await size();
  const measurements = await recordMeasurements(page);
  const value = 'W'.repeat(24);
  await field.fill(value);
  await expect(widget).toHaveText(value);
  expect(await measurements()).toEqual([`Code ${value}`]);
  const beforeResize = await size();
  expect(beforeResize).toBeLessThan(initial);
  await page.setViewportSize({ width: 1700, height: 1100 });
  await expect.poll(size).toBeLessThan(beforeResize);
  expect(await measurements()).toEqual([]);
  const fitted = await size();
  const fit = page.getByRole('combobox', { name: /^Fit/ });
  await fit.selectOption('none');
  await expect.poll(size).toBeGreaterThan(fitted);
  await fit.selectOption('auto');
  await expect.poll(size).toBe(fitted);

  await page.route('**/api/printer/rolls', route => route.fulfill({ json: { Left: '30330', Right: '30330' } }));
  await page.locator('.previewMeta').click();
  await page.getByRole('menuitemradio', { name: /30330/ }).click();
  await expect.poll(size).toBeLessThan(fitted);
  const shortStock = await size();
  await page.setViewportSize({ width: 390, height: 840 });
  await expect.poll(size).toBeLessThan(shortStock);
  await page.getByRole('button', { name: 'Reset', exact: true }).click();
  await expect(widget).toHaveCount(0);
  await expect(page.locator('.templatePlaceholderPreview')).toHaveCount(0);
  await expect(page.locator('.tiptapProse')).toHaveText('Code {{id}}');
});
