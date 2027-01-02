import { openLedgerManagement, registerAndSignIn } from './helpers';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';

const VIEWS = [
  { path: '/home', region: 'Home' },
  { path: '/accounts', region: 'Accounts' },
  { path: '/record', region: 'Record transaction' },
  { path: '/reports/category', region: 'Reports' },
  { path: '/me', region: 'Me' },
];

for (const theme of ['light', 'dark'] as const) {
  test(`core authenticated views have no serious axe violations (${theme})`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.addInitScript((mode) => window.localStorage.setItem('accountingTheme', mode), theme);
    await registerAndSignIn(page, `a11y-${theme}`);

    const failures: string[] = [];
    for (const view of VIEWS) {
      await page.goto(view.path);
      await expect(page.getByRole('region', { name: view.region })).toBeVisible();
      if (view.path === '/record') {
        const contrast = await page.locator('.recordChromeTitle').evaluate((heading) => {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 1;
          const ctx = canvas.getContext('2d')!;
          function luminance(color: string) {
            ctx.clearRect(0, 0, 1, 1);
            ctx.fillStyle = color;
            ctx.fillRect(0, 0, 1, 1);
            const rgb = Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3), (channel) => {
              const value = channel / 255;
              return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
            });
            return 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!;
          }
          const foreground = luminance(getComputedStyle(heading).color);
          const background = luminance(getComputedStyle(heading.closest('header')!).backgroundColor);
          return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
        });
        expect(contrast, 'Record header WCAG AA text contrast').toBeGreaterThanOrEqual(4.5);
        console.log('Record heading contrast (' + theme + '): ' + contrast.toFixed(2) + ':1');
      }
      const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
      const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      failures.push(
        ...serious.flatMap((violation) =>
          violation.nodes.map(
            (node) =>
              violation.id + '@' + view.path + ': ' + node.target.join(' ') + ' (' + (node.failureSummary ?? '') + ')',
          ),
        ),
      );
    }
    expect(failures).toEqual([]);
  });
}

// The public page uses the same persisted System/Light/Dark mode as the signed-in shell.
test('public theme follows the OS and persists explicit choices', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const theme = page.getByRole('button', { name: 'Theme', exact: true });
  const choose = async (name: string) => {
    await theme.click();
    await page.getByRole('menuitemradio', { name, exact: true }).click();
  };
  await theme.click();
  await expect(page.getByRole('menuitemradio', { name: 'System', exact: true })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.keyboard.press('Escape');
  const dark = await page.locator('.landingShell').evaluate((element) => getComputedStyle(element).backgroundColor);
  await choose('Light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const light = await page.locator('.landingShell').evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(light).not.toEqual(dark);
  await page.reload();
  await theme.click();
  await expect(page.getByRole('menuitemradio', { name: 'Light', exact: true })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('Escape');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await choose('Dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await choose('System');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

for (const theme of ['light', 'dark'] as const) {
  test(`public landing and auth have no serious axe violations (${theme})`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.emulateMedia({ colorScheme: theme });
    await page.goto('/');
    await expect(page.locator('.landingShell')).toBeVisible();
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(
      serious.flatMap((v) => v.nodes.map((node) => v.id + ': ' + node.target.join(' ') + ' ' + node.failureSummary)),
    ).toEqual([]);
    await page.goto('/login');
    await expect(page.locator('.authShell')).toBeVisible();
    const auth = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze();
    expect(
      auth.violations
        .filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .flatMap((v) => v.nodes.map((node) => v.id + ': ' + node.target.join(' ') + ' ' + node.failureSummary)),
    ).toEqual([]);
  });
}

test('system dark and explicit light resolve the authenticated canvas and account cards', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await registerAndSignIn(page, 'theme-shell');
  await page.goto('/accounts');
  await expect(page.getByRole('region', { name: 'Accounts' })).toBeVisible();
  await page
    .getByRole('region', { name: 'Accounts', exact: true })
    .getByRole('button', { name: 'Set up default accounts' })
    .click();
  await expect(page.getByText('Default accounts ready.')).toBeVisible();
  await openLedgerManagement(page);
  const dark = await page
    .getByRole('form', { name: 'Book settings' })
    .evaluate((element) => getComputedStyle(element).backgroundColor);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  const light = await page
    .getByRole('form', { name: 'Book settings' })
    .evaluate((element) => getComputedStyle(element).backgroundColor);
  expect(light).not.toEqual(dark);
});
