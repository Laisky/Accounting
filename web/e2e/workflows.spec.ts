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
  await page.locator('button.mobilePrimaryButton', { hasText: 'Set up default accounts' }).click();
  await expect(page.getByText('Default accounts ready.')).toBeVisible();
}
async function upload(page: Page, name: string, contents: string) {
  await page.goto('/imports');
  await expect(page.getByRole('region', { name: 'Import data' })).toBeVisible();
  await page
    .getByLabel('Upload Wacai export file')
    .setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(contents) });
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  await expect(page.getByText('File uploaded. Review before importing.')).toBeVisible();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
}
test('Wacai incremental overlapping CSV imports create only new entries', async ({ page }) => {
  test.setTimeout(60000);
  await signIn(page);
  await upload(page, 'wacai-first.csv', header + row);
  await expect(page.getByText('Imported: 1 · Skipped: 0')).toBeVisible();
  await upload(page, 'wacai-overlap.csv', header + row2 + row);
  await expect(page.getByText('Imported: 1 · Skipped: 1')).toBeVisible();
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
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  const review = page.getByRole('region', { name: 'Account review' });
  await expect(review).toBeVisible();
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
  await review.getByLabel('Household · USD · Source · Blank in source').selectOption('$placeholder');
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
  await review.getByLabel('Household · USD · Destination · Blank in source').selectOption('$placeholder');
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText('Imported: 2 · Skipped: 0')).toBeVisible();
  await page.goto('/home');
  await expect(page.getByRole('region', { name: 'Transactions' }).getByText('Synthetic missing source')).toHaveCount(1);
  await expect(
    page.getByRole('region', { name: 'Transactions' }).getByText('Synthetic missing destination'),
  ).toHaveCount(1);
});

test('Wacai reuses approved account grouping and confirms exact distinct transfer legs', async ({ page }) => {
  test.setTimeout(90000);
  await signIn(page);
  async function stage(name: string, contents: string) {
    await page.goto('/imports');
    await page
      .getByLabel('Upload Wacai export file')
      .setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(contents) });
    await page.getByRole('button', { name: 'Upload', exact: true }).click();
    await expect(page.getByText('File uploaded. Review before importing.')).toBeVisible();
  }
  const a = '2026-07-01,expense,1.00,USD,,Dining,Household,Self,Market,Synthetic mapping a,food\n';
  const b = '2026-07-02,expense,2.00,USD,,Dining,Household,Self,Market,Synthetic mapping b,food\n';
  await stage('mapping-first.csv', header + a);
  const review = page.getByRole('region', { name: 'Account review' });
  await expect(review).toBeVisible();
  await review.getByLabel('Household · USD · Source · Blank in source').selectOption('$placeholder');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText('Imported: 1 · Skipped: 0')).toBeVisible();
  await stage('mapping-overlap.csv', header + a + b);
  await expect(review).toBeVisible();
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText('Imported: 1 · Skipped: 1')).toBeVisible();
  await stage(
    'distinct-transfer.csv',
    header +
      '2026-07-03,transfer,72.00,CNY,"Synthetic source:-72,Synthetic destination:+10",,Household,Self,,Synthetic distinct transfer,\n',
  );
  const transfer = page.getByRole('region', { name: 'Review transfer amounts' });
  await expect(transfer).toBeVisible();
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
  await transfer.getByLabel('Destination currency').selectOption('USD');
  await expect(transfer.getByRole('button', { name: 'Confirm transfer' })).toBeDisabled();
  await transfer.getByRole('checkbox', { name: 'I confirm no separate fee or adjustment is included' }).check();
  await transfer.getByRole('button', { name: 'Confirm transfer' }).click();
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText('Imported: 1 · Skipped: 0')).toBeVisible();
  const books = await (await page.request.get('/api/v1/books')).json();
  const book = books.items[0];
  const entries = await (await page.request.get('/api/v1/books/' + book.id + '/entries?page=1&page_size=100')).json();
  const entry =
    entries.items?.find((x: { note: string }) => x.note === 'Synthetic distinct transfer') ??
    entries.entries?.find((x: { note: string }) => x.note === 'Synthetic distinct transfer');
  expect(entry.transferLegs).toMatchObject({
    sourceAmountCents: 7200,
    sourceCurrency: 'CNY',
    destinationAmountCents: 1000,
    destinationCurrency: 'USD',
    reportingAmountCents: 1000,
    reportingCurrency: 'USD',
    feeTreatment: 'none',
  });
});
