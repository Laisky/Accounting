import { expect, test, type Locator } from '@playwright/test';
import { chooseDropdown, registerAndSignIn } from './helpers';

async function expectBrand(brand: Locator, label: string) {
  await expect(brand).toBeVisible();
  await expect(brand).toHaveText(label);
  const geometry = await brand.evaluate((element) => {
    const icon = element.querySelector('svg')!.getBoundingClientRect();
    const title = Array.from(element.querySelectorAll('span')).find(
      (span) => span.childElementCount === 0 && span.textContent?.trim(),
    );
    if (!title) throw new Error('Brand text missing');
    const textRange = document.createRange();
    textRange.selectNodeContents(title);
    const text = textRange.getBoundingClientRect();
    return {
      iconWidth: icon.width,
      iconHeight: icon.height,
      gap: text.left - icon.right,
      centerDelta: Math.abs((text.top + text.bottom - icon.top - icon.bottom) / 2),
      overflow: document.documentElement.scrollWidth - innerWidth,
    };
  });
  expect(geometry.iconWidth).toBeGreaterThanOrEqual(23);
  expect(geometry.iconHeight).toBeGreaterThanOrEqual(23);
  expect(geometry.gap).toBeGreaterThanOrEqual(8);
  expect(geometry.centerDelta).toBeLessThanOrEqual(4);
  expect(geometry.overflow).toBeLessThanOrEqual(1);
}

test('public branding keeps a real icon track at narrow widths and persists locale on auth routes', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  for (const [locale, name] of [
    ['en', 'Accounting'],
    ['zh', '记账'],
    ['fr', 'Accounting'],
    ['es', 'Accounting'],
    ['ja', 'Accounting'],
  ] as const) {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.locator('.landingLanguage .iconChoiceTrigger').click();
    await page
      .locator('.landingLanguage [role=menuitemradio]')
      .filter({ has: page.locator('span[lang=' + locale + ']') })
      .click();
    await expect(page.locator('html')).toHaveAttribute('lang', locale);
    await expect(page).toHaveTitle(name);
    for (const width of [320, 390, 720, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expectBrand(page.locator('.landingBrand'), name);
    }
  }

  await page.locator('.landingLanguage .iconChoiceTrigger').click();
  await page
    .locator('.landingLanguage [role=menuitemradio]')
    .filter({ has: page.locator('span[lang=zh]') })
    .click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh');
  await page.setViewportSize({ width: 320, height: 844 });
  for (const path of ['/login', '/register']) {
    await page.goto(path);
    await expectBrand(page.locator('.authBrand'), '记账');
    await expect(page).toHaveTitle('记账');
  }
  // A real reload must preserve the chosen language instead of reverting to the bundled English.
  await page.reload();
  await expectBrand(page.locator('.authBrand'), '记账');
});

test('workspace brand and bookkeeping controls follow the selected Chinese language', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await registerAndSignIn(page, 'brand-zh');
  await page.goto('/accounts');
  await expectBrand(page.locator('.navBrand'), 'Accounting');
  await page
    .getByRole('region', { name: 'Accounts', exact: true })
    .getByRole('button', { name: 'Set up default accounts', exact: true })
    .click();
  await expect(page.getByText('Default accounts ready.')).toBeVisible();
  await page.goto('/me/profile');
  await chooseDropdown(page.getByRole('combobox', { name: 'Select language' }), 'zh');
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh');
  await page.goto('/accounts');
  await expectBrand(page.locator('.navBrand'), '记账');
  await expect(
    page.getByRole('region', { name: '账户', exact: true }).getByRole('button', { name: '创建默认账户', exact: true }),
  ).toBeVisible();
  const scope = page.getByRole('navigation', { name: '账户范围' });
  await expect(scope.getByRole('link', { name: '我的账户' })).toBeVisible();
  await expect(scope.getByRole('link', { name: '当前账本' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '我的账户', exact: true })).toBeVisible();
  await page.goto('/record');
  await expect(page.getByRole('tab', { name: '支出' })).toBeVisible();
  await expect(page.getByRole('tab', { name: '转账' })).toBeVisible();
  await expect(page.getByRole('tab', { name: '借贷' })).toBeVisible();
  await page.goto('/reports/category');
  await expect(page.getByText('查看收支、结余及分类统计。')).toBeVisible();
  await expect(page).toHaveTitle('记账');
});

test('Chinese import uses plain labels and preserves the explicit confirmation boundary', async ({ page }) => {
  await registerAndSignIn(page, 'import-zh');
  await page.goto('/accounts');
  await page
    .getByRole('region', { name: 'Accounts', exact: true })
    .getByRole('button', { name: 'Set up default accounts', exact: true })
    .click();
  await expect(page.getByText('Default accounts ready.')).toBeVisible();
  await page.goto('/me/profile');
  await chooseDropdown(page.getByRole('combobox', { name: 'Select language' }), 'zh');
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh');
  await page.goto('/imports');
  const book = (await (await page.request.get('/api/v1/books')).json()).items[0];
  const entryCount = async () => {
    const result = await (await page.request.get('/api/v1/books/' + book.id + '/entries?page=1&page_size=100')).json();
    return (result.items ?? result.entries).length;
  };
  const before = await entryCount();
  await page.getByLabel('上传挖财导出文件').setInputFiles({
    name: 'synthetic-zh.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'date,type,amount,currency,account,category,book,member,merchant,note,tags\n2026-12-21,expense,12.30,USD,Cash,Dining,Household,Self,Market,Synthetic localized import,food\n',
    ),
  });
  await page.getByRole('button', { name: '上传', exact: true }).click();
  await expect(page.getByText('文件已上传。')).toBeVisible();
  expect(await entryCount()).toBe(before);
  const confirm = page.getByRole('button', { name: '导入', exact: true });
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.getByText('已导入 1 笔账单，已导入过 0 笔。')).toBeVisible();
  expect(await entryCount()).toBe(before + 1);
  await expect(page.getByText('文件已上传。')).toHaveCount(0);
});

for (const locale of ['en', 'zh'] as const) {
  test(
    'uploaded file exposes required import review at top and jumps to the unresolved field (' + locale + ')',
    async ({ page }) => {
      await registerAndSignIn(page, 'checklist-' + locale);
      await page.goto('/accounts');
      await page
        .getByRole('region', { name: 'Accounts', exact: true })
        .getByRole('button', { name: 'Set up default accounts', exact: true })
        .click();
      await expect(page.getByText('Default accounts ready.')).toBeVisible();
      if (locale === 'zh') {
        await page.goto('/me/profile');
        await chooseDropdown(page.getByRole('combobox', { name: 'Select language' }), 'zh');
        await expect(page.locator('html')).toHaveAttribute('lang', 'zh');
      }
      await page.goto('/imports');
      const book = (await (await page.request.get('/api/v1/books')).json()).items[0];
      const before = await (await page.request.get('/api/v1/books/' + book.id + '/entries')).json();
      // A known signed one-sided transfer is now safely auto-unassigned on the absent side.
      // Deliberately duplicate the named account so the recorded side genuinely needs a choice.
      const group = await (
        await page.request.post('/api/v1/accounts/groups', { data: { name: 'Duplicate group' } })
      ).json();
      const duplicate = await page.request.post('/api/v1/accounts', {
        data: {
          name: 'Cash',
          type: 'cash',
          currency: 'USD',
          groupId: group.id,
          sharedBookIds: [book.id],
          openingBalanceCents: 0,
        },
      });
      expect(duplicate.status()).toBe(201);
      await page.locator('input[type=file]').setInputFiles({
        name: 'synthetic-missing.csv',
        mimeType: 'text/csv',
        buffer: Buffer.from(
          'date,type,amount,currency,account,category,book,member,merchant,note,tags\n2026-12-21,transfer,12.30,USD,Cash:-12.30,,Household,Synthetic member,Market,Checklist test,food\n',
        ),
      });
      await page.getByRole('button', { name: locale === 'zh' ? '上传' : 'Upload', exact: true }).click();
      const checklist = page.getByRole('region', { name: locale === 'zh' ? '导入概览' : 'Import summary' });
      await expect(checklist).toBeInViewport();
      const account = checklist.getByRole('button', {
        name: locale === 'zh' ? '1 项账户待核对' : 'Account choices to review: 1',
      });
      await expect(
        checklist.getByRole('heading', { name: locale === 'zh' ? /导入前必须处理/ : /Action required before import/ }),
      ).toBeVisible();
      await expect(
        checklist.getByText(locale === 'zh' ? /保留未分配的账户侧/ : /Account sides kept unassigned/),
      ).toBeVisible();
      await expect(checklist.getByRole('button')).toHaveCount(2);
      const subjectLabel = locale === 'zh' ? 'Synthetic member 对应的记账对象' : 'Subject for Synthetic member';
      await page
        .locator('summary')
        .filter({ hasText: locale === 'zh' ? /^记账对象$/ : /^Bookkeeping subjects$/ })
        .click();
      await expect(page.getByRole('combobox', { name: subjectLabel })).toHaveAttribute('data-value', '');
      await expect(account).toBeVisible();
      const commit = checklist.getByRole('button', { name: locale === 'zh' ? '导入' : 'Import', exact: true });
      await expect(commit).toBeDisabled();
      await page.locator('#import-checklist').scrollIntoViewIfNeeded();
      await account.click();
      await expect(page.locator('#import-accounts [role=combobox][data-import-required=true]')).toBeFocused();
      await expect(commit).toBeDisabled();
      const after = await (await page.request.get('/api/v1/books/' + book.id + '/entries')).json();
      expect((after.items ?? after.entries).length).toBe((before.items ?? before.entries).length);
    },
  );
}
