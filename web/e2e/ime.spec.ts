import { expect, test, type Locator, type Page } from '@playwright/test';
import { registerAndSignIn } from './helpers';

async function compose(page: Page, input: Locator, candidate: string) {
  await input.focus();
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.imeSetComposition', {
    text: candidate,
    selectionStart: candidate.length,
    selectionEnd: candidate.length,
  });
  return cdp;
}

test('transaction search commits CJK text to the URL only after composition', async ({ page }) => {
  await registerAndSignIn(page, 'ime-search');
  const created = await page.request.post('/api/v1/books', {
    data: { name: 'IME fixture', reportingCurrency: 'CAD' },
  });
  expect(created.status()).toBe(201);
  const book = (await created.json()).id;
  await page.goto('/search?book=' + book);
  const input = page.locator('.transactionSearchBox input');
  await expect(input).toBeVisible();
  const cdp = await compose(page, input, 'nihao');
  await expect(input).toHaveValue('nihao');
  expect(new URL(page.url()).searchParams.get('query')).toBeNull();
  await cdp.send('Input.insertText', { text: '你好' });
  await expect(input).toHaveValue('你好');
  expect(new URL(page.url()).searchParams.get('query')).toBeNull();
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get('query')).toBe('你好');
  await page.reload();
  await expect(input).toHaveValue('你好');
  await input.fill('ordinary typing');
  expect(new URL(page.url()).searchParams.get('query')).toBe('你好');
  await input.press('Enter');
  await expect.poll(() => new URL(page.url()).searchParams.get('query')).toBe('ordinary typing');
  await cdp.detach();
});

test('account name, full-width amount, Enter and Escape respect native IME composition', async ({ page }) => {
  await registerAndSignIn(page, 'ime-account');
  await page.goto('/accounts');
  const form = page.getByRole('form', { name: 'Create account' });
  const name = form.getByLabel('Account name');
  await expect(name).toBeVisible();
  const cdp = await compose(page, name, 'qianbao');
  await expect(name).toHaveValue('qianbao');
  let creates = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/accounts') creates++;
  });
  await page.keyboard.press('Enter');
  expect(creates).toBe(0);
  await cdp.send('Input.insertText', { text: '錢包' });
  await expect(name).toHaveValue('錢包');
  const amount = form.getByLabel('Opening balance', { exact: true });
  await amount.fill('');
  await amount.focus();
  await cdp.send('Input.imeSetComposition', { text: '１２．３４', selectionStart: 5, selectionEnd: 5 });
  await expect(amount).toHaveValue('１２．３４');
  await cdp.send('Input.insertText', { text: '１２．３４' });
  await expect(amount).toHaveValue('12.34');
  await form.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText('Account created.')).toBeVisible();
  expect(creates).toBe(1);
  const row = page.getByRole('listitem').filter({ hasText: '錢包' });
  await row.getByRole('button', { name: 'Edit 錢包' }).click();
  const dialog = page.getByRole('dialog', { name: 'Edit 錢包' });
  const edit = dialog.locator('input').first();
  await edit.fill('');
  await edit.focus();
  await cdp.send('Input.imeSetComposition', { text: 'saifu', selectionStart: 5, selectionEnd: 5 });
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await cdp.send('Input.insertText', { text: '財布' });
  await expect(edit).toHaveValue('財布');
  await dialog.getByRole('button', { name: 'Save account' }).click();
  await expect(page.getByText('Account updated.')).toBeVisible();
  const updated = page.getByRole('listitem').filter({ hasText: '財布' });
  await expect(updated).toHaveCount(1);
  await updated.getByRole('button', { name: 'Edit 財布' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await cdp.detach();
});

test('IME candidate-confirming Enter cannot submit auth; regular Enter still can', async ({ page }) => {
  await page.goto('/login');
  const email = page.getByLabel('Email', { exact: true });
  await email.fill('ime-fixture@example.test');
  await page.getByLabel('Password', { exact: true }).fill('incorrect password');
  let posts = 0;
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/v1/auth/login') posts++;
  });
  await email.focus();
  // WebKit-style candidate confirmation uses 229 even with isComposing=false.
  await email.evaluate((element) => {
    element.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    element.dispatchEvent(
      new KeyboardEvent('keydown', {
        bubbles: true,
        cancelable: true,
        key: 'Enter',
        keyCode: 229,
        isComposing: false,
      }),
    );
    element.closest('form')?.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }));
    element.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
  });
  expect(posts).toBe(0);
  await page.keyboard.press('Enter');
  await expect.poll(() => posts).toBe(1);
});
