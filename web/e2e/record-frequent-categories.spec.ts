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
  for (let i = 0; i < 35; i++) cats.push(await createCategory(book, 'Popular ' + i, 'expense', i));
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
  const metrics = await scroller.evaluate((e) => ({ height: e.clientHeight, scroll: e.scrollHeight }));
  expect(metrics.height).toBeLessThanOrEqual(isMobile ? 162 : 218);
  expect(metrics.height).toBeGreaterThanOrEqual(112);
  if (isMobile) expect(metrics.scroll).toBeGreaterThan(metrics.height);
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
