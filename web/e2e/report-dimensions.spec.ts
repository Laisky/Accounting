import { chooseDropdown } from './helpers';
import { expect, test, type Page } from '@playwright/test';

async function signIn(page: Page) {
  const email = 'matrix-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '@example.test';
  const password = 'correct horse battery staple';
  expect((await page.request.post('/api/v1/auth/register', { data: { email, password } })).status()).toBe(201);
  expect((await page.request.post('/api/v1/auth/login', { data: { email, password } })).status()).toBe(200);
  const session = await page.request.get('/api/v1/auth/session');
  expect(session.status()).toBe(200);
  return (await session.json()).actor.userId as string;
}
async function createBook(page: Page, name: string) {
  const response = await page.request.post('/api/v1/books', { data: { name, reportingCurrency: 'USD' } });
  expect(response.status()).toBe(201);
  return (await response.json()).id as string;
}
test('category analytics roll nested child entries into parent; subcategory displays child', async ({ page }) => {
  test.setTimeout(60000);
  await signIn(page);
  const book = await createBook(page, 'Fixture analytics');
  const subjectResponse = await page.request.post('/api/v1/books/' + book + '/subjects', {
    data: { name: 'Fixture shared subject' },
  });
  expect(subjectResponse.status()).toBe(201);
  const subjectId = (await subjectResponse.json()).id;
  const groupResponse = await page.request.post('/api/v1/accounts/groups', {
    data: { name: 'Fixture group', sortOrder: 0 },
  });
  expect(groupResponse.status()).toBe(201);
  const group = (await groupResponse.json()).id;
  const accountResponse = await page.request.post('/api/v1/accounts', {
    data: {
      name: 'Fixture reporting wallet',
      type: 'cash',
      currency: 'USD',
      groupId: group,
      sharedBookIds: [book],
      openingBalanceCents: 0,
    },
  });
  expect(accountResponse.status()).toBe(201);
  const account = (await accountResponse.json()).id;
  const parent = await page.request.post('/api/v1/books/' + book + '/categories', {
    data: { name: 'Fixture parent group', direction: 'expense', sortOrder: 0 },
  });
  expect(parent.status()).toBe(201);
  const child = await page.request.post('/api/v1/books/' + book + '/categories', {
    data: { name: 'Fixture child group', direction: 'expense', parentId: (await parent.json()).id, sortOrder: 0 },
  });
  expect(child.status()).toBe(201);
  const category = (await child.json()).id;
  const created = await page.request.post('/api/v1/books/' + book + '/entries', {
    data: {
      type: 'expense',
      subjectId,
      accountId: account,
      categoryId: category,
      amountCents: 3450,
      transactionCurrency: 'USD',
      occurredAt: new Date().toISOString(),
      note: 'Fixture report row',
      merchant: 'Fixture merchant',
      tags: ['fixture-tag'],
    },
  });
  expect(created.status()).toBe(201);
  await page.goto('/reports/category');
  await chooseDropdown(page.getByLabel('Report book'), book);
  await page.getByRole('button', { name: 'year', exact: true }).click();
  await page.getByRole('tab', { name: 'Subcategory' }).click();
  await expect(
    page.getByRole('tabpanel', { name: 'Subcategory' }).getByText('Fixture child group').first(),
  ).toBeVisible();
  for (const [tab, label] of [
    ['Account', 'Fixture reporting wallet'],
    ['Merchant', 'Fixture merchant'],
    ['Tag', 'fixture-tag'],
  ] as const) {
    await page.getByRole('tab', { name: tab }).click();
    await expect(page.getByRole('tabpanel', { name: tab }).getByText(label).first()).toBeVisible();
  }
  await page.getByRole('tab', { name: 'Subject' }).click();
  const subjects = page.getByRole('tabpanel', { name: 'Subject' });
  await expect(subjects.getByText('Fixture shared subject').first()).toBeVisible();
  const archive = await page.request.patch('/api/v1/books/' + book + '/subjects/' + subjectId, {
    data: { archived: true },
  });
  expect(archive.status()).toBe(200);
  await page.reload();
  await chooseDropdown(page.getByLabel('Report book'), book);
  await expect(subjects.getByText('Fixture shared subject').first()).toBeVisible();
  await chooseDropdown(page.getByRole('combobox', { name: 'Subject' }), subjectId);
  await expect(subjects.getByText('Fixture shared subject').first()).toBeVisible();
  await page.getByRole('tab', { name: 'Trend' }).click();
  await expect(
    page.getByRole('tabpanel', { name: 'Trend' }).getByRole('heading', { name: 'Income, expense, and balance trend' }),
  ).toBeVisible();
  await page.getByRole('tab', { name: 'Category', exact: true }).click();
  await expect(
    page.getByRole('tabpanel', { name: 'Category' }).getByText('Fixture parent group').first(),
  ).toBeVisible();
  await expect(page.getByRole('tabpanel', { name: 'Category' }).getByText('Fixture child group')).toHaveCount(0);
});

test('report masks only incomplete initial period and reveals correct empty state', async ({ page }) => {
  await signIn(page);
  const ledger = await createBook(page, 'Fixture empty report');
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  const seen: URL[] = [];
  await page.route('**/api/v1/books/*/report?*', async (route) => {
    const url = new URL(route.request().url());
    if (!url.searchParams.has('from')) {
      await route.continue();
      return;
    }
    seen.push(url);
    await pending;
    await route.continue();
  });
  await page.goto('/reports/category');
  const overlay = page
    .getByText('Loading reports.')
    .locator('xpath=ancestor::div[contains(@class,"loadingOverlayViewport")]');
  await expect(overlay).toBeVisible();
  const size = await overlay.boundingBox();
  const viewport = page.viewportSize();
  expect(size?.width).toBe(viewport?.width);
  expect(size?.height).toBe(viewport?.height);
  await expect(page.getByRole('tabpanel')).toHaveCount(0);
  release();
  await chooseDropdown(page.getByLabel('Report book'), ledger);
  const panel = page.getByRole('tabpanel', { name: 'Category' });
  await expect(panel).toBeVisible();
  await expect(panel.getByText('No entries match this period and filter.').first()).toBeVisible();
  await expect(overlay).toHaveCount(0);
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.every((url) => Boolean(url.searchParams.get('before')))).toBeTruthy();
});
