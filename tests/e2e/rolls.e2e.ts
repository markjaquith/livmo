import { expect, test } from '@playwright/test';

const idle = { ok: true, status: 'Idle', jobCount: 0 };
const twin = { ...idle, model: 'LabelWriter 450 Twin Turbo', rollCount: 2, slots: ['Left', 'Right'] };

test('preview uses a shared zoom on a large desktop and fits narrow screens', async ({ page }) => {
  await page.setViewportSize({width:1800, height:1200});
  let Left = '30252';
  await page.route('**/api/printer/status', route => route.fulfill({json:{...twin, rolls:{Left, Right:'30252'}}}));
  await page.route('**/api/printer/rolls', route => {
    Left = route.request().postDataJSON().stockId;
    return route.fulfill({json:{Left, Right:'30252'}});
  });
  await page.goto('/new');
  const label = page.locator('.labelPreview');
  const picker = page.locator('.previewMeta');
  await page.locator('.tiptap').fill('Example');
  await expect.poll(async () => (await label.boundingBox())!.width).toBeGreaterThan(1100);
  const scale = (await label.boundingBox())!.width / 1050;
  for (const [sku, length, width] of [
    ['30321',1046,422], ['30330',600,225], ['30336',638,300],
    ['30323',1191,638], ['30256',1200,694]
  ] as const) {
    await picker.click();
    await page.getByRole('menuitemradio', {name:new RegExp(sku)}).click();
    await expect(picker).toContainText(sku);
    const box = (await label.boundingBox())!;
    expect(box.width).toBeCloseTo(length * scale, 0);
    expect(box.height).toBeCloseTo(width * scale, 0);
    await expect(label).toBeInViewport({ratio:1});
  }
  await page.setViewportSize({width:390, height:840});
  await expect.poll(async () => (await label.boundingBox())!.width).toBeCloseTo(380, 0);
  await expect(label).toBeInViewport({ratio:1});
  await expect(page.locator('.tiptap')).toHaveText('Example');
});

test('independent stocks persist and frozen jobs require matching paper', async ({ page, request }) => {
  await page.goto('/new');
  const picker = page.getByRole('button', {name: /Label size for/});
  await page.locator('.tiptap').fill('Stock test');
  const assign = async (sku: string) => {
    await picker.click();
    await expect(page.getByRole('menuitemradio')).toHaveCount(6);
    await page.getByRole('menuitemradio', {name: new RegExp(sku)}).click();
    await expect(picker).toContainText(sku);
  };
  const rolls = page.getByRole('group', {name: 'Print roll'});
  try {
    await assign('30330');
    await rolls.getByText('Right').click();
    await expect(picker).toContainText('30252');
    await assign('30256');
    await expect(page.locator('.tiptap')).toHaveText('Stock test');
    await page.reload();
    await expect(picker).toContainText('30256');
    await rolls.getByText('Left').click();
    await expect(picker).toContainText('30330');
    const result = await request.post('/api/print', {data:{text:'Stock test',slot:'Right'}});
    const job = await result.json();
    expect(job.stockId).toBe('30256');
    expect(job.stdout).toBe('Offline USB simulation');
    const repeat = await request.post(`/api/history/${job.historyId}/print`, {data:{slot:'Left'}});
    expect(repeat.status()).toBe(400);
    expect(await repeat.text()).toContain('30330');
  } finally {
    for (const [slot, previous] of [['Left','30330'],['Right','30256']])
      await request.put('/api/printer/rolls', {data:{slot,previous,stockId:'30252'}});
  }
});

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
