import { expect, type Locator, type Page } from '@playwright/test';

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

// Record's small field choice lists are accessible sheets rather than native select elements.
export async function chooseRecordField(page: Page, label: string, value: string) {
  const trigger = page
    .getByRole('group', { name: 'Transaction details' })
    .getByRole('button', { name: label, exact: true });
  if (await trigger.count()) {
    await trigger.click();
    await page
      .getByRole('dialog', { name: label, exact: true })
      .getByRole('button', { name: value, exact: true })
      .click();
  } else {
    await expect(page.locator('.recordFields [aria-label="' + label + '"]')).toContainText(value);
  }
}

// Record chooses the ledger through the compact accessible choice dialog.
export async function chooseRecordBook(page: Page, bookId: string) {
  const response = await page.request.get('/api/v1/books?page=1&page_size=50');
  expect(response.ok()).toBeTruthy();
  const { items } = await response.json();
  const book = items.find((item: { id: string }) => item.id === bookId);
  expect(book?.name).toBeTruthy();
  const field = page.locator('.recordFields [aria-label="Switch book"]');
  await expect(field).toBeVisible();
  if (items.length > 1) {
    const trigger = page.getByRole('button', { name: 'Switch book', exact: true });
    await expect(trigger).toBeVisible();
    await trigger.click();
    await page
      .getByRole('dialog', { name: 'Switch book', exact: true })
      .getByRole('button', { name: book.name, exact: true })
      .click();
  } else {
    await expect(field).toContainText(book.name);
  }
}

export async function openLedgerManagement(page: Page, bookId?: string) {
  const items = (await (await page.request.get('/api/v1/books')).json()).items;
  const id = bookId ?? new URL(page.url()).searchParams.get('book') ?? items[0]?.id;
  expect(id).toBeTruthy();
  await page.getByRole('link', { name: 'Ledgers', exact: true }).click();
  await page.locator('a[href*="section=ledger&book=' + id + '"]').click();
  await expect(page.getByRole('form', { name: 'Book settings' })).toBeVisible();
}

// Exercise the anchored searchable dropdown through its visible combobox and listbox.
// The data-value identity distinguishes duplicate display labels without native select APIs.
export async function openDropdown(trigger: Locator): Promise<Locator> {
  // A label-based locator may also match the newly opened listbox; retain only
  // its actual combobox in every operation, including after the click.
  const control = trigger.and(trigger.page().getByRole('combobox'));
  await control.click();
  await expect(control).toHaveAttribute('aria-expanded', 'true');
  const id = await control.getAttribute('aria-controls');
  if (!id) throw new Error('Dropdown has no controlled listbox');
  const list = trigger.page().locator('[id=' + JSON.stringify(id) + ']');
  await expect(list).toBeVisible();
  return list;
}

export async function chooseDropdown(trigger: Locator, choice: string | { label: string }) {
  const list = await openDropdown(trigger);
  const option =
    typeof choice === 'string'
      ? list.locator('[role=option][data-value=' + JSON.stringify(choice) + ']')
      : list.getByRole('option', { name: choice.label, exact: true });
  await expect(option).toBeVisible();
  await option.click();
  await expect(list).toHaveCount(0);
}
