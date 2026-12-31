import { test, expect } from '@playwright/test';

const entries = Array.from({ length: 205 }, (_, i) => ({
  id: 205 - i, name: `Printed label ${205 - i}`, text: `Frozen text ${205 - i}`,
  quantity: 3, slot: 'Left', printedAt: '2026-11-11T22:00:00.000Z', sourceKind: 'template',
  content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: `Frozen text ${205 - i}` }] }] },
  fitMode: 'shrink', source: { kind: 'template', content: { type: 'doc' }, values: { name: 'Ada' } }
}));

test.beforeEach(async ({ page }) => {
  await page.route('**/api/printer/status', (route) => route.fulfill({ json: { ok: true, status: 'Idle', jobCount: 0 } }));
  await page.route('**/api/history?*', (route) => {
    const limit = Number(new URL(route.request().url()).searchParams.get('limit'));
    return route.fulfill({ json: { entries: entries.slice(0, Math.min(limit, 200)) } });
  });
  await page.route(/\/api\/history\/\d+$/, (route) => route.fulfill({ json: { entry: entries.find((entry) => route.request().url().endsWith(`/${entry.id}`)) } }));
  await page.route('**/api/history/*/preview', (route) => route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="79" height="252"><rect width="79" height="252" fill="white"/></svg>' }));
  // Every print request is intercepted; this suite must never reach a printer.
  await page.route('**/api/print', (route) => route.fulfill({ json: { ok: true } }));
  await page.route('**/api/history/*/print', (route) => route.fulfill({ json: { ok: true } }));
});

test('full sidebar lists keep desktop print controls in view', async ({ page, request }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const ids: number[] = [];
  try {
    for (const kind of ['label', 'template']) {
      for (let i = 0; i < 5; i++) {
        const response = await request.post('/api/labels', { data: {
          kind, name: `Sidebar ${kind} ${i}`, text: kind === 'template' ? 'Hello {{name}}' : 'Example'
        } });
        expect(response.ok()).toBeTruthy();
        ids.push((await response.json()).id);
      }
    }
    await page.goto('/new');
    await expect(page.locator('.recentPrint')).toHaveCount(2);
    await expect(page.getByRole('group', { name: 'Print quantity 1' })).toBeInViewport({ ratio: 1 });
    await expect(page.getByRole('button', { name: 'Print', exact: true })).toBeInViewport({ ratio: 1 });
    await expect(page.locator('.printerStatus')).toBeInViewport({ ratio: 1 });
    const lists = page.locator('.savedList');
    await expect(lists).toHaveCount(2);
    for (const list of await lists.all()) {
      expect(await list.evaluate(el => el.clientHeight > 0 && el.scrollHeight > el.clientHeight)).toBe(true);
      const last = list.locator('.savedRowMain').last();
      await last.scrollIntoViewIfNeeded();
      await expect(last).toBeInViewport();
    }
  } finally {
    for (const id of ids) await request.delete(`/api/labels/${id}`);
  }
});

test('history keeps its bounds and actions stable between one and two lines', async ({ page }) => {
  const pair = [entries[0], {...entries[1], text:'Line one\nLine two'}];
  await page.route('**/api/history?*', route => route.fulfill({json:{entries:pair}}));
  await page.route('**/api/history/204', route => route.fulfill({json:{entry:pair[1]}}));
  await page.goto('/new');
  await expect(page.locator('.recentPrint')).toHaveCount(2);
  await page.getByRole('button', {name:'All print history'}).click();
  const dialog = page.locator('.historyDialog');
  const initial = await dialog.boundingBox();
  await dialog.locator('.historyEntry').first().click();
  const action = dialog.getByRole('button', {name:'Reprint 1 label'});
  await expect(action).toBeVisible();
  const first = await action.boundingBox();
  expect(await dialog.boundingBox()).toEqual(initial);
  await dialog.locator('.historyEntry').last().click();
  await expect(dialog.locator('.historyText')).toHaveText('Line one\nLine two');
  expect(await dialog.boundingBox()).toEqual(initial);
  expect(await action.boundingBox()).toEqual(first);
});

test('trash removes only the chosen print from history and recents without confirmation', async ({ page }) => {
  const prints = entries.slice(0, 3);
  await page.route('**/api/history?*', route => route.fulfill({json:{entries:prints.slice(0, Number(new URL(route.request().url()).searchParams.get('limit')))}}));
  await page.route(/\/api\/history\/\d+$/, route => {
    const index = prints.findIndex(p => route.request().url().endsWith(`/${p.id}`));
    if (route.request().method() === 'DELETE') {
      prints.splice(index, 1);
      return route.fulfill({status:204});
    }
    return route.fulfill({json:{entry:prints[index]}});
  });
  await page.goto('/new');
  await expect(page.locator('.recentPrint')).toHaveCount(2);
  await page.getByRole('button', {name:'All print history'}).click();
  const dialog = page.locator('.historyDialog');
  const trash = dialog.getByRole('button', {name:'Delete Printed label 205 from print history'});
  await expect(trash).toHaveCSS('opacity','0');
  await dialog.locator('.historyEntry').first().click();
  await expect(dialog.locator('.historyText')).toHaveText('Frozen text 205');
  await expect(trash).toHaveCSS('opacity','1');
  await trash.hover();
  await expect(trash).toHaveCSS('color','rgb(201, 42, 42)');
  await trash.click();
  await expect(dialog.locator('.historyEntry')).toHaveCount(2);
  await expect(dialog.locator('.snapshotImage')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('.recentPrint').first()).toContainText('Printed label 204');
  await page.getByRole('button', {name:'Delete Printed label 204 from print history'}).click();
  await expect(page.locator('.recentPrint')).toHaveCount(1);
  await expect(page.locator('.recentPrint')).toContainText('Printed label 203');
  await expect(dialog).toBeHidden();
});

test('Recents keeps the sidebar stable during label and template refreshes', async ({ page, request }) => {
  let templateId: number;
  for (const kind of ['label', 'template']) {
    const response = await request.post('/api/labels', { data: {
      kind, name: `Recents ${kind}`, text: kind === 'template' ? 'Hello {{name}}' : 'Example'
    } });
    expect(response.ok()).toBeTruthy();
    if (kind === 'template') templateId = (await response.json()).id;
  }
  await page.goto(`/template/${templateId!}`);
  const recent = page.locator('.recentPrint');
  const row = (kind: string) => page.locator('.savedRowMain').filter({ hasText: `Recents ${kind}` });
  const top = () => row('label').evaluate(el => el.getBoundingClientRect().top);
  await expect(recent).toHaveCount(2);
  const initial = await top();
  let previous = entries[0].name;
  await expect(page.locator('.printButton')).toBeEnabled();
  const controls = await page.evaluateHandle(() => ['.brandIcon', '.quantityStepper', '.printButton'].map(
    selector => document.querySelector(selector)!
  ));
  for (const kind of ['label', 'template', 'label']) {
    const pending = page.waitForRequest('**/api/history?limit=2');
    const { promise, resolve } = Promise.withResolvers<void>();
    const name = `Updated ${kind}`;
    await page.route('**/api/history?limit=2', async route => {
      await promise;
      await route.fulfill({ json: { entries: [{ ...entries[0], name }, entries[1]] } });
    }, { times: 1 });
    try {
      await row(kind).click();
      await pending;
      await expect(page).toHaveURL(new RegExp(`/${kind}/\\d+$`));
      await expect(page.locator('.titleInput')).toHaveValue(`Recents ${kind}`);
      await expect(page.locator('.printButton')).toBeEnabled();
      expect(await controls.evaluate(nodes => nodes.every(node => node.isConnected))).toBe(true);
      await expect(recent).toHaveCount(2);
      await expect(recent.first()).toContainText(previous);
      expect(await top()).toBe(initial);
    } finally {
      resolve();
    }
    await expect(recent.first()).toContainText(name);
    previous = name;
  }
});

test('history blurs the page, ignores drags out and returns focus on dismissal', async ({ page }) => {
  await page.goto('/new');
  await expect(page.locator('.recentPrint')).toHaveCount(2);
  const trigger = page.getByRole('button', { name: 'All print history' });
  const dialog = page.getByRole('dialog', { name: 'Print history' });
  await trigger.click();
  await expect(dialog.getByRole('button', { name: 'Close print history' }).locator('svg path')).toHaveCount(1);
  expect(await dialog.evaluate(el => getComputedStyle(el, '::backdrop').backdropFilter)).toBe('blur(6px)');
  await dialog.hover({ position: { x: 30, y: 20 } });
  await page.mouse.down();
  await page.mouse.move(3, 3);
  await page.mouse.up();
  await expect(dialog).toBeVisible();
  await page.mouse.click(3, 3);
  await expect(trigger).toBeFocused();
  await trigger.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
});

test('Recents shows two prints and All shows the newest 200 snapshots', async ({ page }) => {
  await page.goto('/new');
  const history = page.getByRole('region', { name: 'Print history', exact: true });
  await expect(history.locator('.recentPrint')).toHaveCount(2);
  await expect(history.getByText('Frozen text 205', { exact: true })).toBeVisible();
  await history.getByRole('button', { name: 'All print history' }).click();
  const dialog = page.getByRole('dialog', { name: 'Print history', exact: true });
  await expect(dialog.locator('.historyEntry')).toHaveCount(200);
  await dialog.locator('.historyEntry').first().click();
  await expect(dialog.getByRole('img', { name: 'Printed label snapshot' })).toHaveAttribute('src', '/api/history/205/preview');
  await expect(dialog.getByRole('link', { name: 'Original PDF' })).toHaveAttribute('href', '/api/history/205/pdf');
  await dialog.getByRole('button', { name: 'Close print history' }).click();
  await expect(dialog).not.toBeVisible();
});

test('closing a pending snapshot then reopening All resets detail loading and ignores the stale response', async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/history/205', async (route) => {
    await pending;
    await route.fulfill({ json: { entry: entries[0] } });
  });
  await page.goto('/new');
  await page.locator('.recentPrint').first().click();
  const dialog = page.getByRole('dialog', { name: 'Print history', exact: true });
  const detail = dialog.getByRole('region', { name: 'Printed label details' });
  await expect(detail).toHaveAttribute('aria-busy', 'true');
  await dialog.getByRole('button', { name: 'Close print history' }).click();
  await expect(dialog).not.toBeVisible();
  await page.getByRole('button', { name: 'All print history' }).click();
  const staleResponse = page.waitForResponse((response) => response.url().endsWith('/api/history/205'));
  try {
    await expect(detail).toHaveAttribute('aria-busy', 'false');
    await expect(detail.getByText('Select a print to see its original label.')).toBeVisible();
  } finally {
    release();
  }
  await (await staleResponse).finished();
  await expect(detail.getByText('Select a print to see its original label.')).toBeVisible();
  await expect(detail.getByRole('heading')).toHaveCount(0);
  await dialog.locator('.historyEntry').nth(1).click();
  await expect(detail.getByRole('heading', { name: 'Printed label 204', exact: true })).toBeVisible();
});

test('reprinting a history item uses its frozen archive and one copy', async ({ page }) => {
  let payload: unknown;
  const refreshes: string[] = [];
  await page.route('**/api/history?*', route => {
    if (!payload) return route.fallback();
    refreshes.push(new URL(route.request().url()).search);
    const newest = { ...entries[0], id: 206, name: 'New reprint' };
    return route.fulfill({ json: { entries: [newest, ...entries.slice(0, 199)] } });
  });
  await page.route('**/api/history/205/print', (route) => {
    payload = route.request().postDataJSON();
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto('/new');
  await page.locator('.recentPrint').first().click();
  const dialog = page.getByRole('dialog', { name: 'Print history', exact: true });
  await dialog.getByRole('button', { name: 'Reprint 1 label' }).click();
  await expect(dialog.getByText('1 label submitted.', { exact: true })).toBeVisible();
  await expect(dialog.locator('.historyEntry').first()).toContainText('New reprint');
  await expect(page.locator('.recentPrint')).toHaveCount(2);
  await expect(page.locator('.recentPrint').first()).toContainText('New reprint');
  expect(refreshes).toEqual(['?limit=200']);
  expect(payload).toEqual({ quantity: 1, slot: 'Left' });
});

test('a delayed dialog list cannot replace the newer reprint refresh', async ({ page }) => {
  const { promise, resolve } = Promise.withResolvers<void>();
  await page.route('**/api/history?limit=200', async route => {
    await promise;
    await route.fulfill({ json: { entries: [] } });
  }, { times: 1 });
  await page.goto('/new');
  const opening = page.waitForRequest('**/api/history?limit=200');
  await page.locator('.recentPrint').first().click();
  const request = await opening;
  const dialog = page.getByRole('dialog', { name: 'Print history', exact: true });
  try {
    await dialog.getByRole('button', { name: 'Reprint 1 label' }).click();
    await expect(dialog.locator('.historyEntry')).toHaveCount(200);
  } finally {
    resolve();
  }
  await (await request.response())?.finished();
  await expect(dialog.locator('.historyEntry')).toHaveCount(200);
});

test('a single roll replaces the archived Right slot while history is open', async ({ page }) => {
  await page.clock.install();
  let single = false;
  await page.route('**/api/printer/status', route => route.fulfill({
    json: { ok: true, status: 'Idle', jobCount: 0, ...(single && { rollCount: 1, slots: ['Left'], model: 'LabelWriter 450' }) }
  }));
  await page.route('**/api/history/205', route => route.fulfill({ json: { entry: { ...entries[0], slot: 'Right' } } }));
  await page.goto('/new');
  await page.locator('.recentPrint').first().click();
  const dialog = page.getByRole('dialog', { name: 'Print history', exact: true });
  await expect(dialog).toContainText('Right roll');
  single = true;
  await page.clock.fastForward(15000);
  await expect(dialog).not.toContainText(/(Left|Right) roll/);
  const request = page.waitForRequest('**/api/history/205/print');
  await dialog.getByRole('button', { name: 'Reprint 1 label' }).click();
  expect((await request).postDataJSON()).toEqual({ quantity: 1, slot: 'Left' });
});

test('out-of-order snapshot responses keep the latest selection', async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  await page.route('**/api/history/205', async (route) => {
    await pending;
    await route.fulfill({ json: { entry: entries[0] } });
  });
  await page.goto('/new');
  await page.locator('.recentPrint').first().click();
  const dialog = page.getByRole('dialog', { name: 'Print history', exact: true });
  const detail = dialog.getByRole('region', { name: 'Printed label details' });
  await expect(detail).toHaveAttribute('aria-busy', 'true');
  const staleResponse = page.waitForResponse((response) => response.url().endsWith('/api/history/205'));
  try {
    await dialog.locator('.historyEntry').nth(1).click();
    await expect(detail.getByRole('heading', { name: 'Printed label 204', exact: true })).toBeVisible();
  } finally {
    release();
  }
  await (await staleResponse).finished();
  await expect(detail).toHaveAttribute('aria-busy', 'false');
  await expect(detail.getByRole('heading', { name: 'Printed label 204', exact: true })).toBeVisible();
  await expect(dialog.getByRole('img', { name: 'Printed label snapshot' })).toHaveAttribute('src', '/api/history/204/preview');
});

test('accepted reprint stays successful when refreshing history fails', async ({ page }) => {
  let accepted = false;
  let printRequests = 0;
  let failedRefreshes = 0;
  await page.route('**/api/history?*', (route) => {
    if (accepted) {
      failedRefreshes += 1;
      return route.fulfill({ status: 500, body: 'History unavailable' });
    }
    return route.fallback();
  });
  await page.route('**/api/history/205/print', (route) => {
    accepted = true;
    printRequests += 1;
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto('/new');
  await page.locator('.recentPrint').first().click();
  const dialog = page.getByRole('dialog', { name: 'Print history', exact: true });
  await dialog.getByRole('button', { name: 'Reprint 1 label' }).click();
  await expect(dialog.getByRole('status')).toHaveText('1 label submitted.');
  await expect(dialog.getByRole('button', { name: 'Reprint 1 label' })).toBeEnabled();
  await expect(page.locator('.historySection [role="alert"]')).toContainText('History could not be loaded');
  expect(failedRefreshes).toBe(1);
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(page.getByText(/Reprint failed/)).toHaveCount(0);
  expect(printRequests).toBe(1);
});

test('history errors are visible and narrow layouts remain usable', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/history?*', (route) => route.fulfill({ status: 500, body: 'History unavailable' }));
  await page.goto('/new');
  await page.getByRole('button', { name: 'Open saved labels menu' }).click();
  await expect(page.getByRole('region', { name: 'Print history', exact: true }).getByRole('alert')).toContainText('History');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
