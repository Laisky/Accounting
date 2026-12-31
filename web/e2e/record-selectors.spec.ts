import { expect, test } from '@playwright/test';
import { chooseRecordBook, registerAndSignIn } from './helpers';

test('Record fields avoid native select menus, show single-value currency and prefer assigned accounts', async ({
  page,
  isMobile,
}) => {
  test.setTimeout(90000);
  await page.setViewportSize({ width: isMobile ? 390 : 1440, height: 900 });
  await registerAndSignIn(page, 'record-fields');
  const book = await (
    await page.request.post('/api/v1/books', { data: { name: 'Field fixture', reportingCurrency: 'CAD' } })
  ).json();
  for (const [groupName, accountName, currencies] of [
    ['Wacai unresolved accounts', 'Wacai Unspecified source (CAD)', ['CAD']],
    ['Wallet fixtures', 'A legitimate wallet with a long descriptive name', ['CAD']],
    ['Other fixtures', 'Multi wallet', ['CAD', 'USD']],
  ] as const) {
    const group = await (await page.request.post('/api/v1/accounts/groups', { data: { name: groupName } })).json();
    const posted = await page.request.post('/api/v1/accounts', {
      data: {
        name: accountName,
        groupId: group.id,
        type: 'cash',
        currency: 'CAD',
        currencies,
        openingBalanceCents: 0,
        sharedBookIds: [book.id],
      },
    });
    expect(posted.status()).toBe(201);
  }
  await page.goto('/record');
  await chooseRecordBook(page, book.id);
  const fields = page.getByRole('group', { name: 'Transaction details' });
  await expect(fields.locator('select')).toHaveCount(0);
  const account = fields.getByRole('button', { name: 'Account', exact: true });
  await expect(account).not.toContainText('Unassigned');
  await account.click();
  const picker = page.getByRole('dialog', { name: 'Account', exact: true });
  const searchAccounts = picker.getByRole('textbox', { name: 'Search accounts' });
  await searchAccounts.fill('Unassigned');
  await expect(picker.getByRole('button', { name: /Unassigned/ })).toBeVisible();
  await expect(picker).not.toContainText('Wacai Unspecified');
  await searchAccounts.fill('A legitimate wallet');
  await picker.getByRole('button', { name: /A legitimate wallet/ }).click();
  await expect(fields.getByRole('button', { name: 'Currency', exact: true })).toHaveCount(0);
  await expect(fields.getByText('CAD', { exact: true })).toBeVisible();
  await account.click();
  await searchAccounts.fill('Multi wallet');
  await picker.getByRole('button', { name: /Multi wallet/ }).click();
  const currency = fields.getByRole('button', { name: 'Currency', exact: true });
  await currency.click();
  const choices = page.getByRole('dialog', { name: 'Currency' });
  await expect(choices).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(choices).not.toBeVisible();
  await expect(currency).toBeFocused();
  await currency.click();
  await choices.getByRole('button', { name: 'USD', exact: true }).click();
  await expect(currency).toContainText('USD');
  await expect(fields.locator('.recordFieldLabel')).toHaveCount(0);
  const geometry = await fields.evaluate((node) => ({ client: node.clientWidth, scroll: node.scrollWidth }));
  expect(geometry.scroll).toBeLessThanOrEqual(geometry.client + 1);
  // The category grid may scroll, but the whole transaction-details group
  // must fit with the keypad, with every field's label and value unclipped.
  await page.setViewportSize({ width: isMobile ? 390 : 1440, height: isMobile ? 760 : 900 });
  if (isMobile) {
    // The visualViewport listener updates the CSS app height on the next frame.
    await expect
      .poll(() =>
        page.evaluate(() =>
          Math.abs(
            Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--app-viewport-height')) -
              window.innerHeight,
          ),
        ),
      )
      .toBeLessThanOrEqual(1);
  }
  const layout = await page.locator('.recordComposer').evaluate((composer) => {
    const bounds = (node: Element) => node.getBoundingClientRect();
    const details = composer.querySelector('.recordFields')!;
    const keypad = composer.querySelector('.calculatorPad')!;
    const scroll = composer.querySelector('.recordCategoryBrowserScroll')!;
    const measure = () => ({
      fields: bounds(details).top,
      keypad: bounds(keypad).top,
      outer: composer.scrollTop,
    });
    const before = measure();
    scroll.scrollTop = scroll.scrollHeight;
    const after = measure();
    const fields = Array.from(details.querySelectorAll('.recordField')).map((item) => {
      const label = item.getAttribute('aria-label');
      const value = item.querySelector('.recordFieldValue, input, output')!;
      const box = bounds(item);
      const text = item.querySelector('.recordFieldText') ?? value;
      const val = bounds(value);
      return {
        label,
        labelHeight: bounds(text).height,
        labelLine: parseFloat(getComputedStyle(text).lineHeight) || 0,
        inside: bounds(text).top >= box.top - 1 && val.bottom <= box.bottom + 1,
        visible: box.top >= 0 && box.bottom <= window.innerHeight,
      };
    });
    return {
      before,
      after,
      fields,
      detailsHeight: details.clientHeight,
      detailsScrollHeight: details.scrollHeight,
      keypadBottom: bounds(keypad).bottom,
      viewport: window.innerHeight,
      composerBottom: bounds(composer).bottom,
    };
  });
  expect(layout.detailsScrollHeight).toBeLessThanOrEqual(layout.detailsHeight + 1);
  expect(layout.after).toEqual(layout.before);
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await save.scrollIntoViewIfNeeded();
  await expect(save).toBeInViewport({ ratio: 1 });
  for (const field of layout.fields) {
    expect.soft(field.labelHeight + 1, field.label ?? 'label').toBeGreaterThanOrEqual(field.labelLine);
    expect.soft(field.inside, field.label ?? 'label').toBeTruthy();
    expect.soft(field.visible, field.label ?? 'label').toBeTruthy();
  }
  await page.screenshot({ path: test.info().outputPath('record-fields.png') });
});
