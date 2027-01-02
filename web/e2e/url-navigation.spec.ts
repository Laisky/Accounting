import { expect, test } from '@playwright/test';
import { defaultSubjectId, registerAndSignIn } from './helpers';

test('record tabs and the account-picker dialog can open directly, reload and follow history', async ({ page }) => {
  await registerAndSignIn(page, 'deep-links-record');
  const created = await page.request.post('/api/v1/books', {
    data: { name: 'Route fixture', reportingCurrency: 'CAD' },
  });
  expect(created.status()).toBe(201);
  const book = (await created.json()).id;
  await page.goto('/record?book=' + book + '&type=transfer&account=destination');
  const destination = page.getByRole('dialog');
  await expect(destination).toBeVisible();
  await page.reload();
  await expect(destination).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(destination).not.toBeVisible();
  await expect(page).not.toHaveURL(/account=destination/);
  await page.goBack();
  await expect(destination).toBeVisible();
  await page.goForward();
  await expect(destination).not.toBeVisible();
  await page.getByRole('tab', { name: 'Expense', exact: true }).click();
  await expect(page).toHaveURL(/type=expense/);
  await page.goBack();
  await expect(page).toHaveURL(/type=transfer/);
});

test('reports preserve selected ledger, filters and period through tabs, refresh and history', async ({ page }) => {
  await registerAndSignIn(page, 'deep-links-reports');
  const created = await page.request.post('/api/v1/books', {
    data: { name: 'Report route fixture', reportingCurrency: 'CAD' },
  });
  expect(created.status()).toBe(201);
  const book = (await created.json()).id;
  await page.goto('/reports?book=' + book + '&time=year&period=2025&flow=expense&filters=1');
  await expect(page).toHaveURL(/\/reports\/category\?/);
  await expect(page.locator('#report-filter-panel')).toBeVisible();
  await expect(page.locator('.periodStepper')).toContainText('2025');
  const initial = page.url();
  await page.getByRole('tab', { name: 'Trend', exact: true }).click();
  await expect(page).toHaveURL(/\/reports\/trend\?/);
  await expect(page.locator('#report-filter-panel')).toBeVisible();
  await expect(page.locator('.periodStepper')).toContainText('2025');
  await page.reload();
  await expect(page.locator('.periodStepper')).toContainText('2025');
  await page.goBack();
  await expect(page).toHaveURL(initial);
  await expect(page.locator('#report-filter-panel')).toBeVisible();
});

test('an explicitly inaccessible book cannot silently select another ledger', async ({ page }) => {
  await registerAndSignIn(page, 'deep-links-invalid');
  const created = await page.request.post('/api/v1/books', {
    data: { name: 'Private fixture', reportingCurrency: 'CAD' },
  });
  expect(created.status()).toBe(201);
  const book = (await created.json()).id;
  let requestedLedger = false;
  page.on('request', (request) => {
    if (request.url().includes('/books/' + book + '/entries')) requestedLedger = true;
  });
  await page.goto('/reports/category?book=invalid');
  await expect(page.locator('.reportWorkspace')).toBeVisible();
  await expect(page.locator('.reportWorkspace')).not.toContainText('Private fixture');
  expect(requestedLedger).toBe(false);
});

test('multi-currency account tabs and transaction edit mode are independently addressable', async ({ page }) => {
  await registerAndSignIn(page, 'deep-links-account');
  const created = await page.request.post('/api/v1/books', {
    data: { name: 'Account route fixture', reportingCurrency: 'USD' },
  });
  expect(created.status()).toBe(201);
  const book = (await created.json()).id;
  const group = await page.request.post('/api/v1/accounts/groups', { data: { name: 'Route wallets' } });
  expect(group.status()).toBe(201);
  const createdAccount = await page.request.post('/api/v1/accounts', {
    data: {
      name: 'Route wallet',
      groupId: (await group.json()).id,
      type: 'cash',
      currency: 'USD',
      currencies: ['USD', 'CAD'],
      openingBalanceCents: 0,
      sharedBookIds: [book],
    },
  });
  expect(createdAccount.status()).toBe(201);
  const account = (await createdAccount.json()).id;
  const subject = await defaultSubjectId(page, book);
  const added = await page.request.post('/api/v1/books/' + book + '/entries', {
    data: {
      accountId: account,
      subjectId: subject,
      type: 'income',
      amountCents: 10000,
      transactionCurrency: 'CAD',
      accountCurrency: 'CAD',
      occurredAt: new Date().toISOString(),
      note: 'Route fixture entry',
    },
  });
  expect(added.status()).toBe(201);
  const entry = (await added.json()).id;
  await page.goto('/accounts/' + account + '/transactions?book=' + book + '&currency=CAD');
  const native = page.getByRole('group', { name: 'Native currency balances' });
  const cad = native.getByRole('button', { name: /CAD/ });
  const usd = native.getByRole('button', { name: /USD/ });
  await expect(cad).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await expect(cad).toHaveAttribute('aria-pressed', 'true');
  await usd.click();
  await expect(page).toHaveURL(/currency=USD/);
  await page.goBack();
  await expect(cad).toHaveAttribute('aria-pressed', 'true');
  await page.goto('/entries/' + entry + '?book=' + book + '&edit=1');
  await expect(page).toHaveURL(/\/entries\/[^/]+\/edit\?book=/);
  await expect(page.getByRole('region', { name: 'Edit details' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('region', { name: 'Edit details' })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).last().click();
  await expect(page.getByRole('button', { name: 'Edit details' })).toBeVisible();
  await page.getByRole('button', { name: 'Edit details' }).click();
  await expect(page.getByRole('region', { name: 'Edit details' })).toBeVisible();
});
