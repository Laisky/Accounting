import { expect, test } from '@playwright/test';
import { chooseDropdown, openDropdown, defaultSubjectId, registerAndSignIn } from './helpers';

test.use({ timezoneId: 'America/Toronto' });

test('full UTC hover timestamps survive localized date displays and precise metadata edits', async ({ page }) => {
  await registerAndSignIn(page, 'utc-hover');
  const bookResponse = await page.request.post('/api/v1/books', {
    data: { name: 'UTC fixture', reportingCurrency: 'USD' },
  });
  expect(bookResponse.status()).toBe(201);
  const book = await bookResponse.json();
  const groupResponse = await page.request.post('/api/v1/accounts/groups', {
    data: { name: 'UTC wallets', sortOrder: 0 },
  });
  expect(groupResponse.status()).toBe(201);
  const group = await groupResponse.json();
  const accountResponse = await page.request.post('/api/v1/accounts', {
    data: {
      name: 'UTC wallet',
      groupId: group.id,
      type: 'cash',
      currency: 'USD',
      openingBalanceCents: 10000,
      sharedBookIds: [book.id],
    },
  });
  expect(accountResponse.status()).toBe(201);
  const account = await accountResponse.json();
  const note = 'UTC precise entry';
  // Real API/store supplies the authoritative canonical instant independent of browser timezone.
  const occurredAt = new Date().toISOString().slice(0, 19) + '.123456Z';
  const entryResponse = await page.request.post('/api/v1/books/' + book.id + '/entries', {
    data: {
      type: 'expense',
      subjectId: await defaultSubjectId(page, book.id),
      accountId: account.id,
      amountCents: 123,
      transactionCurrency: 'USD',
      occurredAt,
      note,
    },
  });
  expect(entryResponse.status()).toBe(201);
  const entry = await entryResponse.json();
  const actual = entry.occurredAt as string;
  expect(actual).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/);
  await page.goto('/home');
  const switcher = page.locator('.bookSwitcher [role=combobox]');
  const bookOptions = await openDropdown(switcher);
  await expect(bookOptions.locator('[role=option][data-value=' + JSON.stringify(book.id) + ']')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await chooseDropdown(switcher, book.id);
  const row = page.getByRole('button', { name: 'Open ' + note + ' detail' });
  await expect(row).toBeVisible();
  const homeTime = row.locator('time');
  await expect(homeTime).toHaveAttribute('datetime', actual);
  await expect(homeTime).toHaveAttribute('title', actual);
  await expect(row).toHaveAttribute('aria-description', actual);
  await expect(page.locator('.dayGroup header [title]').first()).toHaveAttribute('title', actual.slice(0, 10));
  await expect(homeTime).not.toHaveText(actual);
  await row.click();
  await expect(page).toHaveURL(new RegExp('/entries/' + entry.id + '(?:[?].*)?$'));
  const detailTime = page.locator('.entryDetailCard time').first();
  await expect(detailTime).toHaveAttribute('title', actual);
  await expect(detailTime).toHaveAttribute('tabindex', '0');
  await detailTime.focus();
  await expect(detailTime).toBeFocused();
  await expect(page.locator('.entryDetailAudit time')).toHaveAttribute('title', entry.createdAt);
  await page.getByRole('button', { name: 'Edit details' }).click();
  const dateInput = page.locator('input[type=datetime-local]');
  await expect(dateInput).toHaveAttribute('title', actual);
  const localValue = await dateInput.inputValue();
  expect(await page.evaluate((v) => Math.floor(new Date(v).getTime() / 60000), localValue)).toBe(
    Math.floor(new Date(actual).getTime() / 60000),
  );
  await page.getByRole('textbox', { name: 'Note', exact: true }).fill(note + ' ');
  await page.getByRole('button', { name: 'Save details' }).click();
  await expect(page.getByRole('button', { name: 'Edit details' })).toBeVisible();
  const refreshed = await page.request.get('/api/v1/books/' + book.id + '/entries');
  const saved = (await refreshed.json()).entries.find((item: { id: string }) => item.id === entry.id);
  expect(saved.occurredAt).toBe(actual);
  await page.goto('/search?query=' + encodeURIComponent(note));
  await expect(page.getByRole('button', { name: 'Open ' + note + ' detail' }).locator('time')).toHaveAttribute(
    'title',
    actual,
  );
  await page.goto('/accounts/' + account.id + '/transactions');
  const history = page.getByRole('button', { name: 'Open ' + note + ' detail' });
  await expect(history.locator('time')).toHaveAttribute('title', actual);
  const chart = page.getByRole('slider', { name: 'Ledger balance trend' });
  await chart.focus();
  await chart.press('End');
  await expect(page.locator('.accountBalanceTooltip time')).toHaveText(actual);
  await expect(chart).toHaveAttribute('aria-valuetext', new RegExp(actual.replace(/\./g, '\\.')));
  await page.goto('/reports/category');
  await expect(page.locator('.periodStepper strong [title]')).toHaveAttribute('title', /^\d{4}-\d{2}$/);
  await page.goto('/record');
  const draft = page.locator('input[type=datetime-local]');
  await draft.fill('2026-12-29T09:45');
  await expect(draft).toHaveAttribute('title', '2026-12-29T14:45:00.000Z');
});

test('audit activity and registered passkey dates expose complete UTC timestamps', async ({ page }) => {
  await registerAndSignIn(page, 'utc-audit');
  await page.goto('/me/security');
  const client = await page.context().newCDPSession(page);
  await client.send('WebAuthn.enable', { enableUI: false });
  const { authenticatorId } = await client.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      ctap2Version: 'ctap2_1',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      automaticPresenceSimulation: true,
      isUserVerified: true,
    },
  });
  try {
    await page.getByLabel('Passkey label').fill('UTC fixture passkey');
    await page.getByRole('button', { name: 'Register passkey' }).click();
    await expect(page.getByLabel('Label for UTC fixture passkey')).toBeVisible();
    const passkeyTime = page.locator('.passkeyMeta time');
    const passkeyTimestamp = await passkeyTime.getAttribute('datetime');
    expect(passkeyTimestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/);
    await expect(passkeyTime).toHaveAttribute('title', passkeyTimestamp!);
    await expect(passkeyTime).toHaveAttribute('tabindex', '0');
    await page.goto('/me/profile');
    await page.getByRole('button', { name: 'Load activity' }).click();
    const event = page.locator('.meActivityList li').filter({ hasText: 'auth / passkey_registered' });
    const eventTime = event.locator('time');
    await expect(eventTime).toBeVisible();
    const timestamp = await eventTime.getAttribute('datetime');
    expect(timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/);
    await expect(eventTime).toHaveAttribute('title', timestamp!);
    await expect(eventTime).toHaveAttribute('tabindex', '0');
  } finally {
    await client.send('WebAuthn.removeVirtualAuthenticator', { authenticatorId });
    await client.send('WebAuthn.disable');
  }
});
