import { expect, test } from '@playwright/test';
import { chooseDropdown, registerAndSignIn } from './helpers';

test('primary currency operation notification expires rather than remaining forever', async ({ page }) => {
  await registerAndSignIn(page, 'notice-expiry');
  await page.goto('/me/profile');
  const currency = page.getByLabel('Primary currency');
  await expect(currency).toBeVisible();
  await chooseDropdown(currency, 'CNY');
  const message = page.getByText('Primary currency updated.', { exact: true });
  await expect(message).toBeVisible();
  await expect(message).toHaveAttribute('role', 'status');
  await expect(message).toBeHidden({ timeout: 7_000 });
  await expect(currency).toHaveAttribute('data-value', 'CNY');
});

test('operation notifications can be dismissed by keyboard, and a repeated message gets a fresh window', async ({
  page,
}) => {
  await registerAndSignIn(page, 'notice-repeat');
  await page.goto('/me/profile');
  const currency = page.getByLabel('Primary currency');
  const message = page.getByText('Primary currency updated.', { exact: true });
  const dismiss = page.getByRole('button', { name: 'Dismiss notification' });

  await chooseDropdown(currency, 'CNY');
  await expect(message).toBeVisible();
  await expect(dismiss).toBeVisible();
  const box = await dismiss.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await dismiss.focus();
  await page.keyboard.press('Enter');
  await expect(message).toBeHidden();
  await expect(currency).toHaveAttribute('data-value', 'CNY');

  // Control browser time only after the first real update so the same repeated success can be
  // verified across its old deadline without relying on real-time sleeps.
  await page.clock.install();
  await chooseDropdown(currency, 'CAD');
  await expect(message).toBeVisible();
  await expect(currency).toHaveAttribute('data-value', 'CAD');
  await page.clock.runFor(4_000);
  await chooseDropdown(currency, 'USD');
  await expect(currency).toHaveAttribute('data-value', 'USD');
  await expect(message).toBeVisible();
  await page.clock.runFor(1_500);
  await expect(message).toBeVisible();
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Accounts' }).click();
  await expect(message).toBeVisible();
  await page.clock.runFor(4_000);
  await expect(message).toBeHidden();
});
