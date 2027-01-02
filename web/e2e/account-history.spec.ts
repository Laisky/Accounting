import { expect, test } from '@playwright/test';
import { defaultSubjectId, registerAndSignIn } from './helpers';

test('account history renders bounded rows and exact totals without raw ledger listing', async ({ page }) => {
  test.setTimeout(90000);
  await registerAndSignIn(page, 'account-history');
  const book = (
    await (
      await page.request.post('/api/v1/books', { data: { name: 'Account page fixture', reportingCurrency: 'USD' } })
    ).json()
  ).id;
  const group = (await (await page.request.post('/api/v1/accounts/groups', { data: { name: 'Wallets' } })).json()).id;
  const account = (
    await (
      await page.request.post('/api/v1/accounts', {
        data: {
          name: 'Page wallet',
          type: 'cash',
          currency: 'USD',
          groupId: group,
          openingBalanceCents: 0,
          sharedBookIds: [book],
        },
      })
    ).json()
  ).id;
  const subjectId = await defaultSubjectId(page, book);
  for (let i = 0; i < 60; i++) {
    const created = await page.request.post('/api/v1/books/' + book + '/entries', {
      data: {
        type: 'expense',
        accountId: account,
        subjectId,
        amountCents: 100,
        transactionCurrency: 'USD',
        occurredAt: new Date(Date.UTC(2026, 6, 3, 12, i)).toISOString(),
        note: 'Fixture ' + i,
      },
    });
    expect(created.status()).toBe(201);
  }
  const requests: string[] = [];
  const completed: string[] = [];
  page.on('response', (response) => {
    if (response.ok() && response.request().method() === 'GET') completed.push(response.url());
  });
  page.on('request', (request) => {
    if (request.method() === 'GET') requests.push(request.url());
  });
  await page.goto('/accounts/' + account + '/transactions?book=' + book + '&currency=USD');
  await expect(page.getByRole('region', { name: 'Page wallet transactions' })).toBeVisible();
  const rows = page.locator('.accountTransactionButton');
  await expect(rows).toHaveCount(50);
  await expect(rows.first()).toContainText('Fixture 59');
  await expect(page.getByRole('region', { name: 'Account balance summary' })).toContainText('Total out $60.00');
  await expect(page.locator('.accountHistoryPager')).toContainText('1 / 2');
  const first = completed.filter((url) => url.includes('/account-history?'));
  expect(first.length).toBe(1);
  await page.getByRole('button', { name: 'Next page', exact: true }).click();
  await expect(rows).toHaveCount(10);
  await expect(rows.first()).toContainText('Fixture 9');
  await expect(rows.last()).toContainText('Fixture 0');
  await expect(page.locator('.accountHistoryPager')).toContainText('2 / 2');
  expect(completed.filter((url) => url.includes('/account-history?')).length).toBe(2);
  expect(requests.some((url) => url.includes('/entries?'))).toBe(false);
  await page.getByRole('button', { name: 'Previous page', exact: true }).click();
  await expect(rows).toHaveCount(50);
  expect(completed.filter((url) => url.includes('/account-history?')).length).toBe(2);
});

test('signing out and switching actor cannot reuse cached account metadata', async ({ page }) => {
  await registerAndSignIn(page, 'actor-a');
  const book = (
    await (
      await page.request.post('/api/v1/books', { data: { name: 'First private book', reportingCurrency: 'USD' } })
    ).json()
  ).id;
  const group = (await (await page.request.post('/api/v1/accounts/groups', { data: { name: 'Private group' } })).json())
    .id;
  await page.request.post('/api/v1/accounts', {
    data: {
      name: 'Only actor A wallet',
      type: 'cash',
      currency: 'USD',
      groupId: group,
      openingBalanceCents: 0,
      sharedBookIds: [book],
    },
  });
  await page.goto('/accounts');
  await expect(page.getByText('Only actor A wallet', { exact: true })).toBeVisible();
  await page.goto('/me/profile');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('link', { name: 'Sign in' })).toBeVisible();
  const email = 'actor-b-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '@example.test';
  const password = 'correct horse battery staple';
  expect((await page.request.post('/api/v1/auth/register', { data: { email, password } })).status()).toBe(201);
  await page.getByRole('link', { name: 'Sign in' }).click();
  await page.getByLabel('Email', { exact: true }).fill(email);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Sign in with email' }).click();
  await expect(page.getByRole('region', { name: 'Home' })).toBeVisible();
  await page
    .getByRole('navigation', { name: 'Main navigation' })
    .getByRole('button', { name: 'Accounts', exact: true })
    .click();
  await expect(page.getByRole('region', { name: 'Accounts' })).toBeVisible();
  await expect(page.getByText('Only actor A wallet', { exact: true })).toHaveCount(0);
  const response = await page.request.get('/api/v1/accounts?page=1&page_size=50');
  expect((await response.json()).items).toHaveLength(0);
});
