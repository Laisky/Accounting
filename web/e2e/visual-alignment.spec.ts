import { expect, test } from '@playwright/test';
import { registerAndSignIn } from './helpers';

test('account header controls and adjacent form fields share the visual grid', async ({ page }) => {
  await registerAndSignIn(page, 'layout-grid');
  for (const width of [320, 390, 840, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/accounts');
    await expect(page.getByRole('region', { name: 'Accounts', exact: true })).toBeVisible();
    const metrics = await page.evaluate(() => {
      const header = document.querySelector('.accountHeader')!;
      const headerButtons = Array.from(header.querySelectorAll('button')).filter((button) => button.offsetParent);
      const content = document.querySelector('.mobileContent')!;
      const panel = document.querySelector('.accountPanel')!;
      const fields = Array.from(
        panel.querySelectorAll(
          '.accountControls input, .accountControls select, .accountCreateForm input, .accountCreateForm select',
        ),
      );
      const box = (el: Element) => el.getBoundingClientRect();
      const brand = document.querySelector('.navBrand')!;
      const brandVisible = brand.getBoundingClientRect().height > 0;
      const brandIcon = brand.querySelector('svg')!;
      const brandLabel = brand.querySelector('span')!;
      const brandLabelText = document.createRange();
      brandLabelText.selectNodeContents(brandLabel);
      const brandTextBox = brandLabelText.getBoundingClientRect();
      const brandGap = brandVisible ? brandTextBox.left - box(brandIcon).right : 0;
      return {
        width: document.documentElement.scrollWidth,
        contentOverflow: content.scrollWidth - content.clientWidth,
        panelOverflow: panel.scrollWidth - panel.clientWidth,
        brandGap,
        brandVisible,
        minimumHeaderTarget: Math.min(
          ...headerButtons.map((button) => Math.min(box(button).width, box(button).height)),
        ),
        minimumControlHeight: Math.min(...fields.map((field) => box(field).height)),
      };
    });
    expect.soft(metrics.width, 'document horizontal overflow at ' + width).toBeLessThanOrEqual(width);
    expect.soft(metrics.contentOverflow, 'workspace horizontal overflow at ' + width).toBeLessThanOrEqual(1);
    expect.soft(metrics.panelOverflow, 'panel horizontal overflow at ' + width).toBeLessThanOrEqual(1);
    expect.soft(metrics.minimumHeaderTarget, 'header target at ' + width).toBeGreaterThanOrEqual(44);
    if (metrics.brandVisible)
      expect.soft(metrics.brandGap, 'brand icon and text must not overlap').toBeGreaterThanOrEqual(8);
    expect.soft(metrics.minimumControlHeight, 'form control height at ' + width).toBeGreaterThanOrEqual(44);
  }
});

test('desktop record calculator remains in the viewport even with a long category list', async ({ page, isMobile }) => {
  test.skip(isMobile, 'Desktop category manager only renders in the wide workspace.');
  await page.setViewportSize({ width: 1440, height: 900 });
  await registerAndSignIn(page, 'layout-composer');
  await page.goto('/accounts');
  await page.locator('button.mobilePrimaryButton', { hasText: 'Prepare account' }).click();
  await expect(page.getByText('Account ready.')).toBeVisible();
  await page.goto('/record');
  await expect(page.locator('.recordAside')).toBeVisible();
  await expect(page.locator('.calculatorPad')).toBeInViewport();
  const rect = await page.evaluate(() => {
    const composer = document.querySelector('.recordComposer')!.getBoundingClientRect();
    const keypad = document.querySelector('.calculatorPad')!.getBoundingClientRect();
    const viewport = document.querySelector('.mobileContent')!.getBoundingClientRect();
    const aside = document.querySelector('.recordAside')!.getBoundingClientRect();
    return {
      composerHeight: composer.height,
      asideHeight: aside.height,
      keypadBottom: keypad.bottom,
      viewportBottom: viewport.bottom,
    };
  });
  expect(rect.asideHeight).toBeGreaterThan(rect.composerHeight);
  expect(rect.keypadBottom).toBeLessThanOrEqual(rect.viewportBottom + 1);
  await page.getByRole('button', { name: 'Open calculator' }).click();
  await expect(page.locator('.calculatorPad')).toBeInViewport();
});

test('narrow record type tabs are all visible and selectable without horizontal scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 844 });
  await registerAndSignIn(page, 'layout-record-types');
  await page.goto('/record');
  const typeTabs = page.locator('.recordTypeTabs');
  await expect(typeTabs.getByRole('tab')).toHaveCount(4);
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    const geometry = await typeTabs.evaluate((el) => {
      const parent = el.getBoundingClientRect();
      return {
        overflow: el.scrollWidth - el.clientWidth,
        allVisible: Array.from(el.querySelectorAll('button')).every((tab) => {
          const rect = tab.getBoundingClientRect();
          return rect.left >= parent.left && rect.right <= parent.right + 1 && rect.height >= 44;
        }),
      };
    });
    expect(geometry.overflow).toBeLessThanOrEqual(1);
    expect(geometry.allVisible).toBe(true);
  }
  for (const name of ['Income', 'Expense', 'Transfer', 'Borrow/Lend']) {
    const tab = typeTabs.getByRole('tab', { name, exact: true });
    await tab.click();
    await expect(tab).toHaveAttribute('aria-selected', 'true');
  }
});
