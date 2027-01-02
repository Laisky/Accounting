import { expect, test } from '@playwright/test';
import { registerAndSignIn } from './helpers';

test('import review groups unresolved source issues, keeps optional details closed, and fits narrow screens', async ({
  page,
}) => {
  test.setTimeout(90000);
  await registerAndSignIn(page, 'import-review-layout');
  await page.goto('/accounts');
  await page.getByRole('button', { name: 'Set up default accounts', exact: true }).click();
  await expect(page.getByText('Default accounts ready.')).toBeVisible();
  await page.goto('/imports');

  // Exercise the frontend's bounded layout under a deliberately large synthetic
  // plan, independent of which legacy source formats the importer can now resolve.
  const monetaryReviewRows = Array.from({ length: 57 }, (_, index) => index + 2);
  await page.route('**/account-plan', (route) =>
    route.fulfill({
      json: {
        requirements: [],
        accounts: [],
        unresolvedCount: 57,
        candidateCount: 57,
        alreadyImportedCount: 0,
        monetaryReviewRows,
        monetaryReviewReasons: Object.fromEntries(monetaryReviewRows.map((row) => [row, 'invalid_amount'])),
        monetaryIssues: monetaryReviewRows.map((row) => ({
          rowNumber: row,
          reason: 'invalid_amount',
          action: 'correct_source',
          occurredAt: '2026-07-01',
          sourceType: 'expense',
          sourceAmount: '12.30',
          sourceCurrency: 'USD',
          sourceAccount: 'Cash',
          note: 'Synthetic record ' + row,
        })),
        automaticRefundCount: 0,
        informationalZeroCount: 0,
        automaticTransferCount: 0,
      },
    }),
  );
  await page.getByLabel('Upload Wacai export file').setInputFiles({
    name: 'synthetic-review-layout.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'date,type,amount,currency,account,category,book,member,merchant,note,tags\n' +
        monetaryReviewRows
          .map(
            (row) =>
              '2026-07-01,expense,12.30,USD,Cash,Dining,Household,Self,Market,Synthetic record ' + row + ',food\n',
          )
          .join(''),
    ),
  });
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  const checklist = page.getByRole('region', { name: 'Import summary' });
  const summary = checklist.getByRole('button', { name: 'Amount or history issues: 57' });
  await expect(summary).toBeVisible();
  await expect(checklist.getByRole('button', { name: 'Import', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Upload', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Replace file', exact: true })).toBeVisible();
  await expect(page.locator('.mobileImportDropCompact')).toBeVisible();
  await expect(page.locator('.importNewBookDisclosure')).not.toHaveAttribute('open', '');
  const source = page.getByRole('region', { name: 'Transactions needing source correction' });
  await summary.click();
  await expect(source).toBeInViewport();
  await expect(source.getByRole('heading', { name: 'Transactions needing source correction' })).toBeInViewport();
  await expect(source.getByRole('button', { name: 'Choose corrected file' })).toBeInViewport();
  const group = source.locator('summary').filter({ hasText: 'Missing or invalid amount' });
  await expect(group).toBeVisible();
  await expect(group).toBeFocused();
  await expect(group.locator('..')).not.toHaveAttribute('open', '');
  await expect(source.locator('li:visible')).toHaveCount(0);
  await expect(
    page.locator('details').filter({ has: page.locator('summary').filter({ hasText: /^File preview and details$/ }) }),
  ).not.toHaveAttribute('open', '');
  await group.click();
  await expect(source.locator('li:visible')).toHaveCount(10);
  await expect(source.getByText('Synthetic record 2', { exact: true })).toBeVisible();
  await expect(source.getByRole('button', { name: 'Choose corrected file' })).toBeVisible();
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const geometry = await source.evaluate((element) => ({
      documentOverflow: document.documentElement.scrollWidth - innerWidth,
      sectionOverflow: element.scrollWidth - element.clientWidth,
      childOverflow: [...element.querySelectorAll<HTMLElement>('li, button, summary')].some((child) => {
        const bounds = child.getBoundingClientRect();
        const outer = element.getBoundingClientRect();
        return bounds.width > 0 && (bounds.right > outer.right + 1 || bounds.left < outer.left - 1);
      }),
    }));
    expect(geometry.documentOverflow).toBeLessThanOrEqual(1);
    expect(geometry.sectionOverflow).toBeLessThanOrEqual(1);
    expect(geometry.childOverflow).toBe(false);
    const counts = await checklist.locator('.importReviewCounts').evaluate((element) => {
      const labelLines = [...element.querySelectorAll('dt')].map((label) => {
        const range = document.createRange();
        range.selectNodeContents(label);
        return range.getClientRects().length;
      });
      const valueTops = [...element.querySelectorAll('dd')].map((value) => value.getBoundingClientRect().top);
      return { labelLines, valueAlignment: Math.max(...valueTops) - Math.min(...valueTops) };
    });
    expect(counts.labelLines).toEqual([1, 1, 1]);
    expect(counts.valueAlignment).toBeLessThanOrEqual(1);
    expect((await page.locator('.mobileImportDropCompact').boundingBox())?.height).toBeLessThan(100);
  }
  await source.getByRole('button', { name: 'Next page' }).click();
  await expect(source.locator('li:visible')).toHaveCount(10);
  await expect(source.getByText('Synthetic record 12', { exact: true })).toBeVisible();
  await expect(source.getByText('Synthetic record 2', { exact: true })).toHaveCount(0);

  const corrected = {
    name: 'synthetic-corrected.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      'date,type,amount,currency,account,category,book,member,merchant,note,tags\n' +
        '2026-07-03,expense,5.00,USD,Cash,Dining,Household,Self,Market,Synthetic corrected record,food\n',
    ),
  };
  const chooser = page.waitForEvent('filechooser');
  await source.getByRole('button', { name: 'Choose corrected file' }).click();
  await (await chooser).setFiles(corrected);
  await expect(checklist).toHaveCount(0);
  await expect(page.getByText(corrected.name)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Upload', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: 'Clear file', exact: true }).click();
  await expect(page.getByText('No file selected')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Upload', exact: true })).toBeDisabled();
  await page.unroute('**/account-plan');
  await page.getByLabel('Upload Wacai export file').setInputFiles(corrected);
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  const confirm = checklist.getByRole('button', { name: 'Import', exact: true });
  await expect(confirm).toBeEnabled();
  await confirm.click();
  await expect(page.getByText('Imported: 1 · Already imported: 0')).toBeVisible();
});
