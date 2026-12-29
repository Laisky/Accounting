import { expect, test, type Page } from '@playwright/test';

const header = 'date,type,amount,currency,account,category,book,member,merchant,note,tags\n';
const row = '2026-07-01,expense,12.30,USD,Cash,Dining,Household,Self,Market,Synthetic first,food\n';
const row2 = '2026-07-02,expense,20.00,USD,Cash,Dining,Household,Self,Market,Synthetic second,food\n';

async function signIn(page: Page) {
  const email = `workflow-${Date.now()}-${Math.random().toString(36).slice(2)}@example.test`;
  const password = 'correct horse battery staple';
  expect((await page.request.post('/api/v1/auth/register', { data: { email, password } })).status()).toBe(201);
  expect((await page.request.post('/api/v1/auth/login', { data: { email, password } })).status()).toBe(200);
  await page.goto('/accounts');
  await expect(page.getByRole('region', { name: 'Accounts', exact: true })).toBeVisible();
  await page.locator('button.mobilePrimaryButton', { hasText: 'Prepare account' }).click();
  await expect(page.getByText('Account ready.')).toBeVisible();
}
async function upload(page: Page, name: string, contents: string) {
  await page.goto('/imports');
  await expect(page.getByRole('region', { name: 'Import data' })).toBeVisible();
  await page
    .getByLabel('Upload Wacai export file')
    .setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(contents) });
  await page.getByRole('button', { name: 'Stage import' }).click();
  await expect(page.getByText('Import staged')).toBeVisible();
  await page.getByRole('button', { name: 'Apply import' }).click();
}
test('Wacai incremental overlapping CSV imports create only new entries', async ({ page }) => {
  test.setTimeout(60000);
  await signIn(page);
  await upload(page, 'wacai-first.csv', header + row);
  await expect(page.getByText('Imported 1 rows, skipped 0.')).toBeVisible();
  await upload(page, 'wacai-overlap.csv', header + row2 + row);
  await expect(page.getByText('Imported 1 rows, skipped 1.')).toBeVisible();
  await page.goto('/home');
  await expect(page.getByRole('region', { name: 'Transactions' }).getByText('Synthetic first')).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Transactions' }).getByText('Synthetic second')).toHaveCount(1);
});
