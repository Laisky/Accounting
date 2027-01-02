import { expect, test } from '@playwright/test';
import { chooseDropdown, openDropdown, chooseRecordBook, defaultSubjectId, registerAndSignIn } from './helpers';

test('explicit cross-currency transfer requires both amounts and fee review and preserves both legs', async ({
  page,
}) => {
  test.setTimeout(90000);
  await registerAndSignIn(page, 'transfer-legs');
  const response = await page.request.post('/api/v1/books', {
    data: { name: 'Synthetic transfer book', reportingCurrency: 'USD' },
  });
  expect(response.status()).toBe(201);
  const book = await response.json();
  const groupResponse = await page.request.post('/api/v1/accounts/groups', {
    data: { name: 'Synthetic transfer wallets', sortOrder: 0 },
  });
  expect(groupResponse.status()).toBe(201);
  const group = await groupResponse.json();
  const accounts = [];
  for (const currency of ['CNY', 'USD']) {
    const created = await page.request.post('/api/v1/accounts', {
      data: {
        name: 'Synthetic ' + currency,
        groupId: group.id,
        type: 'cash',
        currency,
        openingBalanceCents: 0,
        sharedBookIds: [book.id],
      },
    });
    expect(created.status()).toBe(201);
    accounts.push(await created.json());
  }
  await page.goto('/record');
  await page.getByRole('tab', { name: 'Transfer' }).click();
  await chooseRecordBook(page, book.id);
  await page.getByRole('button', { name: 'Account', exact: true }).click();
  const sourcePicker = page.getByRole('dialog', { name: 'Account', exact: true });
  await sourcePicker.getByRole('textbox', { name: 'Search accounts' }).fill('Synthetic CNY');
  await sourcePicker.getByRole('button', { name: /Synthetic CNY/ }).click();
  await page.getByRole('button', { name: 'To account', exact: true }).click();
  const destinationPicker = page.getByRole('dialog', { name: 'To account', exact: true });
  await destinationPicker.getByRole('textbox', { name: 'Search accounts' }).fill('Synthetic USD');
  await destinationPicker.getByRole('button', { name: /Synthetic USD/ }).click();
  await page.getByRole('button', { name: '7', exact: true }).click();
  await page.getByRole('button', { name: '2', exact: true }).click();
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeDisabled();
  await page.getByLabel('Incoming amount', { exact: true }).fill('10');
  await expect(save).toBeDisabled();
  await page.getByRole('checkbox', { name: /I confirm these amounts/ }).check();
  await expect(save).toBeEnabled();
  await page.getByLabel('Incoming amount', { exact: true }).fill('11');
  await expect(save).toBeDisabled();
  await page.getByLabel('Incoming amount', { exact: true }).fill('10');
  await page.getByRole('checkbox', { name: /I confirm these amounts/ }).check();
  await page.getByPlaceholder('Add a note...').fill('Synthetic FX transfer');
  await save.click();
  await expect(page.getByText('Transaction saved.')).toBeVisible();
  const list = await page.request.get('/api/v1/books/' + book.id + '/entries');
  expect(list.ok()).toBeTruthy();
  const entry = (await list.json()).entries.find((item: { note: string }) => item.note === 'Synthetic FX transfer');
  expect(entry.transferLegs).toEqual({
    sourceAmountCents: 7200,
    sourceCurrency: 'CNY',
    destinationAmountCents: 1000,
    destinationCurrency: 'USD',
    reportingAmountCents: null,
    reportingCurrency: 'USD',
    feeTreatment: 'none',
    valuationStatus: 'unknown',
  });
  expect(
    (
      await page.request.patch('/api/v1/books/' + book.id + '/entries/' + entry.id, {
        data: { note: 'Synthetic edited note' },
      })
    ).status(),
  ).toBe(200);
  const refetched = await page.request.get('/api/v1/books/' + book.id + '/entries');
  expect((await refetched.json()).entries.find((item: { id: string }) => item.id === entry.id).transferLegs).toEqual(
    entry.transferLegs,
  );
});

test('two native transfer amounts remain intact on 320px and 390px history, search, and detail', async ({ page }) => {
  test.setTimeout(90000);
  await registerAndSignIn(page, 'native-leg-layout');
  const createdBook = await page.request.post('/api/v1/books', {
    data: { name: 'Native transfer layout book', reportingCurrency: 'USD' },
  });
  expect(createdBook.status()).toBe(201);
  const book = await createdBook.json();
  const groupResponse = await page.request.post('/api/v1/accounts/groups', {
    data: { name: 'Native layout wallets', sortOrder: 0 },
  });
  expect(groupResponse.status()).toBe(201);
  const group = await groupResponse.json();
  const accounts: string[] = [];
  for (const currency of ['CNY', 'USD']) {
    const account = await page.request.post('/api/v1/accounts', {
      data: {
        name: 'Layout ' + currency,
        groupId: group.id,
        type: 'cash',
        currency,
        openingBalanceCents: 0,
        sharedBookIds: [book.id],
      },
    });
    expect(account.status()).toBe(201);
    accounts.push((await account.json()).id);
  }
  const note = 'Native amount spacing fixture';
  const transfer = await page.request.post('/api/v1/books/' + book.id + '/entries', {
    data: {
      type: 'transfer',
      subjectId: await defaultSubjectId(page, book.id),
      accountId: accounts[0],
      destinationAccountId: accounts[1],
      amountCents: 765432,
      transactionCurrency: 'CNY',
      bookReportingCurrency: 'USD',
      occurredAt: new Date().toISOString(),
      note,
      transferLegs: {
        sourceAmountCents: 765432,
        sourceCurrency: 'CNY',
        destinationAmountCents: 100099,
        destinationCurrency: 'USD',
        reportingAmountCents: 100099,
        reportingCurrency: 'USD',
        valuationStatus: 'known',
        feeTreatment: 'none',
      },
    },
  });
  expect(transfer.status()).toBe(201);
  const entry = await transfer.json();

  async function checkLayout(width: number, route: string, scope: string) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/home');
    const bookSwitcher = page.locator('.bookSwitcher [role=combobox]');
    const bookOptions = await openDropdown(bookSwitcher);
    await expect(bookOptions.locator('[role=option][data-value=' + JSON.stringify(book.id) + ']')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await chooseDropdown(bookSwitcher, book.id);
    const transaction = page.getByRole('button', { name: 'Open ' + note + ' detail' });
    await expect(transaction).toBeVisible();
    if (route.startsWith('/entries/')) {
      await transaction.click();
      await expect(page).toHaveURL(new RegExp('/entries/' + entry.id + '(?:[?].*)?$'));
    } else if (route.startsWith('/search')) {
      await page.locator('.mobileHeader').getByRole('button', { name: 'Search transactions' }).click();
      await page.getByRole('textbox', { name: 'Search transactions' }).fill(note);
      await page.getByRole('button', { name: 'Search', exact: true }).click();
      await expect(page).toHaveURL(/\/search\?.*\bquery=/);
    }
    const amount = page.locator(scope + ' .nativeTransferAmount').first();
    await expect(amount).toBeVisible();
    await expect(amount.locator(':scope > span')).toHaveCount(2);
    await expect(amount.locator(':scope > span').nth(0)).toHaveText('CN¥7,654.32');
    await expect(amount.locator(':scope > span').nth(1)).toHaveText('→ $1,000.99');
    const geometry = await amount.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const [first, second] = Array.from(element.querySelectorAll(':scope > span'));
      const firstBox = first!.getBoundingClientRect();
      const secondBox = second!.getBoundingClientRect();
      const content = document.querySelector('.mobileContent')!;
      return {
        stacked: secondBox.top >= firstBox.bottom,
        intact: [first!, second!].every((span) => {
          const rect = span.getBoundingClientRect();
          return (
            getComputedStyle(span).whiteSpace === 'nowrap' && rect.left >= box.left - 1 && rect.right <= box.right + 1
          );
        }),
        horizontalOverflow: element.scrollWidth - element.clientWidth,
        documentWidth: document.documentElement.scrollWidth,
        contentOverflow: content.scrollWidth - content.clientWidth,
      };
    });
    expect(geometry.stacked, route + ' legs must remain on separate lines').toBe(true);
    expect(geometry.intact, route + ' currency values must not wrap or clip').toBe(true);
    expect(geometry.horizontalOverflow).toBeLessThanOrEqual(1);
    expect(geometry.documentWidth).toBeLessThanOrEqual(width);
    expect(geometry.contentOverflow).toBeLessThanOrEqual(1);
  }
  for (const width of [320, 390]) {
    await checkLayout(width, '/home', '.transactionList');
    await checkLayout(width, '/search?query=' + encodeURIComponent(note), '.transactionSearchResults');
    await checkLayout(width, '/entries/' + entry.id, '.entryDetailPanel');
  }
});
