import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test('landing preference triggers are icon-only, fit narrow screens, and expose keyboard-accessible choices', async ({
  page,
}) => {
  await page.goto('/');
  for (const width of [320, 390, 720, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const selector of ['.landingLanguage', '.landingTheme']) {
      const root = page.locator(selector);
      const trigger = root.getByRole('button');
      await expect(trigger).toBeVisible();
      await expect(trigger).toHaveText('');
      await expect(trigger.locator('svg')).toHaveCount(1);
      const dimensions = await trigger.boundingBox();
      expect(dimensions?.width).toBe(44);
      expect(dimensions?.height).toBe(44);
      await trigger.click();
      const menu = root.getByRole('menu');
      await expect(menu).toBeVisible();
      const menuBounds = await menu.boundingBox();
      expect(menuBounds!.x).toBeGreaterThanOrEqual(0);
      expect(menuBounds!.x + menuBounds!.width).toBeLessThanOrEqual(width + 1);
      const items = menu.getByRole('menuitemradio');
      await expect(items).toHaveCount(selector === '.landingLanguage' ? 5 : 3);
      await expect(items.first().locator('svg').first()).toBeVisible();
      await expect(menu.locator('[aria-checked=true]')).toHaveCount(1);
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
      await expect(trigger).toBeFocused();
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width + 1);
  }
  const theme = page.locator('.landingTheme').getByRole('button');
  await theme.focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('menuitemradio', { name: 'System', exact: true })).toBeFocused();
  await page.keyboard.press('End');
  await expect(page.getByRole('menuitemradio', { name: 'Dark', exact: true })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(theme).toBeFocused();
  await theme.click();
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
  expect(results.violations.filter((issue) => issue.impact === 'serious' || issue.impact === 'critical')).toEqual([]);
  await page.locator('.landingHero h1').click();
  await expect(page.getByRole('menu')).toHaveCount(0);
});
