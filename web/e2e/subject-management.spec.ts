import { registerAndSignIn, openLedgerManagement } from './helpers';
import { expect, test, type Page } from '@playwright/test';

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
  const ownerEmail = await registerAndSignIn(page, 'subject-owner');
  const ownerId = (await (await page.request.get('/api/v1/auth/session')).json()).actor.userId;
  await page.goto('/accounts');
  await page.getByRole('button', { name: 'Set up default accounts' }).click();
  await openLedgerManagement(page);
  await page.getByRole('link', { name: 'Subjects' }).click();
  const section = page.getByRole('article', { name: 'Bookkeeping subjects' });
  await expect(section).toBeVisible();
  const ownerSubject = section.getByRole('region', { name: 'Me', exact: true });
  await expect(ownerSubject).toBeVisible();
  await expect(ownerSubject.getByRole('link', { name: 'Me', exact: true })).toBeVisible();
  await expect(ownerSubject.getByText(ownerEmail, { exact: true }).first()).toBeVisible();
  const create = section.getByRole('form', { name: 'Add subject' });
  await create.getByLabel('Subject name').fill('家庭公共');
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
    await add.getByLabel('Display name (optional)').fill('Synthetic member 妖兽');
    await add.getByRole('button', { name: 'Add member' }).click();
    await expect(page.getByText('Member added.')).toBeVisible();
    await page.getByRole('link', { name: 'Subjects', exact: true }).click();
    await page.getByRole('link', { name: '家庭公共', exact: true }).click();
    await page.getByRole('link', { name: 'Edit subject' }).click();
    await page.reload();
    let editor = page.getByRole('form', { name: 'Edit subject' });
    await expect(
      editor.getByText('Only members of this ledger can be linked. Add the person to this ledger first.'),
    ).toBeVisible();
    const memberLink = editor.getByRole('link', { name: 'Open Members (new tab)' });
    await expect(memberLink).toHaveAttribute('href', '/accounts?section=members&book=' + bookId);
    await expect(memberLink).toHaveAttribute('target', '_blank');
    const subjectNameInput = editor.getByRole('textbox', { name: 'Subject name' });
    await subjectNameInput.fill('Unsaved draft');
    const popupPromise = page.waitForEvent('popup');
    await memberLink.click();
    const memberPage = await popupPromise;
    await expect(memberPage.getByRole('article', { name: 'Book members' })).toBeVisible();
    await expect(memberPage).toHaveURL(new RegExp('section=members&book=' + bookId));
    await memberPage.close();
    await expect(subjectNameInput).toHaveValue('Unsaved draft');
    await subjectNameInput.fill('家庭公共');
    const memberRequests: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/members')) memberRequests.push(request.url());
    });
    const refreshed = page.waitForResponse(
      (response) => response.url().includes('/books/' + bookId + '/members') && response.ok(),
    );
    await editor.getByRole('combobox', { name: 'Linked member (optional)' }).click();
    await refreshed;
    const picker = page.getByRole('listbox', { name: 'Linked member (optional)', exact: true });
    const search = page.getByRole('searchbox', { name: 'Filter options' });
    const beforeSearch = memberRequests.length;
    await search.fill('nonexistent');
    await expect(picker.getByText('No matching options.')).toBeVisible();
    await search.fill('synthetic');
    await search.fill('');
    await search.focus();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.imeSetComposition', { text: 'yaoshou', selectionStart: 7, selectionEnd: 7 });
    await expect(search).toHaveValue('yaoshou');
    await expect(picker.getByRole('option', { name: 'Synthetic member 妖兽' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(picker).toBeVisible();
    await cdp.send('Input.insertText', { text: '妖兽' });
    await expect(search).toHaveValue('妖兽');
    await cdp.detach();
    const memberOption = picker.getByRole('option', { name: 'Synthetic member 妖兽' });
    await expect(memberOption).toBeVisible();
    const optionLayout = await memberOption.evaluate((element) => ({
      display: getComputedStyle(element).display,
      height: element.getBoundingClientRect().height,
    }));
    expect(optionLayout.display).toBe('flex');
    expect(optionLayout.height).toBeGreaterThanOrEqual(44);
    await expect(picker.getByRole('option', { name: ownerEmail, exact: true })).toHaveCount(0);
    expect(memberRequests.length).toBe(beforeSearch);
    await picker.getByRole('option', { name: 'Synthetic member 妖兽' }).click();
    await editor.getByRole('button', { name: 'Save subject' }).click();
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
    await expect(page.getByText('Subject updated.', { exact: true })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Subject details' })).toContainText('Synthetic member');
    await page.getByRole('link', { name: 'Edit subject' }).click();
    editor = page.getByRole('form', { name: 'Edit subject' });
    const linkedMember = editor.getByRole('combobox', { name: 'Linked member (optional)' });
    await expect(linkedMember).toContainText('Synthetic member');
    await linkedMember.click();
    await page
      .getByRole('listbox', { name: 'Linked member (optional)', exact: true })
      .getByRole('option', { name: 'Not linked to a member' })
      .click();
    await expect(editor.getByRole('button', { name: 'Save subject' })).toBeEnabled();
    await editor.getByRole('button', { name: 'Save subject' }).click();
    await expect
      .poll(
        async () =>
          (await (await page.request.get(subjectsUrl)).json()).items.find(
            (item: { id: string }) => item.id === subject.id,
          ).linkedMemberUserId,
      )
      .toBeUndefined();
    await other.goto('/accounts?section=subjects&book=' + bookId);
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
    await page.goto('/subjects/' + subject.id + '?book=' + bookId);
    await page.getByRole('button', { name: 'Archive subject' }).click();
    await page
      .getByRole('dialog', { name: 'Archive subject' })
      .getByRole('button', { name: 'Archive subject' })
      .click();
    await expect(page.getByText('Archived', { exact: true })).toBeVisible();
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
