import { chooseDropdown, registerAndSignIn, openLedgerManagement } from './helpers';
import { expect, test } from '@playwright/test';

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
          '.accountControls input, .accountControls [role=combobox], .accountCreateForm input, .accountCreateForm [role=combobox]',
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

test('record calculator remains accessible and category administration is bounded', async ({ page, isMobile }) => {
  test.setTimeout(120000);
  await page.setViewportSize({ width: isMobile ? 390 : 1440, height: 900 });
  await registerAndSignIn(page, 'layout-composer');
  const response = await page.request.post('/api/v1/books', {
    data: { name: 'Synthetic categories', reportingCurrency: 'USD' },
  });
  expect(response.status()).toBe(201);
  const book = (await response.json()).id;
  for (let group = 0; group < 5; group++) {
    const parent = await page.request.post('/api/v1/books/' + book + '/categories', {
      data: { name: 'Synthetic group ' + group, direction: 'expense', sortOrder: group },
    });
    expect(parent.status()).toBe(201);
    const parentId = (await parent.json()).id;
    for (let index = 0; index < 8; index++) {
      const child = await page.request.post('/api/v1/books/' + book + '/categories', {
        data: { name: 'Synthetic leaf ' + group + '-' + index, direction: 'expense', sortOrder: index, parentId },
      });
      expect(child.status()).toBe(201);
    }
  }
  await page.goto('/accounts');
  await page.locator('button.mobilePrimaryButton', { hasText: 'Set up default accounts' }).click();
  await expect(page.getByText('Default accounts ready.')).toBeVisible();
  await page.goto('/record');
  const manage = page.getByRole('button', { name: 'Manage categories', exact: true });
  await expect(manage).toBeVisible();
  await expect(page.locator('.categoryManager')).toHaveCount(0);
  await expect(page.locator('.calculatorPad')).toBeInViewport();
  const picker = page.getByRole('group', { name: 'Category shortcuts' });
  await expect(picker).toBeVisible();
  await picker.getByLabel('Search categories').fill('Synthetic leaf 4-7');
  await picker.getByRole('button', { name: /Synthetic leaf 4-7/ }).click();
  await expect(page.getByRole('region', { name: 'Selected category' })).toContainText('Synthetic leaf 4-7');
  await expect(page.getByRole('dialog', { name: 'Select category' })).toHaveCount(0);
  const before = await page.locator('.recordEntryPanel').boundingBox();
  await manage.click();
  const dialog = page.getByRole('dialog', { name: 'Manage categories' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel(/^Name for Synthetic (group|leaf)/)).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: /^Expand Synthetic group/ })).toHaveCount(5);
  await expect(dialog.getByRole('button', { name: /^Edit Synthetic leaf/ })).toHaveCount(0);
  const bounds = await dialog.boundingBox();
  expect(bounds!.height).toBeLessThanOrEqual(780);
  expect(bounds!.width).toBeLessThanOrEqual(isMobile ? 390 : 640);
  expect(await page.locator('.recordEntryPanel').boundingBox()).toEqual(before);
  const managerURL = page.url();
  expect(new URL(managerURL).searchParams.get('categoryBook')).toBe(book);
  expect(new URL(managerURL).searchParams.get('categories')).toBe('manage');
  await dialog.getByRole('button', { name: 'Expand Synthetic group 4', exact: true }).click();
  await expect(dialog.getByRole('button', { name: /^Edit Synthetic leaf 4-/ })).toHaveCount(8);
  await dialog.getByRole('button', { name: 'Edit Synthetic leaf 4-7' }).click();
  const editor = page.getByRole('dialog', { name: 'Edit category' });
  await expect(editor.getByLabel('Name for Synthetic leaf 4-7')).toBeVisible();
  const editURL = page.url();
  expect(new URL(editURL).searchParams.get('categories')).toBe('edit');
  expect(new URL(editURL).searchParams.get('categoryId')).toBeTruthy();
  await page.goBack();
  await expect(dialog).toBeVisible();
  await page.goForward();
  await expect(editor).toBeVisible();
  await page.reload();
  await expect(editor.getByLabel('Name for Synthetic leaf 4-7')).toBeVisible();
  await editor.getByRole('button', { name: 'Back to categories' }).click();
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(managerURL);
  await dialog.getByLabel('Search categories').fill('Synthetic leaf 3-6');
  await expect(dialog.getByRole('button', { name: 'Edit Synthetic group 3' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Edit Synthetic leaf 3-6' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Edit Synthetic leaf 3-7' })).toHaveCount(0);
  await dialog.getByLabel('Search categories').fill('');
  await dialog.getByRole('button', { name: 'Create category' }).click();
  const create = page.getByRole('dialog', { name: 'Create category' });
  await expect(create).toBeVisible();
  await expect(page).toHaveURL(/categories=create/);
  await create.getByLabel('Category name', { exact: true }).fill('Temporary category');
  await create.getByRole('button', { name: 'Create category' }).click();
  await expect(dialog.getByRole('button', { name: 'Edit Temporary category' })).toBeVisible();
  await dialog.getByLabel('Search categories').fill('Temporary category');
  await dialog.getByRole('button', { name: 'Edit Temporary category' }).click();
  await editor.getByLabel('Name for Temporary category').fill('Temporary renamed');
  await editor.getByRole('button', { name: 'Save category' }).click();
  await expect(editor.getByLabel('Name for Temporary renamed')).toBeVisible();
  const parents = editor.getByLabel('Parent category');
  await chooseDropdown(parents, { label: 'Synthetic group 0' });
  await editor.getByRole('button', { name: 'Save category' }).click();
  await expect(editor.getByRole('button', { name: 'Save category' })).toBeDisabled();
  await editor.getByRole('button', { name: 'Archive', exact: true }).click();
  await editor.getByRole('button', { name: 'Save category' }).click();
  await expect(editor.getByRole('button', { name: 'Restore', exact: true })).toBeVisible();
  const editorBounds = await editor.boundingBox();
  expect(editorBounds!.width).toBeLessThanOrEqual(isMobile ? 390 : 640);
  expect(await editor.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
  await editor.getByRole('button', { name: 'Back to categories' }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('Search categories').fill('Temporary renamed');
  await expect(dialog.getByRole('button', { name: 'Edit Synthetic group 0' })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Edit Temporary renamed' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  // A full reload clears the original focus reference; the record view must remain available.
  await expect(manage).toBeVisible();
  await expect(page.locator('.calculatorPad')).toBeInViewport();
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
  await chooseDropdown(page.getByRole('combobox', { name: 'Select language' }), 'zh');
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
  await openLedgerManagement(page);
  await page.getByRole('link', { name: 'Subjects' }).click();
  const management = page.getByRole('article', { name: 'Bookkeeping subjects' });
  await expect(management).toBeVisible();
  const form = management.getByRole('form', { name: 'Add subject' });
  await form.getByLabel('Subject name').fill('Household expenses');
  await form.getByRole('button', { name: 'Add subject' }).click();
  await expect(management.getByRole('region', { name: 'Household expenses' })).toBeVisible();
  await page.goto('/record');
  const fields = page.locator('.recordFields');
  const subject = fields.getByRole('button', { name: 'Subject', exact: true });
  await expect(subject).toContainText('Choose a subject');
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
  await subject.click();
  await page
    .getByRole('dialog', { name: 'Subject', exact: true })
    .getByRole('button', { name: 'Household expenses', exact: true })
    .click();
  await expect(subject).toContainText('Household expenses');
  await page.getByRole('button', { name: '1', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeEnabled();
});
