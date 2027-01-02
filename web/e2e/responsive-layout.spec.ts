import { expect, test, type Page } from '@playwright/test';
import { registerAndSignIn, defaultSubjectId } from './helpers';

async function createFixture(page: Page) {
  await registerAndSignIn(page, 'responsive-fixture-long-audit-identity-for-narrow-screens');
  const books = await page.request.get('/api/v1/books');
  expect(books.ok()).toBeTruthy();
  let book = (await books.json()).items?.[0]?.id;
  if (!book) {
    const response = await page.request.post('/api/v1/books', {
      data: { name: 'Family finances', reportingCurrency: 'USD' },
    });
    expect(response.status()).toBe(201);
    book = (await response.json()).id;
  }
  const subjectId = await defaultSubjectId(page, book);
  const group = await page.request.post('/api/v1/accounts/groups', {
    data: { name: 'Everyday accounts', sortOrder: 1 },
  });
  expect(group.status()).toBe(201);
  const groupId = (await group.json()).id;
  const accounts = [];
  for (const [name, type, amount] of [
    ['Household checking', 'cash', 246830],
    ['Emergency fund', 'savings', 1500000],
    ['Travel wallet', 'cash', 900000],
    ['Everyday credit card', 'credit', 0],
  ] as const) {
    const r = await page.request.post('/api/v1/accounts', {
      data: { name, type, currency: 'USD', openingBalanceCents: amount, groupId, sharedBookIds: [book] },
    });
    if (r.status() === 201) accounts.push((await r.json()).id);
  }
  expect(accounts.length).toBeGreaterThanOrEqual(2);
  const categories = [];
  for (const name of ['Groceries', 'Transport', 'Subscriptions', 'Dining', 'Family']) {
    const r = await page.request.post('/api/v1/books/' + book + '/categories', {
      data: { name, direction: 'expense', sortOrder: 0 },
    });
    expect(r.status()).toBe(201);
    categories.push((await r.json()).id);
  }
  let entryId = '';
  for (let i = 0; i < 14; i++) {
    const r = await page.request.post('/api/v1/books/' + book + '/entries', {
      data: {
        type: 'expense',
        subjectId,
        accountId: accounts[i % accounts.length],
        categoryId: categories[i % categories.length],
        amountCents: 1500 + fixtureAmount(i),
        transactionCurrency: 'USD',
        occurredAt: new Date(Date.now() - i * 6 * 3600000).toISOString(),
        note: ['Weekly grocery shop', 'Gas station', 'Music subscription', 'Family dinner', 'School supplies'][i % 5],
        merchant: 'Synthetic merchant',
        tags: ['family'],
      },
    });
    expect(r.status()).toBe(201);
    if (!entryId) entryId = (await r.json()).id;
  }
  return { book, accounts, entryId };
}
function fixtureAmount(i: number) {
  return (i * 713) % 35000;
}
test('ledger routes adapt to compact, tablet and expanded windows without clipping', async ({ page }, testInfo) => {
  test.setTimeout(180000);
  const { accounts, entryId } = await createFixture(page);
  const routes = [
    '/home',
    '/record',
    '/accounts',
    '/reports/category',
    '/me',
    '/me/profile',
    '/imports',
    '/search',
    '/entries/' + entryId,
    '/accounts/' + accounts[0] + '/transactions',
  ];
  for (const route of routes) {
    await page.goto(route);
    for (const width of [320, 390, 640, 768, 1024, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await page.locator('.tabPanel, .reportWorkspace, .meScreen').first().waitFor({ timeout: 10000 });
      const metrics = await page.evaluate(() => {
        const r = (selector: string) => {
          const q = document.querySelector(selector);
          if (!q) return null;
          const b = q.getBoundingClientRect();
          return {
            x: Math.round(b.x),
            y: Math.round(b.y),
            w: Math.round(b.width),
            h: Math.round(b.height),
            scrollWidth: q.scrollWidth,
            clientWidth: q.clientWidth,
          };
        };
        return {
          viewport: innerWidth,
          route: location.pathname,
          frame: r('.phoneFrame'),
          content: r('.mobileContent'),
          panel: r('.tabPanel'),
          header: r('.mobileHeader'),
          nav: r('.bottomNav'),
          budget: r('.budgetCard'),
          activity: r('.transactionList'),
        };
      });
      const context = route + ' @ ' + width;
      expect.soft(metrics.frame?.w, context + ': full-width workspace').toBe(width);
      for (const [name, box] of Object.entries({
        frame: metrics.frame,
        content: metrics.content,
        panel: metrics.panel,
      })) {
        if (box)
          expect.soft(box.scrollWidth - box.clientWidth, context + ': ' + name + ' overflow').toBeLessThanOrEqual(1);
      }
      expect(metrics.nav).not.toBeNull();
      if (width < 768) {
        expect.soft(metrics.nav!.w, context + ': bottom navigation').toBe(width);
        expect.soft(metrics.nav!.h, context + ': bottom navigation').toBeLessThanOrEqual(100);
      } else {
        expect.soft(metrics.nav!.h, context + ': vertical navigation').toBe(900);
        expect.soft(metrics.nav!.w, context + ': vertical navigation').toBeLessThan(width / 2);
      }
      if (route === '/home') {
        expect(metrics.budget).not.toBeNull();
        expect(metrics.activity).not.toBeNull();
        if (width >= 1024) {
          expect
            .soft(metrics.activity!.x + metrics.activity!.w, context + ': feed beside budget')
            .toBeLessThan(metrics.budget!.x);
          expect
            .soft(Math.abs(metrics.activity!.y - metrics.budget!.y), context + ': aligned panels')
            .toBeLessThanOrEqual(2);
        } else {
          expect
            .soft(metrics.budget!.y + metrics.budget!.h, context + ': budget before activity')
            .toBeLessThanOrEqual(metrics.activity!.y);
        }
      }
      if (process.env.ACCOUNTING_RESPONSIVE_CAPTURE === '1') console.log(JSON.stringify(metrics));
      if (process.env.ACCOUNTING_RESPONSIVE_CAPTURE === '1' && [390, 640, 1440, 1920].includes(width))
        await page.screenshot({
          path: testInfo.outputPath(
            width +
              '-' +
              route
                .replace(/[^a-z/-]/g, '')
                .replaceAll('/', '_')
                .slice(0, 45) +
              '.png',
          ),
        });
    }
  }
});
