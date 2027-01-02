import { expect, test } from '@playwright/test';
import { registerAndSignIn, defaultSubjectId } from './helpers';

test('subject detail has independent edit and exact paginated transactions and reports actions', async ({
  page,
  browser,
  baseURL,
}) => {
  await registerAndSignIn(page, 'subject-detail');
  const book = await (
    await page.request.post('/api/v1/books', { data: { name: 'Subject ledger', reportingCurrency: 'USD' } })
  ).json();
  const otherBook = await (
    await page.request.post('/api/v1/books', { data: { name: 'Other ledger', reportingCurrency: 'USD' } })
  ).json();
  const subject = await (
    await page.request.post('/api/v1/books/' + book.id + '/subjects', { data: { name: 'Synthetic subject' } })
  ).json();
  const defaultSubject = await defaultSubjectId(page, book.id);
  const group = await (
    await page.request.post('/api/v1/accounts/groups', { data: { name: 'Subject wallets' } })
  ).json();
  const account = await (
    await page.request.post('/api/v1/accounts', {
      data: {
        name: 'Synthetic cash',
        groupId: group.id,
        type: 'cash',
        currency: 'USD',
        openingBalanceCents: 0,
        sharedBookIds: [book.id],
      },
    })
  ).json();
  const entryBase = {
    type: 'expense',
    accountId: account.id,
    amountCents: 101,
    transactionCurrency: 'USD',
    accountCurrency: 'USD',
    occurredAt: new Date().toISOString(),
  };
  for (let i = 0; i < 51; i++) {
    const r = await page.request.post('/api/v1/books/' + book.id + '/entries', {
      data: { ...entryBase, subjectId: subject.id, note: 'Exact subject record ' + i },
    });
    expect(r.status()).toBe(201);
  }
  expect(
    (
      await page.request.post('/api/v1/books/' + book.id + '/entries', {
        data: { ...entryBase, subjectId: defaultSubject, note: 'Different subject record' },
      })
    ).status(),
  ).toBe(201);
  const detail = '/subjects/' + subject.id + '?book=' + book.id;
  const search = '/search?book=' + book.id + '&subject_id=' + subject.id;
  const reports = '/reports/category?book=' + book.id + '&subject=' + subject.id;
  await page.goto('/accounts?section=subjects&book=' + book.id);
  await expect(page.getByRole('article', { name: 'Bookkeeping subjects' })).toBeVisible();
  await expect(page.getByRole('article', { name: 'Book members' })).toHaveCount(0);
  const subjectLink = page.getByRole('link', { name: 'Synthetic subject', exact: true });
  await expect(subjectLink).toHaveAttribute('href', detail);
  const initialEntryReads: string[] = [];
  const onRequest = (request: import('@playwright/test').Request) => {
    if (request.method() === 'GET' && /\/(entries|entry-feed)$/.test(new URL(request.url()).pathname))
      initialEntryReads.push(request.url());
  };
  page.on('request', onRequest);
  await subjectLink.click();
  await expect(page.getByRole('heading', { name: 'Synthetic subject' })).toBeVisible();
  await expect(page.getByText('Not linked to a member')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Subject name' })).toHaveCount(0);
  expect(initialEntryReads).toEqual([]);
  page.off('request', onRequest);
  await expect(page.getByRole('link', { name: 'View transactions' })).toHaveAttribute('href', search);
  await expect(page.getByRole('link', { name: 'View reports' })).toHaveAttribute('href', reports);
  await page.getByRole('link', { name: 'Edit subject' }).click();
  await expect(page).toHaveURL(/\/subjects\/.*\/edit\?book=/);
  const edit = page.getByRole('form', { name: 'Edit subject' });
  await expect(edit.getByLabel('Subject name')).toHaveValue('Synthetic subject');
  await edit.getByLabel('Subject name').fill('Discarded draft');
  await edit.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { name: 'Synthetic subject' })).toBeVisible();
  await page.getByRole('link', { name: 'Edit subject' }).click();
  await edit.getByLabel('Subject name').fill('Renamed subject');
  await edit.getByRole('button', { name: 'Save subject' }).click();
  await expect(page.getByRole('heading', { name: 'Renamed subject' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Renamed subject' })).toBeVisible();
  await page.getByRole('link', { name: 'View transactions' }).click();
  const list = page.getByRole('list', { name: 'Search results' });
  await expect(list.getByRole('listitem')).toHaveCount(50);
  await expect(list).not.toContainText('Different subject record');
  await page.getByRole('button', { name: 'Load older transactions' }).click();
  await expect(list.getByRole('listitem')).toHaveCount(1);
  expect(new URL(page.url()).searchParams.get('subject_id')).toBe(subject.id);
  await page.goto(detail);
  const reportRequest = page.waitForRequest((req) => new URL(req.url()).pathname.endsWith('/report'));
  await page.getByRole('link', { name: 'View reports' }).click();
  const req = await reportRequest;
  expect(new URL(req.url()).searchParams.get('subject')).toBe(subject.id);
  await expect(page.getByRole('combobox', { name: 'Subject' })).toHaveAttribute('data-value', subject.id);
  await expect(page.getByRole('tabpanel', { name: 'Category' })).toContainText('$51.51');
  await page.getByRole('tab', { name: 'Subject', exact: true }).click();
  const ranked = page.locator('.rankedList').getByRole('link', { name: 'Renamed subject', exact: true }).first();
  await expect(ranked).toHaveAttribute('href', detail);
  await ranked.click();
  await expect(page.getByRole('heading', { name: 'Renamed subject' })).toBeVisible();
  await page.goto('/subjects/' + subject.id + '?book=' + otherBook.id);
  await expect(page.getByRole('alert')).toContainText('not available');
  await expect(page.getByRole('link', { name: 'Edit subject' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Back', exact: true })).toHaveAttribute(
    'href',
    '/accounts?book=' + otherBook.id + '&section=subjects',
  );
  await page.goto('/subjects/' + subject.id);
  await expect(page.getByRole('alert')).toContainText('not available');
  await page.goto('/reports/category?book=' + otherBook.id + '&subject=' + subject.id);
  await expect(page.getByRole('alert')).toContainText('not available');

  const otherContext = await browser.newContext({ baseURL });
  try {
    const viewer = await otherContext.newPage();
    await registerAndSignIn(viewer, 'subject-viewer');
    await viewer.goto(detail);
    await expect(viewer.getByRole('alert')).toContainText('not available');
    const userId = (await (await viewer.request.get('/api/v1/auth/session')).json()).actor.userId;
    expect(
      (
        await page.request.post('/api/v1/books/' + book.id + '/members', {
          data: { userId, role: 'viewer', displayName: 'Fixture viewer' },
        })
      ).status(),
    ).toBe(201);
    await viewer.reload();
    await expect(viewer.getByRole('heading', { name: 'Renamed subject' })).toBeVisible();
    await expect(viewer.getByRole('link', { name: 'Edit subject' })).toHaveCount(0);
    await viewer.goto('/subjects/' + subject.id + '/edit?book=' + book.id);
    await expect(viewer).toHaveURL(new RegExp('/subjects/' + subject.id + '\\?book='));
    await expect(viewer.getByRole('form', { name: 'Edit subject' })).toHaveCount(0);
    expect(
      (
        await viewer.request.patch('/api/v1/books/' + book.id + '/subjects/' + subject.id, {
          data: { name: 'Unauthorized rename' },
        })
      ).status(),
    ).toBe(403);
    await viewer.goto('/accounts?section=subjects&book=' + book.id);
    await expect(viewer.getByRole('button', { name: 'Add subject' })).toHaveCount(0);
  } finally {
    await otherContext.close();
  }
});
