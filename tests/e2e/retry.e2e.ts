import { test, expect } from '@playwright/test';

// Playwright starts an isolated server with in-memory history and offline USB encoding.
test('each live editor action gets a fresh key and replay preserves history', async ({ page, request }) => {
  await page.route('**/api/printer/status', route => route.fulfill({ json: { ok: true, status: 'Idle', jobCount: 0 } }));
  await page.goto('/new');
  await expect(page.locator('.tiptap')).toHaveText('');
  await page.locator('.tiptap').fill('Retry check');

  async function submit(button: string, path: string) {
    const response = page.waitForResponse(r => r.url().endsWith(path) && r.request().method() === 'POST');
    await page.getByRole('button', { name: button, exact: true }).click();
    const result = await response;
    expect(result.ok()).toBe(true);
    return result;
  }

  const dryRun = page.getByRole('checkbox', { name: 'Dry run' });
  await dryRun.check();
  const dry = await submit('Dry Run', '/api/print');
  expect(await dry.request().headerValue('idempotency-key')).toBeNull();
  await dryRun.uncheck();

  const keys = new Set<string>();
  async function live(button: string, path: string) {
    const result = await submit(button, path);
    const key = await result.request().headerValue('idempotency-key');
    if (!key) throw new Error('Missing live print key');
    expect(keys.has(key)).toBe(false);
    keys.add(key);

    const { historyId } = await result.json();
    expect(historyId).toBeGreaterThan(0);
    const headers = { 'Idempotency-Key': key };
    const data = result.request().postDataJSON();
    const replay = await request.post(path, { headers, data });
    expect(replay.ok()).toBe(true);
    expect((await replay.json()).historyId).toBe(historyId);
    const conflict = await request.post(path, { headers, data: { ...data, quantity: 2 } });
    expect(conflict.status()).toBe(409);
    return historyId;
  }

  // Simulate a browser visiting the installed server over HTTP on the LAN.
  await page.evaluate(() => { Object.defineProperty(crypto, 'randomUUID', { value: undefined }); });
  const first = await live('Print', '/api/print');
  const second = await live('Print', '/api/print');
  expect(second).not.toBe(first);
  await page.reload();
  await page.locator('.recentPrint').first().click();
  const repeat = await live('Reprint 1 label', `/api/history/${second}/print`);
  const { entries } = await (await request.get('/api/history?limit=3')).json();
  expect(entries.map((entry: { id: number }) => entry.id)).toEqual([repeat, second, first]);
});
