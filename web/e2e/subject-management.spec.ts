import { expect, test, type Page } from '@playwright/test';
import { registerAndSignIn } from './helpers';

async function record(page: Page, subjectName: string, note: string) {
  await page.goto('/record');
  const subject = page.getByRole('button', { name: 'Subject', exact: true });
  await subject.click();
  await page
    .getByRole('dialog', { name: 'Subject', exact: true })
    .getByRole('button', { name: subjectName, exact: true })
    .click();
  await page.getByRole('button', { name: '2', exact: true }).click();
  await page.getByPlaceholder('Add a note...').fill(note);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Transactions' }).getByText(note)).toBeVisible();
}

test('manage an unlinked household subject, record independent actors and preserve archived attribution', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(120000);
  await registerAndSignIn(page, 'subject-owner');
  const ownerId = (await (await page.request.get('/api/v1/auth/session')).json()).actor.userId;
  await page.goto('/accounts');
  await page.getByRole('button', { name: 'Set up default accounts' }).click();
  await page.getByRole('link', { name: 'Members & subjects' }).click();
  const section = page.getByRole('article', { name: 'Bookkeeping subjects' });
  await expect(section).toBeVisible();
  const ownerSubject = section.getByRole('region', { name: 'Me', exact: true });
  await expect(ownerSubject).toBeVisible();
  await expect(ownerSubject.getByLabel('Subject name')).toHaveValue('Me');
  await expect(ownerSubject.getByText('Your account', { exact: true }).first()).toBeVisible();
  const create = section.getByRole('form', { name: 'Add subject' });
  await create.getByLabel('Subject name').fill('家庭公共');
  await expect(create.getByLabel('Linked member (optional)')).toHaveValue('');
  await create.getByRole('button', { name: 'Add subject' }).click();
  await expect(section.getByRole('region', { name: '家庭公共' })).toBeVisible();
  const books = await (await page.request.get('/api/v1/books')).json();
  const bookId = books.items[0].id as string;
  const subjectsUrl = '/api/v1/books/' + bookId + '/subjects';
  const subject = (await (await page.request.get(subjectsUrl)).json()).items.find(
    (item: { name: string }) => item.name === '家庭公共',
  );
  expect(subject.linkedMemberUserId).toBeUndefined();
  await page.goto('/record');
  await expect(page.getByRole('button', { name: 'Subject', exact: true })).toContainText('Choose a subject');
  await page.getByRole('button', { name: '2', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeDisabled();
  await record(page, '家庭公共', 'Synthetic shared owner expense');
  const otherContext = await browser.newContext({ baseURL });
  try {
    const other = await otherContext.newPage();
    await registerAndSignIn(other, 'subject-member');
    const otherId = (await (await other.request.get('/api/v1/auth/session')).json()).actor.userId;
    await page.goto('/accounts?section=members');
    const add = page.getByRole('form', { name: 'Add member' });
    await add.getByLabel('Member account UID').fill(otherId);
    await add.getByLabel('Display name (optional)').fill('Synthetic member');
    await add.getByRole('button', { name: 'Add member' }).click();
    await expect(page.getByText('Member added.')).toBeVisible();
    const row = page.getByRole('region', { name: '家庭公共' });
    await row.getByLabel('Linked member (optional)').selectOption(otherId);
    await row.getByRole('button', { name: 'Save subject' }).click();
    await expect
      .poll(
        async () =>
          (await (await page.request.get(subjectsUrl)).json()).items.find(
            (item: { id: string }) => item.id === subject.id,
          ).linkedMemberUserId,
      )
      .toBe(otherId);
    // The API poll can observe the committed update before the browser has
    // settled its mutation and remounted the row with the new saved baseline.
    const linkedMember = row.getByLabel('Linked member (optional)');
    await expect(page.getByText('Subject updated.', { exact: true })).toBeVisible();
    await expect(row.locator('.bookMemberHint')).toHaveText('Synthetic member');
    await expect(linkedMember).toHaveValue(otherId);
    await expect(linkedMember).toBeEnabled();
    await linkedMember.selectOption('');
    await expect(linkedMember).toHaveValue('');
    await expect(row.getByRole('button', { name: 'Save subject' })).toBeEnabled();
    await row.getByRole('button', { name: 'Save subject' }).click();
    await expect
      .poll(
        async () =>
          (await (await page.request.get(subjectsUrl)).json()).items.find(
            (item: { id: string }) => item.id === subject.id,
          ).linkedMemberUserId,
      )
      .toBeUndefined();
    await other.goto('/accounts?section=members');
    await expect(other.getByRole('article', { name: 'Bookkeeping subjects' })).toBeVisible();
    await expect(other.getByRole('button', { name: 'Add subject' })).toHaveCount(0);
    await other.getByRole('link', { name: 'Accounts', exact: true }).click();
    const account = other.getByRole('form', { name: 'Create account' });
    await account.getByLabel('Account name').fill('Synthetic member wallet');
    await account.getByRole('button', { name: 'Create account' }).click();
    await expect(other.getByText('Account created.')).toBeVisible();
    await record(other, '家庭公共', 'Synthetic shared member expense');
    const entries = (await (await page.request.get('/api/v1/books/' + bookId + '/entries')).json()).entries;
    expect(
      entries
        .filter((entry: { subjectId: string }) => entry.subjectId === subject.id)
        .map((entry: { creatorUserId: string }) => entry.creatorUserId)
        .sort(),
    ).toEqual([ownerId, otherId].sort());
    await page.goto('/accounts?section=members');
    await row.getByRole('button', { name: 'Archive subject' }).click();
    await page
      .getByRole('dialog', { name: 'Archive subject' })
      .getByRole('button', { name: 'Archive subject' })
      .click();
    await expect(row.getByText('Archived', { exact: true })).toBeVisible();
    await page.goto('/record');
    const remainingSubject = page.locator('.recordFields [aria-label="Subject"]');
    await expect(remainingSubject).toContainText('Me');
    await expect(remainingSubject).not.toContainText('家庭公共');
    await page.goto('/home');
    await expect(
      page.getByRole('region', { name: 'Transactions' }).getByText('家庭公共', { exact: false }).first(),
    ).toBeVisible();
  } finally {
    await otherContext.close();
  }
});
