import { expect, test } from '@playwright/test';
import { chooseRecordField, defaultSubjectId, registerAndSignIn } from './helpers';

test('Record chooses one multi-currency account identity, searches by currency and posts independent native legs', async ({
  page,
  isMobile,
}) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: isMobile ? 390 : 1440, height: 900 });
  await registerAndSignIn(page, 'record-multicurrency');
  const created = await page.request.post('/api/v1/books', {
    data: { name: 'Native wallets', reportingCurrency: 'CAD' },
  });
  expect(created.status()).toBe(201);
  const book = (await created.json()).id;
  const subjectId = await defaultSubjectId(page, book);
  const cg = await page.request.post('/api/v1/accounts/groups', { data: { name: 'Wallets' } });
  expect(cg.status()).toBe(201);
  const groupId = (await cg.json()).id;
  const makeAccount = async (name: string, type: string, currency: string, currencies: string[]) => {
    const response = await page.request.post('/api/v1/accounts', {
      data: { name, type, currency, currencies, groupId, openingBalanceCents: 0, sharedBookIds: [book] },
    });
    expect(response.status()).toBe(201);
    return await response.json();
  };
  const main = await makeAccount('Multi wallet', 'cash', 'CAD', ['CAD', 'USD']);
  const dest = await makeAccount('Travel wallet', 'savings', 'USD', ['USD', 'CAD']);
  const others = [];
  for (let i = 0; i < 11; i++)
    others.push(await makeAccount('Other wallet ' + i, i % 2 ? 'cash' : 'savings', 'CAD', ['CAD']));
  const categoryResponse = await page.request.post('/api/v1/books/' + book + '/categories', {
    data: { name: 'Wallet usage fixture', direction: 'expense', sortOrder: 0 },
  });
  expect(categoryResponse.status()).toBe(201);
  const category = (await categoryResponse.json()).id;
  for (const [account, count] of [[main, 20], [dest, 3], ...others.map((a, i) => [a, (i % 3) + 1])] as const) {
    for (let i = 0; i < count; i++) {
      const response = await page.request.post('/api/v1/books/' + book + '/entries', {
        data: {
          type: 'expense',
          categoryId: category,
          subjectId,
          accountId: account.id,
          amountCents: 10,
          accountCurrency: 'CAD',
          transactionCurrency: 'CAD',
          occurredAt: new Date(Date.UTC(2026, 0, 1 + i)).toISOString(),
        },
      });
      expect(response.status()).toBe(201);
    }
  }
  const secondBookResponse = await page.request.post('/api/v1/books', {
    data: { name: 'Isolated currency ledger', reportingCurrency: 'CNY' },
  });
  expect(secondBookResponse.status()).toBe(201);
  const secondBook = (await secondBookResponse.json()).id;
  const secondAccount = await page.request.post('/api/v1/accounts', {
    data: {
      name: 'CNY-only wallet',
      type: 'cash',
      currency: 'CNY',
      currencies: ['CNY'],
      groupId,
      openingBalanceCents: 0,
      sharedBookIds: [secondBook],
    },
  });
  expect(secondAccount.status()).toBe(201);
  const ranked = await page.request.get('/api/v1/books/' + book + '/categories/' + category + '/account-usage');
  expect(ranked.ok()).toBeTruthy();
  const usage = await ranked.json();
  expect(usage).toHaveLength(10);
  expect(usage[0]).toEqual({ accountId: main.id, count: 20 });
  const openRecord = async () => {
    await page.goto('/record');
    await page.getByRole('combobox', { name: 'Switch book' }).selectOption(book);
  };
  await openRecord();
  await page.getByRole('button', { name: 'Account', exact: true }).click();
  const picker = page.getByRole('dialog', { name: 'Account', exact: true });
  await expect(picker).toBeVisible();
  const frequently = picker.getByRole('region', { name: 'Frequently used' });
  await expect(frequently.getByRole('button')).toHaveCount(10);
  await expect(frequently.getByRole('button').first()).toContainText('Multi wallet');
  await expect(picker.getByRole('button', { name: /Multi wallet/ })).toHaveCount(1);
  await picker.getByRole('textbox', { name: 'Search accounts' }).fill('USD');
  await expect(picker.locator('.recordAccountPickerRow')).toHaveCount(2);
  await expect(picker.getByRole('button', { name: /Multi wallet/ })).toContainText('CAD · USD');
  await page.keyboard.press('Escape');
  await expect(picker).not.toBeVisible();
  await expect(page.getByRole('button', { name: 'Account', exact: true })).toBeFocused();
  const choose = async (label: string, name: string) => {
    await page.getByRole('button', { name: label, exact: true }).click();
    const dialog = page.getByRole('dialog', { name: label, exact: true });
    await dialog.getByRole('textbox', { name: 'Search accounts' }).fill(name);
    await dialog.getByRole('button', { name: new RegExp(name) }).click();
  };
  for (const currency of ['CAD', 'USD']) {
    let releaseRanking: (() => void) | undefined;
    const rankPattern = '**/category-shortcuts?direction=expense';
    if (currency === 'USD') {
      const gate = new Promise<void>((resolve) => {
        releaseRanking = resolve;
      });
      await page.route(rankPattern, async (route) => {
        await gate;
        await route.continue();
      });
      await openRecord();
    }
    await choose('Account', 'Multi wallet');
    const selector = page.locator('.recordFields [aria-label="Currency"]');
    await page.getByRole('button', { name: 'Currency', exact: true }).click();
    const currencyPicker = page.getByRole('dialog', { name: 'Currency', exact: true });
    await expect(currencyPicker.locator('.recordChoiceOption')).toHaveCount(2);
    await currencyPicker.getByRole('button', { name: currency, exact: true }).click();
    await expect(selector).toContainText(currency);
    if (releaseRanking) {
      releaseRanking();
      await expect(page.locator('.categoryShortcutScroll').getByRole('button').first()).toContainText(
        'Wallet usage fixture',
      );
      await page.unroute(rankPattern);
      await expect(selector).toContainText(currency);
      await page.getByRole('combobox', { name: 'Switch book' }).selectOption(secondBook);
      await expect(selector).toContainText('CNY');
      await page.getByRole('combobox', { name: 'Switch book' }).selectOption(book);
      await expect(selector).toContainText('USD');
    }
    await page.getByRole('button', { name: 'All', exact: true }).click();
    const categories = page.getByRole('dialog', { name: 'Select category' });
    await categories.getByRole('textbox', { name: 'Search categories' }).fill('Wallet usage fixture');
    await categories.getByRole('button', { name: /Wallet usage fixture/ }).click();
    await expect(selector).toContainText(currency);
    await page.getByRole('button', { name: '5', exact: true }).click();
    await page.getByPlaceholder('Add a note...').fill('Native ' + currency);
    await expect(selector).toContainText(currency);
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByText('Transaction saved.')).toBeVisible();
    await openRecord();
  }
  await page.getByRole('tab', { name: 'Transfer', exact: true }).click();
  await choose('Account', 'Multi wallet');
  await choose('To account', 'Travel wallet');
  await chooseRecordField(page, 'Source currency', 'CAD');
  await chooseRecordField(page, 'Destination currency', 'USD');
  await page.getByRole('button', { name: '7', exact: true }).click();
  await page.getByRole('button', { name: '2', exact: true }).click();
  await page.getByLabel('Incoming amount', { exact: true }).fill('50');
  await page.getByRole('checkbox', { name: /I confirm these amounts/ }).check();
  await page.getByPlaceholder('Add a note...').fill('Native transfer');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Transaction saved.')).toBeVisible();
  await openRecord();
  await page.getByRole('tab', { name: 'Transfer', exact: true }).click();
  await choose('Account', 'Multi wallet');
  await choose('To account', 'Multi wallet');
  await chooseRecordField(page, 'Source currency', 'CAD');
  await expect(page.locator('.recordFields [aria-label="Destination currency"]')).toContainText('USD');
  await expect(page.getByRole('button', { name: 'Destination currency', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '8', exact: true }).click();
  await page.getByLabel('Incoming amount', { exact: true }).fill('6');
  await page.getByRole('checkbox', { name: /I confirm these amounts/ }).check();
  await page.getByPlaceholder('Add a note...').fill('Native internal exchange');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Transaction saved.')).toBeVisible();
  const list = await page.request.get('/api/v1/books/' + book + '/entries?page=1&page_size=100');
  expect(list.ok()).toBeTruthy();
  const entries = (await list.json()).entries;
  for (const currency of ['CAD', 'USD']) {
    const entry = entries.find((item: { note: string }) => item.note === 'Native ' + currency);
    expect(entry).toMatchObject({
      accountId: main.id,
      accountCurrency: currency,
      transactionCurrency: currency,
      amountCents: 500,
    });
  }
  const transfer = entries.find((item: { note: string }) => item.note === 'Native transfer');
  const internal = entries.find((item: { note: string }) => item.note === 'Native internal exchange');
  expect(internal).toMatchObject({
    accountId: main.id,
    destinationAccountId: main.id,
    transferLegs: {
      sourceCurrency: 'CAD',
      sourceAmountCents: 800,
      destinationCurrency: 'USD',
      destinationAmountCents: 600,
    },
  });
  expect(transfer.transferLegs).toMatchObject({
    sourceCurrency: 'CAD',
    sourceAmountCents: 7200,
    destinationCurrency: 'USD',
    destinationAmountCents: 5000,
    reportingCurrency: 'CAD',
    reportingAmountCents: 7200,
  });
});
