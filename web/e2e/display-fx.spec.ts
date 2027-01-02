import { expect, test } from '@playwright/test';
import { registerAndSignIn } from './helpers';

test('personal quick currency set, persisted after reload, no external browser requests', async ({ page }) => {
  test.setTimeout(90000);
  await registerAndSignIn(page, 'display-currencies');
  const external: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('exchangerate.fun')) external.push(r.url());
  });
  const createdBook = await page.request.post('/api/v1/books', {
    data: { name: 'Synthetic FX ledger', reportingCurrency: 'CAD' },
  });
  expect(createdBook.status()).toBe(201);
  const book = await createdBook.json();
  const bookPath = '/api/v1/books/' + book.id;
  const subject = (await (await page.request.get(bookPath + '/subjects')).json()).items[0];
  const group = await (
    await page.request.post('/api/v1/accounts/groups', { data: { name: 'Synthetic FX wallets' } })
  ).json();
  const account = await (
    await page.request.post('/api/v1/accounts', {
      data: {
        name: 'Synthetic five-currency wallet',
        type: 'cash',
        groupId: group.id,
        currency: 'USD',
        currencies: ['USD', 'CAD', 'CNY', 'HKD', 'JPY'],
        sharedBookIds: [book.id],
        openingBalanceCents: 0,
      },
    })
  ).json();
  const originals = [];
  for (const [currency, amountCents] of [
    ['CAD', 12345],
    ['CNY', 67891],
    ['JPY', 54321],
    ['HKD', 1234],
    ['USD', 199],
  ] as const) {
    const result = await page.request.post(bookPath + '/entries', {
      data: {
        type: 'income',
        subjectId: subject.id,
        accountId: account.id,
        transactionCurrency: currency,
        accountCurrency: currency,
        amountCents,
        occurredAt: new Date().toISOString(),
        note: 'Synthetic native ' + currency,
      },
    });
    expect(result.status()).toBe(201);
    originals.push(await result.json());
  }
  await page.goto('/me/profile?book=' + book.id);
  await expect(page.getByRole('checkbox', { name: 'CNY', exact: true })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'USD', exact: true })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'CAD', exact: true })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'HKD', exact: true })).not.toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'JPY', exact: true })).not.toBeChecked();
  const open = async () => {
    await page.getByRole('button', { name: 'More options', exact: true }).click();
    const menu = page.locator('#workspace-menu');
    await expect(menu).toBeVisible();
    const box = await menu.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    const language = await menu.locator('.workspaceMenuLanguage').boundingBox();
    const theme = await menu.locator('.workspaceMenuTheme').boundingBox();
    const currency = await menu.locator('.workspaceMenuCurrency').boundingBox();
    expect(language!.x).toBeLessThan(theme!.x);
    expect(theme!.x).toBeLessThan(currency!.x);
    await menu.getByRole('button', { name: /Display currency:/ }).click();
    return menu.getByRole('menuitemradio');
  };
  await expect(await open()).toHaveText(['CNY', 'USD', 'CAD']);
  await page.getByRole('menuitemradio', { name: 'CAD' }).click();
  await expect(page.getByLabel('Primary currency')).toHaveAttribute('data-value', 'CAD');
  await expect(page.locator('#workspace-menu')).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'CAD', exact: true }).click();
  await expect(page.getByLabel('Primary currency')).toHaveAttribute('data-value', 'CNY');
  await page.getByRole('checkbox', { name: 'HKD', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'HKD', exact: true })).toBeChecked();
  await page.getByRole('checkbox', { name: 'JPY', exact: true }).click();
  await expect(page.getByRole('checkbox', { name: 'JPY', exact: true })).toBeChecked();
  await page.reload();
  await expect(await open()).toHaveText(['CNY', 'USD', 'HKD', 'JPY']);
  await page.getByRole('menuitemradio', { name: 'JPY' }).click();
  await expect(page.getByLabel('Primary currency')).toHaveAttribute('data-value', 'JPY');
  await expect(page.locator('#workspace-menu')).toHaveCount(0);
  const profile = await (await page.request.get('/api/v1/users/me')).json();
  expect(profile.user.baseCurrency).toBe('JPY');
  expect(profile.user.preferredDisplayCurrencies).toEqual(['CNY', 'USD', 'HKD', 'JPY']);
  const requests: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/ledger/summary')) requests.push(r.url());
  });
  await page.goto('/?book=' + book.id);
  await expect(page.getByText('Synthetic native JPY', { exact: true })).toBeVisible();
  await expect
    .poll(() => requests.filter((url) => url.includes(bookPath + '/ledger/summary')).length)
    .toBeGreaterThanOrEqual(1);
  expect(requests.every((url) => url.includes(bookPath + '/ledger/summary'))).toBeTruthy();
  for (const original of originals) {
    const refreshed = await (await page.request.get(bookPath + '/entries/' + original.id)).json();
    expect(refreshed).toEqual(original);
  }
  expect(external).toEqual([]);
});

test('stale and missing spot rates remain explicit and do not modify native history', async ({ page }) => {
  await registerAndSignIn(page, 'display-rates-failure');
  const book = await (
    await page.request.post('/api/v1/books', { data: { name: 'Synthetic stale rates', reportingCurrency: 'USD' } })
  ).json();
  const bookPath = '/api/v1/books/' + book.id;
  const subject = (await (await page.request.get(bookPath + '/subjects')).json()).items[0];
  const group = await (
    await page.request.post('/api/v1/accounts/groups', { data: { name: 'Synthetic wallet group' } })
  ).json();
  const account = await (
    await page.request.post('/api/v1/accounts', {
      data: {
        name: 'Native USD wallet',
        groupId: group.id,
        type: 'cash',
        currency: 'USD',
        openingBalanceCents: 0,
        sharedBookIds: [book.id],
      },
    })
  ).json();
  const result = await page.request.post(bookPath + '/entries', {
    data: {
      type: 'income',
      accountId: account.id,
      subjectId: subject.id,
      amountCents: 12345,
      transactionCurrency: 'USD',
      accountCurrency: 'USD',
      note: 'Native unconverted income',
      occurredAt: new Date().toISOString(),
    },
  });
  expect(result.status()).toBe(201);
  const original = await result.json();
  expect((await page.request.patch('/api/v1/users/me', { data: { baseCurrency: 'CAD' } })).status()).toBe(200);
  const updatedAt = new Date(Date.now() - 9 * 3600000).toISOString();
  await page.route('**/api/v1/exchange-rates', (route) =>
    route.fulfill({
      json: [
        { currency: 'USD', unitsPerUsd: '1', source: 'fixture', updatedAt },
        { currency: 'CAD', unitsPerUsd: '1.444997', source: 'fixture', updatedAt },
      ],
    }),
  );
  await page.goto('/?book=' + book.id);
  await expect(page.getByText(/Rates may be stale/)).toBeVisible();
  await expect(page.getByText('Native unconverted income', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Monthly spending budget' })).toContainText('178.38');
  await page.unroute('**/api/v1/exchange-rates');
  await page.route('**/api/v1/exchange-rates', (route) => route.fulfill({ json: [] }));
  await page.reload();
  await expect(page.getByText('Exchange rate unavailable', { exact: true })).toBeVisible();
  await expect(page.getByText('Native unconverted income', { exact: true })).toBeVisible();
  expect(await (await page.request.get(bookPath + '/entries/' + original.id)).json()).toEqual(original);
});
