import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('**/api/printer/status', (route) => route.fulfill({
    json: { ok: true, status: 'Idle', message: 'Idle', jobCount: 0, checkedAt: '' }
  }));
  await page.goto('/new');
  await expect(page.locator('.tiptap')).toBeVisible();
  // Wait for the new-label route to replace the initial editor document.
  await expect(page.locator('.tiptap')).toHaveText('');
  await page.locator('.tiptap').click();
  await page.locator('.tiptap').pressSequentially('Quantity test');
  await expect(page.locator('.tiptap')).toHaveText('Quantity test');
  await page.getByRole('button', { name: 'Increase print quantity' }).click();
  await page.getByRole('button', { name: 'Increase print quantity' }).click();
});

test('successful print resets quantity and storage but reports the submitted count', async ({ page }) => {
  let submittedQuantity = 0;
  await page.route('**/api/print', (route) => {
    submittedQuantity = route.request().postDataJSON().quantity;
    return route.fulfill({ json: { ok: true, quantity: submittedQuantity, dryRun: false } });
  });
  await page.getByRole('button', { name: 'Print', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Print quantity 1', exact: true })).toBeVisible();
  await expect(page.getByText('3 labels submitted to Left.', { exact: true })).toBeVisible();
  expect(submittedQuantity).toBe(3);
  expect(await page.evaluate(() => localStorage.getItem('livmo-print-quantity'))).toBe('1');
  await page.reload();
  await expect(page.getByRole('status', { name: 'Print quantity 1', exact: true })).toBeVisible();
});

test('failed print preserves the selected quantity', async ({ page }) => {
  await page.route('**/api/print', (route) => route.fulfill({ status: 500, body: 'Printer failed' }));
  await page.getByRole('button', { name: 'Print', exact: true }).click();
  await expect(page.getByText('Printer failed', { exact: true })).toBeVisible();
  await expect(page.getByRole('status', { name: 'Print quantity 3', exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('livmo-print-quantity'))).toBe('3');
});

test('dry run preserves the selected quantity', async ({ page }) => {
  await page.route('**/api/print', (route) => route.fulfill({ json: { ok: true, dryRun: true, pdfPath: '/fixture.pdf' } }));
  await page.getByLabel('Dry run', { exact: true }).check();
  await page.getByRole('button', { name: 'Dry Run', exact: true }).click();
  await expect(page.getByText('Dry run generated /fixture.pdf.', { exact: true })).toBeVisible();
  await expect(page.getByRole('status', { name: 'Print quantity 3', exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('livmo-print-quantity'))).toBe('3');
});

for (const submittedDryRun of [false, true]) {
  test(`${submittedDryRun ? 'dry run' : 'real print'} uses submitted settings when dry run changes during the request`, async ({ page }) => {
    let releaseResponse!: () => void;
    const responseGate = new Promise<void>((resolve) => { releaseResponse = resolve; });
    await page.route('**/api/print', async (route) => {
      await responseGate;
      await route.fulfill({ json: { ok: true, dryRun: submittedDryRun, pdfPath: '/fixture.pdf' } });
    });
    await page.getByLabel('Dry run', { exact: true }).setChecked(submittedDryRun);
    const requestPromise = page.waitForRequest('**/api/print');
    await page.getByRole('button', { name: submittedDryRun ? 'Dry Run' : 'Print', exact: true }).click();
    const request = await requestPromise;
    expect(request.postDataJSON()).toMatchObject({ dryRun: submittedDryRun, quantity: 3, slot: 'Left' });
    await page.getByLabel('Dry run', { exact: true }).setChecked(!submittedDryRun);
    releaseResponse();

    await expect(page.getByText(submittedDryRun ? 'Dry run generated /fixture.pdf.' : '3 labels submitted to Left.', { exact: true })).toBeVisible();
    const expectedQuantity = submittedDryRun ? '3' : '1';
    await expect(page.getByRole('status', { name: `Print quantity ${expectedQuantity}`, exact: true })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('livmo-print-quantity'))).toBe(expectedQuantity);
  });
}
