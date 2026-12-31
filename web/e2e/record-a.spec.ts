import { expect, test } from '@playwright/test';
import { chooseRecordBook, chooseRecordField, registerAndSignIn } from './helpers';

test('compact A transfer edits both native legs and applies calculator to selected amount only', async ({
  page,
  isMobile,
}) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: isMobile ? 390 : 1440, height: isMobile ? 844 : 900 });
  await registerAndSignIn(page, 'record-a-fixture');
  const bookResponse = await page.request.post('/api/v1/books', {
    data: { name: 'Synthetic A book', reportingCurrency: 'CAD' },
  });
  expect(bookResponse.status()).toBe(201);
  const book = (await bookResponse.json()).id;
  const groupResponse = await page.request.post('/api/v1/accounts/groups', { data: { name: 'Synthetic wallets' } });
  expect(groupResponse.status()).toBe(201);
  const group = (await groupResponse.json()).id;
  const accounts: string[] = [];
  for (const [name, currency, currencies] of [
    ['Chequing', 'CAD', ['CAD', 'USD']],
    ['Cash', 'USD', ['USD', 'CAD', 'CNY']],
  ] as const) {
    const r = await page.request.post('/api/v1/accounts', {
      data: { name, type: 'cash', currency, currencies, groupId: group, openingBalanceCents: 0, sharedBookIds: [book] },
    });
    expect(r.status()).toBe(201);
    accounts.push((await r.json()).id);
  }
  await page.goto('/record');
  await chooseRecordBook(page, book);
  await page.getByRole('tab', { name: 'Transfer', exact: true }).click();
  const chooseAccount = async (label: string, name: string) => {
    await page.getByRole('button', { name: label, exact: true }).click();
    const picker = page.getByRole('dialog', { name: label, exact: true });
    await picker.getByRole('textbox', { name: 'Search accounts' }).fill(name);
    await picker.getByRole('button', { name: new RegExp(name) }).click();
  };
  await chooseAccount('Account', 'Chequing');
  await chooseAccount('To account', 'Cash');
  await chooseRecordField(page, 'Source currency', 'CAD');
  await chooseRecordField(page, 'Destination currency', 'USD');
  const from = page.getByRole('textbox', { name: 'Outgoing amount', exact: true });
  const to = page.getByRole('textbox', { name: 'Incoming amount', exact: true });
  await from.fill('150');
  await to.fill('104.25');
  await expect(page.locator('.recordTransferFlow')).toContainText('1 CAD ≈ 0.695 USD');
  await expect(page.locator('.categoryShortcutGrid')).toHaveCount(0);
  await expect(page.locator('.recordFeeCheck')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await page.getByRole('checkbox', { name: /I confirm these amounts/ }).check();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
  await expect(page.locator('.recordTransferLeg.recordLegActive')).toContainText('To');
  await expect(page.locator('.recordDateControl')).toHaveAttribute('title', /Z$/);
  await page.screenshot({ path: test.info().outputPath('ledger-a-transfer.png') });
  await page.getByRole('button', { name: 'Open calculator' }).click();
  await page.getByRole('button', { name: 'Clear amount' }).click();
  const calc = page.locator('.calculatorGridOpen');
  for (const key of ['1', '0', '0', '+', '4', '.', '2', '5'])
    await calc.getByRole('button', { name: key, exact: true }).click();
  await expect(page.locator('.calculatorDisplay output')).toHaveText('104.25');
  await expect(page.getByRole('button', { name: 'Use calculator result' })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: test.info().outputPath('ledger-a-calculator.png') });
  await page.getByRole('button', { name: 'Clear amount' }).click();
  for (const key of ['2', '*', '3', '+', '4', '/', '2', '-', '1'])
    await calc.getByRole('button', { name: key, exact: true }).click();
  await expect(page.locator('.calculatorDisplay output')).toHaveText('7');
  await page.getByRole('button', { name: 'Apply calculation' }).click();
  await expect(to).toHaveValue('104.25');
  await page.getByRole('button', { name: 'Use calculator result' }).click();
  await expect(from).toHaveValue('150');
  await expect(to).toHaveValue('7');
  await expect(page.getByRole('checkbox', { name: /I confirm these amounts/ })).not.toBeChecked();
  // An invalid arithmetic draft cannot change either stored form amount.
  await from.click();
  await page.getByRole('button', { name: 'Open calculator' }).click();
  await page.getByRole('button', { name: 'Clear amount' }).click();
  for (const key of ['1', '/', '0']) await calc.getByRole('button', { name: key, exact: true }).click();
  await expect(page.getByRole('button', { name: 'Use calculator result' })).toBeDisabled();
  await expect(page.locator('.recordPadTarget')).toContainText('From');
  if (isMobile) {
    // Short phones use the scroll fallback rather than hiding the calculator or creating horizontal overflow.
    for (const size of [
      { width: 390, height: 760 },
      { width: 320, height: 700 },
    ]) {
      await page.setViewportSize(size);
      const use = page.getByRole('button', { name: 'Use calculator result' });
      await use.scrollIntoViewIfNeeded();
      const geometry = await use.evaluate((button) => {
        const rect = button.getBoundingClientRect();
        const nav = document.querySelector('.bottomNav')!.getBoundingClientRect();
        return { bottom: rect.bottom, navTop: nav.top, horizontal: document.documentElement.scrollWidth - innerWidth };
      });
      expect(geometry.horizontal).toBeLessThanOrEqual(1);
      expect(geometry.bottom).toBeLessThanOrEqual(geometry.navTop + 1);
    }
    await page.setViewportSize({ width: 390, height: 844 });
  }
  await page.getByRole('button', { name: 'Close calculator' }).click();
  await expect(from).toHaveValue('150');
  await expect(to).toHaveValue('7');
  await page.getByRole('button', { name: 'Swap', exact: true }).click();
  await expect(from).toHaveValue('7');
  await expect(to).toHaveValue('150');
  await expect(page.locator('.recordFields [aria-label="Source currency"]')).toContainText('USD');
  await expect(page.locator('.recordFields [aria-label="Destination currency"]')).toContainText('CAD');
  await expect(page.getByRole('button', { name: 'Account', exact: true })).toContainText('Cash');
  await expect(page.getByRole('button', { name: 'To account', exact: true })).toContainText('Chequing');
  await page.getByRole('checkbox', { name: /I confirm these amounts/ }).check();
  await page.getByPlaceholder('Add a note...').fill('Synthetic A swapped transfer');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Transaction saved.')).toBeVisible();
  const list = await (await page.request.get('/api/v1/books/' + book + '/entries')).json();
  const saved = list.entries.find((entry: { note: string }) => entry.note === 'Synthetic A swapped transfer');
  expect(saved.accountId).toBe(accounts[1]);
  expect(saved.destinationAccountId).toBe(accounts[0]);
  expect(saved.transferLegs).toEqual({
    sourceAmountCents: 700,
    sourceCurrency: 'USD',
    destinationAmountCents: 15000,
    destinationCurrency: 'CAD',
    reportingAmountCents: 15000,
    reportingCurrency: 'CAD',
    feeTreatment: 'none',
    valuationStatus: 'known',
  });

  // A transfer between two accounts in the same currency has one principal;
  // either amount input edits the same value, rather than fabricating a fee.
  await page.goto('/record?book=' + book + '&type=transfer');
  await chooseAccount('Account', 'Chequing');
  await chooseAccount('To account', 'Cash');
  await chooseRecordField(page, 'Source currency', 'CAD');
  await chooseRecordField(page, 'Destination currency', 'CAD');
  await from.fill('12.34');
  await expect(to).toHaveValue('12.34');
  await to.fill('56.78');
  await expect(from).toHaveValue('56.78');
  await expect(page.getByRole('checkbox', { name: /I confirm these amounts/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();

  // If neither native leg equals the ledger currency, the prior accounting
  // requirement for a known historical reporting amount remains intact.
  await chooseRecordField(page, 'Source currency', 'USD');
  await chooseRecordField(page, 'Destination currency', 'CNY');
  await from.fill('10');
  await to.fill('70');
  const reporting = page.getByRole('textbox', { name: 'Historical converted amount', exact: true });
  await expect(reporting).toBeVisible();
  await page.getByRole('checkbox', { name: /I confirm these amounts/ }).check();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await reporting.fill('13.55');
  await expect(page.getByRole('checkbox', { name: /I confirm these amounts/ })).not.toBeChecked();
  await page.getByRole('checkbox', { name: /I confirm these amounts/ }).check();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
});
