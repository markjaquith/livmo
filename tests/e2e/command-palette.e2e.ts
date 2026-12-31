import { expect, test, type Locator, type Page } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('**/api/printer/status', route => route.fulfill({
    json: { ok: true, status: 'Idle', jobCount: 0 }
  }));
  await page.route('**/api/**', route => {
    const request = route.request();
    if (request.method() === 'DELETE' || new URL(request.url()).pathname.endsWith('/print')) {
      return route.abort();
    }
    return route.fallback();
  });
});

async function newDraft(page: Page) {
  await page.goto('/new');
  const editor = page.locator('.tiptapProse');
  await expect(editor).toBeVisible();
  await expect(editor).toHaveText('');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const search = palette.getByRole('combobox', { name: 'Search commands and labels' });
  return { editor, palette, search };
}

async function cancelConfirmation(page: Page, action: () => Promise<void>) {
  const messages: string[] = [];
  page.once('dialog', async dialog => {
    messages.push(dialog.message());
    await dialog.dismiss();
  });
  await action();
  expect(messages).toHaveLength(1);
  return messages[0];
}

test('Ctrl+N/P wrap through filtered options without printing or moving focus', async ({ page }) => {
  // Exercise the platform where Ctrl+P also prints the current draft.
  await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { value: 'Linux x86_64' }));
  const prints: string[] = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.endsWith('/print')) prints.push(request.url());
  });
  const { editor, palette, search } = await newDraft(page);
  await editor.fill('Printable draft');
  await expect(page.getByRole('button', { name: 'Print', exact: true })).toBeEnabled();
  await editor.press('Control+k');
  await palette.getByRole('button', { name: 'Actions' }).click();
  await search.fill('theme');
  const options = palette.getByRole('option');
  await expect(options).toHaveCount(3);
  await expect(options.first()).toHaveAttribute('aria-selected', 'true');
  for (const [key, index] of [['p', 2], ['n', 0], ['n', 1], ['p', 0]] as const) {
    await page.keyboard.press(`Control+${key}`);
    await expect(options.nth(index)).toHaveAttribute('aria-selected', 'true');
    await expect(search).toHaveValue('theme');
    await expect(search).toBeFocused();
  }
  await search.fill('zzzzzzzz');
  await expect(options).toHaveCount(0);
  await page.keyboard.press('Control+p');
  await expect(search).toBeFocused();
  await search.press('Escape');
  await expect(editor).toHaveText('Printable draft');
  expect(prints).toEqual([]);
});

test('editor shortcuts cycle scopes, restore focus and guard unsaved edits', async ({ page }) => {
  const { editor, palette, search } = await newDraft(page);
  await editor.fill('Do not lose this draft');
  await editor.press('Meta+k');
  await expect(search).toBeFocused();
  await search.press('Shift+Tab');
  await expect(palette.getByRole('button', { name: 'History' })).toHaveAttribute('aria-pressed', 'true');
  await search.press('Tab');
  await search.press('Tab');
  await expect(palette.getByRole('button', { name: 'Actions' })).toHaveAttribute('aria-pressed', 'true');
  await search.press('ArrowUp');
  await expect(palette.getByRole('option', { selected: true })).toContainText('Disable fit');
  await search.press('ArrowDown');
  await expect(palette.getByRole('option', { selected: true })).toContainText('New label');
  await search.press('Escape');
  await expect(editor).toBeFocused();
  await editor.press('Control+k');
  await search.press('Control+k');
  await expect(editor).toBeFocused();
  await editor.press('Control+k');
  await search.fill('new label');
  expect(await cancelConfirmation(page, () => search.press('Enter'))).toMatch(/discard/i);
  await expect(palette).toBeHidden();
  await expect(editor).toHaveText('Do not lose this draft');
});

test('search previews, open templates and labels, and guard temporary values without fetching the library', async ({ page, request }) => {
  const create = async (kind: string, name: string, text: string) => {
    const response = await request.post('/api/labels', { data: { kind, name, text } });
    expect(response.ok()).toBeTruthy();
    return response.json();
  };
  const template = await create('template', 'Palette parcel', '{{trackingNumber}}');
  const label = await create('label', 'Palette pantry', 'Café supplies');
  const collections: string[] = [];
  page.on('request', req => {
    if (req.method() === 'GET' && new URL(req.url()).pathname === '/api/labels') collections.push(req.url());
  });
  const { editor, palette, search } = await newDraft(page);
  const trigger = page.getByRole('button', { name: 'Search commands and labels' });
  await trigger.click();
  await search.fill('trckngn');
  await palette.getByRole('option', { name: /Templates: Palette parcel/ }).click();
  await expect(page).toHaveURL(`/template/${template.id}`);
  await expect(editor).toHaveText('{{trackingNumber}}');
  const tracking = page.getByLabel('Value for trackingNumber');
  await tracking.fill('ABC123');
  await trigger.click();
  await search.fill('copy api');
  await expect(palette.getByRole('option', { name: /Copy API command/ })).toBeVisible();
  await search.fill('cafe supplies');
  await expect(palette.getByRole('option', { selected: true }).locator('mark')).toHaveText('Café supplies');
  expect(await cancelConfirmation(page, () => search.press('Enter'))).toMatch(/discard/i);
  await expect(page).toHaveURL(`/template/${template.id}`);
  await expect(tracking).toHaveValue('ABC123');
  await tracking.clear();
  await trigger.click();
  await search.fill('cafe supplies');
  await search.press('Enter');
  await expect(page).toHaveURL(`/label/${label.id}`);
  await expect(editor).toHaveText('Café supplies');
  expect(collections).toEqual([]);
});

test('one Save action follows the variables and moves the same record between sections', async ({ page, request }) => {
  const { editor, palette, search } = await newDraft(page);
  const name = 'Reusable parcel';
  const save = page.locator('.titleSaveButton');
  const row = page.locator('.savedRowMain').filter({ hasText: name });
  await page.locator('.titleInput').fill(name);
  await editor.fill('Parcel');
  await expect(save).toHaveCount(1);
  await expect(save).toHaveText('Save Label');
  await save.click();
  await expect(page).toHaveURL(/\/label\/\d+$/);
  const id = page.url().split('/').pop();
  await expect(row).toHaveCount(1);
  await editor.fill('Parcel {{to}');
  await expect(save).toHaveText('Save Label');
  await editor.fill('Parcel {{to}}');
  await expect(save).toHaveText('Save Template');
  await editor.press('Control+k');
  await search.fill('save');
  await expect(palette.getByRole('option', { name: /^Actions: Save/ })).toHaveAccessibleName('Actions: Save Template');
  await search.press('Enter');
  await expect(page).toHaveURL(`/template/${id}`);
  await expect(page.locator('.compactList').getByText(name)).toBeVisible();
  await expect(row).toHaveCount(1);
  await page.goto(`/label/${id}`);
  await expect(page).toHaveURL(`/template/${id}`);
  await expect(editor).toHaveText('Parcel {{to}}');
  await editor.fill('Parcel {{to}} {{from}}');
  await save.click();
  await expect(row).toContainText('{{from}}');
  await editor.fill('Parcel for Ada');
  await expect(save).toHaveText('Save Label');
  await page.locator('.titleInput').press('Enter');
  await expect(page).toHaveURL(`/label/${id}`);
  await expect(row).toHaveCount(1);
  await expect(page.locator('.savedList:not(.compactList)').getByText(name)).toBeVisible();
  await expect(page.locator('.curlPanel')).toBeVisible();
  expect(await (await request.get(`/api/labels/${id}`)).json()).toMatchObject({ kind: 'label', text: 'Parcel for Ada' });
  await request.delete(`/api/labels/${id}`);
});

test('first save guards temporary values and Reset variables preserves placeholders', async ({ page }) => {
  const { editor, palette, search } = await newDraft(page);
  const source = 'Hello {{name}} in {{city}}';
  await editor.fill(source);
  await page.getByRole('textbox', { name: 'Label name', exact: true }).fill('Palette greeting');
  const name = page.getByLabel('Value for name');
  const city = page.getByLabel('Value for city');
  const widgets = editor.locator('.templateValuePreview');
  const reset = palette.getByRole('option', { name: 'Actions: Reset variables' });
  await name.fill('Ada');
  await city.fill('London');
  await expect(widgets).toHaveText(['Ada', 'London']);
  await city.press('Control+k');
  await search.fill('save template');
  expect(await cancelConfirmation(page, () => search.press('Enter'))).toMatch(/clear/i);
  await expect(page).toHaveURL('/new');
  await expect(widgets).toHaveText(['Ada', 'London']);
  await city.press('Control+k');
  await search.fill('reset variables');
  await expect(reset).toHaveAttribute('aria-selected', 'true');
  await search.press('Enter');
  await expect(palette).toBeHidden();
  await expect(name).toHaveValue('');
  await expect(city).toHaveValue('');
  await expect(widgets).toHaveCount(0);
  await expect(editor.locator('.templatePlaceholderPreview')).toHaveCount(0);
  await expect(editor).toHaveText(source);
  await city.press('Control+k');
  await search.fill('reset variables');
  await expect(reset).toHaveCount(0);
  await search.press('Escape');
  await name.fill('   ');
  await name.press('Control+k');
  await search.fill('reset variables');
  await expect(reset).toHaveAttribute('aria-selected', 'true');
  await search.press('Enter');
  await expect(name).toHaveValue('');
});

test('history loads summaries on demand and inspects one snapshot without printing or replacing edits', async ({ page }) => {
  const entries = Array.from({ length: 200 }, (_, index) => ({
    id: 205 - index, name: `Printed label ${205 - index}`, text: `Frozen text ${205 - index}`,
    quantity: 3, slot: 'Left', printedAt: '2026-11-11T22:00:00.000Z', sourceKind: 'template'
  }));
  await page.route('**/api/history?*', route => {
    const limit = Number(new URL(route.request().url()).searchParams.get('limit'));
    return route.fulfill({ json: { entries: entries.slice(0, limit) } });
  });
  await page.route('**/api/history/100', route => route.fulfill({ json: { entry: {
    ...entries.find(entry => entry.id === 100), fitMode: 'shrink',
    content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Frozen text 100' }] }] },
    source: { kind: 'template', content: { type: 'doc' }, values: { name: 'Ada' } }
  } } }));
  await page.route('**/api/history/100/preview', route => route.fulfill({
    contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="79" height="252"/>'
  }));
  const requests: string[] = [];
  page.on('request', req => {
    const url = new URL(req.url());
    if (url.search === '?limit=200' || /\/history\/\d+$/.test(url.pathname) || req.method() === 'POST') {
      requests.push(url.pathname + url.search);
    }
  });
  const { editor, palette, search } = await newDraft(page);
  await editor.fill('Unfinished');
  await expect(page.locator('.recentPrint')).toHaveCount(2);
  expect(requests).toEqual([]);
  await editor.press('Control+k');
  await palette.getByRole('button', { name: 'History' }).click();
  await expect(palette.getByRole('option')).toHaveCount(200);
  await search.fill('Frozen text 100');
  await expect(palette.getByRole('option', { selected: true })).toHaveAccessibleName(/History: Printed label 100,/);
  await search.press('Enter');
  const detail = page.getByRole('dialog', { name: 'Print history' });
  await expect(detail.getByRole('heading', { name: 'Printed label 100' })).toBeVisible();
  await expect(detail.getByRole('button', { name: 'Reprint 1 label' })).toBeVisible();
  const clone = detail.getByRole('button', { name: 'Use as new label' });
  expect(await cancelConfirmation(page, () => clone.click())).toMatch(/discard/i);
  await expect(detail).toBeVisible();
  await detail.getByRole('button', { name: 'Close print history' }).click();
  await expect(editor).toHaveText('Unfinished');
  expect(requests).toEqual(['/api/history?limit=200', '/api/history/100']);
});

test('desktop title text stays aligned with Save at rest, on hover and on focus', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const { editor } = await newDraft(page);
  const title = page.getByRole('textbox', { name: 'Label name', exact: true });
  const save = page.getByRole('button', { name: 'Save Label', exact: true });
  const checkAlignment = async (state: string) => {
    const textLeft = await title.evaluate(input => {
      const style = getComputedStyle(input);
      return input.getBoundingClientRect().left + parseFloat(style.borderLeftWidth) + parseFloat(style.paddingLeft);
    });
    const saveLeft = await save.evaluate(button => button.getBoundingClientRect().left);
    expect.soft(Math.abs(textLeft - saveLeft), state).toBeLessThanOrEqual(1);
  };

  await editor.focus();
  await page.mouse.move(0, 0);
  await checkAlignment('rest');
  await title.hover();
  await checkAlignment('hover');
  await page.mouse.move(0, 0);
  await title.fill('Parcel');
  await expect(title).toBeFocused();
  await checkAlignment('focus');
});

test('selected scopes have small corners and results have a straight neutral 3px bar', async ({ page }) => {
  const { editor, palette } = await newDraft(page);
  await editor.press('Control+k');
  const scopes = palette.getByRole('group', { name: 'Search scope' });
  const selected = scopes.getByRole('button', { pressed: true });
  await expect(selected).toHaveCSS('border-radius', '4px');
  await scopes.getByRole('button', { name: 'Actions' }).click();
  await expect(selected).toHaveAccessibleName('Actions');
  await expect(selected).toHaveCSS('border-radius', '4px');

  const result = palette.getByRole('option', { selected: true });
  await expect(result).toHaveCSS('border-radius', '2px 8px 8px 2px');
  // Have the browser serialize both gradients, including the theme's computed colors.
  const bar = await palette.evaluate(dialog => {
    const probe = document.createElement('span');
    probe.style.backgroundImage = 'linear-gradient(to right, var(--foreground) 3px, var(--selection) 3px)';
    dialog.append(probe);
    const image = getComputedStyle(probe).backgroundImage;
    probe.remove();
    return image;
  });
  expect(bar).not.toBe('none');
  await expect(result).toHaveCSS('background-image', bar);
  await expect(result).toHaveCSS('background-size', 'auto');
});

test('desktop Search and theme controls align and share styling in both themes', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const search = page.getByRole('button', { name: 'Search commands and labels' });
  const theme = page.locator('.themeTrigger');
  const measure = (control: Locator) => control.evaluate(button => {
    const { top, bottom, height } = button.getBoundingClientRect();
    const icon = button.querySelector('svg')!.getBoundingClientRect();
    const style = getComputedStyle(button);
    return {
      top, bottom, height, center: top + height / 2, iconCenter: icon.top + icon.height / 2,
      border: style.border, radius: style.borderRadius, fill: style.backgroundColor,
      color: style.color, outline: style.outline, shadow: style.boxShadow
    };
  });
  await page.goto('/new');
  for (const mode of ['light', 'dark']) {
    await page.evaluate(mode => localStorage.setItem('livmo-theme', mode), mode);
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', mode);
    await expect(page.locator('.tiptapProse')).toBeVisible();
    await page.mouse.move(0, 0);
    for (const width of [1020, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(search.getByText('Search', { exact: true })).toBeVisible();
      await expect(search.locator('kbd')).toBeVisible();
      const resting = await measure(search);
      expect(resting.height).toBe(32);
      expect(resting.iconCenter).toBe(resting.center);
      expect(await measure(theme)).toEqual(resting);
    }
    await search.hover();
    const hovered = await measure(search);
    await theme.hover();
    expect(await measure(theme)).toEqual(hovered);
    await page.mouse.move(0, 0);
    await page.keyboard.press('Tab');
    await search.focus();
    const focused = await measure(search);
    await theme.focus();
    expect(await measure(theme)).toEqual(focused);

    await theme.click();
    const items = page.locator('.themeMenuList [role=menuitem]');
    const ink = await page.locator('body').evaluate(el => getComputedStyle(el).color);
    const checkIcon = async (item: Locator) => {
      await expect(item).toBeFocused();
      await expect(item).toHaveCSS('color', ink);
      await expect(item.locator('svg')).toHaveCSS('stroke', ink);
    };
    await items.nth(1).hover();
    await checkIcon(items.nth(1));
    await page.keyboard.press('ArrowDown');
    await checkIcon(items.nth(2));
    await page.keyboard.press('Escape');
  }
});

test('mobile search fits the viewport and applies the selected theme', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  const { palette } = await newDraft(page);
  const trigger = page.getByRole('button', { name: 'Search commands and labels' });
  const menu = page.getByRole('button', { name: 'Open saved labels menu' });
  const title = page.getByRole('textbox', { name: 'Label name', exact: true });
  await expect(menu).toBeVisible();
  await expect(title).toBeVisible();
  await expect(trigger).toBeInViewport({ ratio: 1 });
  const searchLeft = await trigger.evaluate(button => button.getBoundingClientRect().left);
  for (const control of [menu, title]) {
    const right = await control.evaluate(el => el.getBoundingClientRect().right);
    expect(right).toBeLessThanOrEqual(searchLeft);
  }
  await trigger.click();
  expect(await palette.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await palette.getByRole('button', { name: 'Actions' }).click();
  await palette.getByRole('option', { name: /Use dark theme/ }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(palette).toBeHidden();
});
