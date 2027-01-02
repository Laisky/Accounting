import { expect, test } from '@playwright/test';
import { openLedgerManagement, registerAndSignIn } from './helpers';

test('ledger tabs remain visible and member rows and controls align across viewports', async ({
  page,
  browser,
  baseURL,
}) => {
  const email = await registerAndSignIn(page, 'ledger-tab-owner');
  const bookResponse = await page.request.post('/api/v1/books', {
    data: { name: 'Synthetic Family Ledger', reportingCurrency: 'USD' },
  });
  expect(bookResponse.status()).toBe(201);
  const book = await bookResponse.json();
  const otherContext = await browser.newContext({ baseURL });
  try {
    const other = await otherContext.newPage();
    await registerAndSignIn(other, 'ledger-tab-viewer');
    const actor = (await (await other.request.get('/api/v1/auth/session')).json()).actor;
    expect(
      (
        await page.request.post('/api/v1/books/' + book.id + '/members', {
          data: { userId: actor.userId, displayName: 'Synthetic Member with a longer name', role: 'viewer' },
        })
      ).status(),
    ).toBe(201);
    await page.goto('/accounts?book=' + book.id);
    await openLedgerManagement(page, book.id);
    const tabs = page.getByRole('navigation', { name: 'Ledger sections' });
    await expect(tabs.getByRole('link', { name: 'Book settings' })).toHaveAttribute('aria-current', 'page');
    await tabs.getByRole('link', { name: 'Members' }).focus();
    await page.keyboard.press('Enter');
    await expect(tabs.getByRole('link', { name: 'Members' })).toHaveAttribute('aria-current', 'page');
    const members = page.getByRole('article', { name: 'Book members' });
    const row = members.getByRole('listitem').filter({ hasText: 'Synthetic Member with a longer name' });
    await expect(members.getByText(email, { exact: true })).toBeVisible();
    await expect(row.getByRole('combobox', { name: 'Member role' })).toBeVisible();
    for (const width of [320, 390, 840, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(page.locator('.ledgerWorkspaceHeader')).toBeVisible();
      await expect(row.getByRole('combobox', { name: 'Member role' })).toBeVisible();
      const layout = await page.evaluate(() => {
        const box = (selector: string) => {
          const node = document.querySelector(selector);
          if (!node) throw new Error('Missing ' + selector);
          return node.getBoundingClientRect();
        };
        const tab = Array.from(document.querySelectorAll('.ledgerWorkspaceTabs a')).map((a) =>
          a.getBoundingClientRect(),
        );
        const header = box('.ledgerWorkspaceHeader');
        const panel = box('.bookMembers');
        const hint = box('.bookMembers > .bookMemberHint');
        const name = box('.bookMembers li:not(.accountEmptyRow) strong');
        const icon = box('.bookMembers li:not(.accountEmptyRow) .accountRowIcon');
        const role = box('.bookMembers li:not(.accountEmptyRow) b');
        const save = box('.bookMemberActions button[type=submit]');
        const remove = box('.bookMemberActions button[type=button]:not([role=combobox])');
        const select = box('.bookMemberActions [role=combobox]');
        return {
          noOverflow: document.documentElement.scrollWidth <= innerWidth,
          headerPanel:
            Math.abs(header.left - panel.left) <= 1 &&
            Math.abs(header.width - panel.width) <= 1 &&
            header.bottom <= panel.top,
          tabRow: tab.every(
            (item) => Math.abs(item.top - tab[0]!.top) <= 1 && Math.abs(item.width - tab[0]!.width) <= 1,
          ),
          hintInset: hint.left >= panel.left && hint.right <= panel.right,
          rowFit: icon.right <= name.left && name.right <= role.left,
          buttonsAligned: Math.abs(save.top - remove.top) <= 1 && Math.abs(save.bottom - remove.bottom) <= 1,
          selectFits: select.right <= panel.right && select.left >= panel.left,
        };
      });
      expect(layout).toEqual({
        noOverflow: true,
        headerPanel: true,
        tabRow: true,
        hintInset: true,
        rowFit: true,
        buttonsAligned: true,
        selectFits: true,
      });
    }
    await tabs.getByRole('link', { name: 'Subjects' }).click();
    await expect(tabs.getByRole('link', { name: 'Subjects' })).toHaveAttribute('aria-current', 'page');
    await expect(page.getByRole('article', { name: 'Bookkeeping subjects' })).toBeVisible();
    await expect(members).toHaveCount(0);
    await tabs.getByRole('link', { name: 'Members' }).click();
    await expect(members).toBeVisible();
    await expect(page).toHaveURL(new RegExp('section=members&book=' + book.id));
    await tabs.getByRole('link', { name: 'Book settings' }).click();
    await expect(page.getByRole('form', { name: 'Book settings' })).toBeVisible();
    await other.goto('/accounts?section=members&book=' + book.id);
    const otherTabs = other.getByRole('navigation', { name: 'Ledger sections' });
    await expect(otherTabs.getByRole('link', { name: 'Members' })).toHaveAttribute('aria-current', 'page');
    await expect(other.getByRole('button', { name: 'Add member' })).toHaveCount(0);
    await otherTabs.getByRole('link', { name: 'Subjects' }).click();
    await expect(other.getByRole('article', { name: 'Bookkeeping subjects' })).toBeVisible();
    await expect(other.getByRole('form', { name: 'Add subject' })).toHaveCount(0);
  } finally {
    await otherContext.close();
  }
});
