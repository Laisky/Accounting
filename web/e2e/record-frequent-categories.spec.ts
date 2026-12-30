import { expect, test } from '@playwright/test';
import { defaultSubjectId, registerAndSignIn } from './helpers';

test('Record shows the ledger-wide top 30 categories, scrolls independently and switches directions', async ({
  page,
  isMobile,
}) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: isMobile ? 390 : 1440, height: 900 });
  await registerAndSignIn(page, 'frequent-categories');
  const createBook = async (name: string) => {
    const r = await page.request.post('/api/v1/books', { data: { name, reportingCurrency: 'USD' } });
    expect(r.status()).toBe(201);
    return (await r.json()).id as string;
  };
  const book = await createBook('Popular categories');
  const other = await createBook('Other categories');
  const subject = await defaultSubjectId(page, book);
  const group = await page.request.post('/api/v1/accounts/groups', { data: { name: 'Test accounts' } });
  expect(group.status()).toBe(201);
  const account = await page.request.post('/api/v1/accounts', {
    data: {
      name: 'Test cash',
      type: 'cash',
      currency: 'USD',
      openingBalanceCents: 0,
      groupId: (await group.json()).id,
      sharedBookIds: [book, other],
    },
  });
  expect(account.status()).toBe(201);
  const accountId = (await account.json()).id;
  const createCategory = async (b: string, name: string, direction: string, sortOrder: number) => {
    const r = await page.request.post('/api/v1/books/' + b + '/categories', { data: { name, direction, sortOrder } });
    expect(r.status()).toBe(201);
    return { id: (await r.json()).id as string, name };
  };
  const cats = [];
  for (let i = 0; i < 35; i++)
    cats.push(await createCategory(book, 'Popular ' + i + (i % 2 ? ' 自由学习' : ' gyp'), 'expense', i));
  const income = await createCategory(book, 'Salary test', 'income', 0);
  const outside = await createCategory(other, 'Other test', 'expense', 0);
  const add = async (b: string, s: string, id: string, type: string, n: number, old: boolean) => {
    for (let i = 0; i < n; i++) {
      const r = await page.request.post('/api/v1/books/' + b + '/entries', {
        data: {
          type,
          subjectId: s,
          accountId,
          categoryId: id,
          amountCents: 100,
          transactionCurrency: 'USD',
          occurredAt: new Date(Date.UTC(2026, old ? 0 : 11, 1 + i)).toISOString(),
        },
      });
      expect(r.status()).toBe(201);
    }
  };
  await add(book, subject, cats[34]!.id, 'expense', 25, true);
  await add(book, subject, cats[32]!.id, 'expense', 4, false);
  await add(book, subject, cats[33]!.id, 'expense', 4, false);
  await add(book, subject, income.id, 'income', 20, false);
  await add(other, await defaultSubjectId(page, other), outside.id, 'expense', 10, false);
  const r = await page.request.get('/api/v1/books/' + book + '/category-shortcuts?direction=expense');
  expect(r.ok()).toBeTruthy();
  const rank = (await r.json()).items;
  expect(rank).toHaveLength(30);
  expect(rank.slice(0, 3)).toEqual([
    { categoryId: cats[34]!.id, count: 25 },
    { categoryId: cats[32]!.id, count: 4 },
    { categoryId: cats[33]!.id, count: 4 },
  ]);
  await page.goto('/record');
  await page.getByRole('combobox', { name: 'Switch book' }).selectOption(book);
  const scroller = page.locator('.categoryShortcutScroll');
  const buttons = scroller.getByRole('button');
  await expect(buttons).toHaveCount(30);
  await expect(buttons.nth(0)).toHaveText(/Popular 34/);
  await expect(buttons.nth(1)).toHaveText(/Popular 32/);
  await expect(buttons.nth(2)).toHaveText(/Popular 33/);
  await expect(buttons.nth(0)).toHaveAttribute('title', cats[34]!.name);
  async function expectCompleteLabelsAndBoundedRows(enlarged = false) {
    const metrics = await scroller.evaluate((e) => {
      const style = getComputedStyle(e);
      const rowHeight = Number.parseFloat(style.gridAutoRows);
      const gap = Number.parseFloat(style.rowGap);
      const rows = Array.from(e.querySelectorAll('button')).map((button) => {
        const label = button.querySelector('b')!;
        const range = document.createRange();
        range.selectNodeContents(label);
        const text = range.getBoundingClientRect();
        const target = button.getBoundingClientRect();
        const box = label.getBoundingClientRect();
        return {
          text: label.textContent,
          labelHeight: box.height,
          lineHeight: Number.parseFloat(getComputedStyle(label).lineHeight),
          labelBottom: box.bottom,
          textBottom: text.bottom,
          textTop: text.top,
          labelTop: box.top,
          buttonBottom: target.bottom,
        };
      });
      return { height: e.clientHeight, scroll: e.scrollHeight, rowHeight, gap, rows };
    });
    const visibleRows = (metrics.height + metrics.gap) / (metrics.rowHeight + metrics.gap);
    expect(visibleRows).toBeLessThanOrEqual((isMobile ? 3 : 4) + 0.05);
    expect(visibleRows).toBeGreaterThanOrEqual(enlarged && isMobile ? 0.95 : (isMobile ? 3 : 4) - 0.05);
    if (isMobile) expect(metrics.scroll).toBeGreaterThan(metrics.height);
    for (const row of metrics.rows) {
      expect.soft(row.labelHeight + 1, 'complete line box: ' + row.text).toBeGreaterThanOrEqual(row.lineHeight);
      expect.soft(row.textBottom, 'unclipped glyphs: ' + row.text).toBeLessThanOrEqual(row.labelBottom + 1);
      expect.soft(row.textTop + 1, 'top glyphs: ' + row.text).toBeGreaterThanOrEqual(row.labelTop);
      expect.soft(row.labelBottom, 'label inside button: ' + row.text).toBeLessThanOrEqual(row.buttonBottom + 1);
    }
  }
  await expectCompleteLabelsAndBoundedRows();
  // Enlarge the user's text independently of viewport width; fixed pixel rows must not crop it.
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '200%';
  });
  await expectCompleteLabelsAndBoundedRows(true);
  await page.evaluate(() => {
    document.documentElement.style.fontSize = '';
  });
  await buttons.last().click();
  await expect(page.getByRole('region', { name: 'Selected category' })).toContainText(
    (await buttons.last().innerText()).trim().split('\n').at(-1)!,
  );
  await expect(page.locator('.calculatorPad')).toBeInViewport();
  await expect(page.getByRole('button', { name: 'All', exact: true })).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Manage categories', exact: true })).toBeInViewport();
  await page.getByRole('tab', { name: 'Income', exact: true }).click();
  await expect(buttons.first()).toHaveText(/Salary test/);
  await expect(scroller).not.toContainText('Popular 34');
  await page.getByRole('tab', { name: 'Expense', exact: true }).click();
  await expect(buttons.first()).toHaveText(/Popular 34/);
  await page.getByRole('combobox', { name: 'Switch book' }).selectOption(other);
  await expect(buttons.first()).toHaveText(/Other test/);
  await expect(scroller).not.toContainText('Popular 34');
});
