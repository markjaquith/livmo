import { test, expect } from '@playwright/test';

test('saved labels button sits left of the title only on mobile', async ({ page }) => {
  await page.route('**/api/printer/status', (route) => route.fulfill({ json: { ok: false } }));
  await page.goto('/new');
  const menu = page.getByRole('button', { name: 'Open saved labels menu' });
  const title = page.getByRole('textbox', { name: 'Label name' });

  for (const width of [320, 600, 1019]) {
    await page.setViewportSize({ width, height: 800 });
    await expect(menu).toBeVisible();
    const button = (await menu.boundingBox())!;
    const input = (await title.boundingBox())!;
    expect(input.x - (button.x + button.width)).toBeCloseTo(12);
    expect(input.y).toBeCloseTo(button.y);
  }

  await page.setViewportSize({ width: 1020, height: 800 });
  await expect(menu).toBeHidden();
  await expect(page.locator('#saved-labels-menu')).toBeInViewport();
});
