import { expect, test, type Page } from '@playwright/test';
import { chooseRecordField, defaultSubjectId, registerAndSignIn } from './helpers';

async function actorId(page: Page): Promise<string> {
  const response = await page.request.get('/api/v1/auth/session');
  expect(response.ok()).toBeTruthy();
  return (await response.json()).actor.userId;
}
async function book(page: Page, name: string): Promise<string> {
  const response = await page.request.post('/api/v1/books', { data: { name, reportingCurrency: 'USD' } });
  expect(response.status()).toBe(201);
  return (await response.json()).id;
}
async function wallet(page: Page, name: string, bookId: string, openingBalanceCents: number): Promise<string> {
  const group = await page.request.post('/api/v1/accounts/groups', { data: { name: name + ' group' } });
  expect(group.status()).toBe(201);
  const response = await page.request.post('/api/v1/accounts', {
    data: {
      groupId: (await group.json()).id,
      name,
      type: 'cash',
      currency: 'USD',
      openingBalanceCents,
      sharedBookIds: [bookId],
    },
  });
  expect(response.status()).toBe(201);
  return (await response.json()).id;
}
async function expense(page: Page, bookId: string, accountId: string, note: string, amountCents: number) {
  const categories = await page.request.get('/api/v1/books/' + bookId + '/categories');
  expect(categories.ok()).toBeTruthy();
  const category = (await categories.json()).items.find(
    (item: { direction: string; parentId?: string }) => item.direction === 'expense' && item.parentId,
  );
  expect(category).toBeTruthy();
  return page.request.post('/api/v1/books/' + bookId + '/entries', {
    data: {
      type: 'expense',
      accountId,
      subjectId: await defaultSubjectId(page, bookId),
      categoryId: category.id,
      amountCents,
      transactionCurrency: 'USD',
      occurredAt: new Date().toISOString(),
      note,
    },
  });
}
async function balances(page: Page): Promise<Record<string, number>> {
  const response = await page.request.get('/api/v1/accounts/balances');
  expect(response.ok()).toBeTruthy();
  const rows = (await response.json()) as {
    accountId: string;
    currency: string;
    knownBalanceCents: number;
    unresolvedLegs: number;
  }[];
  expect(rows.every((row) => row.currency === 'USD' && row.unresolvedLegs === 0)).toBeTruthy();
  return Object.fromEntries(rows.map((row) => [row.accountId, row.knownBalanceCents]));
}
async function accountIds(page: Page): Promise<string[]> {
  const response = await page.request.get('/api/v1/accounts');
  expect(response.ok()).toBeTruthy();
  return (await response.json()).items.map((item: { id: string }) => item.id);
}
const historyPath = (bookId: string, accountId: string) =>
  '/api/v1/books/' + bookId + '/account-history?account_id=' + accountId + '&currency=USD&month_page=1&row_page=1';

test('shared ledger transactions remain visible but each user retains independent personal wallets and balances', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(120000);
  const otherContext = await browser.newContext({ baseURL });
  try {
    const other = await otherContext.newPage();
    await registerAndSignIn(page, 'personal-a');
    await registerAndSignIn(other, 'personal-b');
    const aId = await actorId(page);
    const bId = await actorId(other);
    expect(aId).not.toBe(bId);
    const shared = await book(page, 'Synthetic shared ledger');
    const privateA = await book(page, 'Synthetic private A');
    const privateB = await book(other, 'Synthetic private B');
    // B already has a personal wallet associated only with an independent ledger.
    const bWallet = await wallet(other, 'Synthetic B wallet', privateB, 20000);
    expect(
      (
        await page.request.post('/api/v1/books/' + shared + '/members', {
          data: { userId: bId, displayName: 'Synthetic B', role: 'member' },
        })
      ).status(),
    ).toBe(201);
    const aWallet = await wallet(page, 'Synthetic A wallet', shared, 10000);
    const aPrivate = await wallet(page, 'Synthetic A private wallet', privateA, 30000);
    const bPrivate = await wallet(other, 'Synthetic B private wallet', privateB, 40000);
    const aEntryResp = await expense(page, shared, aWallet, 'Shared record by A', 1000);
    expect(aEntryResp.status()).toBe(201);
    const initialWallets = (await (await other.request.get('/api/v1/accounts')).json()).items;
    expect(initialWallets.find((item: { id: string }) => item.id === bWallet).sharedBookIds).toEqual([privateB]);
    await other.goto('/record?book=' + shared);
    await other.getByRole('button', { name: 'Account', exact: true }).click();
    const accountPicker = other.getByRole('dialog', { name: 'Account', exact: true });
    await accountPicker.getByRole('textbox', { name: 'Search accounts' }).fill('Synthetic A wallet');
    await expect(accountPicker.getByRole('button', { name: /Synthetic A wallet/ })).toHaveCount(0);
    await accountPicker.getByRole('textbox', { name: 'Search accounts' }).fill('Synthetic B wallet');
    await expect(accountPicker.getByRole('button', { name: /Synthetic B wallet/ })).toBeVisible();
    await accountPicker.getByRole('button', { name: /Synthetic B wallet/ }).click();
    const subjectList = (await (await other.request.get('/api/v1/books/' + shared + '/subjects')).json()).items;
    await chooseRecordField(other, 'Subject', subjectList.find((item: { archived: boolean }) => !item.archived).name);
    await other.getByRole('textbox', { name: 'Amount', exact: true }).fill('20');
    await other.getByPlaceholder('Add a note...').fill('Shared record by B');
    const recordResponse = other.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/v1/books/' + shared + '/entries' &&
        response.request().method() === 'POST',
    );
    await other.getByRole('button', { name: 'Save', exact: true }).click();
    const bEntryResp = await recordResponse;
    expect(bEntryResp.status()).toBe(201);
    await expect(other.getByText('Transaction saved.')).toBeVisible();
    const aEntry = await aEntryResp.json();
    const bEntry = await bEntryResp.json();
    expect(bEntry.accountId).toBe(bWallet);
    expect(bEntry.amountCents).toBe(2000);
    const associatedWallets = (await (await other.request.get('/api/v1/accounts')).json()).items;
    expect(associatedWallets.find((item: { id: string }) => item.id === bWallet).sharedBookIds.sort()).toEqual(
      [privateB, shared].sort(),
    );
    expect(aEntry.creatorUserId).toBe(aId);
    expect(bEntry.creatorUserId).toBe(bId);
    expect((await expense(page, privateA, aPrivate, 'Private record A', 3000)).status()).toBe(201);
    expect((await expense(other, privateB, bPrivate, 'Private record B', 4000)).status()).toBe(201);

    // Shared ledger membership is not permission to access another user's wallet.
    expect((await accountIds(page)).sort()).toEqual([aWallet, aPrivate].sort());
    expect((await accountIds(other)).sort()).toEqual([bWallet, bPrivate].sort());
    expect(await balances(page)).toEqual({ [aWallet]: 9000, [aPrivate]: 27000 });
    expect(await balances(other)).toEqual({ [bWallet]: 18000, [bPrivate]: 36000 });
    expect((await other.request.get(historyPath(shared, aWallet))).status()).toBe(403);
    expect((await page.request.get(historyPath(shared, bWallet))).status()).toBe(403);
    expect((await other.request.get('/api/v1/books/' + privateA + '/entries')).status()).toBe(403);
    expect((await page.request.get('/api/v1/books/' + privateB + '/entries')).status()).toBe(403);

    for (const view of [page, other]) {
      await view.goto('/home?book=' + shared);
      const feed = view.getByRole('region', { name: 'Transactions' });
      await expect(feed.getByText('Shared record by A', { exact: true })).toBeVisible();
      await expect(feed.getByText('Shared record by B', { exact: true })).toBeVisible();
      await expect(feed.getByText(/Private record/)).toHaveCount(0);
      await view.goto('/reports/category?book=' + shared);
      await expect(view.getByRole('tabpanel', { name: 'Category' })).toContainText('$30.00');
      await view.goto('/search?book=' + shared + '&query=' + encodeURIComponent('Shared record by B'));
      await expect(
        view.getByRole('list', { name: 'Search results' }).getByText('Shared record by B', { exact: true }),
      ).toBeVisible();
      const foreignName = view === page ? 'Synthetic B wallet' : 'Synthetic A wallet';
      const foreignSearch = await view.request.get(
        '/api/v1/books/' + shared + '/entries?query=' + encodeURIComponent(foreignName),
      );
      expect(foreignSearch.ok()).toBeTruthy();
      expect((await foreignSearch.json()).entries).toHaveLength(0);
      await view.goto('/search?book=' + shared + '&query=' + encodeURIComponent(foreignName));
      await expect(view.getByText('No matching transactions.', { exact: true })).toBeVisible();
    }

    await page.goto('/accounts?book=' + shared);
    const scope = page.getByRole('navigation', { name: 'Account scope' });
    await expect(scope.getByRole('link', { name: 'My accounts' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByText('Synthetic A wallet', { exact: true })).toBeVisible();
    await expect(page.getByText('Synthetic A private wallet', { exact: true })).toBeVisible();
    await expect(page.getByText('Synthetic B wallet', { exact: true })).toHaveCount(0);
    await scope.getByRole('link', { name: 'Current ledger' }).click();
    await expect(page.getByText('Synthetic A private wallet', { exact: true })).toHaveCount(0);
    await scope.getByRole('link', { name: 'My accounts' }).click();
    await expect(page.getByText('Synthetic A private wallet', { exact: true })).toBeVisible();

    // A sees B's shared transaction but no private wallet label/link; permitted ledger metadata edit is locked monetarily.
    await page.goto('/entries/' + bEntry.id + '?book=' + shared);
    await expect(page.getByText('Other member’s account', { exact: true })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Synthetic B wallet', exact: true })).toHaveCount(0);
    await expect(page.getByText('Shared record by B', { exact: true }).first()).toBeVisible();
    await page.getByRole('button', { name: 'Edit details' }).click();
    await expect(
      page.getByText(
        'This transaction uses another member’s personal account. You may edit its ledger details, not monetary fields.',
      ),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Account', exact: true })).toBeDisabled();
    await expect(page.getByRole('textbox', { name: 'Amount', exact: true })).toBeDisabled();
    await page.getByRole('textbox', { name: 'Note', exact: true }).fill('Shared B metadata reviewed');
    await page.getByRole('button', { name: 'Save details' }).click();
    await expect(page.getByText('Shared B metadata reviewed', { exact: true }).first()).toBeVisible();
    expect(await balances(other)).toEqual({ [bWallet]: 18000, [bPrivate]: 36000 });

    // Viewer cannot modify ledger records but retains full ownership of personal wallet settings.
    expect(
      (await page.request.patch('/api/v1/books/' + shared + '/members/' + bId, { data: { role: 'viewer' } })).status(),
    ).toBe(200);
    await other.goto('/entries/' + aEntry.id + '?book=' + shared);
    await expect(other.getByText('Other member’s account', { exact: true })).toBeVisible();
    await expect(other.getByRole('button', { name: 'Edit details' })).toHaveCount(0);
    await other.goto('/accounts?book=' + shared);
    await expect(other.getByText('Synthetic B wallet', { exact: true })).toBeVisible();
    await expect(other.getByText('Synthetic B private wallet', { exact: true })).toBeVisible();
    await expect(other.getByText('Synthetic A wallet', { exact: true })).toHaveCount(0);
    await other.getByRole('button', { name: 'Edit Synthetic B wallet', exact: true }).click();
    const dialog = other.getByRole('dialog', { name: 'Edit Synthetic B wallet' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('textbox', { name: 'Account name' }).fill('Synthetic B renamed wallet');
    await dialog.getByRole('button', { name: 'Save account' }).click();
    await expect(other.getByText('Synthetic B renamed wallet', { exact: true })).toBeVisible();
    // Even in a viewer-only ledger, personal account creation remains authorized and
    // creates an unattached wallet rather than granting it any ledger permission.
    const personalForm = other.getByRole('form', { name: 'Create account' });
    await personalForm.getByLabel('Account name').fill('Synthetic B viewer-created wallet');
    await personalForm.getByLabel('Opening balance').fill('55.55');
    await personalForm.getByRole('button', { name: 'Create account' }).click();
    await expect(other.getByText('Account created.')).toBeVisible();
    await expect(other.getByText('Synthetic B viewer-created wallet', { exact: true })).toBeVisible();
    const personalAccounts = await (await other.request.get('/api/v1/accounts')).json();
    const viewerWallet = personalAccounts.items.find(
      (item: { name: string }) => item.name === 'Synthetic B viewer-created wallet',
    );
    expect(viewerWallet?.id).toBeTruthy();
    expect(viewerWallet.sharedBookIds ?? []).toEqual([]);

    // Revocation ends shared ledger access, not the removed member's ownership or previously posted balance.
    expect((await page.request.delete('/api/v1/books/' + shared + '/members/' + bId)).status()).toBeLessThan(300);
    expect((await other.request.get('/api/v1/books/' + shared + '/entries')).status()).toBe(403);
    expect((await other.request.get(historyPath(shared, bWallet))).status()).toBe(403);
    expect(await balances(other)).toEqual({ [bWallet]: 18000, [bPrivate]: 36000, [viewerWallet.id]: 5555 });
    expect((await accountIds(other)).sort()).toEqual([bWallet, bPrivate, viewerWallet.id].sort());
    await other.goto('/accounts?book=' + privateB);
    await expect(other.getByText('Synthetic B viewer-created wallet', { exact: true })).toBeVisible();
    await expect(other.getByText('Synthetic B renamed wallet', { exact: true })).toBeVisible();
    await other.getByRole('button', { name: 'Open Synthetic B renamed wallet transactions', exact: true }).click();
    await expect(other.getByRole('region', { name: 'Account balance summary' })).toContainText('$180.00');
    // The wallet remains associated with an accessible private ledger. Its account detail
    // may show that ledger's empty history but never the revoked shared entry.
    await expect(other.getByText('Shared B metadata reviewed', { exact: true })).toHaveCount(0);
    expect((await page.request.get('/api/v1/books/' + shared + '/entries/' + bEntry.id)).status()).toBe(200);
    await other.goto('/accounts/' + bWallet + '/transactions?book=' + shared + '&currency=USD');
    await expect(other.getByRole('region', { name: 'Account balance summary' })).toContainText('$180.00');
    await expect(
      other.getByText('Ledger transaction details are unavailable. Your own recorded balance is retained.'),
    ).toBeVisible();
    await expect(other.getByText('Shared B metadata reviewed', { exact: true })).toHaveCount(0);
    // An explicit authorized ledger may legitimately project zero movements
    // for an unattached wallet; its opening balance is still personal.
    await other.goto('/accounts/' + viewerWallet.id + '/transactions?book=' + privateB + '&currency=USD');
    await expect(other.getByRole('region', { name: 'Account balance summary' })).toContainText('$55.55');
    await expect(other.getByText('No transactions in this account yet.')).toBeVisible();
  } finally {
    await otherContext.close();
  }
});
