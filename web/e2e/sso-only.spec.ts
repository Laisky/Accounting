import { expect, test } from '@playwright/test';

test('central SSO-only runtime redirects every local authentication screen without forms', async ({ page }) => {
  const config = await (await page.request.get('/api/v1/runtime-config')).json();
  await page.route('**/api/v1/runtime-config', (route) =>
    route.fulfill({
      json: {
        ...config,
        auth: { ...config.auth, emailLoginEnabled: false, emailRegisterEnabled: false },
        features: { ...config.features, passkeyEnabled: false, totpEnabled: false, externalSsoEnabled: true },
        sso: { enabled: true, startPath: '/api/v1/auth/sso/start' },
      },
    }),
  );
  await page.route('**/api/v1/auth/sso/start', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<p>Central SSO fixture</p>' }),
  );
  for (const path of [
    '/login',
    '/register',
    '/login/totp',
    '/register/verify',
    '/recover',
    '/recover/confirm',
    '/home',
  ]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/api\/v1\/auth\/sso\/start$/);
    await expect(page.getByText('Central SSO fixture')).toBeVisible();
    await expect(page.locator('input[type=password]')).toHaveCount(0);
  }
  await page.goto('/');
  await expect(page.getByRole('link', { name: 'Sign in', exact: true }).first()).toHaveAttribute(
    'href',
    '/api/v1/auth/sso/start',
  );
});
