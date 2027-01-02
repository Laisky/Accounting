import { expect, test } from '@playwright/test';
import { registerAndSignIn } from './helpers';

test('native account balances and same-account FX detail edits stay independent by currency', async ({ page }) => {
  test.setTimeout(90000);
  await registerAndSignIn(page, 'currency-detail');
  const bookResponse = await page.request.post('/api/v1/books', {
    data: { name: 'Synthetic currency ledger', reportingCurrency: 'USD' },
  });
  expect(bookResponse.status()).toBe(201);
  const book = await bookResponse.json();
  const bookPath = '/api/v1/books/' + book.id;
  const subject = (await (await page.request.get(bookPath + '/subjects')).json()).items[0];
  const groupResponse = await page.request.post('/api/v1/accounts/groups', {
    data: { name: 'Synthetic currency wallets' },
  });
  expect(groupResponse.status()).toBe(201);
  const group = await groupResponse.json();
  const accountResponse = await page.request.post('/api/v1/accounts', {
    data: {
      name: 'Cash multi-currency',
      type: 'cash',
      groupId: group.id,
      currency: 'USD',
      currencies: ['USD', 'CAD'],
      sharedBookIds: [book.id],
      openingBalanceCents: 0,
    },
  });
  expect(accountResponse.status()).toBe(201);
  const account = await accountResponse.json();
  const common = {
    accountId: account.id,
    subjectId: subject.id,
    occurredAt: new Date().toISOString(),
    bookReportingCurrency: 'USD',
  };
  for (const [currency, amountCents] of [
    ['USD', 10000],
    ['CAD', 20000],
  ] as const) {
    const response = await page.request.post(bookPath + '/entries', {
      data: {
        ...common,
        type: 'income',
        amountCents,
        accountCurrency: currency,
        transactionCurrency: currency,
        note: currency + ' opening income',
      },
    });
    expect(response.status()).toBe(201);
  }
  const conversion = await page.request.post(bookPath + '/entries', {
    data: {
      ...common,
      type: 'transfer',
      destinationAccountId: account.id,
      amountCents: 1000,
      accountCurrency: 'USD',
      transactionCurrency: 'USD',
      note: 'Synthetic convert cash',
      transferLegs: {
        sourceAmountCents: 1000,
        sourceCurrency: 'USD',
        destinationAmountCents: 1400,
        destinationCurrency: 'CAD',
        reportingAmountCents: 1000,
        reportingCurrency: 'USD',
        valuationStatus: 'known',
        feeTreatment: 'none',
      },
    },
  });
  expect(conversion.status()).toBe(201);
  const transfer = await conversion.json();
  async function balances(usd: number, cad: number) {
    const result = await page.request.get('/api/v1/accounts/balances');
    expect(result.ok()).toBeTruthy();
    const rows = (await result.json()).filter((row: { accountId: string }) => row.accountId === account.id);
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ currency: 'USD', knownBalanceCents: usd, unresolvedLegs: 0 }),
        expect.objectContaining({ currency: 'CAD', knownBalanceCents: cad, unresolvedLegs: 0 }),
      ]),
    );
  }
  await balances(9000, 21400);
  await page.goto('/accounts/' + account.id + '/transactions');
  const native = page.getByRole('group', { name: 'Native currency balances' });
  await expect(native.getByRole('button', { name: /USD/ })).toContainText('$90.00');
  await expect(native.getByRole('button', { name: /CAD/ })).toContainText('214.00');
  const item = page.getByRole('button', { name: /Open Synthetic convert cash detail/ });
  await expect(item).toContainText('-$10.00');
  await native.getByRole('button', { name: /CAD/ }).click();
  await expect(item).toContainText(/\+.*14\.00/);
  await expect(page.getByRole('slider', { name: 'Ledger balance trend' })).toHaveAttribute('aria-valuetext', /214\.00/);
  await item.click();
  await page.getByRole('button', { name: 'Edit details' }).click();
  await expect(page.getByRole('button', { name: 'Save details' })).toBeDisabled();
  await page.getByRole('textbox', { name: 'Note', exact: true }).fill('Synthetic convert cash ');
  const metadataResponse = page.waitForResponse(
    (response) => response.request().method() === 'PATCH' && response.url().endsWith('/entries/' + transfer.id),
  );
  await page.getByRole('button', { name: 'Save details' }).click();
  const metadata = await metadataResponse;
  expect(metadata.status()).toBe(200);
  expect(metadata.request().postDataJSON()).toEqual({ note: 'Synthetic convert cash ' });
  expect((await metadata.json()).transferLegs).toEqual(transfer.transferLegs);
  await page.getByRole('button', { name: 'Edit details' }).click();
  const amount = page.getByLabel('Outgoing amount');
  const incoming = page.getByLabel('Incoming amount');
  await amount.fill('20');
  await incoming.fill('28');
  await expect(page.getByRole('button', { name: 'Save details' })).toBeDisabled();
  await page.getByRole('checkbox', { name: /confirm these amounts/ }).check();
  const updateResponse = page.waitForResponse(
    (r) => r.request().method() === 'PATCH' && r.url().endsWith('/entries/' + transfer.id),
  );
  await page.getByRole('button', { name: 'Save details' }).click();
  const updated = await updateResponse;
  expect(updated.status()).toBe(200);
  expect((await updated.json()).transferLegs).toMatchObject({
    sourceAmountCents: 2000,
    sourceCurrency: 'USD',
    destinationAmountCents: 2800,
    destinationCurrency: 'CAD',
    reportingAmountCents: null,
  });
  await balances(8000, 22800);
  // Review the updated transaction fresh, then deliberately swap the two independent currencies.
  await page.goto('/entries/' + transfer.id);
  await page.getByRole('button', { name: 'Edit details' }).click();
  await page.getByRole('button', { name: 'Swap', exact: true }).click();
  await page.getByLabel('Outgoing amount').fill('30');
  await page.getByLabel('Incoming amount').fill('20');
  await page.getByRole('checkbox', { name: /confirm these amounts/ }).check();
  const swappedResponse = page.waitForResponse(
    (r) => r.request().method() === 'PATCH' && r.url().endsWith('/entries/' + transfer.id),
  );
  await page.getByRole('button', { name: 'Save details' }).click();
  const swapped = await swappedResponse;
  expect(swapped.status()).toBe(200);
  const swappedEntry = await swapped.json();
  expect(swappedEntry).toMatchObject({
    accountId: account.id,
    destinationAccountId: account.id,
    accountCurrency: 'CAD',
    transactionCurrency: 'CAD',
    transferLegs: {
      sourceAmountCents: 3000,
      sourceCurrency: 'CAD',
      destinationAmountCents: 2000,
      destinationCurrency: 'USD',
      reportingAmountCents: null,
    },
  });
  await balances(12000, 17000);
  await page.goto('/accounts/' + account.id + '/transactions');
  await expect(native.getByRole('button', { name: /USD/ })).toContainText('$120.00');
  await expect(item).toContainText('+$20.00');
  await native.getByRole('button', { name: /CAD/ }).click();
  await expect(item).toContainText(/-.*30\.00/);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1),
  ).toBeTruthy();
});
