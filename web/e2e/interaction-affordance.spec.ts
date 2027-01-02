import { expect, test, type Locator, type Page } from '@playwright/test';
import { registerAndSignIn } from './helpers';

async function visualState(target: Locator) {
  return target.evaluate((el) => {
    const css = getComputedStyle(el);
    return {
      background: css.backgroundColor,
      shadow: css.boxShadow,
      outline: css.outlineStyle + ' ' + css.outlineWidth + ' ' + css.outlineColor,
      decoration: css.textDecorationThickness,
      color: css.color,
      border: css.borderColor,
      cursor: css.cursor,
    };
  });
}

async function checkFeedback(page: Page, target: Locator, pointer: boolean, expectedCursor = 'pointer') {
  await expect(target).toBeVisible();
  await target.scrollIntoViewIfNeeded();
  await page.mouse.move(0, 0);
  await target.evaluate((el) => (el as HTMLElement).blur());
  const before = await visualState(target);
  const bounds = await target.boundingBox();
  if (pointer) {
    expect(before.cursor).toBe(expectedCursor);
    await target.hover();
    await expect.poll(() => visualState(target)).not.toEqual(before);
    const hovered = await visualState(target);
    expect(
      hovered.outline !== before.outline ||
        hovered.shadow !== before.shadow ||
        hovered.background !== before.background ||
        hovered.decoration !== before.decoration ||
        hovered.color !== before.color ||
        hovered.border !== before.border,
    ).toBeTruthy();
    const after = await target.boundingBox();
    expect(after!.width).toBeCloseTo(bounds!.width, 0);
    expect(after!.height).toBeCloseTo(bounds!.height, 0);
    await page.mouse.move(0, 0);
  }
  await page.keyboard.press('Tab');
  await target.focus();
  await expect(target).toBeFocused();
  expect(await target.evaluate((el) => el.matches(':focus-visible'))).toBeTruthy();
  const focus = await visualState(target);
  expect(focus.outline !== before.outline || focus.shadow !== before.shadow).toBeTruthy();
}

async function seed(page: Page) {
  await registerAndSignIn(page, 'interaction-affordance');
  const book = await (
    await page.request.post('/api/v1/books', { data: { name: 'Interaction fixture', reportingCurrency: 'USD' } })
  ).json();
  const bookPath = '/api/v1/books/' + book.id;
  const subject = (await (await page.request.get(bookPath + '/subjects')).json()).items[0];
  const group = await (
    await page.request.post('/api/v1/accounts/groups', { data: { name: 'Synthetic wallet group' } })
  ).json();
  const accountResponse = await page.request.post('/api/v1/accounts', {
    data: {
      name: 'Affordance wallet',
      type: 'cash',
      groupId: group.id,
      currency: 'USD',
      sharedBookIds: [book.id],
      openingBalanceCents: 0,
    },
  });
  expect(accountResponse.status()).toBe(201);
  const account = await accountResponse.json();
  const cat = await (
    await page.request.post(bookPath + '/categories', { data: { name: 'Affordance food', direction: 'expense' } })
  ).json();
  const row = await page.request.post(bookPath + '/entries', {
    data: {
      type: 'expense',
      accountId: account.id,
      subjectId: subject.id,
      categoryId: cat.id,
      amountCents: 1234,
      transactionCurrency: 'USD',
      accountCurrency: 'USD',
      note: 'Synthetic interaction entry',
      occurredAt: new Date().toISOString(),
    },
  });
  expect(row.status()).toBe(201);
  return { book, account, entry: await row.json() };
}

test('account edit has unmistakable fitted hover and keyboard focus; touch opens exactly the same dialog', async ({
  page,
  isMobile,
}, testInfo) => {
  test.setTimeout(90000);
  const { book, account } = await seed(page);
  await page.goto('/accounts?book=' + book.id);
  const group = page.getByRole('button', { name: /^Cash \(1\)/ });
  await expect(group).toBeVisible();
  if ((await group.getAttribute('aria-expanded')) === 'false') await group.click();
  const edit = page.getByRole('button', { name: 'Edit Affordance wallet' });
  const row = page.getByRole('button', { name: 'Open Affordance wallet transactions' });
  await expect(edit).toBeVisible();
  const bounds = await edit.boundingBox();
  const rowBounds = await row.boundingBox();
  expect(bounds!.width).toBeLessThan(rowBounds!.width * 0.65);
  expect(bounds!.height).toBeGreaterThanOrEqual(44);
  const geometry = await edit.evaluate((el) => ({ button: el.getBoundingClientRect().width, content: el.scrollWidth }));
  expect(geometry.button).toBeLessThan(190);
  if (!isMobile) await page.screenshot({ path: testInfo.outputPath('account-edit-idle.png') });
  await checkFeedback(page, edit, !isMobile);
  if (!isMobile) {
    await edit.evaluate((el) => (el as HTMLElement).blur());
    await edit.hover();
    await page.screenshot({ path: testInfo.outputPath('account-edit-hover.png') });
    await expect(page.getByRole('tooltip')).toHaveCount(0);
    await page.mouse.move(0, 0);
    await page.keyboard.press('Tab');
    await edit.focus();
    await page.screenshot({ path: testInfo.outputPath('account-edit-keyboard-focus.png') });
    await page.keyboard.press('Enter');
  } else {
    await page.screenshot({ path: testInfo.outputPath('account-edit-touch.png') });
    await edit.tap();
  }
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page).toHaveURL(new RegExp('editAccount=' + account.id));
  await page.goto('/accounts/' + account.id + '/transactions?book=' + book.id);
  const detailEdit = page.getByRole('button', { name: 'Edit account', exact: true });
  await checkFeedback(page, detailEdit, !isMobile);
  await detailEdit.click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('shared interaction feedback covers navigation, tabs, forms, picker menus, rows and real links without false affordances', async ({
  page,
  isMobile,
}, testInfo) => {
  test.setTimeout(120000);
  page.setDefaultTimeout(10000);
  await page.goto('/');
  if (!isMobile) {
    const card = page.locator('.landingTrustGrid article').first();
    await expect(card).toBeVisible();
    const before = await visualState(card);
    await card.hover();
    expect(await visualState(card)).toEqual(before);
    await checkFeedback(page, page.locator('.landingSignIn'), true);
  }
  const { book } = await seed(page);
  await page.goto('/home?book=' + book.id);
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  await checkFeedback(page, nav.getByRole('button', { name: 'Home', exact: true }), !isMobile);
  const row = page.locator('.transactionRowButton').filter({ hasText: 'Synthetic interaction entry' });
  await checkFeedback(page, row, !isMobile);
  const link = page.locator('.entryEntityLinks .entityLink').filter({ hasText: 'Affordance wallet' }).first();
  await checkFeedback(page, link, !isMobile);
  const more = page.getByRole('button', { name: 'More options' });
  await checkFeedback(page, more, !isMobile);
  await more.click();
  const theme = page.locator('#workspace-menu').getByRole('button', { name: 'Theme', exact: true });
  await checkFeedback(page, theme, !isMobile);
  await theme.click();
  const dark = page.getByRole('menuitemradio', { name: 'Dark' });
  await expect(dark).toBeVisible();
  const darkBefore = await visualState(dark);
  if (!isMobile) {
    await dark.hover();
    await expect.poll(() => visualState(dark)).not.toEqual(darkBefore);
  }
  await page.keyboard.press('End');
  await expect(dark).toBeFocused();
  expect(await dark.evaluate((el) => el.matches(':focus-visible'))).toBeTruthy();
  expect((await visualState(dark)).outline).not.toEqual(darkBefore.outline);
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.getByRole('button', { name: 'More options' }).click();
  await page.goto('/record?book=' + book.id);
  const transfer = page.getByRole('tab', { name: 'Transfer', exact: true });
  await checkFeedback(page, transfer, !isMobile);
  const categorySearch = page.getByRole('textbox', { name: 'Search categories' });
  await checkFeedback(page, categorySearch, !isMobile, 'text');
  const group = page.locator('details.categorySheetGroup > summary').first();
  await checkFeedback(page, group, !isMobile);
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeDisabled();
  const before = await visualState(save);
  if (!isMobile) {
    await save.hover();
    expect(await visualState(save)).toEqual(before);
    expect(before.cursor).toBe('not-allowed');
  }
  await page.screenshot({ path: testInfo.outputPath('dark-record-interaction.png') });
  await page.goto('/search?book=' + book.id);
  const query = page.getByRole('textbox').first();
  await checkFeedback(page, query, !isMobile, 'text');
  await page.goto('/reports/category?book=' + book.id);
  await checkFeedback(page, page.getByRole('tab', { name: 'Trend' }), !isMobile);
  await page.goto('/me/profile?book=' + book.id);
  const currency = page.getByRole('combobox', { name: 'Primary currency' });
  await checkFeedback(page, currency, !isMobile);
  await currency.click();
  const option = page.getByRole('option', { name: 'CAD' });
  // Dropdown options use aria-activedescendant keyboard focus on the combobox.
  if (!isMobile) {
    const before = await visualState(option);
    await option.hover();
    await expect.poll(() => visualState(option)).not.toEqual(before);
  }
  await option.click();
  await expect(currency).toHaveAttribute('data-value', 'CAD');
  await page.screenshot({ path: testInfo.outputPath('profile-combobox-interaction.png') });
});
