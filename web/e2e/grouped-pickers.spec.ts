import { expect, test } from '@playwright/test';
import { chooseRecordField, defaultSubjectId, registerAndSignIn } from './helpers';

test('transfer source and destination account pickers open only Frequent and search local matching groups', async ({
  page,
}, testInfo) => {
  await registerAndSignIn(page, 'grouped-transfer');
  const book = await (
    await page.request.post('/api/v1/books', { data: { name: 'Grouped fixture', reportingCurrency: 'USD' } })
  ).json();
  const group = await (
    await page.request.post('/api/v1/accounts/groups', { data: { name: 'Fixture wallets' } })
  ).json();
  const create = async (name: string, type: string, currency: string, currencies: string[]) => {
    const response = await page.request.post('/api/v1/accounts', {
      data: { name, type, currency, currencies, groupId: group.id, openingBalanceCents: 0, sharedBookIds: [book.id] },
    });
    expect(response.status()).toBe(201);
    return response.json();
  };
  const source = await create('Cash wallet', 'cash', 'USD', ['USD', 'CAD']);
  const dest = await create('Travel savings', 'savings', 'USD', ['USD', 'CAD']);
  await create('其他支付钱包', 'payment_platform', 'EUR', ['EUR']);
  const inserted = await page.request.post('/api/v1/books/' + book.id + '/entries', {
    data: {
      type: 'transfer',
      subjectId: await defaultSubjectId(page, book.id),
      accountId: source.id,
      destinationAccountId: dest.id,
      amountCents: 1000,
      transactionCurrency: 'USD',
      accountCurrency: 'USD',
      occurredAt: new Date().toISOString(),
      transferLegs: {
        sourceAmountCents: 1000,
        sourceCurrency: 'USD',
        destinationAmountCents: 1000,
        destinationCurrency: 'USD',
        reportingAmountCents: 1000,
        reportingCurrency: 'USD',
        valuationStatus: 'known',
        feeTreatment: 'none',
      },
    },
  });
  expect(inserted.status()).toBe(201);
  await page.goto('/record?type=transfer&book=' + book.id + '&account=source');
  const picker = page.getByRole('dialog', { name: 'Account', exact: true });
  await expect(picker).toBeVisible();
  const frequent = picker.locator('details[aria-label="Frequently used"]');
  const classes = picker.locator('details:not([aria-label="Frequently used"])');
  await expect(frequent).toHaveAttribute('open', '');
  await expect(frequent.getByRole('button', { name: /Cash wallet/ })).toBeVisible();
  await expect(classes).toHaveCount(3);
  expect(
    await classes
      .locator('summary b')
      .evaluateAll((labels) => labels.every((label) => label.scrollWidth <= label.clientWidth + 1)),
  ).toBe(true);
  await expect(picker.locator('details:not([aria-label="Frequently used"])[open]')).toHaveCount(0);
  const savings = classes.filter({ has: page.locator('summary', { hasText: 'Savings' }) });
  await savings.locator('summary').focus();
  await page.keyboard.press('Enter');
  await expect(savings.getByRole('button', { name: /Travel savings/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(savings).not.toHaveAttribute('open', '');
  await picker.screenshot({ path: testInfo.outputPath('source.png') });

  let referenceReads = 0;
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname;
    if (
      request.method() === 'GET' &&
      (path.endsWith('/accounts') ||
        path.includes('/entries') ||
        path.endsWith('/categories') ||
        path.endsWith('/account-usage'))
    )
      referenceReads++;
  });
  const search = picker.getByRole('textbox', { name: 'Search accounts' });
  await search.focus();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: 'qita', selectionStart: 4, selectionEnd: 4 });
  await expect(search).toHaveValue('qita');
  await expect(classes).toHaveCount(3);
  await cdp.send('Input.imeSetComposition', { text: '其他', selectionStart: 2, selectionEnd: 2 });
  await cdp.send('Input.insertText', { text: '其他' });
  await expect(classes).toHaveCount(1);
  await expect(picker.getByRole('button', { name: /其他支付钱包/ })).toBeVisible();
  await search.clear();
  await expect(classes).toHaveCount(3);
  await expect(picker.locator('details:not([aria-label="Frequently used"])[open]')).toHaveCount(0);
  await search.fill('Cash wallet');
  await expect(classes).toHaveCount(1);
  await expect(picker.getByRole('button', { name: /Cash wallet/ })).toBeVisible();
  expect(referenceReads).toBe(0);
  await picker.getByRole('button', { name: /Cash wallet/ }).click();
  await chooseRecordField(page, 'Source currency', 'CAD');
  await page.getByRole('button', { name: 'To account', exact: true }).click();
  const destination = page.getByRole('dialog', { name: 'To account', exact: true });
  await expect(
    destination.locator('details[aria-label="Frequently used"][open]').getByRole('button', { name: /Travel savings/ }),
  ).toBeVisible();
  await expect(destination.locator('details:not([aria-label="Frequently used"])[open]')).toHaveCount(0);
  await destination.getByRole('textbox', { name: 'Search accounts' }).fill('Travel savings');
  await destination.getByRole('button', { name: /Travel savings/ }).click();
  await chooseRecordField(page, 'Destination currency', 'USD');
  await expect(page.locator('.recordFields [aria-label="Source currency"]')).toContainText('CAD');
  await expect(page.locator('.recordFields [aria-label="Destination currency"]')).toContainText('USD');
  await expect(page.getByRole('button', { name: 'Open calculator' })).toBeVisible();
  await cdp.detach();
});
