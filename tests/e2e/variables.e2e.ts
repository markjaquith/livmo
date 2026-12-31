import { expect, test } from '@playwright/test';

test('formatting a filled variable affects only the selected occurrence', async ({ page }) => {
  await page.goto('/new');
  const editor = page.locator('.tiptapProse');
  await editor.fill('Hi {{line1}} and {{line1}}!');
  const field = page.getByLabel('Value for line1');
  await field.fill('The New Yorker');
  const values = editor.locator('.templateValuePreview');
  await values.last().click();
  const italic = page.getByRole('button', { name: 'Italic', exact: true });
  await expect(italic).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(italic).toBeHidden();
  await values.last().click();
  await italic.click();
  await expect(values.first()).toHaveCSS('font-style', 'normal');
  await expect(values.last()).toHaveCSS('font-style', 'italic');
  await page.getByLabel('Font family', { exact: true }).selectOption('Courier');
  await field.fill('Different text');
  await expect(values.last()).toHaveCSS('font-family', /Courier/);
  await expect(values.last()).toHaveCSS('font-style', 'italic');
  await field.clear();
  await expect(editor).toHaveText('Hi {{line1}} and {{line1}}!');
  await expect(editor.locator('em')).toHaveText('{{line1}}');
});
