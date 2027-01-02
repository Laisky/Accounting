import { expect, test } from '@playwright/test';
import { registerAndSignIn } from './helpers';

test('workspace tools use compact actions and accessible preference dropdowns', async ({ page }) => {
  test.setTimeout(90_000);
  await registerAndSignIn(page, 'compact-workspace-menu');
  const book = await page.request.post('/api/v1/books', { data: { name: 'Menu fixture', reportingCurrency: 'USD' } });
  expect(book.status()).toBe(201);
  await page.goto('/home');
  await expect(page.getByLabel('Switch book')).toBeEnabled();
  for (const width of [320, 390, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const more = page.getByRole('button', { name: 'More options' });
    await more.click();
    const menu = page.locator('#workspace-menu');
    await expect(menu).toBeVisible();
    const bounds = await menu.boundingBox();
    expect(bounds!.height).toBeLessThanOrEqual(65);
    expect(bounds!.x).toBeGreaterThanOrEqual(0);
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(width + 1);
    for (const selector of ['.workspaceMenuLanguage', '.workspaceMenuTheme']) {
      const trigger = menu.locator(selector).getByRole('button');
      await expect(trigger).toHaveText('');
      const size = await trigger.boundingBox();
      expect(size?.width).toBe(44);
      expect(size?.height).toBe(44);
      await trigger.click();
      const choices = menu.locator(selector).getByRole('menu');
      await expect(choices).toBeVisible();
      const popup = await choices.boundingBox();
      expect(popup!.x).toBeGreaterThanOrEqual(0);
      expect(popup!.x + popup!.width).toBeLessThanOrEqual(width + 1);
      await page.keyboard.press('Escape');
      await expect(choices).toHaveCount(0);
      await expect(more).toHaveAttribute('aria-expanded', 'true');
      await expect(trigger).toBeFocused();
    }
    await page.keyboard.press('Escape');
    await expect(more).toHaveAttribute('aria-expanded', 'false');
  }
  await page.getByRole('button', { name: 'More options' }).click();
  const menu = page.locator('#workspace-menu');
  await menu.getByRole('button', { name: 'Theme' }).click();
  await menu.getByRole('menuitemradio', { name: 'Dark', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await menu.getByRole('button', { name: 'Edit book' }).click();
  await expect(page.getByRole('link', { name: 'Ledgers', exact: true })).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('textbox', { name: 'Book name', exact: true })).toBeVisible();
});
