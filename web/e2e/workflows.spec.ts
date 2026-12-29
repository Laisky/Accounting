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

test('Wacai missing account sides must be deliberately resolved before any rows apply', async ({ page }) => {
  test.setTimeout(60000);
  await signIn(page);
  await page.goto('/imports');
  await page.getByLabel('Upload Wacai export file').setInputFiles({
    name: 'wacai-account-review.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      header +
        '2026-07-01,expense,15.00,USD,,Dining,Household,Self,Market,Synthetic missing source,food\n' +
        '2026-07-02,transfer,20.00,USD,Bank:-20,,Household,Self,,Synthetic missing destination,\n',
    ),
  });
  await page.getByRole('button', { name: 'Stage import' }).click();
  const review = page.getByRole('region', { name: 'Account review' });
  await expect(review).toBeVisible();
  await expect(page.getByRole('button', { name: 'Apply import' })).toBeDisabled();
  await review.getByLabel('Household · USD · Source · Blank in source').selectOption('$placeholder');
  await expect(page.getByRole('button', { name: 'Apply import' })).toBeDisabled();
  await review.getByLabel('Household · USD · Destination · Blank in source').selectOption('$placeholder');
  await expect(page.getByRole('button', { name: 'Apply import' })).toBeEnabled();
  await page.getByRole('button', { name: 'Apply import' }).click();
  await expect(page.getByText('Imported 2 rows, skipped 0.')).toBeVisible();
  await page.goto('/home');
  await expect(page.getByRole('region', { name: 'Transactions' }).getByText('Synthetic missing source')).toHaveCount(1);
  await expect(
    page.getByRole('region', { name: 'Transactions' }).getByText('Synthetic missing destination'),
  ).toHaveCount(1);
});
