import { expect, test } from '@playwright/test';
import type { components } from '../src/lib/api/generated/schema';
import { chooseDropdown, openDropdown, registerAndSignIn } from './helpers';

type BookSubject = components['schemas']['BookSubject'];
type Entry = components['schemas']['Entry'];
const header = 'date,type,amount,currency,account,category,book,member,merchant,note,tags\n';
const sourceSubject = '家庭公共';
const firstRow =
  '2026-07-01,expense,12.30,USD,Cash,Dining,Household, 家庭公共 ,Market,Synthetic shared groceries,food\n';
const secondRow = '2026-07-02,expense,20.00,USD,Cash,Dining,Household,家庭公共,Market,Synthetic shared lunch,food\n';
const thirdRow =
  '2026-07-03,expense,7.00,USD,Cash,Dining,Household,Shared category,Market,Synthetic mapped expense,food\n';

test('Wacai source subjects import without users, remain stable across overlapping files and map explicitly', async ({
  page,
}) => {
  test.setTimeout(90000);
  await registerAndSignIn(page, 'import-subjects');
  await page.goto('/accounts');
  await page
    .getByRole('region', { name: 'Accounts', exact: true })
    .getByRole('button', { name: 'Set up default accounts', exact: true })
    .click();
  await expect(page.getByText('Default accounts ready.')).toBeVisible();
  const book = (await (await page.request.get('/api/v1/books')).json()).items[0];
  const bookPath = '/api/v1/books/' + book.id;
  async function subjects(): Promise<BookSubject[]> {
    const response = await page.request.get(bookPath + '/subjects?page=1&page_size=100');
    expect(response.ok()).toBeTruthy();
    return (await response.json()).items;
  }
  async function entries(): Promise<Entry[]> {
    const response = await page.request.get(bookPath + '/entries?page=1&page_size=100');
    expect(response.ok()).toBeTruthy();
    const data = await response.json();
    return data.items ?? data.entries;
  }
  const initialSubjects = await subjects();
  expect(initialSubjects).toHaveLength(1);
  const ownerSubject = initialSubjects[0];
  const membersBefore = await (await page.request.get(bookPath + '/members')).json();

  async function upload(name: string, contents: string) {
    await page.goto('/imports');
    await page.getByLabel('Upload Wacai export file').setInputFiles({
      name,
      mimeType: 'text/csv',
      buffer: Buffer.from(header + contents),
    });
    await page.getByRole('button', { name: 'Upload', exact: true }).click();
    await expect(page.getByText('File uploaded.')).toBeVisible();
    await page
      .locator('summary')
      .filter({ hasText: /^Bookkeeping subjects$/ })
      .click();
  }

  await upload('shared-first.csv', firstRow);
  const sourceMapping = page.getByRole('combobox', { name: 'Subject for ' + sourceSubject });
  await expect(sourceMapping).toHaveAttribute('data-value', '');
  const sourceOptions = await openDropdown(sourceMapping);
  await expect(sourceOptions.getByRole('option', { name: 'Create unlinked subject automatically' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeEnabled();
  expect(await entries()).toHaveLength(0);
  expect(await subjects()).toHaveLength(1);
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText('Imported: 1 · Already imported: 0')).toBeVisible();
  const sharedSubject = (await subjects()).find((subject) => subject.name === sourceSubject);
  expect(sharedSubject).toBeDefined();
  expect(sharedSubject?.linkedMemberUserId).toBeFalsy();

  await upload('shared-overlap.csv', firstRow + secondRow);
  await expect(sourceMapping).toHaveAttribute('data-value', '');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText('Imported: 1 · Already imported: 1')).toBeVisible();
  expect((await subjects()).filter((subject) => subject.name === sourceSubject)).toHaveLength(1);
  expect((await entries()).filter((entry) => entry.subjectId === sharedSubject?.id)).toHaveLength(2);

  await upload('shared-explicit.csv', thirdRow);
  const explicitMapping = page.getByRole('combobox', { name: 'Subject for Shared category' });
  await chooseDropdown(explicitMapping, sharedSubject!.id);
  await expect(explicitMapping).toHaveAttribute('data-value', sharedSubject!.id);
  const responsePromise = page.waitForRequest(
    (request) => request.url().endsWith('/apply') && request.method() === 'POST',
  );
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  expect((await responsePromise).postDataJSON()).toMatchObject({
    subjectMappings: { 'Shared category': sharedSubject!.id },
  });
  await expect(page.getByText('Imported: 1 · Already imported: 0')).toBeVisible();

  const imported = await entries();
  expect(imported).toHaveLength(3);
  for (const entry of imported) {
    expect(entry.subjectId).toBe(sharedSubject!.id);
    expect(entry.creatorUserId).toBe(ownerSubject!.linkedMemberUserId);
  }
  expect(await subjects()).toHaveLength(2);
  const membersAfter = await (await page.request.get(bookPath + '/members')).json();
  expect(membersAfter.items).toEqual(membersBefore.items);
});

test('Wacai singleton participant becomes the source subject only when no member column exists', async ({ page }) => {
  test.setTimeout(90000);
  await registerAndSignIn(page, 'participant-subjects');
  await page.goto('/accounts');
  await page.getByRole('button', { name: 'Set up default accounts', exact: true }).click();
  await expect(page.getByText('Default accounts ready.')).toBeVisible();
  const book = (await (await page.request.get('/api/v1/books')).json()).items[0];
  const bookPath = '/api/v1/books/' + book.id;
  async function subjectList(): Promise<BookSubject[]> {
    return (await (await page.request.get(bookPath + '/subjects?page=1&page_size=100')).json()).items;
  }
  async function upload(name: string, content: string, primary: string) {
    await page.goto('/imports');
    await page.getByLabel('Upload Wacai export file').setInputFiles({
      name,
      mimeType: 'text/csv',
      buffer: Buffer.from(content),
    });
    await page.getByRole('button', { name: 'Upload', exact: true }).click();
    await expect(page.getByText('File uploaded.')).toBeVisible();
    await page
      .locator('summary')
      .filter({ hasText: /^Bookkeeping subjects$/ })
      .click();
    const mappings = page.getByRole('region', { name: 'Bookkeeping subjects' });
    await expect(mappings.getByRole('combobox')).toHaveCount(1);
    await expect(mappings.getByRole('combobox', { name: 'Subject for ' + primary })).toHaveAttribute('data-value', '');
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(page.getByText('Imported: 2 · Already imported: 0')).toBeVisible();
  }

  await upload(
    'synthetic-participants.csv',
    'date,type,amount,currency,account,category,book,participants,note\n' +
      '2026-07-01,expense,1.00,USD,Cash,Dining,Household,Family common,Synthetic singleton\n' +
      '2026-07-02,expense,2.00,USD,Cash,Dining,Household,Person A|Person B,Synthetic multi\n',
    'Family common',
  );
  const first = await subjectList();
  const singleton = first.find((subject) => subject.name === 'Family common');
  const unspecified = first.find((subject) => subject.name === 'Unspecified');
  expect(singleton?.linkedMemberUserId).toBeFalsy();
  expect(unspecified?.linkedMemberUserId).toBeFalsy();
  expect(singleton?.id).toBeTruthy();
  expect(unspecified?.id).toBeTruthy();

  await upload(
    'synthetic-explicit-members.csv',
    'date,type,amount,currency,account,category,book,member,participants,note\n' +
      '2026-07-03,expense,3.00,USD,Cash,Dining,Household,Family,Person A,Synthetic explicit\n' +
      '2026-07-04,expense,4.00,USD,Cash,Dining,Household,,Person B,Synthetic explicit blank\n',
    'Family',
  );
  const finalSubjects = await subjectList();
  const explicit = finalSubjects.find((subject) => subject.name === 'Family');
  expect(explicit?.id).toBeTruthy();
  expect(explicit?.linkedMemberUserId).toBeFalsy();
  expect(finalSubjects.some((subject) => ['Person A', 'Person B'].includes(subject.name))).toBe(false);
  expect(finalSubjects.filter((subject) => subject.name === 'Unspecified')).toHaveLength(1);
  const data = await (await page.request.get(bookPath + '/entries?page=1&page_size=100')).json();
  const entries: Entry[] = data.items ?? data.entries;
  expect(entries.find((entry) => entry.note === 'Synthetic singleton')?.subjectId).toBe(singleton?.id);
  expect(entries.find((entry) => entry.note === 'Synthetic multi')?.subjectId).toBe(unspecified?.id);
  expect(entries.find((entry) => entry.note === 'Synthetic explicit')?.subjectId).toBe(explicit?.id);
  expect(entries.find((entry) => entry.note === 'Synthetic explicit blank')?.subjectId).toBe(unspecified?.id);
});

test('Wacai source mapping accepts exact active ledger-member email or UID without granting access', async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(90000);
  await registerAndSignIn(page, 'subject-link-owner');
  await page.goto('/accounts');
  await page.getByRole('button', { name: 'Set up default accounts', exact: true }).click();
  await expect(page.getByText('Default accounts ready.')).toBeVisible();
  const ownerId = (await (await page.request.get('/api/v1/auth/session')).json()).actor.userId;
  const book = (await (await page.request.get('/api/v1/books')).json()).items[0];
  const base = '/api/v1/books/' + book.id;
  const outsider = await browser.newContext({ baseURL });
  try {
    const otherPage = await outsider.newPage();
    const otherEmail = await registerAndSignIn(otherPage, 'subject-link-member');
    const otherId = (await (await otherPage.request.get('/api/v1/auth/session')).json()).actor.userId;
    await page.goto('/imports');
    await page.getByLabel('Upload Wacai export file').setInputFiles({
      name: 'subject-link.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(header + firstRow + thirdRow),
    });
    await page.getByRole('button', { name: 'Upload', exact: true }).click();
    await expect(page.getByText('File uploaded.')).toBeVisible();
    await page
      .locator('summary')
      .filter({ hasText: /^Bookkeeping subjects$/ })
      .click();
    const label = page.getByLabel('Email or UID for ' + sourceSubject, { exact: true });
    const row = label.locator('xpath=ancestor::div[@class="mobileImportMappingRow"]');
    await label.fill(otherEmail);
    await row.getByRole('button', { name: 'Link existing member' }).click();
    await expect(row.getByRole('alert')).toContainText('No matching active ledger member');
    expect((await (await page.request.get(base + '/members')).json()).items).toHaveLength(1);
    expect((await (await page.request.get(base + '/subjects')).json()).items).toHaveLength(1);
    expect((await otherPage.request.get(base + '/subjects')).status()).toBe(403);
    // Deliberate, separate membership action, not an implicit side effect of linking.
    const membership = await page.request.post(base + '/members', {
      data: { userId: otherId, role: 'viewer', displayName: 'Synthetic member' },
    });
    expect(membership.status()).toBe(201);
    await row.getByRole('button', { name: 'Link existing member' }).click();
    const mapping = page.getByRole('combobox', { name: 'Subject for ' + sourceSubject });
    await expect(mapping).not.toHaveAttribute('data-value', '');
    const uid = page.getByLabel('Email or UID for Shared category', { exact: true });
    await uid.fill(ownerId);
    await uid
      .locator('xpath=ancestor::div[@class="mobileImportMappingRow"]')
      .getByRole('button', { name: 'Link existing member' })
      .click();
    const uidMapping = page.getByRole('combobox', { name: 'Subject for Shared category' });
    await expect(uidMapping).not.toHaveAttribute('data-value', '');
    const linkedSubjects: BookSubject[] = (await (await page.request.get(base + '/subjects')).json()).items;
    expect(linkedSubjects.find((item) => item.name === sourceSubject)?.linkedMemberUserId).toBe(otherId);
    expect(linkedSubjects.find((item) => item.name === 'Shared category')?.linkedMemberUserId).toBe(ownerId);
    expect((await (await page.request.get(base + '/members')).json()).items).toHaveLength(2);
    await page.getByRole('button', { name: 'Import', exact: true }).click();
    await expect(page.getByText('Imported: 2 · Already imported: 0')).toBeVisible();
    const entryResponse = await (await page.request.get(base + '/entries?page=1&page_size=100')).json();
    const entries: Entry[] = entryResponse.items ?? entryResponse.entries;
    expect(entries).toHaveLength(2);
    expect(entries.every((entry) => entry.creatorUserId === ownerId)).toBeTruthy();
    expect(entries.map((entry) => entry.subjectId).sort()).toEqual(
      linkedSubjects
        .filter((item) => [sourceSubject, 'Shared category'].includes(item.name))
        .map((item) => item.id)
        .sort(),
    );
  } finally {
    await outsider.close();
  }
});
