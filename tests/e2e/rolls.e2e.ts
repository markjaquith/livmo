import { expect, test } from '@playwright/test';

const idle = { ok: true, status: 'Idle', jobCount: 0 };
const twin = { ...idle, model: 'LabelWriter 450 Twin Turbo', rollCount: 2, slots: ['Left', 'Right'] };

for (const [model, width, height] of [
  ['LabelWriter 450', 1280, 800],
  ['LabelWriter 450 Turbo', 390, 844]
] as const) {
  test(`${model} clears Right and keeps print controls aligned at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.clock.install();
    await page.addInitScript(() => localStorage.setItem('livmo-print-slot', 'Right'));
    let status = twin;
    await page.route('**/api/printer/status', route => route.fulfill({ json: status }));
    await page.route('**/api/print', route => route.fulfill({ json: { ok: true } }));
    await page.goto('/new');
    const roll = page.getByRole('group', { name: 'Print roll' });
    const print = page.getByRole('button', { name: 'Print', exact: true });
    await expect(print).toBeEnabled();
    await expect(roll.getByRole('button', { name: 'Right' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.tiptap')).toHaveText('');
    await page.locator('.tiptap').fill('Roll test');

    status = { ...idle, model, rollCount: 1, slots: ['Left'] };
    await page.clock.fastForward(15000);
    await expect(roll).toHaveCount(0);
    await expect(page.locator('.printerStatus')).toContainText(model);
    expect(await page.evaluate(() => localStorage.getItem('livmo-print-slot'))).toBe('Left');
    const quantity = page.getByRole('group', { name: 'Print quantity 1' });
    for (const control of [quantity, print]) await expect(control).toBeInViewport({ ratio: 1 });
    const q = (await quantity.boundingBox())!;
    const p = (await print.boundingBox())!;
    if (width < 520) {
      expect(q.x).toBe(p.x);
      expect(q.width).toBe(p.width);
      expect(q.y + q.height).toBeLessThan(p.y);
    } else {
      expect(q.y).toBe(p.y);
      expect(q.x + q.width).toBeLessThan(p.x);
    }
    const request = page.waitForRequest('**/api/print');
    await print.click();
    expect((await request).postDataJSON().slot).toBe('Left');
    await expect(page.getByText('1 label submitted.', { exact: true })).toBeVisible();

    status = twin;
    await page.clock.fastForward(15000);
    await expect(roll.getByRole('button', { name: 'Left' })).toHaveAttribute('aria-pressed', 'true');
  });
}
