import { chooseTestDropdown } from '@/test/dropdownTestHelper';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, Navigate, Route, Routes, useParams } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReportWorkspace } from './ReportWorkspace';
import { isReportTab, reportTabPath } from './reportWorkspaceModel';
import { fetchEntries } from '@/lib/api/ledger';
import { fetchReport, type ReportAggregate, type ReportFilters } from '@/lib/api/report';
import { fixtureReport } from '@/test/reportFixture';
import type { Account, BookListItem, BookSubject, Category, Entry } from '@/lib/api/ledger';

const fixtures = vi.hoisted(() => {
  const book: BookListItem = {
    id: 'book-1',
    ownerUserId: 'user-1',
    name: 'Household',
    reportingCurrency: 'USD',
    role: 'owner',
    createdAt: '2026-07-01T00:00:00Z',
    updatedAt: '2026-07-01T00:00:00Z',
  };
  const account: Account = {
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
  const expenseCategory: Category = {
    id: 'category-expense',
    bookId: 'book-1',
    name: 'Dining',
    direction: 'expense',
    sortOrder: 0,
    archived: false,
    createdAt: '2026-07-01T00:00:00Z',
    updatedAt: '2026-07-01T00:00:00Z',
  };
  const incomeCategory: Category = {
    ...expenseCategory,
    id: 'category-income',
    name: 'Salary',
    direction: 'income',
  };
  const subjects: BookSubject[] = [
    {
      id: 'subject-1',
      bookId: 'book-1',
      name: 'Family shared',
      archived: false,
      createdAt: '2026-07-01T00:00:00Z',
      updatedAt: '2026-07-01T00:00:00Z',
    },
    {
      id: 'subject-2',
      bookId: 'book-1',
      name: 'Archived subject',
      archived: true,
      linkedMemberUserId: 'user-2',
      createdAt: '2026-07-01T00:00:00Z',
      updatedAt: '2026-07-01T00:00:00Z',
    },
  ];
  const entries: Entry[] = [
    {
      id: 'income-1',
      subjectId: 'subject-1',
      bookId: 'book-1',
      creatorUserId: 'user-1',
      informational: false,
      type: 'income',
      accountId: 'account-1',
      categoryId: 'category-income',
      amountCents: 125000,
      transactionCurrency: 'USD',
      accountCurrency: 'USD',
      bookReportingCurrency: 'USD',
      occurredAt: '2026-07-01T08:00:00Z',
      note: 'Salary',
      createdAt: '2026-07-01T08:00:00Z',
      updatedAt: '2026-07-01T08:00:00Z',
    },
    {
      id: 'expense-1',
      subjectId: 'subject-2',
      bookId: 'book-1',
      creatorUserId: 'user-1',
      informational: false,
      type: 'expense',
      accountId: 'account-1',
      categoryId: 'category-expense',
      amountCents: 4100,
      transactionCurrency: 'USD',
      accountCurrency: 'USD',
      bookReportingCurrency: 'USD',
      occurredAt: '2026-07-02T09:00:00Z',
      note: 'Groceries',
      createdAt: '2026-07-02T09:00:00Z',
      updatedAt: '2026-07-02T09:00:00Z',
    },
    {
      id: 'income-2',
      subjectId: 'subject-2',
      bookId: 'book-1',
      creatorUserId: 'user-2',
      informational: false,
      type: 'income',
      accountId: 'account-1',
      categoryId: 'category-income',
      amountCents: 50000,
      transactionCurrency: 'USD',
      accountCurrency: 'USD',
      bookReportingCurrency: 'USD',
      occurredAt: '2026-07-03T08:00:00Z',
      note: 'Shared refund',
      createdAt: '2026-07-03T08:00:00Z',
      updatedAt: '2026-07-03T08:00:00Z',
    },
    {
      id: 'expense-2',
      subjectId: 'subject-1',
      bookId: 'book-1',
      creatorUserId: 'user-2',
      informational: false,
      type: 'expense',
      accountId: 'account-1',
      categoryId: 'category-expense',
      amountCents: 20000,
      transactionCurrency: 'USD',
      accountCurrency: 'USD',
      bookReportingCurrency: 'USD',
      occurredAt: '2026-07-04T09:00:00Z',
      note: 'Utilities',
      createdAt: '2026-07-04T09:00:00Z',
      updatedAt: '2026-07-04T09:00:00Z',
    },
  ];

  return { account, book, categories: [expenseCategory, incomeCategory], entries, subjects };
});

vi.mock('@/lib/api/ledger', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/ledger')>();
  return {
    ...actual,
    fetchAccounts: vi.fn(async () => [fixtures.account]),
    fetchEntries: vi.fn(async () => ({ entries: [] })),
    fetchBooks: vi.fn(async () => [fixtures.book]),
    fetchBookSubjects: vi.fn(async () => fixtures.subjects),
    fetchCategories: vi.fn(async () => fixtures.categories),
    fetchExchangeRates: vi.fn(async () => []),
  };
});

vi.mock('@/lib/api/report', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/report')>();
  return {
    ...actual,
    fetchReport: vi.fn(async (_book: string, filters: ReportFilters) =>
      fixtureReport(fixtures.entries, filters, fixtures.categories, [fixtures.account], fixtures.subjects),
    ),
    useReportQuery: (bookId: string, filters: ReportFilters, enabled: boolean) =>
      useMockReport(bookId, filters, enabled),
  };
});

function useMockReport(bookId: string, filters: ReportFilters, enabled: boolean) {
  return useQuery({
    enabled: Boolean(bookId) && enabled,
    queryKey: ['reports', bookId, filters],
    queryFn: ({ signal }) => fetchReport(bookId, filters, signal),
  });
}
const emptyReport: ReportAggregate = {
  sections: [],
  buckets: [],
  historyCount: 0,
  informationalCount: 0,
  unknownValuationCount: 0,
  page: 1,
  pageSize: 100,
};

function renderReport(path = '/reports/category') {
  const queryClient = new QueryClient({
    defaultOptions: {
      mutations: { retry: false },
      queries: { retry: false },
    },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/reports" element={<Navigate to={reportTabPath('category')} replace />} />
          <Route path="/reports/:dimension" element={<RoutedReportWorkspace />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function RoutedReportWorkspace() {
  const { dimension } = useParams();
  if (!isReportTab(dimension)) {
    return <Navigate to={reportTabPath('category')} replace />;
  }

  return <ReportWorkspace activeTab={dimension} />;
}

describe('ReportWorkspace', () => {
  beforeEach(() => {
    // Reports select the current month; these entries belong to July 2026.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-07-04T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('masks incomplete initial report data until the period request actually settles', async () => {
    let resolveEntries!: (report: ReportAggregate) => void;
    vi.mocked(fetchReport).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveEntries = resolve;
        }),
    );
    renderReport();
    const loading = await screen.findByText('Loading reports.');
    expect(loading.closest('.loadingOverlayViewport')).toBeInTheDocument();
    expect(screen.queryByRole('tabpanel')).not.toBeInTheDocument();
    expect(screen.queryByText('Category expense')).not.toBeInTheDocument();
    await waitFor(() => expect(resolveEntries).toBeTypeOf('function'));
    resolveEntries(emptyReport);
    const panel = await screen.findByRole('tabpanel', { name: 'Category' });
    expect(panel).toHaveTextContent('No entries match this period and filter.');
    expect(screen.queryByText('Loading reports.')).not.toBeInTheDocument();
    expect(fetchReport).toHaveBeenCalledWith(
      'book-1',
      expect.objectContaining({ from: '2026-07-01T00:00:00.000Z', before: '2026-08-01T00:00:00.000Z' }),
      expect.any(AbortSignal),
    );
  });

  it('offers explicit bounded navigation from an empty period without changing it automatically', async () => {
    vi.setSystemTime(new Date('2026-12-29T12:00:00Z'));
    vi.mocked(fetchReport).mockResolvedValueOnce(emptyReport);
    vi.mocked(fetchEntries).mockResolvedValueOnce({ entries: [fixtures.entries[0]!] });
    renderReport();
    expect(
      await screen.findByText('No transactions in 2026/12. Choose an earlier period or switch between month and year.'),
    ).toBeInTheDocument();
    const jump = await screen.findByRole('button', { name: 'Jump to latest period (2026/07)' });
    expect(screen.getByLabelText('Report period')).toHaveTextContent('2026/12');
    expect(fetchEntries).toHaveBeenCalledWith('book-1', 1, undefined, expect.any(AbortSignal));
    fireEvent.click(jump);
    expect(await screen.findByRole('tabpanel', { name: 'Category' })).toHaveTextContent('Dining');
    expect(screen.getByLabelText('Report period')).toHaveTextContent('2026/07');
    expect(fetchReport).toHaveBeenLastCalledWith(
      'book-1',
      expect.objectContaining({ from: '2026-07-01T00:00:00.000Z', before: '2026-08-01T00:00:00.000Z' }),
      expect.any(AbortSignal),
    );
  });

  it('reports initial retrieval failure instead of a zero-valued chart and supports retry', async () => {
    vi.mocked(fetchReport).mockRejectedValueOnce(new Error('synthetic timeout'));
    renderReport();
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('tabpanel')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('tabpanel', { name: 'Category' })).toBeInTheDocument();
  });

  it('shows category expense, income, and balance sections by default', async () => {
    renderReport();

    const panel = await screen.findByRole('tabpanel', { name: 'Category' });
    expect(within(panel).getByRole('heading', { name: 'Category expense' })).toBeInTheDocument();
    expect(within(panel).getByRole('heading', { name: 'Category income' })).toBeInTheDocument();
    expect(within(panel).getByRole('heading', { name: 'Category balance' })).toBeInTheDocument();
    expect(await within(panel).findAllByText('Dining')).not.toHaveLength(0);
    expect(panel).toHaveTextContent('Dining');
    expect(panel).toHaveTextContent('$241.00');
    expect(panel).toHaveTextContent('Salary');
    expect(panel).toHaveTextContent('$1,750.00');
    expect(panel).toHaveTextContent('$1,509.00');
  });

  it('shows subcategory expense, income, and balance sections when all flow is selected', async () => {
    renderReport();

    fireEvent.click(await screen.findByRole('tab', { name: 'Subcategory' }));

    const panel = await screen.findByRole('tabpanel', { name: 'Subcategory' });
    expect(within(panel).getByRole('heading', { name: 'Subcategory expense' })).toBeInTheDocument();
    expect(within(panel).getByRole('heading', { name: 'Subcategory income' })).toBeInTheDocument();
    expect(within(panel).getByRole('heading', { name: 'Subcategory balance' })).toBeInTheDocument();
    expect(await within(panel).findAllByText('Dining')).not.toHaveLength(0);
    expect(panel).toHaveTextContent('$241.00');
    expect(panel).toHaveTextContent('$1,750.00');
    expect(panel).toHaveTextContent('$1,509.00');
  });

  it('shows subject expense, income, and balance independently of creator with historical labels and total', async () => {
    renderReport();

    fireEvent.click(await screen.findByRole('tab', { name: 'Subject' }));

    const panel = await screen.findByRole('tabpanel', { name: 'Subject' });
    expect(within(panel).getByRole('heading', { name: 'Subject expense' })).toBeInTheDocument();
    expect(within(panel).getByRole('heading', { name: 'Subject income' })).toBeInTheDocument();
    expect(within(panel).getByRole('heading', { name: 'Subject balance' })).toBeInTheDocument();
    expect(await within(panel).findAllByText('Family shared')).not.toHaveLength(0);
    expect(panel).toHaveTextContent('Archived subject');
    expect(panel).not.toHaveTextContent('user-1');
    expect(panel).not.toHaveTextContent('user-2');
    expect(panel).toHaveTextContent('$241.00');
    expect(panel).toHaveTextContent('$1,750.00');
    expect(panel).toHaveTextContent('$1,509.00');
  });

  it('filters all report dimensions by historical subject ID rather than creator', async () => {
    renderReport('/reports/subject');
    const panel = await screen.findByRole('tabpanel', { name: 'Subject' });
    await within(panel).findAllByText('Archived subject');
    const selector = await screen.findByRole('combobox', { name: /subject/i });
    chooseTestDropdown(selector, 'subject-2');
    await waitFor(() =>
      expect(screen.getByRole('tabpanel', { name: 'Subject' })).not.toHaveTextContent('Family shared'),
    );
    const updated = screen.getByRole('tabpanel', { name: 'Subject' });
    expect(updated).toHaveTextContent('$41.00');
    expect(updated).toHaveTextContent('$500.00');
    expect(updated).toHaveTextContent('$459.00');
    fireEvent.click(screen.getByRole('tab', { name: 'Trend' }));
    const trend = await screen.findByRole('tabpanel', { name: 'Trend' });
    expect(trend).toHaveTextContent('$459.00');
    chooseTestDropdown(screen.getByRole('combobox', { name: /subject/i }), '');
    await waitFor(() => expect(screen.getByRole('tabpanel', { name: 'Trend' })).toHaveTextContent('$1,509.00'));
  });

  it('shows income, expense, and balance summaries with a trend chart', async () => {
    renderReport('/reports/trend');

    const panel = await screen.findByRole('tabpanel', { name: 'Trend' });
    expect(within(panel).getByRole('heading', { name: 'Income, expense, and balance trend' })).toBeInTheDocument();
    const summary = within(panel).getByLabelText('Trend summary');
    expect(summary).toHaveTextContent('Income');
    expect(await within(summary).findByText('$1,750.00')).toBeInTheDocument();
    expect(summary).toHaveTextContent('$1,750.00');
    expect(summary).toHaveTextContent('Expense');
    expect(summary).toHaveTextContent('$241.00');
    expect(summary).toHaveTextContent('Balance');
    expect(summary).toHaveTextContent('$1,509.00');
    expect(within(panel).getByRole('img', { name: /Cashflow trend chart/ })).toBeInTheDocument();
  });

  it('scrubs the trend chart and toggles series from the legend', async () => {
    const { container } = renderReport('/reports/trend');

    const panel = await screen.findByRole('tabpanel', { name: 'Trend' });
    await within(panel).findByRole('img', { name: /Cashflow trend chart/ });

    const slider = within(panel).getByRole('slider', { name: 'Explore cashflow trend by period' });
    // The scrubber announces every series at the active period.
    expect(slider).toHaveAttribute('aria-valuetext', expect.stringContaining('Income'));
    expect(slider).toHaveAttribute('aria-valuetext', expect.stringContaining('Balance'));
    fireEvent.focus(slider);
    fireEvent.keyDown(slider, { key: 'Home' });
    expect(container.querySelector('.trendTooltipPeriod')).toHaveTextContent('2026-07-01');
    expect(slider).toHaveAttribute('aria-valuetext', expect.stringContaining('2026-07-01'));

    // Legend buttons toggle each line's visibility.
    const incomeToggle = within(panel).getByRole('button', { name: 'Income' });
    expect(incomeToggle).toHaveAttribute('aria-pressed', 'true');
    expect(container.querySelectorAll('.trendLine-income')).toHaveLength(1);

    fireEvent.click(incomeToggle);
    expect(incomeToggle).toHaveAttribute('aria-pressed', 'false');
    expect(container.querySelectorAll('.trendLine-income')).toHaveLength(0);
  });

  it('cross-highlights the donut center and ranked list on focus', async () => {
    renderReport();

    const tabpanel = await screen.findByRole('tabpanel', { name: 'Category' });
    // Wait for the async ledger fetch to populate the category sections.
    await within(tabpanel).findAllByText('Dining');
    const section = within(tabpanel).getByRole('heading', { name: 'Category expense' }).closest('section');
    expect(section).not.toBeNull();
    const scoped = within(section as HTMLElement);
    const centerLabel = () => (section as HTMLElement).querySelector('.donutFigure text');

    expect(centerLabel()).toHaveTextContent('Total');
    expect((section as HTMLElement).querySelector('.rankRowActive')).toBeNull();

    const legend = scoped.getByRole('button', { name: /Dining/ });
    fireEvent.focus(legend);
    expect(centerLabel()).toHaveTextContent('Dining');
    const activeRow = (section as HTMLElement).querySelector('.rankRowActive');
    expect(activeRow).not.toBeNull();
    expect(activeRow).toHaveTextContent('Dining');

    fireEvent.blur(legend);
    expect(centerLabel()).toHaveTextContent('Total');
    expect((section as HTMLElement).querySelector('.rankRowActive')).toBeNull();
  });
});
