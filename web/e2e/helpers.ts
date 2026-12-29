import { expect, type Page } from '@playwright/test';

const PASSWORD = 'correct horse battery staple';

// registerAndSignIn creates a fresh account and establishes a session cookie through the API,
// so a test can deep-link straight into authenticated views without driving the login form.
export async function registerAndSignIn(page: Page, prefix = 'e2e'): Promise<string> {
  const email = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}@example.test`;
  const register = await page.request.post('/api/v1/auth/register', { data: { email, password: PASSWORD } });
  expect(register.status()).toBe(201);
  const login = await page.request.post('/api/v1/auth/login', { data: { email, password: PASSWORD } });
  expect(login.status()).toBe(200);
  return email;
}

// defaultSubjectId retrieves the active subject seeded for a new ledger.
export async function defaultSubjectId(page: Page, bookId: string): Promise<string> {
  const response = await page.request.get('/api/v1/books/' + bookId + '/subjects');
  expect(response.ok()).toBeTruthy();
  const subject = (await response.json()).items.find((item: { archived: boolean }) => !item.archived);
  expect(subject?.id).toBeTruthy();
  return subject.id;
}
