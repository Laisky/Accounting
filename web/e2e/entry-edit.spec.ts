import { expect, test } from '@playwright/test';
import { defaultSubjectId, registerAndSignIn } from './helpers';

test('dedicated edit preserves entry identity, draft, calculator and atomic save', async ({ page }, testInfo) => {
  await registerAndSignIn(page, 'dedicated-edit');
  const book = await (
    await page.request.post('/api/v1/books', { data: { name: 'Edit fixture', reportingCurrency: 'USD' } })
  ).json();
  const group = await (await page.request.post('/api/v1/accounts/groups', { data: { name: 'Edit wallets' } })).json();
  const account = await (
    await page.request.post('/api/v1/accounts', {
      data: {
        name: 'Edit wallet',
        groupId: group.id,
        type: 'cash',
        currency: 'USD',
        openingBalanceCents: 100000,
        sharedBookIds: [book.id],
      },
    })
  ).json();
  const path = '/api/v1/books/' + book.id + '/entries';
  const subjectId = await defaultSubjectId(page, book.id);
  for (const type of ['expense', 'income']) {
    const response = await page.request.post(path, {
      data: {
        type,
        subjectId,
        accountId: account.id,
        amountCents: 1250,
        transactionCurrency: 'USD',
        occurredAt: '2026-12-30T14:02:03.123456Z',
        note: 'Original ' + type,
        merchant: 'Fixture merchant',
        tags: ['fixture'],
      },
    });
    expect(response.status()).toBe(201);
    const entry = await response.json();
    let writes = 0;
    const unboundedReads: string[] = [];
    const observe = (request: import('@playwright/test').Request) => {
      if (['PATCH', 'POST', 'DELETE'].includes(request.method()) && request.url().includes('/entries')) writes++;
      const url = new URL(request.url());
      if (request.method() === 'GET' && url.pathname.endsWith('/entries') && !url.searchParams.get('page_size'))
        unboundedReads.push(url.pathname);
    };
    page.on('request', observe);
    await page.goto('/entries/' + entry.id + '?book=' + book.id);
    await expect(page.getByRole('button', { name: 'Edit details' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Note', exact: true })).toHaveCount(0);
    if (type === 'expense') await page.screenshot({ path: testInfo.outputPath('expense-detail.png'), fullPage: true });
    await page.getByRole('button', { name: 'Edit details' }).click();
    await expect(page).toHaveURL(new RegExp('/entries/' + entry.id + '/edit[?]book=' + book.id));
    const note = page.getByRole('textbox', { name: 'Note', exact: true });
    await expect(note).toHaveValue('Original ' + type);
    const categoryScroll = page.locator('.recordCategoryBrowserScroll');
    const categoryHeight = await categoryScroll.evaluate((e) => ({ client: e.clientHeight, scroll: e.scrollHeight }));
    expect(categoryHeight.client).toBeGreaterThanOrEqual(130);
    expect(categoryHeight.scroll).toBeGreaterThan(categoryHeight.client);

    if (type === 'expense') await page.screenshot({ path: testInfo.outputPath('expense-edit.png'), fullPage: true });
    await expect(page.getByRole('button', { name: 'Save details' })).toBeDisabled();
    await note.fill('Uncommitted');
    await page.goBack();
    const dialog = page.getByRole('dialog', { name: 'Discard changes?' });
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel', exact: true }).last().click();
    await expect(dialog).not.toBeVisible();
    await expect(note).toHaveValue('Uncommitted');
    expect(writes).toBe(0);
    await page
      .getByRole('group', { name: 'Transaction details' })
      .getByRole('button', { name: 'Cancel', exact: true })
      .click();
    await page
      .getByRole('dialog', { name: 'Discard changes?' })
      .getByRole('button', { name: 'Discard changes?' })
      .click();
    await expect(page.getByRole('button', { name: 'Edit details' })).toBeVisible();
    expect(writes).toBe(0);
    await page.getByRole('button', { name: 'Edit details' }).click();
    await expect(note).toHaveValue('Original ' + type);
    await page.getByRole('button', { name: 'Open calculator', exact: true }).click();
    await page.getByRole('button', { name: '+', exact: true }).click();
    await page.getByRole('button', { name: '2', exact: true }).click();
    await page.getByRole('button', { name: 'Use calculator result' }).click();
    await note.fill('Updated ' + type);
    expect(writes).toBe(0);
    await page.getByRole('button', { name: 'Save details' }).click();
    await expect(page.getByRole('button', { name: 'Edit details' })).toBeVisible();
    expect(writes).toBe(1);
    const saved = await (await page.request.get(path + '/' + entry.id)).json();
    expect(saved).toMatchObject({
      id: entry.id,
      type,
      amountCents: 1450,
      note: 'Updated ' + type,
      merchant: 'Fixture merchant',
      tags: ['fixture'],
      occurredAt: entry.occurredAt,
    });
    expect(unboundedReads).toEqual([]);
    page.off('request', observe);
  }
});
