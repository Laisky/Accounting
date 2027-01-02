import { expect, test } from '@playwright/test';
import { chooseDropdown, defaultSubjectId, registerAndSignIn } from './helpers';

test('Home loads newest transactions on scroll, without gaps, repeats or cross-book spill', async ({ page }) => {
  test.setTimeout(90_000);
  await registerAndSignIn(page, 'home-feed');
  const bookResponse = await page.request.post('/api/v1/books', {
    data: { name: 'Feed ledger', reportingCurrency: 'USD' },
  });
  expect(bookResponse.status()).toBe(201);
  const book = await bookResponse.json();
  const otherResponse = await page.request.post('/api/v1/books', {
    data: { name: 'Other ledger', reportingCurrency: 'USD' },
  });
  expect(otherResponse.status()).toBe(201);
  const other = await otherResponse.json();
  const groupResponse = await page.request.post('/api/v1/accounts/groups', {
    data: { name: 'Feed accounts', sortOrder: 0 },
  });
  expect(groupResponse.status()).toBe(201);
  const group = await groupResponse.json();
  const accountResponse = await page.request.post('/api/v1/accounts', {
    data: {
      name: 'Feed cash',
      groupId: group.id,
      type: 'cash',
      currency: 'USD',
      openingBalanceCents: 0,
      sharedBookIds: [book.id, other.id],
    },
  });
  expect(accountResponse.status()).toBe(201);
  const account = await accountResponse.json();
  const subject = await defaultSubjectId(page, book.id);
  const expected: { id: string; note: string; occurredAt: string }[] = [];
  for (let i = 0; i < 65; i++) {
    const date = new Date(Date.UTC(2026, 6, 1, 12, Math.floor(i / 3)));
    const response = await page.request.post('/api/v1/books/' + book.id + '/entries', {
      data: {
        type: 'expense',
        subjectId: subject,
        accountId: account.id,
        amountCents: 100,
        transactionCurrency: 'USD',
        occurredAt: date.toISOString(),
        note: 'Feed row ' + i.toString().padStart(2, '0'),
      },
    });
    expect(response.status()).toBe(201);
    expected.push(await response.json());
  }
  expected.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt) || b.id.localeCompare(a.id));
  const first = await page.request.get('/api/v1/books/' + book.id + '/entry-feed?page_size=20');
  expect(first.ok()).toBe(true);
  const initial = await first.json();
  expect(initial.entries.map((item: { id: string }) => item.id)).toEqual(expected.slice(0, 20).map((x) => x.id));
  expect(initial.nextCursor).toBeTruthy();
  await page.goto('/home');
  await chooseDropdown(page.locator('.bookSwitcher [role=combobox]'), book.id);
  const rows = page.locator('.transactionList .transactionRowButton');
  await expect(rows).toHaveCount(20);
  await expect(rows.first()).toContainText(expected[0]!.note);
  for (const count of [40, 60, 65]) {
    await page.getByRole('button', { name: 'Load older transactions' }).scrollIntoViewIfNeeded();
    await expect(rows).toHaveCount(count);
  }
  await expect(page.getByText('You’re all caught up.')).toBeVisible();
  expect(await rows.locator('strong').allTextContents()).toEqual(expected.map((x) => x.note));
  await chooseDropdown(page.locator('.bookSwitcher [role=combobox]'), other.id);
  await expect(page.locator('.transactionList')).not.toContainText('Feed row');
  await expect(rows).toHaveCount(0);
  await chooseDropdown(page.locator('.bookSwitcher [role=combobox]'), book.id);
  await expect(rows.first()).toContainText(expected[0]!.note);
});
