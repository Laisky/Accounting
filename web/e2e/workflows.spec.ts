import { expect, test, type Page } from '@playwright/test';
import { chooseDropdown, openDropdown, registerAndSignIn } from './helpers';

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
async function upload(
  page: Page,
  name: string,
  contents: string,
  expected?: { candidateCount: number; alreadyImportedCount: number },
) {
  await page.goto('/imports');
  await expect(page.getByRole('region', { name: 'Import data' })).toBeVisible();
  await page
    .getByLabel('Upload Wacai export file')
    .setInputFiles({ name, mimeType: 'text/csv', buffer: Buffer.from(contents) });
  const planResponse = expected
    ? page.waitForResponse(
        (response) =>
          response.url().endsWith('/account-plan') && response.request().method() === 'POST' && response.ok(),
      )
    : undefined;
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  await expect(page.getByText('File uploaded.')).toBeVisible();
  if (expected && planResponse) {
    expect(await (await planResponse).json()).toMatchObject(expected);
    const counts = page.getByRole('region', { name: 'Import summary' }).locator('.importReviewCounts');
    await expect(counts.getByText('New', { exact: true }).locator('..').locator('dd')).toHaveText(
      String(expected.candidateCount),
    );
    await expect(counts.getByText('Already imported', { exact: true }).locator('..').locator('dd')).toHaveText(
      String(expected.alreadyImportedCount),
    );
  }
  await page.getByRole('button', { name: 'Import', exact: true }).click();
}
test('Wacai incremental overlapping CSV imports create only new entries', async ({ page }) => {
  test.setTimeout(60000);
  await signIn(page);
  await upload(page, 'wacai-first.csv', header + row, { candidateCount: 1, alreadyImportedCount: 0 });
  await expect(page.getByText('Imported: 1 · Already imported: 0')).toBeVisible();
  await upload(page, 'wacai-overlap.csv', header + row2 + row, { candidateCount: 1, alreadyImportedCount: 1 });
  await expect(page.getByText('Imported: 1 · Already imported: 1')).toBeVisible();
  await page.goto('/home');
  await expect(page.getByRole('region', { name: 'Transactions' }).getByText('Synthetic first')).toHaveCount(1);
  await expect(page.getByRole('region', { name: 'Transactions' }).getByText('Synthetic second')).toHaveCount(1);
});

test('Wacai missing ordinary account and exact one-sided transfer automatically preserve unassigned facts', async ({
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
  await expect(page.getByRole('region', { name: 'Account review' })).toHaveCount(0);
  await expect(page.getByText(/Account sides kept unassigned/)).toBeVisible();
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
  await chooseDropdown(transfer.getByLabel('Receiving currency'), 'EUR');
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

async function verifyIndependentLedgerEntries(page: Page, firstId: string, secondId: string) {
  async function entries(bookId: string) {
    const response = await page.request.get('/api/v1/books/' + bookId + '/entries?page=1&page_size=100');
    expect(response.ok()).toBeTruthy();
    const data = await response.json();
    return data.items ?? data.entries;
  }
  const first = await entries(firstId);
  const second = await entries(secondId);
  expect(first).toHaveLength(1);
  expect(second).toHaveLength(1);
  expect(first[0]).toMatchObject({
    bookId: firstId,
    amountCents: 1230,
    accountCurrency: 'USD',
    transactionCurrency: 'USD',
  });
  expect(second[0]).toMatchObject({
    bookId: secondId,
    amountCents: 1230,
    accountCurrency: 'USD',
    transactionCurrency: 'USD',
  });
  expect(first[0].id).not.toBe(second[0].id);
  expect(first[0].accountId).not.toBe(second[0].accountId);
  const data = await (await page.request.get('/api/v1/accounts?page=1&page_size=100')).json();
  const firstAccount = data.items.find((account: { id: string }) => account.id === first[0].accountId);
  const secondAccount = data.items.find((account: { id: string }) => account.id === second[0].accountId);
  expect(firstAccount?.currency).toBe('USD');
  expect(secondAccount?.currency).toBe('USD');
  expect(firstAccount?.sharedBookIds).toContain(firstId);
  expect(firstAccount?.sharedBookIds).not.toContain(secondId);
  expect(secondAccount?.sharedBookIds).toContain(secondId);
  expect(secondAccount?.sharedBookIds).not.toContain(firstId);
}

test('exact full replay has no Import action; changing destination replans and completed state stays scoped', async ({
  page,
}) => {
  test.setTimeout(90000);
  await signIn(page);
  await upload(page, 'synthetic-replay.csv', header + row, { candidateCount: 1, alreadyImportedCount: 0 });
  await expect(page.getByText('Imported: 1 · Already imported: 0')).toBeVisible();
  const firstBook = (await (await page.request.get('/api/v1/books')).json()).items[0];
  const secondResponse = await page.request.post('/api/v1/books', {
    data: { name: 'Synthetic second ledger', reportingCurrency: 'USD' },
  });
  expect(secondResponse.status()).toBe(201);
  const secondBook = await secondResponse.json();

  await page.goto('/imports');
  const destination = page.getByLabel('Import into');
  await chooseDropdown(destination, firstBook.id);
  await page.getByLabel('Upload Wacai export file').setInputFiles({
    name: 'synthetic-replay.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(header + row),
  });
  const applyRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().endsWith('/apply') && request.method() === 'POST') applyRequests.push(request.url());
  });
  const firstPlan = page.waitForResponse(
    (response) =>
      response.url().includes('/books/' + firstBook.id + '/') &&
      response.url().endsWith('/account-plan') &&
      response.ok(),
  );
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  expect(await (await firstPlan).json()).toMatchObject({
    candidateCount: 0,
    alreadyImportedCount: 1,
    unresolvedCount: 0,
  });
  const summary = page.getByRole('region', { name: 'Import summary' });
  const counts = summary.locator('.importReviewCounts');
  await expect(summary.getByText('Already imported. No new records.')).toBeVisible();
  await expect(summary.getByRole('button', { name: 'Import', exact: true })).toHaveCount(0);
  await expect(counts.getByText('New', { exact: true }).locator('..').locator('dd')).toHaveText('0');
  await expect(counts.getByText('Already imported', { exact: true }).locator('..').locator('dd')).toHaveText('1');
  expect(applyRequests).toHaveLength(0);

  const secondPlan = page.waitForResponse(
    (response) =>
      response.url().includes('/books/' + secondBook.id + '/') &&
      response.url().endsWith('/account-plan') &&
      response.ok(),
  );
  await chooseDropdown(destination, secondBook.id);
  const plan = await (await secondPlan).json();
  expect(plan).toMatchObject({ candidateCount: 1, alreadyImportedCount: 0 });
  await expect(summary.getByText('Already imported. No new records.')).toHaveCount(0);
  const confirm = summary.getByRole('button', { name: 'Import', exact: true });
  if (plan.unresolvedCount) {
    // A same-name existing account in the first ledger is out of scope; explicitly
    // choose a new account if that real backend policy requires the decision.
    await chooseDropdown(
      page.getByRole('region', { name: 'Account review' }).getByLabel('Household · USD · Source · Cash'),
      '$new',
    );
    await page.getByRole('button', { name: 'Apply to this transaction' }).click();
  }
  await expect(confirm).toBeEnabled();
  await expect(counts.getByText('New', { exact: true }).locator('..').locator('dd')).toHaveText('1');
  await expect(counts.getByText('Already imported', { exact: true }).locator('..').locator('dd')).toHaveText('0');

  // Delay the actual mutation to verify destination cannot change via this panel.
  let releaseApply: () => void = () => {};
  const applyGate = new Promise<void>((resolve) => {
    releaseApply = resolve;
  });
  await page.route('**/apply', async (route) => {
    await applyGate;
    await route.continue();
  });
  await confirm.click();
  await expect(destination).toBeDisabled();
  releaseApply();
  await expect(page.getByText('Imported: 1 · Already imported: 0')).toBeVisible();
  await expect(destination).toBeEnabled();
  expect(applyRequests).toHaveLength(1);
  expect(applyRequests[0]).toContain('/books/' + secondBook.id + '/');

  // Switching after a completed import must also replan, not display its old result.
  const returnPlan = page.waitForResponse(
    (response) =>
      response.url().includes('/books/' + firstBook.id + '/') &&
      response.url().endsWith('/account-plan') &&
      response.ok(),
  );
  await chooseDropdown(destination, firstBook.id);
  expect(await (await returnPlan).json()).toMatchObject({ candidateCount: 0, alreadyImportedCount: 1 });
  await expect(summary.getByText('Already imported. No new records.')).toBeVisible();
  await expect(summary.getByRole('button', { name: 'Import', exact: true })).toHaveCount(0);
  await expect(page.getByText('Imported: 1 · Already imported: 0')).toHaveCount(0);
  expect(applyRequests).toHaveLength(1);

  const secondReplay = page.waitForResponse(
    (response) =>
      response.url().includes('/books/' + secondBook.id + '/') &&
      response.url().endsWith('/account-plan') &&
      response.ok(),
  );
  await chooseDropdown(destination, secondBook.id);
  expect(await (await secondReplay).json()).toMatchObject({ candidateCount: 0, alreadyImportedCount: 1 });
  await expect(summary.getByText('Already imported. No new records.')).toBeVisible();
  await expect(summary.getByRole('button', { name: 'Import', exact: true })).toHaveCount(0);
  expect(applyRequests).toHaveLength(1);
  await verifyIndependentLedgerEntries(page, firstBook.id, secondBook.id);
});

test('same source applies independently to fresh ledgers in reverse order and both replays are no-action', async ({
  page,
}) => {
  test.setTimeout(90000);
  await signIn(page);
  const firstBook = (await (await page.request.get('/api/v1/books')).json()).items[0];
  const create = await page.request.post('/api/v1/books', {
    data: { name: 'Synthetic reverse ledger', reportingCurrency: 'USD' },
  });
  expect(create.status()).toBe(201);
  const secondBook = await create.json();
  await page.goto('/imports');
  const destination = page.getByLabel('Import into');
  await chooseDropdown(destination, secondBook.id);
  const planFor = (bookId: string) =>
    page.waitForResponse(
      (response) =>
        response.url().includes('/books/' + bookId + '/') && response.url().endsWith('/account-plan') && response.ok(),
    );
  const summary = page.getByRole('region', { name: 'Import summary' });
  const confirm = summary.getByRole('button', { name: 'Import', exact: true });
  async function applyNew(plan: { candidateCount: number; alreadyImportedCount: number; unresolvedCount: number }) {
    expect(plan).toMatchObject({ candidateCount: 1, alreadyImportedCount: 0 });
    if (plan.unresolvedCount) {
      await chooseDropdown(
        page.getByRole('region', { name: 'Account review' }).getByLabel('Household · USD · Source · Cash'),
        '$new',
      );
      await page.getByRole('button', { name: 'Apply to this transaction' }).click();
    }
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(summary.getByText('Imported: 1 · Already imported: 0')).toBeVisible();
  }
  await page.getByLabel('Upload Wacai export file').setInputFiles({
    name: 'synthetic-reverse.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(header + row),
  });
  const secondPlan = planFor(secondBook.id);
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  await applyNew(await (await secondPlan).json());

  const firstPlan = planFor(firstBook.id);
  await chooseDropdown(destination, firstBook.id);
  await applyNew(await (await firstPlan).json());

  for (const bookId of [secondBook.id, firstBook.id]) {
    const replay = planFor(bookId);
    await chooseDropdown(destination, bookId);
    expect(await (await replay).json()).toMatchObject({
      candidateCount: 0,
      alreadyImportedCount: 1,
      unresolvedCount: 0,
    });
    await expect(summary.getByText('Already imported. No new records.')).toBeVisible();
    await expect(confirm).toHaveCount(0);
  }
  await verifyIndependentLedgerEntries(page, firstBook.id, secondBook.id);
});

test('valid header-only source is empty, not already imported, and has no Import action', async ({ page }) => {
  await signIn(page);
  await page.goto('/imports');
  await page.getByLabel('Upload Wacai export file').setInputFiles({
    name: 'synthetic-empty.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(header),
  });
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  const summary = page.getByRole('region', { name: 'Import summary' });
  await expect(summary.getByText('No transactions in this file.')).toBeVisible();
  await expect(summary.getByText('Already imported. No new records.')).toHaveCount(0);
  await expect(summary.getByRole('button', { name: 'Import', exact: true })).toHaveCount(0);
});

test('global ledger switch during actual import cannot display the old destination result', async ({ page }) => {
  test.setTimeout(90000);
  await signIn(page);
  const first = (await (await page.request.get('/api/v1/books')).json()).items[0];
  const create = await page.request.post('/api/v1/books', {
    data: { name: 'Synthetic race ledger', reportingCurrency: 'USD' },
  });
  expect(create.status()).toBe(201);
  const second = await create.json();
  await page.goto('/imports');
  const destination = page.getByLabel('Import into');
  await chooseDropdown(destination, first.id);
  await page.getByLabel('Upload Wacai export file').setInputFiles({
    name: 'synthetic-race.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(header + row),
  });
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  const summary = page.getByRole('region', { name: 'Import summary' });
  const confirm = summary.getByRole('button', { name: 'Import', exact: true });
  await expect(confirm).toBeEnabled();
  let releaseApply: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    releaseApply = resolve;
  });
  await page.route('**/apply', async (route) => {
    await gate;
    await route.continue();
  });
  await confirm.click();
  try {
    await expect(destination).toBeDisabled();
    await chooseDropdown(page.locator('.bookSwitcher [role=combobox]'), second.id);
    await expect(destination).toHaveAttribute('data-value', second.id);
    const secondPlan = page.waitForResponse(
      (response) =>
        response.url().includes('/books/' + second.id + '/') &&
        response.url().endsWith('/account-plan') &&
        response.ok(),
    );
    releaseApply();
    expect(await (await secondPlan).json()).toMatchObject({ candidateCount: 1, alreadyImportedCount: 0 });
    await expect(summary.getByRole('button', { name: 'Import', exact: true })).toBeVisible();
    await expect(page.getByText('Imported: 1 · Already imported: 0')).toHaveCount(0);
    await expect(page.getByText('Import complete.')).toHaveCount(0);
  } finally {
    releaseApply();
  }
  const entries = async (id: string) => {
    const data = await (await page.request.get('/api/v1/books/' + id + '/entries?page=1&page_size=100')).json();
    return data.items ?? data.entries;
  };
  expect(await entries(first.id)).toHaveLength(1);
  expect(await entries(second.id)).toHaveLength(0);
});

test('Wacai can explicitly map a personal wallet from another ledger without automatic pooling or foreign-wallet access', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(120000);
  const otherContext = await browser.newContext({ baseURL });
  try {
    const other = await otherContext.newPage();
    await registerAndSignIn(page, 'wacai-private-wallet');
    await registerAndSignIn(other, 'wacai-foreign-wallet');
    const otherActor = (await (await other.request.get('/api/v1/auth/session')).json()).actor.userId;
    const createLedger = async (name: string) => {
      const response = await page.request.post('/api/v1/books', { data: { name, reportingCurrency: 'USD' } });
      expect(response.status()).toBe(201);
      return (await response.json()).id as string;
    };
    const ownLedger = await createLedger('Synthetic private import ledger');
    const sharedLedger = await createLedger('Synthetic shared import ledger');
    expect(
      (
        await page.request.post('/api/v1/books/' + sharedLedger + '/members', {
          data: { userId: otherActor, role: 'member', displayName: 'Synthetic foreign member' },
        })
      ).status(),
    ).toBe(201);
    const createWallet = async (owner: Page, name: string, ledgerId: string, openingBalanceCents: number) => {
      const group = await owner.request.post('/api/v1/accounts/groups', { data: { name: name + ' group' } });
      expect(group.status()).toBe(201);
      const response = await owner.request.post('/api/v1/accounts', {
        data: {
          groupId: (await group.json()).id,
          name,
          type: 'cash',
          currency: 'USD',
          openingBalanceCents,
          sharedBookIds: [ledgerId],
        },
      });
      expect(response.status()).toBe(201);
      return (await response.json()).id as string;
    };
    const walletName = 'Synthetic private import wallet';
    const ownWallet = await createWallet(page, walletName, ownLedger, 10000);
    const foreignWallet = await createWallet(other, 'Synthetic foreign import wallet', sharedLedger, 20000);
    const getOwnWallet = async () => {
      const list = await page.request.get('/api/v1/accounts');
      expect(list.ok()).toBeTruthy();
      return (await list.json()).items.find((item: { id: string }) => item.id === ownWallet);
    };
    const destinationEntries = async () => {
      const response = await page.request.get('/api/v1/books/' + sharedLedger + '/entries?page=1&page_size=50');
      expect(response.ok()).toBeTruthy();
      return (await response.json()).entries as { accountId: string; note: string; amountCents: number }[];
    };
    const stage = async (name: string, record: string) => {
      await page.goto('/imports?book=' + sharedLedger);
      const destination = page.getByLabel('Import into');
      if ((await destination.getAttribute('data-value')) !== sharedLedger)
        await chooseDropdown(destination, sharedLedger);
      await expect(destination).toHaveAttribute('data-value', sharedLedger);
      await page.getByLabel('Upload Wacai export file').setInputFiles({
        name,
        mimeType: 'text/csv',
        buffer: Buffer.from(header + record),
      });
      const planResponse = page.waitForResponse(
        (response) =>
          response.url().includes('/books/' + sharedLedger + '/') &&
          response.url().endsWith('/account-plan') &&
          response.request().method() === 'POST' &&
          response.ok(),
      );
      await page.getByRole('button', { name: 'Upload', exact: true }).click();
      await expect(page.getByText('File uploaded.')).toBeVisible();
      return await (await planResponse).json();
    };
    const apply = async () => {
      const confirm = page.getByRole('button', { name: 'Import', exact: true });
      await expect(confirm).toBeEnabled();
      const applied = page.waitForResponse(
        (response) =>
          response.url().includes('/books/' + sharedLedger + '/') &&
          response.url().endsWith('/apply') &&
          response.request().method() === 'POST',
        { timeout: 45000 },
      );
      await confirm.click();
      expect((await applied).ok()).toBeTruthy();
      await expect(page.getByText('Imported: 1 · Already imported: 0')).toBeVisible({ timeout: 30000 });
    };

    // Same name in a different ledger is never an automatic match: the
    // destination's own independently created account receives the posting.
    const autoNote = 'Synthetic automatic isolated import';
    const autoPlan = await stage(
      'automatic-destination-only.csv',
      '2026-07-04,expense,3.00,USD,' + walletName + ',Dining,Household,Self,Market,' + autoNote + ',food\n',
    );
    expect(autoPlan).toMatchObject({ candidateCount: 1, alreadyImportedCount: 0, unresolvedCount: 0 });
    expect(autoPlan.accounts.map((account: { id: string }) => account.id)).toContain(ownWallet);
    expect(autoPlan.accounts.map((account: { id: string }) => account.id)).not.toContain(foreignWallet);
    await apply();
    const automaticEntry = (await destinationEntries()).find((entry) => entry.note === autoNote);
    expect(automaticEntry).toBeTruthy();
    expect(automaticEntry?.accountId).not.toBe(ownWallet);
    expect(automaticEntry?.accountId).not.toBe(foreignWallet);
    expect((await getOwnWallet()).sharedBookIds).toEqual([ownLedger]);

    // Explicit blank-source review offers the actor's own wallet from the
    // private ledger, never another member's wallet. Selecting its stable ID
    // (not its now-duplicated display name) records against that exact wallet.
    const explicitNote = 'Synthetic explicitly mapped private wallet';
    const explicitPlan = await stage(
      'explicit-private-wallet.csv',
      '2026-07-05,expense,7.00,USD,,Dining,Household,Self,Market,' + explicitNote + ',food\n',
    );
    expect(explicitPlan.accounts.map((account: { id: string }) => account.id)).toContain(ownWallet);
    expect(explicitPlan.accounts.map((account: { id: string }) => account.id)).not.toContain(foreignWallet);
    // Missing ordinary sources have a default placeholder, so the optional
    // explicit mapping is under the collapsed reviewed-account disclosure.
    const reviewed = page.getByText('Optional account review (1 groups)', { exact: true });
    await expect(reviewed).toBeVisible();
    await reviewed.click();
    const options = await openDropdown(page.getByLabel('Household · USD · Source · Blank in source'));
    const ownOption = options.locator('[role=option][data-value=' + JSON.stringify(ownWallet) + ']');
    await expect(ownOption).toContainText(walletName);
    await expect(options.locator('[role=option][data-value=' + JSON.stringify(foreignWallet) + ']')).toHaveCount(0);
    const explicitMappingPlan = page.waitForResponse(
      (response) =>
        response.url().includes('/books/' + sharedLedger + '/') &&
        response.url().endsWith('/account-plan') &&
        response.request().method() === 'POST' &&
        response.ok(),
    );
    await ownOption.click();
    await expect(options).toHaveCount(0);
    await page.getByRole('button', { name: 'Apply to this transaction' }).click();
    expect(await (await explicitMappingPlan).json()).toMatchObject({ candidateCount: 1, unresolvedCount: 0 });
    await apply();
    const explicitEntry = (await destinationEntries()).find((entry) => entry.note === explicitNote);
    expect(explicitEntry).toMatchObject({ accountId: ownWallet, amountCents: 700 });
    expect((await getOwnWallet()).sharedBookIds.sort()).toEqual([ownLedger, sharedLedger].sort());
  } finally {
    await otherContext.close();
  }
});

test('account review separates required ambiguous accounts from optional unassigned sides, and supports paged individual decisions', async ({
  page,
}, testInfo) => {
  test.setTimeout(90000);
  await signIn(page);
  const book = (await (await page.request.get('/api/v1/books')).json()).items[0];
  const group = await (
    await page.request.post('/api/v1/accounts/groups', { data: { name: 'Duplicate wallet group' } })
  ).json();
  const duplicate = await page.request.post('/api/v1/accounts', {
    data: {
      name: 'Cash',
      type: 'cash',
      currency: 'USD',
      groupId: group.id,
      sharedBookIds: [book.id],
      openingBalanceCents: 0,
    },
  });
  expect(duplicate.status()).toBe(201);
  const chosen = (await duplicate.json()).id;
  await page.goto('/imports');
  const rows = Array.from(
    { length: 25 },
    (_, i) =>
      '2026-07-' +
      String(i + 1).padStart(2, '0') +
      ',transfer,3.00,USD,Cash:-3.00,,Household,Self,,源交易 ' +
      String(i + 1) +
      ',\n',
  ).join('');
  await page.getByLabel('Upload Wacai export file').setInputFiles({
    name: 'synthetic-review.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(header + rows + '2026-07-29,transfer,20.00,USD,Cash:+20,,Household,Self,,目标交易,\n'),
  });
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  const review = page.getByRole('region', { name: 'Account review' });
  await expect(review).toBeVisible();
  await expect(page.getByRole('heading', { name: /Action required before import/ })).toBeVisible();
  const source = review
    .locator('.importAccountReviewGroup[data-blocking=true]')
    .filter({ hasText: 'Outgoing/source account' });
  const dest = review
    .locator('.importAccountReviewGroup[data-blocking=true]')
    .filter({ hasText: 'Incoming/destination account' });
  await expect(source.getByText(/Transactions: 25/)).toBeVisible();
  await expect(dest.getByText(/Transactions: 1/)).toBeVisible();
  await page.getByText(/Optional account review/).click();
  await expect(page.getByText('The original export did not record the outgoing account.')).toBeVisible();
  await expect(page.getByText('The original export did not record the incoming account.')).toBeVisible();
  await expect(page.locator('.importAccountReviewGroup[data-blocking=false]')).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath('account-review-en.png') });
  await page.getByRole('button', { name: 'More options' }).click();
  await page.getByRole('button', { name: 'Select language' }).click();
  await page.getByRole('menuitemradio', { name: /中文/ }).click();
  await expect(page.getByRole('heading', { name: /导入前必须处理/ })).toBeVisible();
  await expect(page.getByText('原始导出未记录转入账户。')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('account-review-zh.png') });
  await page.locator('.workspaceMenuLanguage button').click();
  await page.getByRole('menuitemradio', { name: 'English' }).click();
  await page.locator('.workspaceMenuRoot > button').click();
  await source.locator('summary').click();
  await expect(source.locator('.importAccountReviewRow')).toHaveCount(20);
  await expect(source.getByText('源交易 1', { exact: true })).toBeVisible();
  await source.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(source.locator('.importAccountReviewRow')).toHaveCount(5);
  await expect(source.getByText('源交易 25', { exact: true })).toBeVisible();
  const row = source.locator('.importAccountReviewRow').filter({ hasText: '源交易 25' });
  await expect(row.getByText('Account choice required')).toBeVisible();
  await chooseDropdown(row.getByRole('combobox'), chosen);
  await row.getByRole('button', { name: 'Save selection' }).click();
  await expect(source.getByText(/Accounts still to review: 24/)).toBeVisible();
  await expect(row.getByText('Account resolved; optional change')).toBeVisible();
  await chooseDropdown(source.getByRole('combobox').first(), chosen);
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
  await source.getByRole('button', { name: 'Apply to all 25 transactions' }).click();
  await chooseDropdown(dest.getByRole('combobox').first(), chosen);
  await dest.getByRole('button', { name: 'Apply to this transaction' }).click();
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeEnabled();
  await expect(page.getByRole('heading', { name: /Action required before import/ })).toHaveCount(0);
});

test('transfer review marks only the unknown currency and uses localized currency selection', async ({
  page,
}, testInfo) => {
  await signIn(page);
  await page.goto('/imports');
  await page.getByLabel('Upload Wacai export file').setInputFiles({
    name: 'receiving-currency.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      header +
        '2026-07-03,transfer,72.00,CNY,"Synthetic source:-72,Synthetic destination:+10",,Household,Self,,Synthetic currency review,\n',
    ),
  });
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  const review = page.getByRole('region', { name: 'Review transfer amounts' });
  await expect(review.getByText('Select the receiving currency.')).toBeVisible();
  const unknown = review.getByRole('img', { name: 'Receiving currency unknown' });
  await expect(unknown).toHaveText('?');
  const picker = review.getByRole('combobox', { name: 'Receiving currency' });
  await expect(picker).toHaveText('Choose currency');
  await expect(picker).toHaveAttribute('aria-invalid', 'true');
  await expect(picker).toHaveAttribute('aria-required', 'true');
  expect(await unknown.evaluate((el) => getComputedStyle(el).color)).not.toBe(
    await review
      .locator('.importTransferLegs b')
      .first()
      .evaluate((el) => getComputedStyle(el).color),
  );
  await review.screenshot({ path: testInfo.outputPath('transfer-unknown-en.png') });
  await page.getByRole('button', { name: 'More options' }).click();
  await page.getByRole('button', { name: 'Select language' }).click();
  await page.getByRole('menuitemradio', { name: /中文/ }).click();
  const localized = page.getByRole('combobox', { name: '转入币种' });
  await expect(localized).toHaveText('选择币种');
  await expect(page.getByRole('img', { name: '转入币种未知' })).toHaveText('?');
  await localized.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath('transfer-unknown-zh.png') });
  await page.locator('.workspaceMenuLanguage button').click();
  await page.getByRole('menuitemradio', { name: 'English' }).click();
  await page.locator('.workspaceMenuRoot > button').click();
  await picker.focus();
  await picker.press('ArrowDown');
  const filter = page.getByRole('searchbox', { name: 'Filter options' });
  await filter.fill('EUR');
  await filter.press('Enter');
  await expect(picker).toHaveText('EUR');
  await expect(picker).toHaveAttribute('aria-invalid', 'false');
  await expect(unknown).toHaveCount(0);
  await expect(review.getByRole('button', { name: 'Confirm transfer' })).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
});

test('ready-only import preserves pending currency, resumes the same file and never duplicates', async ({ page }) => {
  await signIn(page);
  const contents =
    header +
    '2026-07-01,expense,1.23,USD,Cash,Dining,Household,Self,Market,Synthetic ready,food\n' +
    '2026-07-03,transfer,72.00,CNY,"Synthetic source:-72,Cash:+10",,Household,Self,,Synthetic pending,\n';
  async function stage() {
    await page.goto('/imports');
    await page.getByLabel('Upload Wacai export file').setInputFiles({
      name: 'partial-resume.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(contents),
    });
    await page.getByRole('button', { name: 'Upload', exact: true }).click();
  }
  await stage();
  const book = (await (await page.request.get('/api/v1/books')).json()).items[0];
  const readEntries = async () => {
    const payload = await (await page.request.get('/api/v1/books/' + book.id + '/entries')).json();
    return payload.items ?? payload.entries;
  };
  const transfer = page.getByRole('region', { name: 'Review transfer amounts' });
  await expect(transfer.getByText('Suggested: USD.', { exact: false })).toBeVisible();
  await expect(transfer.getByRole('combobox', { name: 'Receiving currency' })).toHaveText('Choose currency');
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
  expect(await readEntries()).toHaveLength(0);
  const partialButton = page.getByRole('button', { name: 'Import ready transactions (1)' });
  await expect(partialButton).toBeEnabled();
  const requestPromise = page.waitForRequest((r) => r.url().endsWith('/apply') && r.method() === 'POST');
  await partialButton.click();
  const request = await requestPromise;
  await expect(page.getByText('Imported: 1 · Pending: 1', { exact: true }).first()).toBeVisible();
  await expect(transfer.getByRole('combobox', { name: 'Receiving currency' })).toHaveText('Choose currency');
  const first = await readEntries();
  expect(first).toHaveLength(1);
  expect(first[0].note).toBe('Synthetic ready');
  // Replaying the stale opt-in must fail rather than create duplicate or close the preview.
  const stale = await page.request.post(request.url(), { data: request.postDataJSON() });
  expect(stale.ok()).toBe(false);
  expect(await readEntries()).toHaveLength(1);
  await stage();
  await expect(transfer.getByRole('combobox', { name: 'Receiving currency' })).toHaveText('Choose currency');
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
  await expect(partialButton).toHaveCount(0);
  await chooseDropdown(transfer.getByRole('combobox', { name: 'Receiving currency' }), 'USD');
  await transfer.getByRole('button', { name: 'Confirm transfer' }).click();
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText('Imported: 1 · Already imported: 1')).toBeVisible();
  const finalRows = await readEntries();
  expect(finalRows).toHaveLength(2);
  const pending = finalRows.find((entry: { note: string }) => entry.note === 'Synthetic pending');
  expect(pending.transferLegs.sourceAmountCents).toBe(7200);
  expect(pending.transferLegs.destinationAmountCents).toBe(1000);
  expect(pending.transferLegs.destinationCurrency).toBe('USD');
  await stage();
  await expect(page.getByText('Already imported. No new records.')).toBeVisible();
  expect(await readEntries()).toHaveLength(2);
});
