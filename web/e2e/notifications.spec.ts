import { expect, test } from '@playwright/test';
import { registerAndSignIn } from './helpers';

test('primary currency operation notification expires rather than remaining forever', async ({ page }) => {
  await registerAndSignIn(page, 'notice-expiry');
  await page.goto('/me/profile');
  const currency = page.getByLabel('Primary currency');
  await expect(currency).toBeVisible();
  await currency.selectOption('EUR');
  const message = page.getByText('Primary currency updated.', { exact: true });
  await expect(message).toBeVisible();
  await expect(message).toHaveAttribute('role', 'status');
  await expect(message).toBeHidden({ timeout: 7_000 });
  await expect(currency).toHaveValue('EUR');
});

test('operation notifications can be dismissed by keyboard, and a repeated message gets a fresh window', async ({
  page,
}) => {
  await registerAndSignIn(page, 'notice-repeat');
  await page.goto('/me/profile');
  const currency = page.getByLabel('Primary currency');
  const message = page.getByText('Primary currency updated.', { exact: true });
  const dismiss = page.getByRole('button', { name: 'Dismiss notification' });

  await currency.selectOption('EUR');
  await expect(message).toBeVisible();
  await expect(dismiss).toBeVisible();
  const box = await dismiss.boundingBox();
  expect(box!.width).toBeGreaterThanOrEqual(44);
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await dismiss.focus();
  await page.keyboard.press('Enter');
  await expect(message).toBeHidden();
  await expect(currency).toHaveValue('EUR');

  // Control browser time only after the first real update so the same repeated success can be
  // verified across its old deadline without relying on real-time sleeps.
  await page.clock.install();
  await currency.selectOption('CAD');
  await expect(message).toBeVisible();
  await expect(currency).toHaveValue('CAD');
  await page.clock.runFor(4_000);
  await currency.selectOption('USD');
  await expect(currency).toHaveValue('USD');
  await expect(message).toBeVisible();
  await page.clock.runFor(1_500);
  await expect(message).toBeVisible();
  await page.getByRole('navigation', { name: 'Main navigation' }).getByRole('button', { name: 'Accounts' }).click();
  await expect(message).toBeVisible();
  await page.clock.runFor(4_000);
  await expect(message).toBeHidden();
});
