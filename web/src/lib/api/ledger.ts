import { apiRequest } from '@/lib/apiClient';
import type { components } from '@/lib/api/generated/schema';

type Schemas = components['schemas'];

export type LedgerSummary = Schemas['LedgerSummary'];
export type BookListItem = Schemas['BookListItem'];
export type BookMember = Schemas['BookMember'];
export type BookSubject = Schemas['BookSubject'];
export type BookSubjectCreateInput = Schemas['BookSubjectCreateRequest'];
export type BookSubjectUpdateInput = Schemas['BookSubjectUpdateRequest'];
export type BookMemberCreateInput = Schemas['BookMemberCreateRequest'];
export type BookMemberRole = Schemas['BookMemberRoleUpdateRequest']['role'];
export type AccountGroup = Schemas['AccountGroup'];
export type Account = Schemas['Account'];
export type AccountBalance = Schemas['AccountBalance'];

export async function fetchAccountBalances(signal?: AbortSignal): Promise<AccountBalance[]> {
  return apiRequest<AccountBalance[]>('/api/v1/accounts/balances', { signal });
}
export type Category = Schemas['Category'];
export type Entry = Schemas['Entry'];
export type TransferLegs = Schemas['TransferLegs'];
export type ExchangeRate = Schemas['ExchangeRate'];
type EntryList = Schemas['EntryList'];
export type EntryFeed = Schemas['EntryFeed'];
export type EntryUpdateInput = Schemas['EntryUpdateRequest'];
export type CategoryCreateInput = Schemas['CategoryCreateRequest'];
export type CategoryUpdateInput = Schemas['CategoryUpdateRequest'];
export type AccountGroupUpdateInput = Schemas['AccountGroupUpdateRequest'];

export const emptyLedgerSummary: LedgerSummary = {
  netExpenseCents: 0,
  informationalCount: 0,
  unknownValuationCount: 0,
  balanceCents: 0,
  currency: 'USD',
  entryCount: 0,
};

// fetchLedgerSummary receives an AbortSignal, loads the ledger summary API, and returns parsed summary data.
export async function fetchLedgerSummary(signal: AbortSignal): Promise<LedgerSummary> {
  return apiRequest<LedgerSummary>('/api/v1/ledger/summary', { signal });
}

// fetchBookMonthSummary loads the complete UTC calendar-month summary, independently of feed pagination.
export async function fetchBookMonthSummary(
  bookId: string,
  firstDay: string,
  lastDay: string,
  signal?: AbortSignal,
): Promise<LedgerSummary> {
  const params = new URLSearchParams({ start_date: firstDay, end_date: lastDay });
  return apiRequest<LedgerSummary>(`/api/v1/books/${encodeURIComponent(bookId)}/ledger/summary?${params}`, { signal });
}

// Small reference lists are intentionally complete and share a cancellable cache.
async function fetchReferencePages<T>(path: string, signal?: AbortSignal): Promise<T[]> {
  const items: T[] = [];
  for (let page = 1; ; page++) {
    const response = await apiRequest<{ items: T[]; total: number }>(path + '?page=' + page + '&page_size=50', {
      signal,
    });
    items.push(...response.items);
    if (items.length >= response.total) return items;
    if (!response.items.length) throw new Error('Incomplete reference list');
  }
}

export async function fetchBooks(signal?: AbortSignal): Promise<BookListItem[]> {
  return fetchReferencePages('/api/v1/books', signal);
}

// fetchExchangeRates receives no parameters and returns supported USD-relative exchange rates.
export async function fetchExchangeRates(): Promise<ExchangeRate[]> {
  return apiRequest<ExchangeRate[]>('/api/v1/exchange-rates');
}

// createBook receives book settings and returns the created role-aware book.
export async function createBook(name: string, reportingCurrency: string): Promise<BookListItem> {
  return apiRequest<BookListItem>('/api/v1/books', { method: 'POST', body: { name, reportingCurrency } });
}

// updateBook receives book settings and returns the updated role-aware book.
export async function updateBook(
  bookId: string,
  input: { name?: string; reportingCurrency?: string },
): Promise<BookListItem> {
  return apiRequest<BookListItem>(`/api/v1/books/${encodeURIComponent(bookId)}`, { method: 'PATCH', body: input });
}

// Members and archived subjects remain available to label historical transactions.
export async function fetchBookMembers(bookId: string, signal?: AbortSignal): Promise<BookMember[]> {
  return fetchReferencePages('/api/v1/books/' + encodeURIComponent(bookId) + '/members', signal);
}

export async function fetchBookSubjects(bookId: string, signal?: AbortSignal): Promise<BookSubject[]> {
  return fetchReferencePages('/api/v1/books/' + encodeURIComponent(bookId) + '/subjects', signal);
}

export async function createBookSubject(bookId: string, input: BookSubjectCreateInput): Promise<BookSubject> {
  return apiRequest<BookSubject>('/api/v1/books/' + encodeURIComponent(bookId) + '/subjects', {
    method: 'POST',
    body: input,
  });
}

export async function updateBookSubject(
  bookId: string,
  subjectId: string,
  input: BookSubjectUpdateInput,
): Promise<BookSubject> {
  return apiRequest<BookSubject>(
    '/api/v1/books/' + encodeURIComponent(bookId) + '/subjects/' + encodeURIComponent(subjectId),
    { method: 'PATCH', body: input },
  );
}

// addBookMember receives an existing user's UID and role and returns the membership.
export async function addBookMember(bookId: string, input: BookMemberCreateInput): Promise<BookMember> {
  return apiRequest<BookMember>(`/api/v1/books/${encodeURIComponent(bookId)}/members`, {
    method: 'POST',
    body: input,
  });
}

// updateBookMemberRole changes the target member's role through the authorized API.
export async function updateBookMemberRole(bookId: string, userId: string, role: BookMemberRole): Promise<BookMember> {
  return apiRequest<BookMember>(`/api/v1/books/${encodeURIComponent(bookId)}/members/${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    body: { role },
  });
}

// removeBookMember revokes a target member's access through the authorized API.
export async function removeBookMember(bookId: string, userId: string): Promise<void> {
  return apiRequest<void>(`/api/v1/books/${encodeURIComponent(bookId)}/members/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
  });
}

// Complete actor-owned account group metadata drives local account pickers.
export async function fetchAccountGroups(signal?: AbortSignal): Promise<AccountGroup[]> {
  return fetchReferencePages('/api/v1/accounts/groups', signal);
}

// createAccountGroup receives a name and returns the created account group.
export async function createAccountGroup(name: string): Promise<AccountGroup> {
  return apiRequest<AccountGroup>('/api/v1/accounts/groups', { method: 'POST', body: { name, sortOrder: 0 } });
}

// updateAccountGroup receives group identity and patch fields, then returns the updated account group.
export async function updateAccountGroup(groupId: string, input: AccountGroupUpdateInput): Promise<AccountGroup> {
  return apiRequest<AccountGroup>(`/api/v1/accounts/groups/${encodeURIComponent(groupId)}`, {
    method: 'PATCH',
    body: input,
  });
}

// Account selectors use complete actor-owned data, not one server page.
export async function fetchAccounts(signal?: AbortSignal): Promise<Account[]> {
  return fetchReferencePages('/api/v1/accounts', signal);
}

// createAccount receives account settings and returns the created personal account.
export async function createAccount(input: Schemas['AccountCreateRequest']): Promise<Account> {
  return apiRequest<Account>('/api/v1/accounts', {
    method: 'POST',
    body: { ...input, openingBalanceCents: input.openingBalanceCents ?? 0 },
  });
}

export type CategoryShortcutDirection = 'expense' | 'income' | 'all';
export type CategoryUsage = { categoryId: string; count: number };

export async function fetchCategoryShortcuts(
  bookId: string,
  direction: CategoryShortcutDirection,
  signal?: AbortSignal,
): Promise<CategoryUsage[]> {
  const response = await apiRequest<{ items: CategoryUsage[] }>(
    `/api/v1/books/${encodeURIComponent(bookId)}/category-shortcuts?direction=${direction}`,
    { signal },
  );
  return response.items;
}

// fetchCategories receives a book id and returns categories visible in that book.
export async function fetchCategories(bookId: string): Promise<Category[]> {
  const categories: Category[] = [];
  for (let page = 1; ; page++) {
    const list = await apiRequest<Schemas['CategoryList']>(
      `/api/v1/books/${encodeURIComponent(bookId)}/categories?page=${page}&page_size=100`,
    );
    categories.push(...list.items);
    if (categories.length >= list.total) return categories;
    if (list.items.length === 0) throw new Error('Incomplete category page');
  }
}

// createCategory receives category settings and returns the created category.
export async function createCategory(bookId: string, input: CategoryCreateInput): Promise<Category> {
  return apiRequest<Category>(`/api/v1/books/${encodeURIComponent(bookId)}/categories`, {
    method: 'POST',
    body: { ...input, sortOrder: input.sortOrder ?? 0 },
  });
}

// updateCategory receives category patch fields and returns the updated category.
export async function updateCategory(
  bookId: string,
  categoryId: string,
  input: CategoryUpdateInput,
): Promise<Category> {
  return apiRequest<Category>(
    `/api/v1/books/${encodeURIComponent(bookId)}/categories/${encodeURIComponent(categoryId)}`,
    {
      method: 'PATCH',
      body: input,
    },
  );
}

// fetchEntries returns a bounded newest-first feed page.
export async function fetchEntries(
  bookId: string,
  pageSize: number,
  cursor?: string,
  signal?: AbortSignal,
): Promise<EntryFeed> {
  const query = new URLSearchParams({ page_size: String(pageSize) });
  if (cursor) query.set('cursor', cursor);
  return apiRequest<EntryFeed>(`/api/v1/books/${encodeURIComponent(bookId)}/entry-feed?${query}`, { signal });
}

export async function searchEntries(
  bookId: string,
  query: string,
  page: number,
  signal?: AbortSignal,
  accountId?: string,
): Promise<EntryList> {
  const params = new URLSearchParams({ query, page: String(page), page_size: '50' });
  if (accountId) params.set('account_id', accountId);
  return apiRequest<EntryList>(`/api/v1/books/${encodeURIComponent(bookId)}/entries?${params}`, { signal });
}

export async function fetchPeriodEntries(
  bookId: string,
  from: string,
  before: string,
  signal?: AbortSignal,
): Promise<Entry[]> {
  return fetchEntryPages(bookId, { occurred_from: from, occurred_before: before }, signal);
}

async function fetchEntryPages(
  bookId: string,
  filters: Record<string, string>,
  signal?: AbortSignal,
): Promise<Entry[]> {
  const entries: Entry[] = [];
  for (let page = 1; ; page++) {
    const query = new URLSearchParams({ ...filters, page: String(page), page_size: '100' });
    const list = await apiRequest<EntryList>(`/api/v1/books/${encodeURIComponent(bookId)}/entries?${query}`, {
      signal,
    });
    entries.push(...list.entries);
    if (entries.length >= list.total) return entries;
    if (!list.entries.length) throw new Error('Incomplete entry page');
  }
}

// Fetch one routed entry without enumerating the ledger.
export async function fetchEntry(bookId: string, entryId: string, signal?: AbortSignal): Promise<Entry> {
  return apiRequest<Entry>(`/api/v1/books/${encodeURIComponent(bookId)}/entries/${encodeURIComponent(entryId)}`, {
    signal,
  });
}

// Exact account running history needs all entries affecting that account, not other accounts in the book.
export async function fetchAccountEntries(bookId: string, accountId: string, signal?: AbortSignal): Promise<Entry[]> {
  return fetchEntryPages(bookId, { account_id: accountId }, signal);
}

// createEntry receives entry details and returns the stored book entry.
export async function createEntry(bookId: string, input: Schemas['EntryCreateRequest']): Promise<Entry> {
  return apiRequest<Entry>(`/api/v1/books/${encodeURIComponent(bookId)}/entries`, { method: 'POST', body: input });
}

// updateEntry receives entry patch fields and returns the updated book entry.
export async function updateEntry(bookId: string, entryId: string, input: EntryUpdateInput): Promise<Entry> {
  return apiRequest<Entry>(`/api/v1/books/${encodeURIComponent(bookId)}/entries/${encodeURIComponent(entryId)}`, {
    method: 'PATCH',
    body: input,
  });
}

// deleteEntry receives entry identity and removes the matching book entry.
export async function deleteEntry(bookId: string, entryId: string): Promise<void> {
  await apiRequest<void>(`/api/v1/books/${encodeURIComponent(bookId)}/entries/${encodeURIComponent(entryId)}`, {
    method: 'DELETE',
  });
}

// updateAccountSettings atomically updates owned settings and extends native currencies.
export async function updateAccountSettings(
  accountId: string,
  input: Schemas['AccountSettingsUpdateRequest'],
): Promise<Account> {
  return apiRequest<Account>(`/api/v1/accounts/${encodeURIComponent(accountId)}`, { method: 'PATCH', body: input });
}

export type AccountUsage = Schemas['AccountUsage'];

// fetchCategoryAccountUsage returns the ten most used visible accounts for the exact selected category.
export async function fetchCategoryAccountUsage(
  bookId: string,
  categoryId: string,
  signal?: AbortSignal,
): Promise<AccountUsage[]> {
  return apiRequest<AccountUsage[]>(
    `/api/v1/books/${encodeURIComponent(bookId)}/categories/${encodeURIComponent(categoryId)}/account-usage`,
    { signal },
  );
}
