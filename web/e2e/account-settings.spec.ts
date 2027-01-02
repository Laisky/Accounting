import { expect, test } from '@playwright/test';
import { chooseDropdown, registerAndSignIn } from './helpers';

test('edit account from its details without changing historical balances', async ({ page }) => {
  test.setTimeout(120000);
  await registerAndSignIn(page, 'account-settings');
  const book = await (
    await page.request.post('/api/v1/books', { data: { name: 'Test ledger', reportingCurrency: 'CAD' } })
  ).json();
  const group = await (await page.request.post('/api/v1/accounts/groups', { data: { name: 'Wallets' } })).json();
  const secondGroup = await (
    await page.request.post('/api/v1/accounts/groups', { data: { name: 'Savings wallets' } })
  ).json();
  const response = await page.request.post('/api/v1/accounts', {
    data: {
      name: 'Test cash',
      groupId: group.id,
      type: 'cash',
      currency: 'CAD',
      currencies: ['CAD'],
      sharedBookIds: [book.id],
      openingBalanceCents: 12345,
    },
  });
  expect(response.status()).toBe(201);
  const account = await response.json();
  await page.goto('/accounts/' + account.id + '/transactions');
  await page.getByRole('button', { name: 'Edit account' }).click({ timeout: 15000 });
  await expect(page).toHaveURL(new RegExp('editAccount=' + account.id));
  await page.goBack();
  await expect(page.getByRole('dialog')).toBeHidden();
  await page.goForward();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('dialog')).toBeVisible();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Account name').fill('Updated wallet');
  await chooseDropdown(dialog.getByRole('combobox', { name: 'Type', exact: true }), 'savings');
  await chooseDropdown(dialog.getByRole('combobox', { name: 'Account group' }), secondGroup.id);
  await chooseDropdown(dialog.getByRole('combobox', { name: 'Additional currencies' }), 'USD');
  await dialog.getByRole('button', { name: 'Add currency' }).click();
  await dialog.getByRole('button', { name: 'Save account' }).click();
  await expect(dialog).toBeHidden();
  const saved = (await (await page.request.get('/api/v1/accounts')).json()).items.find(
    (a: { id: string }) => a.id === account.id,
  );
  expect(saved).toMatchObject({
    name: 'Updated wallet',
    type: 'savings',
    groupId: secondGroup.id,
    currency: 'CAD',
    currencies: ['CAD', 'USD'],
    openingBalanceCents: 12345,
    sharedBookIds: [book.id],
  });
  const balances = (await (await page.request.get('/api/v1/accounts/balances')).json()).filter(
    (b: { accountId: string }) => b.accountId === account.id,
  );
  expect(balances).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ currency: 'CAD', knownBalanceCents: 12345 }),
      expect.objectContaining({ currency: 'USD', knownBalanceCents: 0 }),
    ]),
  );
  await page.reload();
  await expect(page.getByRole('region', { name: 'Updated wallet transactions' })).toBeVisible();
  await page.goto('/accounts');
  await page.getByRole('button', { name: /Savings and loans/ }).click();
  await expect(page.getByRole('button', { name: 'Open Updated wallet transactions' })).toBeVisible();
  await page.getByRole('button', { name: 'Edit Updated wallet' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page).toHaveURL(new RegExp('editAccount=' + account.id));
  await page.reload();
  await expect(page.getByRole('dialog')).toBeVisible();
});
