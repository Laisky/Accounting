import { expect, test, type Page } from '@playwright/test';
import { registerAndSignIn } from './helpers';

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
  await expect(page.getByText('File uploaded.')).toBeVisible();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
}
test('Wacai incremental overlapping CSV imports create only new entries', async ({ page }) => {
  test.setTimeout(60000);
  await signIn(page);
  await upload(page, 'wacai-first.csv', header + row);
  await expect(page.getByText('Imported: 1 · Already imported: 0')).toBeVisible();
  await upload(page, 'wacai-overlap.csv', header + row2 + row);
  await expect(page.getByText('Imported: 1 · Already imported: 1')).toBeVisible();
  await page.goto('/home');
  await expect(page.getByRole('region', { name: 'Transactions' }).getByText('Synthetic first')).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Transactions' }).getByText('Synthetic second')).toHaveCount(1);
});

test('Wacai missing ordinary account is automatic but missing transfer destination requires explicit review', async ({
  page,
}) => {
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
  await review.getByLabel('Household · USD · Destination · Blank in source').selectOption('$placeholder');
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText('Imported: 2 · Already imported: 0')).toBeVisible();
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
    await expect(page.getByText('File uploaded.')).toBeVisible();
  }
  const a = '2026-07-01,expense,1.00,USD,,Dining,Household,Self,Market,Synthetic mapping a,food\n';
  const b = '2026-07-02,expense,2.00,USD,,Dining,Household,Self,Market,Synthetic mapping b,food\n';
  await stage('mapping-first.csv', header + a);
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText('Imported: 1 · Already imported: 0')).toBeVisible();
  await stage('mapping-overlap.csv', header + a + b);
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText('Imported: 1 · Already imported: 1')).toBeVisible();
  await stage(
    'distinct-transfer.csv',
    header +
      '2026-07-03,transfer,72.00,CNY,"Synthetic source:-72,Synthetic destination:+10",,Household,Self,,Synthetic distinct transfer,\n',
  );
  const transfer = page.getByRole('region', { name: 'Review transfer amounts' });
  await expect(transfer).toBeVisible();
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
  await transfer.getByLabel('Destination currency').selectOption('EUR');
  await expect(transfer.getByRole('button', { name: 'Confirm transfer' })).toBeEnabled();
  await expect(transfer.getByText('No exact converted amount is known.', { exact: false })).toBeVisible();
  await transfer.getByRole('button', { name: 'Confirm transfer' }).click();
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText('Imported: 1 · Already imported: 0')).toBeVisible();
  const books = await (await page.request.get('/api/v1/books')).json();
  const book = books.items[0];
  const entries = await (await page.request.get('/api/v1/books/' + book.id + '/entries?page=1&page_size=100')).json();
  const entry =
    entries.items?.find((x: { note: string }) => x.note === 'Synthetic distinct transfer') ??
    entries.entries?.find((x: { note: string }) => x.note === 'Synthetic distinct transfer');
  const ledgerRows = entries.items ?? entries.entries;
  const mappedA = ledgerRows.find((row: { note: string }) => row.note === 'Synthetic mapping a');
  const mappedB = ledgerRows.find((row: { note: string }) => row.note === 'Synthetic mapping b');
  expect(mappedA.accountId).toBeTruthy();
  expect(mappedB.accountId).toBe(mappedA.accountId);
  expect(entry.transferLegs).toMatchObject({
    sourceAmountCents: 7200,
    sourceCurrency: 'CNY',
    destinationAmountCents: 1000,
    destinationCurrency: 'EUR',
    reportingAmountCents: null,
    reportingCurrency: 'USD',
    feeTreatment: 'unclassified',
    valuationStatus: 'unknown',
  });
});

test('source-determined refunds, informational zero rows and exact transfer legs import without manual review', async ({
  page,
}) => {
  test.setTimeout(90000);
  await signIn(page);
  await page.goto('/imports');
  await page.getByLabel('Upload Wacai export file').setInputFiles({
    name: 'synthetic-native-interpretation.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      header +
        '2026-07-01,transfer,72.00,CNY,"Source CNY:-72,Destination USD:+10",,Household,Self,,Synthetic known native,\n' +
        '2026-07-02,expense,-12.30,USD,Cash,Groceries,Household,Self,,Synthetic refund,\n' +
        '2026-07-03,expense,0.00,USD,,Groceries,Household,Self,,Synthetic zero,\n' +
        '2026-07-04,transfer,75.00,CNY,"Source CNY:-75,Destination EUR:+10",,Household,Self,,Synthetic unknown native,\n',
    ),
  });
  const accountPlan = page.waitForResponse(
    (response) => response.url().endsWith('/account-plan') && response.request().method() === 'POST' && response.ok(),
  );
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  const plan = await (await accountPlan).json();
  expect(plan).toMatchObject({
    unresolvedCount: 0,
    automaticRefundCount: 1,
    informationalZeroCount: 1,
    automaticTransferCount: 2,
  });
  expect(plan.monetaryIssues ?? []).toEqual([]);
  const checklist = page.getByRole('region', { name: 'Import summary' });
  const confirm = checklist.getByRole('button', { name: 'Import', exact: true });
  await expect(confirm).toBeEnabled();
  await expect(checklist.getByText('Automatically handled')).toBeVisible();
  await expect(checklist.getByText('Refunds: 1', { exact: false })).toBeVisible();
  await expect(checklist.getByText('Transfers: 2', { exact: false })).toBeVisible();
  await expect(checklist.getByText('Zero-amount records: 1', { exact: false })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Review transfer amounts' })).toHaveCount(0);
  const book = (await (await page.request.get('/api/v1/books')).json()).items[0];
  const bookURL = '/api/v1/books/' + book.id + '/entries?page=1&page_size=100';
  const before = await (await page.request.get(bookURL)).json();
  expect((before.items ?? before.entries).length).toBe(0);
  const appliedResponse = page.waitForResponse(
    (response) => response.url().endsWith('/apply') && response.request().method() === 'POST' && response.ok(),
  );
  await confirm.click();
  const result = await (await appliedResponse).json();
  expect(result).toMatchObject({
    importedCount: 4,
    skippedCount: 0,
    automaticRefundCount: 1,
    informationalZeroCount: 1,
    automaticTransferCount: 2,
  });
  await expect(page.getByText('Imported: 4 · Already imported: 0')).toBeVisible();
  const data = await (await page.request.get(bookURL)).json();
  const entries = data.items ?? data.entries;
  expect(entries).toHaveLength(4);
  const byNote = (note: string) => entries.find((entry: { note: string }) => entry.note === note);
  expect(byNote('Synthetic refund')).toMatchObject({ type: 'refund', amountCents: 1230 });
  expect(byNote('Synthetic zero')).toMatchObject({ informational: true, amountCents: 0 });
  expect(byNote('Synthetic zero').accountId).toBeFalsy();
  expect(byNote('Synthetic known native').transferLegs).toMatchObject({
    sourceAmountCents: 7200,
    sourceCurrency: 'CNY',
    destinationAmountCents: 1000,
    destinationCurrency: 'USD',
    reportingAmountCents: 1000,
    reportingCurrency: 'USD',
    valuationStatus: 'known',
    feeTreatment: 'unclassified',
  });
  expect(byNote('Synthetic unknown native').transferLegs).toMatchObject({
    sourceAmountCents: 7500,
    sourceCurrency: 'CNY',
    destinationAmountCents: 1000,
    destinationCurrency: 'EUR',
    reportingAmountCents: null,
    reportingCurrency: 'USD',
    valuationStatus: 'unknown',
    feeTreatment: 'unclassified',
  });
});

test('first import suggests a ledger without creating one until explicitly requested', async ({ page }) => {
  await registerAndSignIn(page, 'first-import-ledger');
  await page.goto('/imports');
  const books = async () => (await (await page.request.get('/api/v1/books')).json()).items;
  expect(await books()).toHaveLength(0);
  await page.getByLabel('Upload Wacai export file').setInputFiles({
    name: 'synthetic-first-ledger.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(header + row),
  });
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  const checklist = page.getByRole('region', { name: 'Import summary' });
  await expect(checklist.getByRole('button', { name: 'Choose or create a destination ledger' })).toBeVisible();
  await expect(checklist.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
  expect(await books()).toHaveLength(0);
  await expect(page.getByText('Suggested ledger: Household')).toBeVisible();
  await page.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(checklist.getByRole('button', { name: 'Import', exact: true })).toBeEnabled();
  expect(await books()).toHaveLength(1);
  await checklist.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText('Imported: 1 · Already imported: 0')).toBeVisible();
});
