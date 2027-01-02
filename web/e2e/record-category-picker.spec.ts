import { expect, test } from '@playwright/test';
import { chooseRecordBook, registerAndSignIn } from './helpers';

test('category picker collapses groups by default and expands only search matches', async ({ page }, testInfo) => {
  await registerAndSignIn(page, 'category-picker');
  const bookResponse = await page.request.post('/api/v1/books', {
    data: { name: 'Picker fixture', reportingCurrency: 'USD' },
  });
  expect(bookResponse.status()).toBe(201);
  const book = (await bookResponse.json()).id;
  for (const [name, children] of [
    ['Fixture food', ['Picker apple', 'Picker banana', 'Picker 苹果']],
    ['Fixture transport', ['Picker train']],
  ] as const) {
    const parent = await page.request.post('/api/v1/books/' + book + '/categories', {
      data: { name, direction: 'expense', sortOrder: 0 },
    });
    expect(parent.status()).toBe(201);
    const parentId = (await parent.json()).id;
    for (const child of children) {
      const response = await page.request.post('/api/v1/books/' + book + '/categories', {
        data: { name: child, direction: 'expense', parentId, sortOrder: 0 },
      });
      expect(response.status()).toBe(201);
    }
  }

  await page.goto('/record');
  await chooseRecordBook(page, book);
  const dialog = page.getByRole('group', { name: 'Category shortcuts' });
  await expect(page.getByRole('dialog', { name: 'Select category' })).toHaveCount(0);
  const groups = dialog.locator('details.categorySheetGroup:not(.categoryFrequentGroup)');
  await expect(dialog.locator('.categoryFrequentGroup[open]')).toHaveCount(1);
  const scroll = dialog.locator('.recordCategoryBrowserScroll');
  const beforePad = await page.locator('.calculatorPad').boundingBox();
  const metrics = await scroll.evaluate((e) => ({ client: e.clientHeight, scroll: e.scrollHeight }));
  expect(metrics.scroll).toBeGreaterThan(metrics.client);
  expect(metrics.client).toBeGreaterThanOrEqual(130);
  await scroll.evaluate((e) => {
    e.scrollTop = e.scrollHeight;
  });
  expect(await page.locator('.calculatorPad').boundingBox()).toEqual(beforePad);
  await scroll.evaluate((e) => {
    e.scrollTop = 0;
  });
  await page.screenshot({ path: testInfo.outputPath('inline-category-browser.png') });
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await save.scrollIntoViewIfNeeded();
  await expect(save).toBeInViewport({ ratio: 1 });
  await scroll.scrollIntoViewIfNeeded();

  const food = groups.filter({ has: page.locator('summary', { hasText: 'Fixture food' }) });
  const transport = groups.filter({ has: page.locator('summary', { hasText: 'Fixture transport' }) });
  const apple = food.getByRole('button', { name: 'Picker apple' });
  const train = transport.getByRole('button', { name: 'Picker train' });
  const search = dialog.getByRole('textbox', { name: 'Search categories' });
  await expect(food).toHaveCount(1);
  await expect(transport).toHaveCount(1);
  await expect(groups.locator('summary')).not.toHaveCount(0);
  await expect(dialog.locator('details.categorySheetGroup:not(.categoryFrequentGroup)[open]')).toHaveCount(0);
  await expect(apple).not.toBeVisible();
  await food.locator('summary').click();
  await expect(apple).toBeVisible();
  await expect(train).not.toBeVisible();
  await food.locator('summary').click();
  await expect(apple).not.toBeVisible();

  // Search consumes the already-loaded reference list; it makes no extra API calls.
  let searches = 0;
  page.on('request', (request) => {
    if (request.method() === 'GET' && new URL(request.url()).pathname.endsWith('/categories')) searches++;
  });
  // Use Chromium's real IME composition pipeline, not a plain change event.
  await search.focus();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: 'pingguo', selectionStart: 7, selectionEnd: 7 });
  await expect(search).toHaveValue('pingguo');
  await expect(dialog.locator('details.categorySheetGroup:not(.categoryFrequentGroup)[open]')).toHaveCount(0);
  await expect(food).toHaveCount(1);
  await cdp.send('Input.imeSetComposition', { text: '苹果', selectionStart: 2, selectionEnd: 2 });
  await expect(search).toHaveValue('苹果');
  await expect(dialog.locator('details.categorySheetGroup:not(.categoryFrequentGroup)[open]')).toHaveCount(0);
  await cdp.send('Input.insertText', { text: '苹果' });
  await expect(dialog.getByRole('button', { name: 'Picker 苹果' })).toBeVisible();
  await expect(transport).toHaveCount(0);
  await search.clear();
  await expect(dialog.locator('details.categorySheetGroup:not(.categoryFrequentGroup)[open]')).toHaveCount(0);
  await cdp.detach();

  await search.fill('Picker');
  await expect(apple).toBeVisible();
  await expect(train).toBeVisible();
  await search.fill('Picker apple');
  await expect(apple).toBeVisible();
  await expect(transport).toHaveCount(0);
  await expect(dialog.locator('details.categorySheetGroup:not(.categoryFrequentGroup)[open]')).toHaveCount(1);
  await expect(dialog.getByRole('button', { name: 'Picker banana' })).not.toBeVisible();
  await search.fill('Picker train');
  await expect(train).toBeVisible();
  await expect(food).toHaveCount(0);
  await expect(dialog.locator('details.categorySheetGroup:not(.categoryFrequentGroup)[open]')).toHaveCount(1);
  await search.fill('nothing matches this');
  await expect(groups).toHaveCount(0);
  await search.clear();
  await expect(food).toHaveCount(1);
  await expect(transport).toHaveCount(1);
  await expect(dialog.locator('details.categorySheetGroup:not(.categoryFrequentGroup)[open]')).toHaveCount(0);

  expect(searches).toBe(0);
  const pickerURL = page.url();
  expect(new URL(pickerURL).searchParams.get('categories')).toBeNull();
  await page.reload();
  await expect(dialog).toBeVisible();
  await expect(food).toHaveCount(1);
  await expect(dialog.locator('details.categorySheetGroup:not(.categoryFrequentGroup)[open]')).toHaveCount(0);
  await search.fill('Picker apple');
  await apple.click();
  await expect(page.getByRole('dialog', { name: 'Select category' })).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Selected category' })).toContainText('Picker apple');
  // Numeric validation must not discard a candidate or alter other inputs.
  const amount = page.getByRole('textbox', { name: 'Amount', exact: true });
  await amount.focus();
  await amount.selectText();
  const amountCdp = await page.context().newCDPSession(page);
  await amountCdp.send('Input.imeSetComposition', { text: '１２．３', selectionStart: 4, selectionEnd: 4 });
  await expect(amount).toHaveValue('１２．３');
  await amountCdp.send('Input.insertText', { text: '１２．３' });
  await expect(amount).toHaveValue('12.3');
  await amountCdp.detach();
});

test('category manager separates direction and restores the selected tab through URLs and history', async ({
  page,
}) => {
  await registerAndSignIn(page, 'category-direction');
  const bookResponse = await page.request.post('/api/v1/books', {
    data: { name: 'Direction fixture', reportingCurrency: 'USD' },
  });
  expect(bookResponse.status()).toBe(201);
  const book = (await bookResponse.json()).id;
  for (const direction of ['expense', 'income']) {
    const response = await page.request.post('/api/v1/books/' + book + '/categories', {
      data: { name: 'Direction fixture ' + direction, direction, sortOrder: 0 },
    });
    expect(response.status()).toBe(201);
  }
  await page.goto('/record');
  await chooseRecordBook(page, book);
  await page.getByRole('tab', { name: 'Income', exact: true }).click();
  await page.getByRole('button', { name: 'Manage categories', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Manage categories' });
  const income = dialog.getByRole('tab', { name: 'Income' });
  const expense = dialog.getByRole('tab', { name: 'Expense' });
  const incomeFixture = dialog.getByRole('button', { name: 'Edit Direction fixture income' });
  const expenseFixture = dialog.getByRole('button', { name: 'Edit Direction fixture expense' });
  await expect(income).toHaveAttribute('aria-selected', 'true');
  await expect(incomeFixture).toBeVisible();
  await expect(expenseFixture).toHaveCount(0);
  const incomeURL = page.url();
  expect(new URL(incomeURL).searchParams.get('categoryDirection')).toBe('income');
  await expense.click();
  await expect(expense).toHaveAttribute('aria-selected', 'true');
  await expect(expenseFixture).toBeVisible();
  await expect(incomeFixture).toHaveCount(0);
  const expenseURL = page.url();
  expect(new URL(expenseURL).searchParams.get('categoryDirection')).toBe('expense');
  await page.reload();
  await expect(expense).toHaveAttribute('aria-selected', 'true');
  await expect(expenseFixture).toBeVisible();
  await page.goBack();
  await expect(income).toHaveAttribute('aria-selected', 'true');
  await expect(incomeFixture).toBeVisible();
  await page.goForward();
  await expect(expense).toHaveAttribute('aria-selected', 'true');
  await expenseFixture.click();
  await expect(page.getByRole('dialog', { name: 'Edit category' })).toBeVisible();
  await page.goBack();
  await expect(expense).toHaveAttribute('aria-selected', 'true');
  await expense.focus();
  await page.keyboard.press('ArrowRight');
  await expect(income).toBeFocused();
  await expect(income).toHaveAttribute('aria-selected', 'true');
  await dialog.getByRole('button', { name: 'Create category' }).click();
  await expect(
    page.getByRole('dialog', { name: 'Create category' }).getByRole('combobox', { name: 'Transaction type' }),
  ).toHaveAttribute('data-value', 'income');
  await page.goBack();
  await expect(income).toHaveAttribute('aria-selected', 'true');
});
