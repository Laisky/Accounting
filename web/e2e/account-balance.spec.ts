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
  const bookSelect = page
    .getByRole('form', { name: 'Book settings' })
    .getByRole('combobox', { name: 'Book', exact: true });
  await bookSelect.selectOption(books[0].id);
  const wallet = page.getByRole('listitem').filter({ hasText: 'Synthetic shared wallet' });
  await expect(wallet.getByText('$85.00', { exact: true })).toBeVisible();
  await bookSelect.selectOption(books[1].id);
  await expect(wallet.getByText('$85.00', { exact: true })).toBeVisible();
  await wallet.getByRole('button').click();
  await expect(
    page.getByRole('region', { name: 'Account balance summary' }).getByText('$85.00', { exact: true }),
  ).toBeVisible();
});
