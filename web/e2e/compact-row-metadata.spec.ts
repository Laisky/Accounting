import { expect, test, type Locator, type Page } from '@playwright/test';
import { registerAndSignIn, defaultSubjectId } from './helpers';

// The clickable extent is the rendered text, not the remaining grid cell.
async function assertTextHitbox(page: Page, link: Locator) {
  await link.scrollIntoViewIfNeeded();
  const geometry = await link.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const text = range.getBoundingClientRect();
    const anchor = element.getBoundingClientRect();
    const y = text.top + text.height / 2;
    let parent = element.parentElement;
    for (let depth = 0; parent && depth < 3; depth++, parent = parent.parentElement) {
      const bounds = parent.getBoundingClientRect();
      for (const x of [text.left - 8, text.right + 8, bounds.left + 4, bounds.right - 4]) {
        if (x < bounds.left || x > bounds.right || x < 0 || x >= window.innerWidth || y < 0 || y >= window.innerHeight)
          continue;
        if (x >= text.left - 2 && x <= text.right + 2) continue;
        const target = document.elementFromPoint(x, y);
        if (target && !target.closest('a,button,input,select,textarea'))
          return { anchorWidth: anchor.width, textWidth: text.width, x, y };
      }
    }
    return { anchorWidth: anchor.width, textWidth: text.width, x: null, y: null };
  });
  expect(geometry.anchorWidth).toBeLessThanOrEqual(geometry.textWidth + 2);
  expect(geometry.x).not.toBeNull();
  const before = page.url();
  await page.mouse.click(geometry.x!, geometry.y!);
  await expect(page).toHaveURL(before);
}

test('transaction metadata stays inline and linked on Home, search and native account history', async ({
  page,
}, testInfo) => {
  await registerAndSignIn(page, 'compact-meta');
  // Entity navigation is independent of external FX availability. Value the CAD fixture natively.
  expect((await page.request.patch('/api/v1/users/me', { data: { baseCurrency: 'CAD' } })).status()).toBe(200);
  const book = await (
    await page.request.post('/api/v1/books', { data: { name: 'Fixture ledger', reportingCurrency: 'CAD' } })
  ).json();
  const group = await (
    await page.request.post('/api/v1/accounts/groups', { data: { name: 'Fixture wallets' } })
  ).json();
  const account = await (
    await page.request.post('/api/v1/accounts', {
      data: {
        name: 'Cash CAD',
        groupId: group.id,
        type: 'cash',
        currency: 'CAD',
        openingBalanceCents: 0,
        sharedBookIds: [book.id],
      },
    })
  ).json();
  const categories = (await (await page.request.get('/api/v1/books/' + book.id + '/categories')).json()).items;
  const category = categories.find(
    (item: { parentId?: string; direction: string }) => item.parentId && item.direction === 'expense',
  );
  const subject = await defaultSubjectId(page, book.id);
  const result = await page.request.post('/api/v1/books/' + book.id + '/entries', {
    data: {
      type: 'expense',
      accountId: account.id,
      categoryId: category.id,
      subjectId: subject,
      amountCents: 12345,
      transactionCurrency: 'CAD',
      accountCurrency: 'CAD',
      occurredAt: new Date().toISOString(),
      note: 'Synthetic education',
      merchant: 'Cafe',
      tags: ['fixture'],
    },
  });
  expect(result.status()).toBe(201);
  const entry = await result.json();
  const accountPath = '/accounts/' + account.id + '/transactions?book=' + book.id + '&currency=CAD';
  for (const [route, selector, name] of [
    ['/home?book=' + book.id, '.dayGroup li', 'home'],
    ['/search?book=' + book.id + '&query=Synthetic%20education', '.transactionSearchResults li', 'search'],
    [accountPath, '.accountTransactionList li', 'account'],
  ] as const) {
    await page.goto(route);
    const row = page.locator(selector).filter({ has: page.getByRole('button', { name: /Synthetic education/ }) });
    await expect(row).toBeVisible();
    const metadata = row.locator('.entryEntityLinks');
    await expect(metadata.getByRole('link', { name: 'Cash CAD' })).toHaveAttribute('href', accountPath);
    await expect(metadata.getByRole('link', { name: category.name, exact: true })).toHaveAttribute(
      'href',
      '/search?book=' + book.id + '&category_id=' + category.id,
    );
    await expect(metadata.locator('a[href^="/subjects/"]')).toHaveAttribute(
      'href',
      '/subjects/' + encodeURIComponent(subject) + '?book=' + book.id,
    );
    await expect(metadata.getByRole('link', { name: 'Cafe', exact: true })).toHaveAttribute(
      'href',
      '/search?book=' + book.id + '&merchant=Cafe',
    );
    await expect(metadata.getByRole('link', { name: 'fixture', exact: true })).toHaveAttribute(
      'href',
      '/search?book=' + book.id + '&tag=fixture',
    );
    await expect(row.locator('button a')).toHaveCount(0);
    const metrics = await row.evaluate((el) => {
      const meta = el.querySelector<HTMLElement>('.entryEntityLinks')!;
      const rects = [...meta.querySelectorAll('a')].map((link) => link.getBoundingClientRect());
      return {
        display: getComputedStyle(meta).display,
        height: el.getBoundingClientRect().height,
        rows: new Set(rects.map((r) => Math.round(r.top))).size,
        firstTop: rects[0]!.top,
        secondTop: rects[1]!.top,
        horizontal: el.scrollWidth <= el.clientWidth + 1,
      };
    });
    console.log(JSON.stringify({ name, viewport: page.viewportSize(), ...metrics }));
    expect(metrics.display).toBe('flex');
    expect(metrics.firstTop).toBeCloseTo(metrics.secondTop, 0);
    expect(metrics.rows).toBeLessThanOrEqual(page.viewportSize()!.width > 800 ? 1 : 2);
    expect(metrics.height).toBeLessThanOrEqual(page.viewportSize()!.width > 800 ? 95 : 120);
    expect(metrics.horizontal).toBeTruthy();
    await row.screenshot({ path: testInfo.outputPath(name + '.png') });
    await assertTextHitbox(page, metadata.getByRole('link', { name: 'Cafe', exact: true }));
    await metadata.getByRole('link', { name: 'Cafe', exact: true }).click();
    await expect.poll(() => new URL(page.url()).searchParams.get('merchant')).toBe('Cafe');
    await page.goBack();
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: /Synthetic education/ }).click();
    await expect(page).toHaveURL(new RegExp('/entries/' + entry.id));
  }
  await page.goto('/entries/' + entry.id + '?book=' + book.id);
  for (const link of await page.locator('.entryDetailPanel a.entityLink').all()) {
    await assertTextHitbox(page, link);
  }
  await page.getByRole('link', { name: 'Cash CAD', exact: true }).click();
  await expect(page).toHaveURL(new RegExp('/accounts/' + account.id + '/transactions'));
  await page.goto('/reports/merchant?book=' + book.id);
  const reportLink = page.locator('.rankedList').getByRole('link', { name: 'Cafe', exact: true });
  await expect(reportLink).toBeVisible();
  await assertTextHitbox(page, reportLink);
  await reportLink.click();
  await expect.poll(() => new URL(page.url()).searchParams.get('merchant')).toBe('Cafe');
  await page.goto('/accounts?section=subjects&book=' + book.id);
  const subjectLink = page.locator('.subjectHeading a.entityLink').first();
  await expect(subjectLink).toBeVisible();
  await assertTextHitbox(page, subjectLink);
  await subjectLink.click();
  await expect(page).toHaveURL(new RegExp('/subjects/' + encodeURIComponent(subject)));
});
