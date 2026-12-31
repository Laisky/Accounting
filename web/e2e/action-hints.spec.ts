import { expect, test } from '@playwright/test';
import { registerAndSignIn } from './helpers';

test('action hints support hover, focus, localization and touch without changing action behavior', async ({
  page,
  isMobile,
}) => {
  await page.goto('/');
  const language = page.locator('.landingLanguage').getByRole('button');
  const theme = page.locator('.landingTheme').getByRole('button');
  const tooltip = page.getByRole('tooltip');
  await expect(language).toBeVisible();
  const languageLabel = (await language.getAttribute('aria-label'))!;
  if (!isMobile) {
    await language.hover();
    await expect(tooltip).toHaveText(languageLabel);
    await expect(tooltip).toBeInViewport();
    await tooltip.hover();
    await page.waitForTimeout(300);
    await expect(tooltip).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tooltip).toHaveCount(0);
  }
  await page.keyboard.press('Tab');
  await theme.focus();
  await expect(theme).toBeFocused();
  await expect(tooltip).toHaveText((await theme.getAttribute('aria-label'))!);
  await page.keyboard.press('Escape');
  await expect(tooltip).toHaveCount(0);
  await expect(theme).toBeFocused();
  if (isMobile) {
    await language.tap();
    await expect(tooltip).toHaveCount(0);
  } else await language.click();
  await page.getByRole('menuitemradio', { name: 'Fran\u00e7ais' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await page.keyboard.press('Tab');
  await theme.focus();
  const localized = (await theme.getAttribute('aria-label'))!;
  expect(localized).not.toBe('Theme');
  await expect(tooltip).toHaveText(localized);
  await page.keyboard.press('Escape');
  await expect(tooltip).toHaveCount(0);
});

test('authenticated screen and portal controls have concise action hints', async ({ page, isMobile }) => {
  await registerAndSignIn(page, 'action-hints');
  await page.goto('/home');
  const tooltip = page.getByRole('tooltip');
  const more = page.getByRole('button', { name: 'More options' });
  if (!isMobile) {
    await more.hover();
    await expect(tooltip).toHaveText('More options');
  }
  await more.click();
  await expect(page.locator('#workspace-menu')).toBeVisible();
  await page.keyboard.press('Escape');
  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  const record = nav.getByRole('button', { name: 'Record' });
  await page.keyboard.press('Tab');
  await record.focus();
  await expect(tooltip).toHaveText('Record');
  await record.click();
  const region = page.getByRole('region', { name: 'Record transaction' });
  await expect(region).toBeVisible();
  if (!isMobile) {
    const save = region.getByRole('button', { name: 'Save', exact: true });
    await expect(save).toBeDisabled();
    await save.hover();
    await expect(tooltip).toHaveText('Save');
    await expect(save).toBeDisabled();
  }
  const calc = region.getByRole('button', { name: 'Open calculator' });
  await page.keyboard.press('Tab');
  await calc.focus();
  await expect(tooltip).toHaveText('Open calculator');
  await calc.click();
  const divide = region.getByRole('button', { name: '/', exact: true });
  await page.keyboard.press('Tab');
  await divide.focus();
  await expect(tooltip).toHaveText('Divide');
  await expect(divide).toHaveAccessibleName('/');
  const close = region.getByRole('button', { name: 'Close calculator' });
  await page.keyboard.press('Tab');
  await close.focus();
  await expect(tooltip).toHaveText('Close calculator');
  await close.click();
  await expect(close).toHaveCount(0);
  await expect(tooltip).toHaveCount(0);
});

test('calculator visible label fits small screens and matches the localized accessible action', async ({ page }) => {
  await registerAndSignIn(page, 'calculator-label');
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto('/record');
  await expect(page.locator('.calculatorToggleKey')).toBeVisible();
  for (const [locale, label, name] of [
    ['en', 'Calculator', 'Open calculator'],
    ['zh', '计算器', '打开计算器'],
    ['fr', 'Calculatrice', 'Ouvrir la calculatrice'],
    ['es', 'Calculadora', 'Abrir calculadora'],
    ['ja', '電卓', '電卓を開く'],
  ] as const) {
    await page.evaluate((language) => localStorage.setItem('i18nextLng', language), locale);
    await page.goto('/record');
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    const calculator = page.locator('.calculatorToggleKey');
    await expect(calculator).toHaveText(label);
    await expect(calculator).toHaveAccessibleName(name);
    expect(name.toLocaleLowerCase()).toContain(label.toLocaleLowerCase());
    const geometry = await calculator.evaluate((button) => {
      const text = button.querySelector('span')!;
      const range = document.createRange();
      range.selectNodeContents(text);
      const box = button.getBoundingClientRect();
      const glyphs = Array.from(range.getClientRects());
      return {
        allGlyphsInside: glyphs.every(
          (rect) =>
            rect.left >= box.left - 1 &&
            rect.right <= box.right + 1 &&
            rect.top >= box.top - 1 &&
            rect.bottom <= box.bottom + 1,
        ),
        noPageOverflow: document.documentElement.scrollWidth <= innerWidth + 1,
      };
    });
    expect(geometry).toEqual({ allGlyphsInside: true, noPageOverflow: true });
    await page.keyboard.press('Tab');
    await calculator.focus();
    await expect(page.getByRole('tooltip')).toHaveText(name);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('tooltip')).toHaveCount(0);
  }
});
