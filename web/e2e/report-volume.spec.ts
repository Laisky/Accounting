import { expect, test } from '@playwright/test';
import { registerAndSignIn } from './helpers';

test('12,000 synthetic transactions are reported as bounded aggregates without raw entry fetches', async ({
  page,
  isMobile,
}) => {
  test.skip(
    isMobile,
    'The native interaction matrix independently covers mobile reporting; import the large synthetic fixture once.',
  );
  test.setTimeout(180_000);
  await registerAndSignIn(page, 'report-volume');
  await page.goto('/accounts');
  await page.getByRole('button', { name: 'Set up default accounts', exact: true }).click();
  await expect(page.getByText('Default accounts ready.')).toBeVisible();
  const book = (await (await page.request.get('/api/v1/books')).json()).items[0];
  const header = 'date,type,amount,currency,account,category,book,member,merchant,note,tags\n';
  const rows = Array.from(
    { length: 12000 },
    (_, i) =>
      '2026-07-01,expense,1.99,USD,Cash,Dining,Household,Shared,Shop ' +
      String(i % 120).padStart(3, '0') +
      ',Synthetic row ' +
      i +
      ',food\n',
  ).join('');
  await page.goto('/imports');
  await page.getByLabel('Upload Wacai export file').setInputFiles({
    name: 'report-volume.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(header + rows),
  });
  await page.getByRole('button', { name: 'Upload', exact: true }).click();
  await expect(page.getByText('File uploaded.')).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toBeEnabled({ timeout: 90_000 });
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(page.getByText('Imported: 12000 · Already imported: 0')).toBeVisible({ timeout: 90_000 });
  const rawRequests: string[] = [];
  page.on('request', (req) => {
    if (req.method() === 'GET' && new URL(req.url()).pathname.endsWith('/entries')) rawRequests.push(req.url());
  });
  const reportResponse = page.waitForResponse((response) => new URL(response.url()).pathname.endsWith('/report'));
  await page.goto('/reports/merchant?book=' + book.id + '&period=2026-07&flow=expense');
  const report = await reportResponse;
  expect(report.ok()).toBeTruthy();
  const data = await report.json();
  expect(data.historyCount).toBe(12000);
  const expense = data.sections.find((section: { flow: string }) => section.flow === 'expense');
  expect(expense.totalCents).toBe(2388000);
  expect(expense.groupCount).toBe(120);
  expect(expense.items).toHaveLength(100);
  expect(expense.top).toHaveLength(8);
  expect(rawRequests).toEqual([]);
  expect(JSON.stringify(data)).not.toContain('Synthetic row');
  expect(JSON.stringify(data)).not.toContain('creatorUserId');
  const panel = page.getByRole('tabpanel', { name: 'Merchant' });
  await expect(panel).toContainText('$23,880.00');
  await page.getByRole('button', { name: 'Show all' }).click();
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(panel).toContainText('Shop 119');
  await expect(panel).toContainText('$23,880.00');
  expect(rawRequests).toEqual([]);
});
