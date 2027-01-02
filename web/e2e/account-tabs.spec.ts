import { expect, test } from '@playwright/test';
import { chooseDropdown, registerAndSignIn } from './helpers';

test('Accounts has independent deep-linkable subpages', async ({ page }) => {
  const email = await registerAndSignIn(page, 'account-tabs');
  await page.goto('/accounts');
  const nav = page.getByRole('navigation', { name: 'Account sections' });
  const accounts = page.getByRole('region', { name: 'Net assets' });
  const ledger = page.getByRole('form', { name: 'Book settings' });
  const members = page.getByRole('article', { name: 'Book members' });
  const subjects = page.getByRole('article', { name: 'Bookkeeping subjects' });
  await page.getByRole('button', { name: 'Set up default accounts' }).click();
  await expect(page.getByText('Default accounts ready.')).toBeVisible();
  await expect(accounts).toBeVisible();
  await expect(ledger).toHaveCount(0);
  await expect(members).toHaveCount(0);
  await nav.getByRole('link', { name: 'Ledgers' }).click();
  await expect(page).toHaveURL(/section=ledgers(?:&|$)/);
  await expect(nav.getByRole('link', { name: 'Ledgers' })).toHaveAttribute('aria-current', 'page');
  await expect(ledger).toHaveCount(0);
  await expect(nav.getByRole('link', { name: 'Members' })).toHaveCount(0);
  await page.locator('a[href*="section=ledger&book="]').first().click();
  await expect(ledger).toBeVisible();
  await expect(accounts).toHaveCount(0);
  await expect(members).toHaveCount(0);
  await page.getByRole('link', { name: 'Members', exact: true }).click();
  await expect(page).toHaveURL(/section=members(?:&|$)/);
  await expect(members).toBeVisible();
  await expect(members.getByText(email, { exact: true })).toBeVisible();
  await expect(subjects).toHaveCount(0);
  await page.getByRole('link', { name: 'Subjects', exact: true }).click();
  await expect(page).toHaveURL(/section=subjects(?:&|$)/);
  await expect(subjects).toBeVisible();
  await expect(members).toHaveCount(0);
  await expect(ledger).toHaveCount(0);
  await page.reload();
  await expect(subjects).toBeVisible();
  await page.goBack();
  await expect(members).toBeVisible();
  await page.goBack();
  await expect(ledger).toBeVisible();
  await nav.getByRole('link', { name: 'Accounts', exact: true }).click();
  await expect(accounts).toBeVisible();
  await expect(nav.getByRole('link', { name: 'Accounts', exact: true })).toHaveAttribute('aria-current', 'page');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('create and edit one account with independent native currency balances', async ({ page }) => {
  await registerAndSignIn(page, 'account-native-currencies');
  await page.goto('/accounts');
  const form = page.getByRole('form', { name: 'Create account' });
  await form.getByLabel('Account name').fill('Multi-currency wallet');
  await chooseDropdown(form.getByRole('combobox', { name: 'Currency', exact: true }), 'USD');
  await chooseDropdown(form.getByLabel('Additional currencies', { exact: true }), 'CAD');
  await form.getByRole('button', { name: 'Add currency', exact: true }).click();
  await form.getByLabel('Opening balance', { exact: true }).fill('123.45');
  await form.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('Account created.')).toBeVisible();
  const row = page.getByRole('listitem').filter({ hasText: 'Multi-currency wallet' });
  await expect(row).toHaveCount(1);
  const native = row.locator('.accountNativeBalances b');
  await expect(native).toHaveCount(2);
  await expect(native.filter({ hasText: 'USD' })).toContainText('$123.45');
  await expect(native.filter({ hasText: 'CAD' })).toContainText('0.00');
  await row.getByRole('button', { name: 'Edit Multi-currency wallet' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit Multi-currency wallet' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Remove CAD' })).toHaveCount(0);
  await chooseDropdown(dialog.getByLabel('Additional currencies', { exact: true }), 'EUR');
  await dialog.getByRole('button', { name: 'Add currency' }).click();
  await dialog.getByRole('button', { name: 'Save account' }).click();
  await expect(page.getByText('Account updated.')).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect(native).toHaveCount(3);
  await expect(native.filter({ hasText: 'EUR' })).toContainText('0.00');
  await page.reload();
  await expect(row).toHaveCount(1);
  await expect(row.locator('.accountNativeBalances b')).toHaveCount(3);
  const accounts = (await (await page.request.get('/api/v1/accounts')).json()).items;
  const wallet = accounts.filter((account: { name: string }) => account.name === 'Multi-currency wallet');
  expect(wallet).toHaveLength(1);
  // A personal wallet does not require a ledger; creating one cannot silently
  // create a Household ledger or grant any ledger association.
  expect(wallet[0].sharedBookIds ?? []).toEqual([]);
  const personalBooks = await (await page.request.get('/api/v1/books')).json();
  expect(personalBooks.items).toHaveLength(0);
  expect(wallet[0].currencies).toEqual(expect.arrayContaining(['USD', 'CAD', 'EUR']));
  const accountBalances = await (await page.request.get('/api/v1/accounts/balances')).json();
  expect(accountBalances.filter((balance: { accountId: string }) => balance.accountId === wallet[0].id)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ currency: 'USD', knownBalanceCents: 12345 }),
      expect.objectContaining({ currency: 'CAD', knownBalanceCents: 0 }),
      expect.objectContaining({ currency: 'EUR', knownBalanceCents: 0 }),
    ]),
  );
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
