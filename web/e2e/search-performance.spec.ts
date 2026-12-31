import { expect, test } from '@playwright/test';
import { registerAndSignIn } from './helpers';

test('search stays responsive for 12,000 entries with rapid typing and CJK composition', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  await registerAndSignIn(page, 'large-search');
  const created = await page.request.post('/api/v1/books', {
    data: { name: 'Synthetic search', reportingCurrency: 'CAD' },
  });
  const book = (await created.json()).id;
  const total = 12_000;
  const entries = Array.from({ length: total }, (_, index) => ({
    id: 'synthetic-' + index,
    bookId: book,
    subjectId: '',
    creatorUserId: '',
    informational: false,
    type: 'expense',
    accountId: 'synthetic-account',
    amountCents: index + 100,
    transactionCurrency: 'CAD',
    accountCurrency: 'CAD',
    bookReportingCurrency: 'CAD',
    occurredAt: new Date(Date.UTC(2025, 0, 1) + index * 60000).toISOString(),
    note: index === 0 ? '稀有记录 needle' : 'fixture row ' + index,
    tags: ['fixture'],
  }));
  let requests = 0;
  await page.route('**/api/v1/books/' + book + '/entries?*', async (route) => {
    const url = new URL(route.request().url());
    const pageNumber = Number(url.searchParams.get('page') ?? '1');
    requests++;
    const query = url.searchParams.get('query') ?? '';
    const matches = entries.filter((entry) => entry.note.includes(query)).reverse();
    const size = Number(url.searchParams.get('page_size'));
    expect(size).toBe(50);
    await route.fulfill({
      json: { entries: matches.slice((pageNumber - 1) * size, pageNumber * size), total: matches.length },
    });
  });
  await page.addInitScript(() => {
    (window as unknown as { longTasks: number[] }).longTasks = [];
    new PerformanceObserver((list) => {
      for (const task of list.getEntries())
        (window as unknown as { longTasks: number[] }).longTasks.push(task.duration);
    }).observe({ type: 'longtask', buffered: true });
  });
  const start = Date.now();
  await page.goto('/search?book=' + book);
  const input = page.getByRole('textbox', { name: 'Search transactions' });
  const rows = page.getByRole('list', { name: 'Search results' }).getByRole('listitem');
  await expect(input).toBeVisible();
  const initial = Date.now() - start;
  const initialRows = await rows.count();
  expect(requests).toBe(0);
  await page.evaluate(() => {
    (window as unknown as { longTasks: number[] }).longTasks.length = 0;
  });
  const timings: number[] = [];
  for (const char of 'needle') {
    const begin = Date.now();
    await input.press(char);
    await expect.poll(() => input.inputValue()).toBe('needle'.slice(0, timings.length + 1));
    timings.push(Date.now() - begin);
  }
  expect(requests).toBe(0);
  const search = Date.now();
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('稀有记录 needle');
  const resultLatency = Date.now() - search;
  const longTasks = await page.evaluate(() => (window as unknown as { longTasks: number[] }).longTasks);
  console.log(
    JSON.stringify({ project: testInfo.project.name, initial, initialRows, timings, resultLatency, longTasks }),
  );
  expect(initialRows).toBe(0);
  expect(requests).toBe(1);
  expect(Math.max(...timings)).toBeLessThan(500);
  expect(Math.max(0, ...longTasks)).toBeLessThan(500);
  await input.fill('fixture');
  expect(requests).toBe(1);
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(rows).toHaveCount(50);
  expect(requests).toBe(2);
  await page.getByRole('button', { name: /load older/i }).click();
  await expect(rows).toHaveCount(50);
  await expect.poll(() => requests).toBe(3);
  await expect(rows.first()).toContainText('fixture row 11949');
  await input.fill('');
  await input.focus();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition', { text: 'xiyou', selectionStart: 5, selectionEnd: 5 });
  await expect(input).toHaveValue('xiyou');
  expect(new URL(page.url()).searchParams.get('query')).toBe('fixture');
  expect(requests).toBe(3);
  await cdp.send('Input.insertText', { text: '稀有' });
  await expect(input).toHaveValue('稀有');
  expect(requests).toBe(3);
  await input.press('Enter');
  await expect.poll(() => new URL(page.url()).searchParams.get('query')).toBe('稀有');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('稀有记录 needle');
  await cdp.detach();
});
