import { expect, test } from '@playwright/test';
import { registerAndSignIn } from './helpers';

test('Wacai overlapping imports use canonical categories and localize without changing IDs', async ({ page }) => {
  test.setTimeout(120000);
  await registerAndSignIn(page, 'wacai-catalog');
  await page.goto('/accounts');
  await page.getByRole('button', { name: 'Set up default accounts' }).click();
  await expect(page.getByText('Default accounts ready.')).toBeVisible();

  const header = 'date,type,amount,currency,account,category,book,member,merchant,note,tags\n';
  const first = '2026-07-01,expense,12.30,USD,Cash,餐饮/饮料水果,Household,Self,Market,Synthetic drink,food\n';
  const second = '2026-07-02,expense,20.00,USD,Cash,购物/文具玩具,Household,Self,Market,Synthetic stationery,\n';
  for (const [index, contents] of [first, first + second].entries()) {
    await page.goto('/imports');
    await page.getByLabel('Upload Wacai export file').setInputFiles({
      name: `catalog-${index}.csv`,
      mimeType: 'text/csv',
      buffer: Buffer.from(header + contents),
    });
    const planResponse = page.waitForResponse(
      (response) => response.url().endsWith('/account-plan') && response.request().method() === 'POST' && response.ok(),
    );
    await page.getByRole('button', { name: 'Upload', exact: true }).click();
    expect(await (await planResponse).json()).toMatchObject({ candidateCount: 1, alreadyImportedCount: index });
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(page.getByText(`Imported: 1 · Already imported: ${index}`)).toBeVisible();
  }

  const book = (await (await page.request.get('/api/v1/books')).json()).items[0];
  const readEntries = async () => {
    const response = await page.request.get(`/api/v1/books/${book.id}/entries?page_size=100`);
    expect(response.ok()).toBeTruthy();
    const data = await response.json();
    return data.items ?? data.entries;
  };
  const entries = await readEntries();
  expect(entries.filter((entry: { note: string }) => entry.note.startsWith('Synthetic '))).toHaveLength(2);
  await page.goto('/record');
  const shortcuts = page.locator('.categoryShortcutScroll');
  await expect(shortcuts.getByText('Drinks & Fruit', { exact: true })).toBeVisible();
  await expect(shortcuts.getByText('Stationery & Toys', { exact: true })).toBeVisible();
  await expect(shortcuts.getByText('饮料水果', { exact: true })).toHaveCount(0);

  await page.evaluate(() => window.localStorage.setItem('i18nextLng', 'zh'));
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh');
  await expect(shortcuts.getByText('饮料水果', { exact: true })).toBeVisible();
  await expect(shortcuts.getByText('文具玩具', { exact: true })).toBeVisible();
  expect(await readEntries()).toEqual(entries);
});
