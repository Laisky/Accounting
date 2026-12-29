import { expect, test, type Page } from '@playwright/test';

async function signIn(page: Page): Promise<string> {
  const email = 'subject-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '@example.test';
  const password = 'correct horse battery staple';
  expect((await page.request.post('/api/v1/auth/register', { data: { email, password } })).status()).toBe(201);
  expect((await page.request.post('/api/v1/auth/login', { data: { email, password } })).status()).toBe(200);
  const response = await page.request.get('/api/v1/auth/session');
  expect(response.ok()).toBe(true);
  return (await response.json()).actor.userId as string;
}

test('collective ledger subject remains independent of membership and entry creator', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(90_000);
  const anotherContext = await browser.newContext({ baseURL });
  try {
    const otherPage = await anotherContext.newPage();
    const owner = await signIn(page);
    const other = await signIn(otherPage);
    const newBook = await page.request.post('/api/v1/books', {
      data: { name: 'Synthetic collective ledger', reportingCurrency: 'CAD' },
    });
    expect(newBook.status()).toBe(201);
    const book = (await newBook.json()).id as string;
    const prefix = '/api/v1/books/' + book;

    const subjectResponse = await page.request.post(prefix + '/subjects', {
      data: { name: 'Household common' },
    });
    expect(subjectResponse.status()).toBe(201);
    const subject = await subjectResponse.json();
    expect(subject.name).toBe('Household common');
    expect(subject.linkedMemberUserId ?? '').toBe('');
    expect((await otherPage.request.get(prefix + '/subjects')).status()).toBe(403);

    const groupResponse = await page.request.post('/api/v1/accounts/groups', {
      data: { name: 'Synthetic assets', sortOrder: 0 },
    });
    expect(groupResponse.status()).toBe(201);
    const accountResponse = await page.request.post('/api/v1/accounts', {
      data: {
        name: 'Synthetic CAD wallet',
        type: 'cash',
        currency: 'CAD',
        groupId: (await groupResponse.json()).id,
        sharedBookIds: [book],
        openingBalanceCents: 0,
      },
    });
    expect(accountResponse.status()).toBe(201);
    const categoryResponse = await page.request.post(prefix + '/categories', {
      data: { name: 'Synthetic household', direction: 'expense', sortOrder: 0 },
    });
    expect(categoryResponse.status()).toBe(201);

    const entryResponse = await page.request.post(prefix + '/entries', {
      data: {
        type: 'expense',
        subjectId: subject.id,
        accountId: (await accountResponse.json()).id,
        categoryId: (await categoryResponse.json()).id,
        amountCents: 1230,
        transactionCurrency: 'CAD',
        occurredAt: new Date().toISOString(),
        note: 'Synthetic common expense',
      },
    });
    expect(entryResponse.status()).toBe(201);
    const entry = await entryResponse.json();
    expect(entry.subjectId).toBe(subject.id);
    expect(entry.creatorUserId).toBe(owner);

    // A subject association may target only an existing member of this exact book.
    const badLink = await page.request.patch(prefix + '/subjects/' + subject.id, {
      data: { linkedMemberUserId: other },
    });
    expect(badLink.ok()).toBe(false);
    expect((await otherPage.request.get(prefix + '/entries')).status()).toBe(403);

    const memberResponse = await page.request.post(prefix + '/members', {
      data: { userId: other, role: 'member', displayName: 'Synthetic member' },
    });
    expect(memberResponse.status()).toBe(201);
    const linked = await page.request.patch(prefix + '/subjects/' + subject.id, {
      data: { linkedMemberUserId: other },
    });
    expect(linked.status()).toBe(200);
    expect((await linked.json()).linkedMemberUserId).toBe(other);

    // The link never conveys creator ownership.
    const forbiddenEdit = await otherPage.request.patch(prefix + '/entries/' + entry.id, {
      data: { note: 'Unauthorized edit' },
    });
    expect(forbiddenEdit.status()).toBe(403);

    const unlinked = await page.request.patch(prefix + '/subjects/' + subject.id, {
      data: { linkedMemberUserId: null },
    });
    expect(unlinked.status()).toBe(200);
    expect((await unlinked.json()).linkedMemberUserId ?? '').toBe('');
    expect((await otherPage.request.get(prefix + '/entries')).status()).toBe(200);

    // Removal only detaches an active link; it cannot erase the subject or entry.
    expect(
      (
        await page.request.patch(prefix + '/subjects/' + subject.id, {
          data: { linkedMemberUserId: other },
        })
      ).status(),
    ).toBe(200);
    expect((await page.request.delete(prefix + '/members/' + other)).ok()).toBe(true);
    expect((await otherPage.request.get(prefix + '/subjects')).status()).toBe(403);
    const subjects = await (await page.request.get(prefix + '/subjects')).json();
    const current = subjects.items.find((item: { id: string }) => item.id === subject.id);
    expect(current.name).toBe('Household common');
    expect(current.linkedMemberUserId ?? '').toBe('');
    const entries = await (await page.request.get(prefix + '/entries')).json();
    const persisted = entries.entries.find((item: { id: string }) => item.id === entry.id);
    expect(persisted.creatorUserId).toBe(owner);
    expect(persisted.subjectId).toBe(subject.id);
    expect(persisted.amountCents).toBe(1230);
  } finally {
    await anotherContext.close();
  }
});
