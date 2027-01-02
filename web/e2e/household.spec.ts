import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { chooseDropdown, defaultSubjectId, openLedgerManagement } from './helpers';

async function registerAndLogin(page: Page) {
  const email = 'household-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '@example.test';
  const password = 'correct horse battery staple';
  expect((await page.request.post('/api/v1/auth/register', { data: { email, password } })).status()).toBe(201);
  expect((await page.request.post('/api/v1/auth/login', { data: { email, password } })).status()).toBe(200);
  const session = await page.request.get('/api/v1/auth/session');
  expect(session.ok()).toBe(true);
  const sessionBody = await session.json();
  await page.goto('/accounts');
  await expect(page.getByRole('region', { name: 'Accounts', exact: true })).toBeVisible();
  return sessionBody.actor.userId as string;
}

async function createBook(page: Page, name: string, currency: string) {
  await page.getByRole('link', { name: 'Ledgers' }).click();
  const create = page.getByRole('form', { name: 'Create book' });
  await create.getByLabel('New book name').fill(name);
  await chooseDropdown(create.getByRole('combobox', { name: 'Reporting currency', exact: true }), currency);
  await create.getByRole('button', { name: 'Create book' }).click();
  await expect(page.getByText('Book created.')).toBeVisible();
  const book = page.getByRole('form', { name: 'Book settings' }).getByRole('combobox', { name: 'Book', exact: true });
  await expect(book).toContainText(name);
  const id = await book.getAttribute('data-value');
  expect(id).toBeTruthy();
  await expect(book).toHaveAttribute('data-value', id!);
  return id!;
}

async function createAccount(page: Page, name: string, currency: string) {
  await page.getByRole('link', { name: 'Accounts', exact: true }).click();
  const form = page.getByRole('form', { name: 'Create account' });
  await form.getByLabel('Account name').fill(name);
  await chooseDropdown(form.getByRole('combobox', { name: 'Currency', exact: true }), currency);
  await form.getByLabel('Opening balance').fill('123.45');
  await form.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('Account created.')).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: name })).toBeVisible();
}

async function bookEntries(page: Page, bookId: string) {
  return page.request.get('/api/v1/books/' + bookId + '/entries');
}

async function createEntry(page: Page, bookId: string, note: string) {
  const accounts = (await (await page.request.get('/api/v1/accounts')).json()).items;
  const account = accounts.find((item: { sharedBookIds?: string[] }) => item.sharedBookIds?.includes(bookId));
  const categories = (await (await page.request.get('/api/v1/books/' + bookId + '/categories')).json()).items;
  const category =
    categories.find(
      (item: { direction: string; parentId?: string }) => item.direction === 'expense' && item.parentId,
    ) ?? categories.find((item: { direction: string }) => item.direction === 'expense');
  expect(account).toBeTruthy();
  expect(category).toBeTruthy();
  return page.request.post('/api/v1/books/' + bookId + '/entries', {
    data: {
      type: 'expense',
      subjectId: await defaultSubjectId(page, bookId),
      accountId: account.id,
      categoryId: category.id,
      amountCents: 1230,
      transactionCurrency: account.currency,
      occurredAt: new Date().toISOString(),
      note,
    },
  });
}

test('create and switch between independent ledgers directly in Accounts', async ({ page }) => {
  test.setTimeout(60000);
  await registerAndLogin(page);
  const first = await createBook(page, 'Synthetic household', 'CAD');
  await createAccount(page, 'Synthetic CAD wallet', 'CAD');
  const second = await createBook(page, 'Synthetic travel', 'EUR');
  expect(second).not.toEqual(first);
  await createAccount(page, 'Synthetic EUR wallet', 'EUR');
  await expect(page.getByText('Synthetic CAD wallet', { exact: true })).toBeVisible();
  await expect(page.getByText('Synthetic EUR wallet', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Current ledger', exact: true }).click();
  await expect(page.getByText('Synthetic CAD wallet', { exact: true })).toHaveCount(0);
  await openLedgerManagement(page, first);
  await page.getByRole('link', { name: 'Accounts', exact: true }).click();
  await expect(page.getByText('Synthetic CAD wallet', { exact: true })).toBeVisible();
  await expect(page.getByText('Synthetic EUR wallet', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Current ledger', exact: true }).click();
  await expect(page.getByText('Synthetic EUR wallet', { exact: true })).toHaveCount(0);
  await page.getByRole('link', { name: 'My accounts', exact: true }).click();
  await expect(page.getByText('Synthetic EUR wallet', { exact: true })).toBeVisible();
  await openLedgerManagement(page);
  await expect(
    page.getByRole('form', { name: 'Book settings' }).getByRole('combobox', { name: 'Base currency', exact: true }),
  ).toHaveAttribute('data-value', 'CAD');
  await openLedgerManagement(page, second);
  await page.getByRole('link', { name: 'Accounts', exact: true }).click();
  await expect(page.getByText('Synthetic EUR wallet', { exact: true })).toBeVisible();
  await openLedgerManagement(page);
  await expect(
    page.getByRole('form', { name: 'Book settings' }).getByRole('combobox', { name: 'Base currency', exact: true }),
  ).toHaveAttribute('data-value', 'EUR');
});

test('household owner can add, update and remove a member with scoped role enforcement', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(90000);
  const otherContext = await browser.newContext({ baseURL });
  try {
    const other = await otherContext.newPage();
    const otherUid = await registerAndLogin(other);
    await registerAndLogin(page);
    const bookId = await createBook(page, 'Synthetic household shared', 'USD');
    await createAccount(page, 'Synthetic owner wallet', 'USD');
    const ownerEntry = await createEntry(page, bookId, 'Synthetic owner record');
    expect(ownerEntry.status()).toBe(201);
    expect((await bookEntries(other, bookId)).status()).toBe(403);

    await openLedgerManagement(page, bookId);
    await page.getByRole('link', { name: 'Members' }).click();
    const members = page.getByRole('article', { name: 'Book members' });
    const add = members.getByRole('form', { name: 'Add member' });
    await add.getByLabel('Member account UID').fill(otherUid);
    await add.getByLabel('Display name (optional)').fill('Synthetic second member');
    await chooseDropdown(add.getByRole('combobox', { name: 'Member role', exact: true }), 'viewer');
    await add.getByRole('button', { name: 'Add member' }).click();
    await expect(page.getByText('Member added.')).toBeVisible();
    const memberRow = members.getByRole('listitem').filter({ hasText: 'Synthetic second member' });
    await expect(memberRow.locator('b')).toHaveText('viewer');
    const accessibility = await new AxeBuilder({ page })
      .include('article[aria-label="Book members"]')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
      .analyze();
    expect(
      accessibility.violations.filter((violation) => violation.impact === 'serious' || violation.impact === 'critical'),
    ).toEqual([]);
    await other.reload();
    await openLedgerManagement(other, bookId);
    await expect(
      other.getByRole('form', { name: 'Book settings' }).getByRole('combobox', { name: 'Book', exact: true }),
    ).toHaveAttribute('data-value', bookId);
    await other.getByRole('link', { name: 'Members' }).click();
    await expect(
      other.getByRole('article', { name: 'Book members' }).getByRole('button', { name: 'Add member' }),
    ).toHaveCount(0);
    await openLedgerManagement(other, bookId);
    await expect(other.getByRole('form', { name: 'Book settings' }).getByLabel('Book name')).toBeDisabled();
    await other.getByRole('link', { name: 'Accounts', exact: true }).click();
    for (const button of await other.getByRole('button', { name: 'Set up default accounts', exact: true }).all())
      await expect(button).toBeDisabled();
    const valid = await ownerEntry.json();
    const deniedWrite = await other.request.post('/api/v1/books/' + bookId + '/entries', {
      data: {
        type: 'expense',
        subjectId: valid.subjectId,
        accountId: valid.accountId,
        categoryId: valid.categoryId,
        amountCents: 100,
        transactionCurrency: 'USD',
        occurredAt: new Date().toISOString(),
      },
    });
    expect(deniedWrite.status()).toBe(403);
    await other.goto('/home');
    await expect(other.getByRole('region', { name: 'Transactions' }).getByText('Synthetic owner record')).toBeVisible();
    const ownerDetail = '/entries/' + valid.id + '?book=' + bookId;
    await other.goto('/entries/' + valid.id + '/edit?book=' + bookId);
    await expect(other).toHaveURL(new RegExp('/entries/' + valid.id + '[?]book=' + bookId));
    await expect(other.getByRole('button', { name: 'Edit details' })).toHaveCount(0);
    await expect(other.getByRole('textbox', { name: 'Note', exact: true })).toHaveCount(0);
    expect(
      (
        await other.request.patch('/api/v1/books/' + bookId + '/entries/' + valid.id, {
          data: { note: 'Denied viewer change' },
        })
      ).status(),
    ).toBe(403);

    await chooseDropdown(memberRow.getByRole('combobox', { name: 'Member role', exact: true }), 'member');
    await memberRow.getByRole('button', { name: 'Save role' }).click();
    await expect(page.getByText('Member role updated.')).toBeVisible();
    await expect(memberRow.locator('b')).toHaveText('member');
    await other.goto('/accounts');
    await other.reload();
    await other.goto(ownerDetail);
    await expect(other.getByRole('button', { name: 'Edit details' })).toHaveCount(0);
    await other.goto('/accounts');
    await createAccount(other, 'Synthetic member wallet', 'USD');
    expect((await createEntry(other, bookId, 'Synthetic member record')).status()).toBe(201);
    await page.goto('/home');
    await expect(page.getByRole('region', { name: 'Transactions' }).getByText('Synthetic member record')).toBeVisible();

    await page.goto('/accounts?section=members');
    const row = page
      .getByRole('article', { name: 'Book members' })
      .getByRole('listitem')
      .filter({ hasText: 'Synthetic second member' });
    await row.getByRole('button', { name: 'Remove member' }).click();
    const confirmation = page.getByRole('dialog', { name: 'Remove member' });
    await expect(confirmation).toBeVisible();
    await confirmation.getByRole('button', { name: 'Remove member', exact: true }).click();
    await expect(page.getByText('Member removed.')).toBeVisible();
    await expect(row).toHaveCount(0);
    expect((await bookEntries(other, bookId)).status()).toBe(403);
    await other.reload();
    await other.getByRole('link', { name: 'Ledgers' }).click();
    await expect(other.getByRole('link', { name: /Synthetic household shared/ })).toHaveCount(0);
    const ownerRecords = await (await bookEntries(page, bookId)).json();
    expect(ownerRecords.entries.map((entry: { note: string }) => entry.note)).toEqual(
      expect.arrayContaining(['Synthetic owner record', 'Synthetic member record']),
    );
  } finally {
    await otherContext.close();
  }
});
