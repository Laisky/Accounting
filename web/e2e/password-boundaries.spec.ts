import { expect, test } from '@playwright/test';

test('new-password length rejects short ASCII and Unicode before sending a registration request', async ({ page }) => {
  let registerRequests = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/auth/register') registerRequests++;
  });
  await page.goto('/register');
  await page.getByLabel('Email', { exact: true }).fill('invalid-length@example.test');
  for (const password of ['x'.repeat(7), '🌟'.repeat(4), 'x'.repeat(1025)]) {
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Create account', exact: true }).click();
    await expect(page.getByText('Enter a password between 8 and 1024 characters.')).toBeVisible();
    expect(registerRequests).toBe(0);
  }
});

test('valid short, long and Unicode passwords register and sign in without a login length restriction', async ({
  page,
}) => {
  for (const password of ['x'.repeat(8), 'x'.repeat(30), 'x'.repeat(64), '🌟'.repeat(8)]) {
    const email = 'password-boundary-' + Date.now() + '-' + Math.random().toString(36).slice(2) + '@example.test';
    await page.goto('/register');
    await page.getByLabel('Email', { exact: true }).fill(email);
    await page.getByLabel('Password', { exact: true }).fill(password);
    await page.getByRole('button', { name: 'Create account', exact: true }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.getByLabel('Email', { exact: true }).fill(email);
    const loginPassword = page.getByLabel('Password', { exact: true });
    await loginPassword.fill(password);
    await expect(loginPassword).not.toHaveAttribute('minlength', /.+/);
    await expect(loginPassword).not.toHaveAttribute('maxlength', /.+/);
    await page.getByRole('button', { name: 'Sign in with email', exact: true }).click();
    await expect(page).toHaveURL(/\/home$/);
    expect((await page.request.post('/api/v1/auth/logout')).ok()).toBeTruthy();
  }
});
