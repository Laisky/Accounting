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
      const brandLabel = brand.querySelector('.accountingBrandLabel')!;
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
  await page.locator('button.mobilePrimaryButton', { hasText: 'Set up default accounts' }).click();
  await expect(page.getByText('Default accounts ready.')).toBeVisible();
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

test('empty account and member rows use the full card width and stay compact across locales', async ({ page }) => {
  await registerAndSignIn(page, 'layout-empty-accounts');
  await page.goto('/accounts');
  const groups = page.locator('.accountSectionToggle');
  async function expandGroups() {
    await expect(groups).toHaveCount(6);
    for (const group of await groups.all()) {
      if ((await group.getAttribute('aria-expanded')) === 'false') await group.click();
      await expect(group).toHaveAttribute('aria-expanded', 'true');
    }
  }
  async function checkRows() {
    await expandGroups();
    const emptyRows = page.locator('.accountEmptyRow');
    await expect.poll(() => emptyRows.count()).toBeGreaterThanOrEqual(5);
    for (const width of [320, 390, 840, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const metrics = await emptyRows.evaluateAll((rows) =>
        rows.map((row) => {
          const box = row.getBoundingClientRect();
          const parent = row.parentElement!.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(row);
          const style = getComputedStyle(row);
          return {
            height: box.height,
            textLines: range.getClientRects().length,
            display: style.display,
            width: box.width,
            parentWidth: parent.width,
            overflow: row.scrollWidth - row.clientWidth,
          };
        }),
      );
      for (const metric of metrics) {
        expect(metric.display).toBe('block');
        expect(metric.height).toBeLessThanOrEqual(52);
        expect(metric.textLines).toBe(1);
        expect(metric.width).toBeGreaterThan(metric.parentWidth - 48);
        expect(metric.overflow).toBeLessThanOrEqual(1);
      }
    }
  }
  await checkRows();
  await page.goto('/me/profile');
  await page.getByRole('combobox', { name: 'Select language' }).selectOption('zh');
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh');
  await page.goto('/accounts');
  await checkRows();
  await page
    .getByRole('region', { name: '账户', exact: true })
    .getByRole('button', { name: '创建默认账户', exact: true })
    .click();
  await expect(page.getByText('默认账户已就绪。')).toBeVisible();
  await checkRows();
  // A populated account retains the distinct icon, text and amount layout.
  const row = page.locator('.accountRowButton').first();
  await expect(row).toBeVisible();
  const fit = await row.evaluate((button) => {
    const children = Array.from(button.children).map((child) => child.getBoundingClientRect());
    return children.length === 3 && children[0]!.right <= children[1]!.left && children[1]!.right <= children[2]!.left;
  });
  expect(fit).toBe(true);
});

test('record attribution and currency are visible without horizontal scrolling on narrow phones', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await registerAndSignIn(page, 'layout-record-subject');
  await page.goto('/accounts');
  await page.getByRole('button', { name: 'Set up default accounts' }).click();
  const management = page.getByRole('article', { name: 'Bookkeeping subjects' });
  await expect(management).toBeVisible();
  const form = management.getByRole('form', { name: 'Add subject' });
  await form.getByLabel('Subject name').fill('Household expenses');
  await form.getByRole('button', { name: 'Add subject' }).click();
  await expect(management.getByRole('region', { name: 'Household expenses' })).toBeVisible();
  await page.goto('/record');
  const fields = page.locator('.recordFieldChips');
  const subject = fields.getByRole('combobox', { name: 'Subject', exact: true });
  await expect(subject.locator('option').filter({ hasText: 'Household expenses' })).toBeAttached();
  await expect(subject).toHaveValue('');
  for (const width of [320, 390, 840, 1440]) {
    await page.setViewportSize({ width, height: width > 390 ? 900 : 844 });
    const geometry = await fields.evaluate((el) => {
      const parent = el.getBoundingClientRect();
      return {
        overflow: el.scrollWidth - el.clientWidth,
        allVisible: Array.from(el.querySelectorAll('input,select')).every((control) => {
          const rect = control.getBoundingClientRect();
          return (
            rect.left >= parent.left &&
            rect.right <= parent.right + 1 &&
            rect.top >= parent.top &&
            rect.bottom <= parent.bottom + 1
          );
        }),
      };
    });
    expect(geometry.overflow).toBeLessThanOrEqual(1);
    expect(geometry.allVisible).toBe(true);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await subject.selectOption({ label: 'Household expenses' });
  await expect(subject).toHaveValue(/.+/);
  await page.getByRole('button', { name: '1', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
});
