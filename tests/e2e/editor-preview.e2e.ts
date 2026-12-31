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
