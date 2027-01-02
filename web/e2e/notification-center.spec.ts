import { expect, test } from '@playwright/test';
import { registerAndSignIn, chooseDropdown } from './helpers';

test('scoped report notices can be dismissed, reviewed, and restored when condition changes', async ({ page }) => {
  test.setTimeout(60_000);
  await registerAndSignIn(page, 'center');
  const response = await page.request.post('/api/v1/books', {
    data: { name: 'Synthetic warning ledger', reportingCurrency: 'USD' },
  });
  expect(response.status()).toBe(201);
  const book = (await response.json()).id;
  let excluded = 2;
  await page.route('**/api/v1/books/*/report?*', async (route) => {
    const actual = await route.fetch();
    const json = await actual.json();
    await route.fulfill({
      response: actual,
      json: { ...json, historyCount: 4, informationalCount: excluded, unknownValuationCount: 2 },
    });
  });
  await page.goto('/reports/category?book=' + book + '&time=year&period=2026');
  const bell = page.getByRole('button', { name: 'Notifications', exact: true });
  const panel = page.getByRole('region', { name: 'Notifications', exact: true });
  await expect(page.locator('.notificationBadge')).toHaveText('2');
  await expect(page.locator('.reportWorkspace').getByText(/historical records have no money movement/)).toHaveCount(0);
  await bell.click();
  await expect(panel).toBeVisible();
  await page.screenshot({ path: test.info().outputPath('notification-center-light.png') });
  const box = await panel.boundingBox();
  const viewport = page.viewportSize()!;
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width + 1);
  expect(box!.y + box!.height).toBeLessThanOrEqual(viewport.height + 1);
  await expect(
    panel.getByText('2 historical records have no money movement and are excluded from totals.'),
  ).toBeVisible();
  await expect(panel.getByText('Synthetic warning ledger · 2026').first()).toBeVisible();
  await panel.getByRole('button', { name: /Dismiss notification: 2 historical records/ }).click();
  await expect(panel.getByText(/historical records have no money movement/)).toHaveCount(0);
  await panel.getByRole('button', { name: 'History' }).click();
  await expect(panel.getByText(/historical records have no money movement/)).toBeVisible();
  await panel.getByRole('button', { name: /Inbox/ }).click();
  await panel.getByRole('button', { name: 'Clear all' }).click();
  await expect(panel.getByText('No new notifications.')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await page.getByRole('tab', { name: 'Subcategory' }).click();
  await expect(page.getByRole('tabpanel', { name: 'Subcategory' })).toBeVisible();
  await expect(page.locator('.notificationBadge')).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole('tabpanel', { name: 'Subcategory' })).toBeVisible();
  await bell.click();
  await expect(panel.getByText('No new notifications.')).toBeVisible();
  await panel.getByRole('button', { name: 'History' }).click();
  await expect(panel.getByText(/historical records have no money movement/)).toBeVisible();
  await expect(panel.getByText(/transfers have no reporting value/)).toBeVisible();
  excluded = 3;
  await page.reload();
  await expect(page.locator('.notificationBadge')).toHaveText('1');
  await bell.click();
  await expect(panel.getByText(/3 historical records have no money movement/)).toBeVisible();
  await expect(panel.getByText(/transfers have no reporting value/)).toHaveCount(0);
  await page.keyboard.press('Escape');
  // A distinct reporting period is a new context, not a dismissal leak.
  await page.getByRole('button', { name: 'Next period' }).click();
  await expect(page.locator('.notificationBadge')).toHaveText('3');
  await bell.click();
  await expect(panel.getByText('Synthetic warning ledger · 2027').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'More options' }).click();
  await page.getByRole('button', { name: 'Theme', exact: false }).click();
  await page.getByRole('menuitemradio', { name: 'Dark', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await bell.click();
  await expect(panel).toBeVisible();
  const darkTone = await panel.evaluate((node) => ({
    title: getComputedStyle(node.querySelector('h2')!).color,
    message: getComputedStyle(node.querySelector('.notificationMessage')!).color,
    panel: getComputedStyle(node).color,
  }));
  expect(darkTone.title).toBe(darkTone.panel);
  expect(darkTone.message).toBe(darkTone.panel);
  await page.screenshot({ path: test.info().outputPath('notification-center-dark.png') });
});

test('operation notification history is available after the five second toast expires', async ({ page }) => {
  await registerAndSignIn(page, 'center-operation');
  await page.goto('/me/profile');
  await chooseDropdown(page.getByLabel('Primary currency'), 'CNY');
  await expect(page.locator('.globalNotificationToast')).toContainText('Primary currency updated.');
  await expect(page.locator('.globalNotificationToast')).toHaveCount(0, { timeout: 7000 });
  await page.getByRole('button', { name: 'Notifications', exact: true }).click();
  const panel = page.getByRole('region', { name: 'Notifications', exact: true });
  await expect(panel.getByText('Primary currency updated.')).toBeVisible();
  await panel.getByRole('button', { name: 'Clear all' }).click();
  await panel.getByRole('button', { name: 'History' }).click();
  await expect(panel.getByText('Primary currency updated.')).toBeVisible();
});
