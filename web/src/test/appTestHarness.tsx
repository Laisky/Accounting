import { fixtureReport } from './reportFixture';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { App } from '../App';

const fixtureBook = {
  id: 'book-1',
  ownerUserId: 'user-1',
  name: 'Household',
  reportingCurrency: 'USD',
  role: 'owner',
  createdAt: '2026-07-01T00:00:00Z',
  updatedAt: '2026-07-01T00:00:00Z',
};

export const fixtureUser = {
  id: 'user-1',
  email: 'person@example.test',
  status: 'active',
  emailVerified: true,
  totpEnabled: false,
  baseCurrency: 'USD',
  preferredDisplayCurrencies: ['CNY', 'USD', 'CAD'],
  createdAt: '2026-07-01T00:00:00Z',
  updatedAt: '2026-07-01T00:00:00Z',
};

let currentBook = fixtureBook;

const fixtureGroup = {
  id: 'group-1',
  userId: 'user-1',
  name: 'Everyday',
  sortOrder: 0,
  createdAt: '2026-07-01T00:00:00Z',
  updatedAt: '2026-07-01T00:00:00Z',
};

const fixtureAccount = {
  id: 'account-1',
  userId: 'user-1',
  groupId: 'group-1',
  name: 'Cash',
  type: 'cash',
  currency: 'USD',
  currencies: ['USD'],
  sharedBookIds: ['book-1'],
  openingBalanceCents: 0,
  createdAt: '2026-07-01T00:00:00Z',
  updatedAt: '2026-07-01T00:00:00Z',
};

const fixtureCreditAccounts = Array.from({ length: 4 }, (_, index) => ({
  ...fixtureAccount,
  id: `credit-account-${index + 1}`,
  name: ['Visa Blue', 'Travel Rewards', 'Family Credit', 'Backup Card'][index],
  type: 'credit_card',
  openingBalanceCents: -1000 * (index + 1),
}));

let currentGroup = fixtureGroup;
let createdAccounts: (typeof fixtureAccount)[] = [];

const fixtureBookMember = {
  bookId: 'book-1',
  userId: 'user-1',
  role: 'owner',
  displayName: 'Person',
  createdAt: '2026-07-01T00:00:00Z',
  updatedAt: '2026-07-01T00:00:00Z',
};

export const fixtureCategory = {
  id: 'category-1',
  bookId: 'book-1',
  parentId: undefined as string | undefined,
  name: 'Dining',
  direction: 'expense',
  sortOrder: 0,
  archived: false,
  createdAt: '2026-07-01T00:00:00Z',
  updatedAt: '2026-07-01T00:00:00Z',
};

let currentCategories: (typeof fixtureCategory)[] = [fixtureCategory];

export function setCurrentCategories(categories: (typeof fixtureCategory)[]) {
  currentCategories = categories;
}

const fixtureSubject = {
  id: 'subject-1',
  bookId: 'book-1',
  name: 'Person',
  linkedMemberUserId: 'user-1',
  archived: false,
  createdAt: fixtureBook.createdAt,
  updatedAt: fixtureBook.updatedAt,
};
let currentSubjects = [fixtureSubject];

const fixtureEntry = {
  id: 'entry-1',
  bookId: 'book-1',
  creatorUserId: 'user-1',
  informational: false,
  subjectId: 'subject-1',
  type: 'expense',
  accountId: 'account-1',
  categoryId: 'category-1',
  amountCents: 1230,
  transactionCurrency: 'USD',
  accountCurrency: 'USD',
  bookReportingCurrency: 'USD',
  occurredAt: '2026-07-01T00:00:00Z',
  note: 'Lunch',
  createdAt: '2026-07-01T00:00:00Z',
  updatedAt: '2026-07-01T00:00:00Z',
};

let currentEntry = fixtureEntry;

export function setEditFixture(entry: Partial<typeof fixtureEntry>, subjects: Partial<typeof fixtureSubject>[] = []) {
  currentEntry = { ...fixtureEntry, ...entry };
  if (subjects.length) currentSubjects = subjects.map((subject) => ({ ...fixtureSubject, ...subject }));
}
let currentTotpEnabled = false;

const fixtureCNYEntry = {
  ...fixtureEntry,
  id: 'entry-cny',
  amountCents: 10000,
  transactionCurrency: 'CNY',
  accountCurrency: 'CNY',
  bookReportingCurrency: 'USD',
  exchangeRate: 'CNY/USD=0.14',
  note: 'Converted lunch',
};

const fixtureAuditEvent = {
  id: 'audit-1',
  actorId: 'user-1',
  actorEmail: 'person@example.test',
  action: 'entry.created',
  targetType: 'entry',
  targetId: 'entry-1',
  createdAt: '2026-07-01T00:00:00Z',
};

const fixtureImportBatch = {
  id: 'import-batch-1',
  userId: 'user-1',
  source: 'wacai',
  filename: 'wacai.xlsx',
  contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  sourceHash: 'source-hash-1',
  parserVersion: 'wacai-preview-v2',
  status: 'preview',
  detectedSchema: { columns: { occurredAt: '日期时间', type: '类型', amount: '金额' } },
  rows: [
    {
      rowNumber: 8,
      type: 'expense',
      sourceType: '支出',
      occurredAt: '2026-07-01',
      amount: '12.30',
      currency: 'USD',
      account: 'Cash',
      destinationAccount: '',
      category: 'Dining',
      book: 'Household',
      member: 'Self',
      participants: ['Roommate'],
      merchant: 'Market',
      attribute: 'Reviewed',
      note: 'Import lunch',
      tags: ['food', 'work'],
    },
  ],
  detected: {
    books: ['Household'],
    accounts: ['Cash'],
    categories: ['Dining'],
    currencies: ['USD'],
    members: ['Self'],
    merchants: ['Market'],
    tags: ['food', 'work'],
  },
  errorCount: 0,
  warningCount: 0,
  createdAt: '2026-07-01T00:00:00Z',
  updatedAt: '2026-07-01T00:00:00Z',
};

// A list fixture uses the caller's requested page and returns the filtered total, just like the API.
function paginate<Item>(items: Item[], params: URLSearchParams, defaultSize: number) {
  const page = Number(params.get('page') ?? '1');
  const pageSize = Number(params.get('page_size') ?? defaultSize);
  if (!Number.isInteger(page) || page < 1 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100) {
    throw new Error('Invalid test fixture pagination');
  }
  return { items: items.slice((page - 1) * pageSize, page * pageSize), page, pageSize, total: items.length };
}

function entryPeriod(entries: (typeof fixtureEntry)[], params: URLSearchParams) {
  const from = params.get('occurred_from');
  const before = params.get('occurred_before');
  const min = from ? Date.parse(from) : -Infinity;
  const max = before ? Date.parse(before) : Infinity;
  if (Number.isNaN(min) || Number.isNaN(max) || max <= min) throw new Error('Invalid test fixture entry period');
  return entries.filter((entry) => {
    const occurred = Date.parse(entry.occurredAt);
    const query = params.get('query')?.toLowerCase();
    return occurred >= min && occurred < max && (!query || (entry.note ?? '').toLowerCase().includes(query));
  });
}

// ledgerResponse receives a URL and request init and returns a mocked ledger API response when matched.
export function ledgerResponse(url: string, init?: RequestInit): Response | null {
  const { pathname, searchParams } = new URL(url, 'https://accounting.example.test');
  // React Query now forwards cancellation to the entry fetches. A cancelled request must not
  // return a successful fixture response; a new request will use its own signal.
  init?.signal?.throwIfAborted();
  if (url === '/api/v1/books' || url === '/api/v1/books?page=1&page_size=50') {
    return response(init?.method === 'POST' ? currentBook : { items: [currentBook], page: 1, pageSize: 50, total: 1 });
  }
  if (url === '/api/v1/books/book-1' && init?.method === 'PATCH') {
    const body = JSON.parse(String(init.body ?? '{}')) as Partial<typeof fixtureBook>;
    currentBook = {
      ...currentBook,
      name: body.name ?? currentBook.name,
      reportingCurrency: body.reportingCurrency ?? currentBook.reportingCurrency,
      updatedAt: '2026-07-01T01:00:00Z',
    };
    return response(currentBook);
  }
  if (pathname === '/api/v1/books/book-1/subjects' && !init?.method) {
    return response(paginate(currentSubjects, searchParams, 100));
  }
  if (url === '/api/v1/books/book-1/subjects' && init?.method === 'POST') {
    const body = JSON.parse(String(init.body ?? '{}'));
    const subject = { ...fixtureSubject, ...body, id: 'subject-' + (currentSubjects.length + 1) };
    currentSubjects = [...currentSubjects, subject];
    return response(subject);
  }
  if (url.startsWith('/api/v1/books/book-1/subjects/') && init?.method === 'PATCH') {
    const subjectId = url.split('/').pop();
    const body = JSON.parse(String(init.body ?? '{}'));
    const subject = {
      ...currentSubjects.find((item) => item.id === subjectId),
      ...body,
      updatedAt: '2026-07-01T01:00:00Z',
    };
    currentSubjects = currentSubjects.map((item) => (item.id === subjectId ? subject : item));
    return response(subject);
  }
  if (url === '/api/v1/books/book-1/members?page=1&page_size=50') {
    return response({ items: [fixtureBookMember], page: 1, pageSize: 50, total: 1 });
  }
  if (url === '/api/v1/accounts/groups' || url === '/api/v1/accounts/groups?page=1&page_size=50') {
    return response(
      init?.method === 'POST' ? currentGroup : { items: [currentGroup], page: 1, pageSize: 50, total: 1 },
    );
  }
  if (url === '/api/v1/accounts/groups/group-1' && init?.method === 'PATCH') {
    const body = JSON.parse(String(init.body ?? '{}')) as Partial<typeof fixtureGroup>;
    currentGroup = {
      ...currentGroup,
      name: body.name ?? currentGroup.name,
      sortOrder: body.sortOrder ?? currentGroup.sortOrder,
      updatedAt: '2026-07-01T01:00:00Z',
    };
    return response(currentGroup);
  }
  if (url === '/api/v1/accounts/balances') {
    const accounts = [fixtureAccount, ...fixtureCreditAccounts, ...createdAccounts];
    return response(
      accounts.flatMap((account) =>
        account.currencies.map((currency) => ({
          accountId: account.id,
          currency,
          knownBalanceCents: currency === account.currency ? account.openingBalanceCents : 0,
          unresolvedLegs: 0,
        })),
      ),
    );
  }
  if (pathname === '/api/v1/accounts/account-created' && init?.method === 'PATCH') {
    const body = JSON.parse(String(init.body ?? '{}')) as {
      name?: string;
      type?: string;
      groupId?: string;
      currencies?: string[];
    };
    const account = createdAccounts.find((item) => item.id === 'account-created');
    if (!account || (body.currencies && !account.currencies.every((currency) => body.currencies?.includes(currency)))) {
      return new Response('{}', { status: 400 });
    }
    const updated = { ...account, ...body, currencies: body.currencies ?? account.currencies };
    createdAccounts = createdAccounts.map((item) => (item.id === updated.id ? updated : item));
    return response(updated);
  }
  if (pathname === '/api/v1/accounts') {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body ?? '{}')) as Partial<typeof fixtureAccount>;
      const account = {
        ...fixtureAccount,
        id: 'account-created',
        name: body.name ?? fixtureAccount.name,
        type: body.type ?? fixtureAccount.type,
        currency: body.currency ?? fixtureAccount.currency,
        currencies: body.currencies ?? [body.currency ?? fixtureAccount.currency],
        openingBalanceCents: body.openingBalanceCents ?? 0,
      };
      createdAccounts = [account];
      return response(account);
    }

    const accounts = [fixtureAccount, ...fixtureCreditAccounts, ...createdAccounts];
    return response(paginate(accounts, searchParams, 50));
  }
  if (pathname.startsWith('/api/v1/books/book-1/categories/') && pathname.endsWith('/account-usage')) {
    return response([{ accountId: fixtureAccount.id, count: 1 }]);
  }
  if (pathname === '/api/v1/books/book-1/category-shortcuts') {
    const direction = new URL(url, 'http://localhost').searchParams.get('direction');
    const parents = new Set(
      currentCategories.filter((category) => !category.archived).map((category) => category.parentId),
    );
    return response({
      items: currentCategories
        .filter(
          (category) =>
            !category.archived &&
            !parents.has(category.id) &&
            (direction === 'all' || direction === category.direction),
        )
        .map((category) => ({ categoryId: category.id, count: 0 }))
        .slice(0, 30),
    });
  }
  if (pathname === '/api/v1/books/book-1/categories') {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body ?? '{}')) as Partial<typeof fixtureCategory>;
      const category = {
        ...fixtureCategory,
        id: 'category-created',
        name: body.name ?? fixtureCategory.name,
        direction: body.direction ?? fixtureCategory.direction,
        archived: false,
      };
      currentCategories = [...currentCategories, category];
      return response(category);
    }

    return response(paginate(currentCategories, searchParams, 100));
  }
  if (url.startsWith('/api/v1/books/book-1/categories/') && init?.method === 'PATCH') {
    const categoryId = url.split('/').pop();
    const body = JSON.parse(String(init.body ?? '{}')) as Partial<typeof fixtureCategory>;
    const category = {
      ...(currentCategories.find((item) => item.id === categoryId) ?? fixtureCategory),
      ...body,
      updatedAt: '2026-07-01T01:00:00Z',
    };
    currentCategories = currentCategories.map((item) => (item.id === category.id ? category : item));
    return response(category);
  }
  if (url === '/api/v1/books/book-1/imports/import-batch-1/account-plan' && init?.method === 'POST') {
    return response({
      requirements: [],
      accounts: [],
      unresolvedCount: 0,
      candidateCount: 1,
      alreadyImportedCount: 0,
      automaticRefundCount: 0,
      informationalZeroCount: 0,
      automaticTransferCount: 0,
    });
  }
  if (url === '/api/v1/books/book-1/imports/import-batch-1/apply' && init?.method === 'POST') {
    const importedEntry = {
      ...fixtureEntry,
      id: 'entry-imported',
      note: 'Import lunch',
      merchant: 'Market',
      tags: ['food', 'work'],
    };
    currentEntry = importedEntry;
    return response({
      batchId: 'import-batch-1',
      bookId: 'book-1',
      status: 'applied',
      importedCount: 1,
      newlyImportedCount: 1,
      replayed: false,
      skippedCount: 0,
      automaticRefundCount: 0,
      informationalZeroCount: 0,
      automaticTransferCount: 0,
      entries: [importedEntry],
    });
  }
  if (pathname === '/api/v1/books/book-1/ledger/summary') {
    return response({
      currency: 'USD',
      balanceCents: 0,
      netExpenseCents: 0,
      entryCount: 1,
      informationalCount: 0,
      unknownValuationCount: 0,
    });
  }
  if (url.startsWith('/api/v1/books/book-1/entry-feed?')) {
    return response({ entries: [currentEntry] });
  }
  if (pathname === '/api/v1/books/book-1/report') {
    return response(
      fixtureReport(
        [currentEntry, fixtureCNYEntry],
        {
          from: searchParams.get('from')!,
          before: searchParams.get('before')!,
          currency: searchParams.get('currency')!,
          dimension: searchParams.get('dimension')!,
          subject: searchParams.get('subject') ?? '',
          page: Number(searchParams.get('page') ?? 1),
        },
        currentCategories as import('@/lib/api/ledger').Category[],
        [fixtureAccount, ...fixtureCreditAccounts, ...createdAccounts].map((account) => ({
          ...account,
          name: account.name ?? '',
        })),
        currentSubjects,
      ),
    );
  }
  if (url.startsWith('/api/v1/books/book-1/entries')) {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body ?? '{}')) as Partial<typeof fixtureEntry>;
      const createdEntry = { ...fixtureEntry, ...body, id: 'entry-created', note: body.note ?? 'Team lunch' };
      currentEntry = createdEntry;
      return response(createdEntry);
    }
    if (init?.method === 'PATCH') {
      const body = JSON.parse(String(init.body ?? '{}')) as Partial<typeof fixtureEntry>;
      currentEntry = { ...currentEntry, ...body, updatedAt: '2026-07-01T01:00:00Z' };
      return response(currentEntry);
    }
    if (init?.method === 'DELETE') {
      return response({ status: 'ok' });
    }
    if (pathname === '/api/v1/books/book-1/entries/' + currentEntry.id && !init?.method) {
      return response(currentEntry);
    }
    if (pathname === '/api/v1/books/book-1/entries/' + fixtureCNYEntry.id && !init?.method) {
      return response(fixtureCNYEntry);
    }
    if (pathname === '/api/v1/books/book-1/entries' && !init?.method) {
      const { items: entries, ...page } = paginate(
        entryPeriod([currentEntry, fixtureCNYEntry], searchParams),
        searchParams,
        100,
      );
      return response({ entries, ...page });
    }
    return null;
  }

  return null;
}

// response receives JSON data and returns a minimal successful fetch Response.
export function response(data: unknown): Response {
  return {
    ok: true,
    json: () => Promise.resolve(data),
  } as Response;
}

// renderApp mounts App with the router context it requires.
export function renderApp(path = '/') {
  const queryClient = new QueryClient({
    defaultOptions: {
      mutations: { retry: false },
      queries: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

// openRecordTab clicks the home plus action and waits for the record composer.
export async function openRecordTab() {
  const nav = await screen.findByRole('navigation', { name: 'Main navigation' });
  fireEvent.click(within(nav).getByRole('button', { name: 'Record' }));
  return screen.findByRole('region', { name: 'Record transaction' });
}

// openMeIndex clicks the bottom Me navigation item and waits for the compact settings index.
async function openMeIndex() {
  const nav = await screen.findByRole('navigation', { name: 'Main navigation' });
  fireEvent.click(within(nav).getByRole('button', { name: 'Me' }));
  return screen.findByRole('region', { name: 'Me' });
}

// openMeProfile enters the compact Me index and opens the profile subpage.
export async function openMeProfile() {
  await openMeIndex();
  fireEvent.click(await screen.findByRole('button', { name: /Profile/ }));
  return screen.findByRole('region', { name: 'Profile' });
}

// openMeSecurity enters the compact Me index and opens the security subpage.
export async function openMeSecurity() {
  await openMeIndex();
  fireEvent.click(await screen.findByRole('button', { name: /Security/ }));
  return screen.findByRole('region', { name: 'Security' });
}

// openImportFromMe enters the compact Me index and opens the import workflow.
export async function openImportFromMe() {
  await openMeIndex();
  fireEvent.click(await screen.findByRole('button', { name: /Import/ }));
  return screen.findByRole('region', { name: 'Import data' });
}

export function installAppTestFetchMock() {
  currentBook = fixtureBook;
  currentGroup = fixtureGroup;
  createdAccounts = [];
  currentCategories = [fixtureCategory];
  currentEntry = fixtureEntry;
  currentSubjects = [fixtureSubject];
  currentTotpEnabled = false;
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string, init?: RequestInit) => {
      if (url === '/api/v1/runtime-config') {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              serverName: 'test',
              apiBase: '/api/v1',
              auth: {
                emailLoginEnabled: true,
                emailRegisterEnabled: false,
                emailVerificationRequired: true,
              },
              features: {
                totpEnabled: true,
                passkeyEnabled: true,
                turnstileEnabled: true,
              },
              passkey: {
                enabled: true,
                rpDisplayName: 'Accounting Test',
                rpId: 'accounts.example.test',
                rpOrigin: 'https://accounts.example.test',
              },
              turnstile: {
                enabled: true,
                loginMode: 'after_failure',
                siteKey: 'turnstile-site',
              },
            }),
        });
      }
      if (url === '/api/v1/auth/session') {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              actor: {
                userId: 'user-1',
                email: 'person@example.test',
                status: 'active',
              },
              session: {
                id: 'session-1',
                userId: 'user-1',
                userEmail: 'person@example.test',
                status: 'active',
                createdAt: '2026-07-01T00:00:00Z',
                expiresAt: '2026-07-02T00:00:00Z',
              },
            }),
        });
      }
      if (url === '/api/v1/users/me') {
        return Promise.resolve(response({ user: fixtureUser }));
      }
      if (url === '/api/v1/auth/passkeys?page=1&page_size=20') {
        return Promise.resolve(response({ items: [], page: 1, pageSize: 20, total: 0 }));
      }
      if (url === '/api/v1/auth/totp/status') {
        return Promise.resolve(response({ enabled: currentTotpEnabled }));
      }
      if (url === '/api/v1/auth/totp/setup' && init?.method === 'POST') {
        return Promise.resolve(
          response({
            otpauth: 'otpauth://totp/Accounting:person@example.test?secret=JBSWY3DPEHPK3PXP&issuer=Accounting',
            expiresAt: '2026-07-01T00:10:00Z',
          }),
        );
      }
      if (url === '/api/v1/auth/totp/confirm' && init?.method === 'POST') {
        currentTotpEnabled = true;
        return Promise.resolve(response({ enabled: currentTotpEnabled }));
      }
      if (url === '/api/v1/auth/totp/disable' && init?.method === 'POST') {
        currentTotpEnabled = false;
        return Promise.resolve(response({ enabled: currentTotpEnabled }));
      }
      if (url === '/api/v1/audit?page=1&page_size=20') {
        return Promise.resolve(response({ items: [fixtureAuditEvent], page: 1, pageSize: 20, total: 1 }));
      }
      if (url === '/api/v1/exchange-rates') {
        return Promise.resolve(
          response([{ currency: 'CNY', unitsPerUsd: '7.1', source: 'test', updatedAt: '2026-07-01T00:00:00Z' }]),
        );
      }
      if (url === '/api/v1/imports/wacai/preview' && init?.method === 'POST') {
        return Promise.resolve(response(fixtureImportBatch));
      }
      const ledger = ledgerResponse(url, init);
      if (ledger) {
        return Promise.resolve(ledger);
      }

      return Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve({
            balanceCents: 12500,
            currency: 'USD',
            entryCount: 3,
            netExpenseCents: 0,
            informationalCount: 0,
            unknownValuationCount: 0,
          }),
      });
    }),
  );
}
