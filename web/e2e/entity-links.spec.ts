import { expect, test } from '@playwright/test';
import { registerAndSignIn, defaultSubjectId } from './helpers';

test('related entities navigate to their exact ledger-scoped identity and preserve history', async ({ page }) => {
  await registerAndSignIn(page, 'entity-links');
  // Entity navigation is independent of external FX availability. Value the CAD fixture natively.
  expect((await page.request.patch('/api/v1/users/me', { data: { baseCurrency: 'CAD' } })).status()).toBe(200);
  const book = await (
    await page.request.post('/api/v1/books', { data: { name: 'Entity fixture', reportingCurrency: 'CAD' } })
  ).json();
  const group = await (
    await page.request.post('/api/v1/accounts/groups', { data: { name: 'Fixture wallets' } })
  ).json();
  const account = await (
    await page.request.post('/api/v1/accounts', {
      data: {
        name: 'Fixture cash',
        groupId: group.id,
        type: 'cash',
        currency: 'CAD',
        openingBalanceCents: 0,
        sharedBookIds: [book.id],
      },
    })
  ).json();
  const categoryItems = await (await page.request.get('/api/v1/books/' + book.id + '/categories')).json();
  const categories = categoryItems.items ?? categoryItems;
  const category = categories.find(
    (item: { parentId?: string; direction: string }) => item.parentId && item.direction === 'expense',
  );
  expect(category?.id).toBeTruthy();
  const subject = await defaultSubjectId(page, book.id);
  const create = async (note: string, merchant: string, tag: string) => {
    const result = await page.request.post('/api/v1/books/' + book.id + '/entries', {
      data: {
        type: 'expense',
        accountId: account.id,
        categoryId: category.id,
        subjectId: subject,
        amountCents: 123,
        transactionCurrency: 'CAD',
        accountCurrency: 'CAD',
        occurredAt: new Date().toISOString(),
        note,
        merchant,
        tags: [tag],
      },
    });
    expect(result.status()).toBe(201);
    return result.json();
  };
  const entry = await create('Exact purchase', 'Cafe', 'trip');
  await create('Near match', 'Cafe plus', 'trip-more');
  const detail = '/entries/' + entry.id + '?book=' + book.id;
  await page.goto(detail);
  const cash = page.getByRole('link', { name: 'Fixture cash', exact: true });
  await expect(cash).toHaveAttribute(
    'href',
    '/accounts/' + account.id + '/transactions?book=' + book.id + '&currency=CAD',
  );
  await cash.click();
  await expect(page).toHaveURL(/\/accounts\/.*\/transactions\?/);
  await page.goBack();
  await expect(page).toHaveURL(/\/entries\//);
  for (const [name, filter, value] of [
    ['Cafe', 'merchant', 'Cafe'],
    ['trip', 'tag', 'trip'],
    [category.name, 'category_id', category.id],
  ]) {
    await page.getByRole('link', { name, exact: true }).click();
    await expect.poll(() => new URL(page.url()).searchParams.get(filter)).toBe(value);
    expect(new URL(page.url()).searchParams.get('book')).toBe(book.id);
    const list = page.getByRole('list', { name: 'Search results' });
    await expect(list.getByRole('button', { name: /Exact purchase/ })).toBeVisible();
    if (filter !== 'category_id') await expect(list.getByRole('button', { name: /Near match/ })).toHaveCount(0);
    await page.reload();
    await expect(list.getByRole('button', { name: /Exact purchase/ })).toBeVisible();
    await page.goBack();
    await expect(cash).toBeVisible();
  }
  const subjectLink = page.locator('a[href^="/subjects/"]');
  await expect(subjectLink).toHaveCount(1);
  await subjectLink.click();
  await expect(page).toHaveURL(new RegExp('/subjects/' + encodeURIComponent(subject)));
  await page.getByRole('link', { name: 'View transactions' }).click();
  expect(new URL(page.url()).searchParams.get('subject_id')).toBe(subject);
  await expect(page.getByRole('list', { name: 'Search results' })).toContainText('Exact purchase');
  await page.goBack();
  await page.goBack();
  await expect(cash).toBeVisible();
  await page.goto('/home?book=' + book.id);
  const row = page.locator('li').filter({ has: page.getByRole('button', { name: /Exact purchase/ }) });
  await expect(row.getByRole('link', { name: 'Cafe', exact: true })).toBeVisible();
  await expect(row.locator('button a')).toHaveCount(0);
  await page.goto('/reports/merchant?book=' + book.id);
  const ranked = page.locator('.rankedList').getByRole('link', { name: 'Cafe', exact: true });
  await expect(ranked).toBeVisible();
  await ranked.click();
  await expect.poll(() => new URL(page.url()).searchParams.get('merchant')).toBe('Cafe');
  await expect(
    page.getByRole('list', { name: 'Search results' }).getByRole('button', { name: /Exact purchase/ }),
  ).toBeVisible();
});

test('transfer detail links each independent account without linking missing merchant', async ({ page }) => {
  await registerAndSignIn(page, 'entity-transfer');
  const book = await (
    await page.request.post('/api/v1/books', { data: { name: 'Transfer entity fixture', reportingCurrency: 'CAD' } })
  ).json();
  const group = await (
    await page.request.post('/api/v1/accounts/groups', { data: { name: 'Transfer wallets' } })
  ).json();
  const accounts = [];
  for (const name of ['From wallet', 'To wallet']) {
    const result = await page.request.post('/api/v1/accounts', {
      data: {
        name,
        groupId: group.id,
        type: 'cash',
        currency: 'CAD',
        openingBalanceCents: 0,
        sharedBookIds: [book.id],
      },
    });
    expect(result.status()).toBe(201);
    accounts.push(await result.json());
  }
  const result = await page.request.post('/api/v1/books/' + book.id + '/entries', {
    data: {
      type: 'transfer',
      accountId: accounts[0].id,
      destinationAccountId: accounts[1].id,
      subjectId: await defaultSubjectId(page, book.id),
      amountCents: 500,
      transactionCurrency: 'CAD',
      accountCurrency: 'CAD',
      occurredAt: new Date().toISOString(),
      note: 'Transfer entity',
      transferLegs: {
        sourceAmountCents: 500,
        sourceCurrency: 'CAD',
        destinationAmountCents: 500,
        destinationCurrency: 'CAD',
        reportingCurrency: 'CAD',
        reportingAmountCents: 500,
        valuationStatus: 'known',
        feeTreatment: 'none',
      },
    },
  });
  expect(result.status()).toBe(201);
  const entry = await result.json();
  await page.goto('/entries/' + entry.id + '?book=' + book.id);
  for (const [index, label] of ['From wallet', 'To wallet'].entries()) {
    const link = page.getByRole('link', { name: label + ' · CAD', exact: true });
    await expect(link).toHaveAttribute(
      'href',
      '/accounts/' + accounts[index].id + '/transactions?book=' + book.id + '&currency=CAD',
    );
  }
  await expect(page.getByRole('link', { name: 'No merchant' })).toHaveCount(0);
});
