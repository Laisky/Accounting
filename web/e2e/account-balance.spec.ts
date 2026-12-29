import { expect, test } from '@playwright/test';
import { defaultSubjectId } from './helpers';

test('owned wallet balance reflects authorized transactions across all shared books', async ({ page }) => {
  test.setTimeout(60000);
  const email = 'balance-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '@example.test';
  const password = 'correct horse battery staple';
  expect((await page.request.post('/api/v1/auth/register', { data: { email, password } })).status()).toBe(201);
  expect((await page.request.post('/api/v1/auth/login', { data: { email, password } })).status()).toBe(200);
  const books = [];
  for (const name of ['Synthetic household balance', 'Synthetic travel balance']) {
    const response = await page.request.post('/api/v1/books', { data: { name, reportingCurrency: 'USD' } });
    expect(response.status()).toBe(201);
    books.push(await response.json());
  }
  const groupResponse = await page.request.post('/api/v1/accounts/groups', {
    data: { name: 'Synthetic wallets', sortOrder: 0 },
  });
  expect(groupResponse.status()).toBe(201);
  const group = await groupResponse.json();
  const accountResponse = await page.request.post('/api/v1/accounts', {
    data: {
      groupId: group.id,
      name: 'Synthetic shared wallet',
      type: 'cash',
      currency: 'USD',
      openingBalanceCents: 10000,
      sharedBookIds: books.map((book) => book.id),
    },
  });
  expect(accountResponse.status()).toBe(201);
  const account = await accountResponse.json();
  const categoriesResponse = await page.request.get('/api/v1/books/' + books[0].id + '/categories');
  expect(categoriesResponse.ok()).toBe(true);
  const category = (await categoriesResponse.json()).items.find(
    (item: { direction: string }) => item.direction === 'expense',
  );
  const entryResponse = await page.request.post('/api/v1/books/' + books[0].id + '/entries', {
    data: {
      type: 'expense',
      subjectId: await defaultSubjectId(page, books[0].id),
      accountId: account.id,
      categoryId: category.id,
      amountCents: 1000,
      transactionCurrency: 'USD',
      occurredAt: new Date().toISOString(),
      note: 'Synthetic ten-dollar expense',
    },
  });
  expect(entryResponse.status()).toBe(201);
  const secondCategories = await page.request.get('/api/v1/books/' + books[1].id + '/categories');
  const secondCategory = (await secondCategories.json()).items.find(
    (item: { direction: string }) => item.direction === 'expense',
  );
  expect(
    (
      await page.request.post('/api/v1/books/' + books[1].id + '/entries', {
        data: {
          type: 'expense',
          subjectId: await defaultSubjectId(page, books[1].id),
          accountId: account.id,
          categoryId: secondCategory.id,
          amountCents: 500,
          transactionCurrency: 'USD',
          occurredAt: new Date().toISOString(),
          note: 'Synthetic second-book expense',
        },
      })
    ).status(),
  ).toBe(201);
  await page.goto('/accounts');
  await page.getByRole('link', { name: 'Ledgers' }).click();
  const bookSelect = page
    .getByRole('form', { name: 'Book settings' })
    .getByRole('combobox', { name: 'Book', exact: true });
  await bookSelect.selectOption(books[0].id);
  await page.getByRole('link', { name: 'Accounts', exact: true }).click();
  const wallet = page.getByRole('listitem').filter({ hasText: 'Synthetic shared wallet' });
  await expect(wallet.getByText('$85.00', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Ledgers' }).click();
  await bookSelect.selectOption(books[1].id);
  await page.getByRole('link', { name: 'Accounts', exact: true }).click();
  await expect(wallet.getByText('$85.00', { exact: true })).toBeVisible();
  await wallet.getByRole('button', { name: 'Open Synthetic shared wallet transactions' }).click();
  await expect(
    page.getByRole('region', { name: 'Account balance summary' }).getByText('$85.00', { exact: true }),
  ).toBeVisible();
});

test('account totals and selectors include every page, with native amounts when FX is missing', async ({ page }) => {
  test.setTimeout(90000);
  const email = 'many-balances-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '@example.test';
  const password = 'correct horse battery staple';
  expect((await page.request.post('/api/v1/auth/register', { data: { email, password } })).status()).toBe(201);
  expect((await page.request.post('/api/v1/auth/login', { data: { email, password } })).status()).toBe(200);
  const bookResponse = await page.request.post('/api/v1/books', {
    data: { name: 'Many wallets', reportingCurrency: 'USD' },
  });
  expect(bookResponse.status()).toBe(201);
  const book = await bookResponse.json();
  const groupResponse = await page.request.post('/api/v1/accounts/groups', {
    data: { name: 'Synthetic wallets', sortOrder: 0 },
  });
  expect(groupResponse.status()).toBe(201);
  const group = await groupResponse.json();
  for (let i = 0; i < 51; i++) {
    const created = await page.request.post('/api/v1/accounts', {
      data: {
        groupId: group.id,
        name: 'Wallet ' + i,
        type: i === 50 ? 'investment' : 'cash',
        currency: i === 50 ? 'CNY' : 'USD',
        openingBalanceCents: 100,
        sharedBookIds: [book.id],
      },
    });
    expect(created.status()).toBe(201);
  }
  await page.route('**/api/v1/exchange-rates', (route) =>
    route.fulfill({
      json: [
        { currency: 'USD', unitsPerUsd: '1', source: 'bootstrap', updatedAt: new Date().toISOString() },
        { currency: 'CNY', unitsPerUsd: '7.2', source: 'bootstrap', updatedAt: new Date().toISOString() },
      ],
    }),
  );
  const balancesResponse = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/v1/accounts/balances',
  );
  await page.goto('/accounts');
  expect((await balancesResponse).ok()).toBe(true);
  const hero = page.getByRole('region', { name: 'Net assets' });
  await expect(hero.getByText('Exchange rates are not available yet. Showing native currency totals.')).toBeVisible({
    timeout: 15000,
  });
  await expect(hero.locator('strong')).toContainText('USD $50.00');
  await expect(hero.locator('strong')).toContainText('CNY');
  while (await page.locator('.accountSectionToggle[aria-expanded=false]').count()) {
    await page.locator('.accountSectionToggle[aria-expanded=false]').first().click();
  }
  await expect(page.locator('.accountRowButton')).toHaveCount(51);
  await expect(page.getByRole('button', { name: 'Open Wallet 50 transactions' })).toBeVisible();
});
