import { AxeBuilder } from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { registerAndSignIn } from './helpers';

test('ordinary dropdowns filter locally, remain anchored and support keyboard navigation', async ({ page }) => {
  await registerAndSignIn(page, 'search-select');
  await page.goto('/accounts');
  const form = page.getByRole('form', { name: 'Create account' });
  const currency = form.getByRole('combobox', { name: 'Currency', exact: true });
  const type = form.getByRole('combobox', { name: 'Type', exact: true });
  const requests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/api/v1/')) requests.push(request.url());
  });
  for (const width of [320, 390, 840, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await currency.click();
    const list = page.getByRole('listbox');
    const search = page.getByRole('searchbox', { name: 'Filter options' });
    await expect(search).toBeFocused();
    await expect(list).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
    if (width === 390) {
      const accessibility = await new AxeBuilder({ page })
        .include('.searchSelectPopup')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
      expect(
        accessibility.violations.filter(
          (violation) => violation.impact === 'serious' || violation.impact === 'critical',
        ),
      ).toEqual([]);
    }
    const triggerRect = await currency.boundingBox();
    const popupRect = await page.locator('.searchSelectPopup').boundingBox();
    expect(popupRect!.x).toBeGreaterThanOrEqual(0);
    expect(popupRect!.x + popupRect!.width).toBeLessThanOrEqual(width + 1);
    expect(
      Math.abs(popupRect!.y - (triggerRect!.y + triggerRect!.height)) <= 8 ||
        Math.abs(popupRect!.y + popupRect!.height - triggerRect!.y) <= 8,
    ).toBe(true);
    const before = requests.length;
    await search.fill('cd');
    await expect(list.getByRole('option', { name: 'CAD', exact: true })).toBeVisible();
    await expect(list.getByRole('option', { name: 'USD', exact: true })).toHaveCount(0);
    await search.press('Enter');
    await expect(currency).toHaveAttribute('data-value', 'CAD');
    await expect(currency).toBeFocused();
    await expect(list).toHaveCount(0);
    expect(requests.length).toBe(before);
    await currency.press('ArrowDown');
    await expect(search).toBeVisible();
    await search.fill('not-an-option');
    await expect(list.getByRole('status')).toHaveText('No matching options.');
    await search.press('Escape');
    await expect(currency).toHaveAttribute('data-value', 'CAD');
    await expect(currency).toBeFocused();
    await expect(list).toHaveCount(0);
    await currency.click();
    await search.press('Tab');
    await expect(list).toHaveCount(0);
    await expect(currency).not.toBeFocused();
    await type.click();
    await expect(list).toBeVisible();
    await page.getByRole('heading', { name: 'Create account' }).click();
    await expect(list).toHaveCount(0);
  }
});
