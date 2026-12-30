import { expect, test } from '@playwright/test';
import { registerAndSignIn } from './helpers';

test('Record fields avoid native select menus, show single-value currency and prefer assigned accounts', async ({
  page,
  isMobile,
}) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: isMobile ? 390 : 1440, height: 900 });
  await registerAndSignIn(page, 'record-fields');
  const book = await (
    await page.request.post('/api/v1/books', { data: { name: 'Field fixture', reportingCurrency: 'CAD' } })
  ).json();
  for (const [groupName, accountName, currencies] of [
    ['Wacai unresolved accounts', 'Wacai Unspecified source (CAD)', ['CAD']],
    ['Wallet fixtures', 'A legitimate wallet with a long descriptive name', ['CAD']],
    ['Other fixtures', 'Multi wallet', ['CAD', 'USD']],
  ] as const) {
    const group = await (await page.request.post('/api/v1/accounts/groups', { data: { name: groupName } })).json();
    const posted = await page.request.post('/api/v1/accounts', {
      data: {
        name: accountName,
        groupId: group.id,
        type: 'cash',
        currency: 'CAD',
        currencies,
        openingBalanceCents: 0,
        sharedBookIds: [book.id],
      },
    });
    expect(posted.status()).toBe(201);
  }
  await page.goto('/record');
  await page.getByRole('combobox', { name: 'Switch book' }).selectOption(book.id);
  const fields = page.getByRole('group', { name: 'Transaction details' });
  await expect(fields.locator('select')).toHaveCount(0);
  const account = fields.getByRole('button', { name: 'Account', exact: true });
  await expect(account).not.toContainText('Unassigned');
  await account.click();
  const picker = page.getByRole('dialog', { name: 'Account', exact: true });
  await expect(picker.getByRole('button', { name: /Unassigned/ })).toBeVisible();
  await expect(picker).not.toContainText('Wacai Unspecified');
  await picker.getByRole('button', { name: /A legitimate wallet/ }).click();
  await expect(fields.getByRole('button', { name: 'Currency', exact: true })).toHaveCount(0);
  await expect(fields.getByText('CAD', { exact: true })).toBeVisible();
  await account.click();
  await picker.getByRole('button', { name: /Multi wallet/ }).click();
  const currency = fields.getByRole('button', { name: 'Currency', exact: true });
  await currency.click();
  const choices = page.getByRole('dialog', { name: 'Currency' });
  await expect(choices).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(choices).not.toBeVisible();
  await expect(currency).toBeFocused();
  await currency.click();
  await choices.getByRole('button', { name: 'USD', exact: true }).click();
  await expect(currency).toContainText('USD');
  const geometry = await fields.evaluate((node) => ({ client: node.clientWidth, scroll: node.scrollWidth }));
  expect(geometry.scroll).toBeLessThanOrEqual(geometry.client + 1);
  await page.screenshot({ path: test.info().outputPath('record-fields.png') });
});
