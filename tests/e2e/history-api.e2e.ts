import { test, expect } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';

// This server uses an in-memory DB and offline USB encoding.
// Rendering and all HTTP/SQLite paths are real; no physical printer is contacted.
test('API derives kind and prints fixed labels by name or ID', async ({ request }) => {
  const name = 'Fixed parcel test';
  const create = async () => (await request.post('/api/labels', { data: { kind: 'template', name, text: 'Fragile' } })).json();
  const label = await create();
  expect(label.kind).toBe('label');
  const byName = () => request.post('/api/templates/print', { data: { name, dryRun: true } });
  expect(await (await byName()).json()).toMatchObject({ dryRun: true, variables: [], template: { id: label.id } });
  const path = `/api/templates/${label.id}/print`;
  const result = await (await request.post(path, { data: { dryRun: true } })).json();
  expect(result).toMatchObject({ dryRun: true, variables: [] });
  const duplicate = await create();
  expect((await byName()).status()).toBe(409);
  await request.delete(`/api/labels/${duplicate.id}`);
  const update = await request.put(`/api/labels/${label.id}`, { data: { name, kind: 'label', text: 'For {{name}}' } });
  expect(await update.json()).toMatchObject({ id: label.id, kind: 'template' });
  expect(await (await request.get('/api/templates')).json()).toContainEqual(expect.objectContaining({ id: label.id, variables: ['name'] }));
  expect((await byName()).status()).toBe(400);
  await request.delete(`/api/labels/${label.id}`);
});

test('template API history keeps its version and frozen PDF after edit and deletion', async ({ request }) => {
  const content = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Hello {{name}}', marks: [{ type: 'bold' }, { type: 'textStyle', attrs: { fontFamily: 'Courier', fontSize: 18 } }] }] }] };
  const create = await request.post('/api/labels', { data: { kind: 'template', name: 'Immutable template', content } });
  expect(create.ok()).toBe(true);
  const template = await create.json();
  const before = await (await request.get('/api/history?limit=200')).json();
  const dry = await request.post(`/api/templates/${template.id}/print`, { data: { values: { name: 'DryRun' }, dryRun: true } });
  expect(dry.ok()).toBe(true);
  expect((await (await request.get('/api/history?limit=200')).json()).entries).toHaveLength(before.entries.length);

  const print = await request.post(`/api/templates/${template.id}/print`, { data: { values: { name: 'Ada' }, quantity: 3, slot: 'Right' } });
  expect(print.ok()).toBe(true);
  const result = await print.json();
  expect(result.historyId).toBeGreaterThan(0);
  const id = result.historyId;
  const pdfResponse = await request.get(`/api/history/${id}/pdf`);
  expect(pdfResponse.ok()).toBe(true);
  const originalPdf = await pdfResponse.body();
  expect((await PDFDocument.load(originalPdf)).getPageCount()).toBe(3);
  const preview = await request.get(`/api/history/${id}/preview`);
  expect(preview.headers()['content-type']).toContain('image/svg+xml');
  const originalSvg = await preview.text();
  expect(originalSvg).toContain('Ada');

  expect((await request.put(`/api/labels/${template.id}`, { data: { kind: 'template', name: 'Changed template', text: 'Entirely different {{name}}' } })).ok()).toBe(true);
  expect((await request.delete(`/api/labels/${template.id}`)).ok()).toBe(true);
  const { entry } = await (await request.get(`/api/history/${id}`)).json();
  expect(entry.name).toBe('Immutable template');
  expect(entry.text).toBe('Hello Ada');
  expect(entry.source.content).toEqual(content);
  expect(entry.source.values).toEqual({ name: 'Ada' });
  expect((await (await request.get(`/api/history/${id}/pdf`)).body()).equals(originalPdf)).toBe(true);
  expect(await (await request.get(`/api/history/${id}/preview`)).text()).toBe(originalSvg);

  const reprint = await request.post(`/api/history/${id}/print`, { data: { quantity: 1, slot: 'Left' } });
  expect(reprint.ok()).toBe(true);
  const repeat = await reprint.json();
  const repeatPdf = await (await request.get(`/api/history/${repeat.historyId}/pdf`)).body();
  expect((await PDFDocument.load(repeatPdf)).getPageCount()).toBe(1);
  expect(await (await request.get(`/api/history/${repeat.historyId}/preview`)).text()).toBe(originalSvg);
  expect((await (await request.get(`/api/history/${repeat.historyId}`)).json()).entry.reprintOfId).toBe(id);
});

test('using the same history item again restores its snapshot and saves a separate label', async ({ page, request }) => {
  await page.route('**/api/printer/status', (route) => route.fulfill({ json: { ok: true, status: 'Idle', jobCount: 0 } }));
  const source = await (await request.post('/api/labels', { data: { kind: 'template', name: 'Repeat clone source', text: 'Visitor {{name}}' } })).json();
  const original = await (await request.get(`/api/labels/${source.id}`)).json();
  const print = await (await request.post(`/api/templates/${source.id}/print`, { data: { values: { name: 'Repeat' } } })).json();
  const archive = await (await request.get(`/api/history/${print.historyId}`)).json();
  await page.goto(`/template/${source.id}`);
  const dialog = page.getByRole('dialog', { name: 'Print history', exact: true });
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await page.locator('.recentPrint').filter({ hasText: 'Repeat clone source' }).first().click();
    await dialog.getByRole('button', { name: 'Use as new label' }).click();
    await expect(dialog).not.toBeVisible();
    await expect(page).toHaveURL(`/new?history=${print.historyId}`);
    await expect(page.locator('.tiptap')).toHaveText('Visitor Repeat');
    await expect(page.getByRole('textbox', { name: 'Label name', exact: true })).toHaveValue('Repeat clone source');
    if (attempt === 0) {
      await page.locator('.tiptap').fill('Unsaved clone changes');
      await page.getByRole('textbox', { name: 'Label name', exact: true }).fill('Unsaved clone name');
    }
  }
  const savedResponse = page.waitForResponse((response) => response.url().endsWith('/api/labels') && response.request().method() === 'POST');
  await page.getByRole('button', { name: 'Save Label', exact: true }).click();
  const saved = await (await savedResponse).json();
  expect(saved.id).not.toBe(source.id);
  expect(saved.kind).toBe('label');
  expect(saved.text).toBe('Visitor Repeat');
  await expect(page).toHaveURL(`/label/${saved.id}`);
  await page.reload();
  await expect(page.locator('.tiptap')).toHaveText('Visitor Repeat');
  expect(await (await request.get(`/api/labels/${source.id}`)).json()).toEqual(original);
  expect(await (await request.get(`/api/history/${print.historyId}`)).json()).toEqual(archive);
});

test('UI printing adds a frozen template result to Recents and history survives reopening', async ({ page, request }, testInfo) => {
  await page.route('**/api/printer/status', (route) => route.fulfill({ json: { ok: true, status: 'Idle', jobCount: 0 } }));
  const content = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Visitor {{name}}' }] }] };
  const template = await (await request.post('/api/labels', { data: { kind: 'template', name: 'Visitor badges', content } })).json();
  await page.goto(`/template/${template.id}`);
  await page.getByRole('textbox', { name: 'Value for name', exact: true }).fill('Stella');
  await page.getByRole('button', { name: 'Increase print quantity' }).click();
  await page.getByRole('button', { name: 'Print', exact: true }).click();
  await expect(page.getByRole('status', { name: 'Print quantity 1', exact: true })).toBeVisible();
  await expect(page.locator('.recentPrint').first()).toContainText('Visitor Stella');
  await request.put(`/api/labels/${template.id}`, { data: { kind: 'template', name: 'Changed visitor badges', text: 'New layout {{name}}' } });
  await page.reload();
  await page.locator('.recentPrint').first().click();
  const dialog = page.getByRole('dialog', { name: 'Print history', exact: true });
  await expect(dialog.getByRole('heading', { name: 'Visitor badges', exact: true })).toBeVisible();
  await expect(dialog.getByText('Visitor Stella', { exact: true }).last()).toBeVisible();
  await expect.poll(() => dialog.getByRole('img', { name: 'Printed label snapshot' }).evaluate((image) => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('history-desktop.png') });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(dialog.getByRole('button', { name: 'Reprint 1 label' })).toBeVisible();
  expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('history-mobile.png') });
  await dialog.getByRole('button', { name: 'Use as new label' }).click();
  await expect(page.locator('.tiptap')).toHaveText('Visitor Stella');
  await expect(page.getByRole('textbox', { name: 'Value for name', exact: true })).toHaveCount(0);
  await request.delete(`/api/labels/${template.id}`);
});
