import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { type Account, type BookSubject, type Category, type Entry } from '@/lib/api/ledger';
import { AccountTransactionsView } from './AccountTransactionsView';
import { TransactionSearchView } from './TransactionSearchView';
import { accountEntries } from './account-transaction-utils';

const account: Account = {
  id: 'account-checking',
  userId: 'user-1',
  groupId: 'group-1',
  name: 'Checking',
  type: 'cash',
  currency: 'USD',
  currencies: ['USD'],
  sharedBookIds: ['book-1'],
  openingBalanceCents: 100000,
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const transferTarget: Account = {
  ...account,
  id: 'account-savings',
  name: 'Savings',
};

const categories: Category[] = [
  {
    id: 'cat-home',
    bookId: 'book-1',
    name: 'Housing',
    direction: 'expense',
    sortOrder: 0,
    archived: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
  {
    id: 'cat-rent',
    bookId: 'book-1',
    parentId: 'cat-home',
    name: 'Rent',
    direction: 'expense',
    sortOrder: 1,
    archived: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
];

const subjects: BookSubject[] = [
  {
    bookId: 'book-1',
    id: 'subject-1',
    name: 'Family shared',
    archived: true,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  },
];

const entries: Entry[] = [
  {
    id: 'entry-income',
    bookId: 'book-1',
    creatorUserId: 'user-1',
    informational: false,
    subjectId: 'subject-1',
    type: 'income',
    accountId: 'account-checking',
    amountCents: 25000,
    transactionCurrency: 'USD',
    accountCurrency: 'USD',
    bookReportingCurrency: 'USD',
    occurredAt: '2026-07-02T09:00:00Z',
    note: 'Salary',
    createdAt: '2026-07-02T09:00:00Z',
    updatedAt: '2026-07-02T09:00:00Z',
  },
  {
    id: 'entry-rent',
    bookId: 'book-1',
    creatorUserId: 'user-1',
    informational: false,
    subjectId: 'subject-1',
    type: 'expense',
    accountId: 'account-checking',
    categoryId: 'cat-rent',
    amountCents: 1200,
    transactionCurrency: 'USD',
    accountCurrency: 'USD',
    bookReportingCurrency: 'USD',
    occurredAt: '2026-07-01T07:51:00Z',
    merchant: 'Landlord',
    createdAt: '2026-07-01T07:51:00Z',
    updatedAt: '2026-07-01T07:51:00Z',
  },
  {
    id: 'entry-transfer-out',
    bookId: 'book-1',
    creatorUserId: 'user-1',
    informational: false,
    subjectId: 'subject-1',
    type: 'transfer',
    accountId: 'account-checking',
    destinationAccountId: 'account-savings',
    amountCents: 5000,
    transactionCurrency: 'USD',
    accountCurrency: 'USD',
    bookReportingCurrency: 'USD',
    occurredAt: '2026-06-15T12:00:00Z',
    note: 'Move to savings',
    createdAt: '2026-06-15T12:00:00Z',
    updatedAt: '2026-06-15T12:00:00Z',
  },
  {
    id: 'entry-transfer-in',
    bookId: 'book-1',
    creatorUserId: 'user-1',
    informational: false,
    subjectId: 'subject-1',
    type: 'transfer',
    accountId: 'account-savings',
    destinationAccountId: 'account-checking',
    amountCents: 7000,
    transactionCurrency: 'USD',
    accountCurrency: 'USD',
    bookReportingCurrency: 'USD',
    occurredAt: '2026-06-10T12:00:00Z',
    note: 'Savings return',
    createdAt: '2026-06-10T12:00:00Z',
    updatedAt: '2026-06-10T12:00:00Z',
  },
];

describe('AccountTransactionsView', () => {
  it('shows running account balance and monthly transaction details', () => {
    const onOpenEntry = vi.fn();
    render(
      <AccountTransactionsView
        account={account}
        balances={[{ accountId: account.id, currency: 'USD', knownBalanceCents: 125800, unresolvedLegs: 0 }]}
        categories={categories}
        entries={entries}
        isLoading={false}
        subjects={subjects}
        onOpenEntry={onOpenEntry}
      />,
    );

    expect(screen.getByRole('region', { name: 'Checking transactions' })).toHaveTextContent('$1,258.00');
    expect(screen.getByRole('button', { name: /July/i })).toHaveTextContent('In $250.00 / Out $12.00');
    expect(screen.getByText('Salary')).toBeInTheDocument();
    expect(screen.getByText('Landlord')).toBeInTheDocument();
    expect(screen.getAllByText(/Family shared/)).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: /Salary/ }));
    expect(onOpenEntry).toHaveBeenCalledWith('entry-income');
  });

  it('keeps same-account FX debit and credit in independent native balance histories', () => {
    const multi = { ...account, currencies: ['USD', 'CAD'] };
    const exchange: Entry = {
      ...entries[3]!,
      id: 'same-account-exchange',
      type: 'transfer',
      accountId: account.id,
      destinationAccountId: account.id,
      amountCents: 1000,
      transactionCurrency: 'USD',
      accountCurrency: 'USD',
      bookReportingCurrency: 'USD',
      note: 'Convert cash',
      transferLegs: {
        sourceAmountCents: 1000,
        sourceCurrency: 'USD',
        destinationAmountCents: 1400,
        destinationCurrency: 'CAD',
        reportingAmountCents: 1000,
        reportingCurrency: 'USD',
        feeTreatment: 'none',
        valuationStatus: 'known',
      },
    };
    render(
      <AccountTransactionsView
        account={multi}
        balances={[
          { accountId: account.id, currency: 'USD', knownBalanceCents: 9000, unresolvedLegs: 0 },
          { accountId: account.id, currency: 'CAD', knownBalanceCents: 1400, unresolvedLegs: 0 },
        ]}
        categories={categories}
        entries={[exchange]}
        isLoading={false}
        subjects={subjects}
      />,
    );
    const usd = screen.getByRole('button', { name: /USD/ });
    const cad = screen.getByRole('button', { name: /CAD/ });
    expect(usd).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Convert cash/ })).toHaveTextContent('-$10.00');
    expect(screen.getByRole('slider', { name: 'Ledger balance trend' })).toHaveAttribute(
      'aria-valuetext',
      expect.stringContaining('-$10.00'),
    );
    fireEvent.click(cad);
    expect(cad).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Convert cash/ })).toHaveTextContent(/\+.*14\.00/);
    expect(screen.getByRole('slider', { name: 'Ledger balance trend' })).toHaveAttribute(
      'aria-valuetext',
      expect.stringContaining('14.00'),
    );
    expect(screen.getByRole('button', { name: /Convert cash/ })).not.toHaveTextContent('-$10.00');
  });

  it('displays the destination native leg and complete movement for an explicitly valued transfer', () => {
    const fx: Entry = {
      ...entries[3]!,
      id: 'explicit-fx',
      type: 'transfer',
      accountId: transferTarget.id,
      destinationAccountId: account.id,
      amountCents: 7200,
      transactionCurrency: 'CNY',
      accountCurrency: 'CNY',
      bookReportingCurrency: 'USD',
      note: 'Explicit FX',
      transferLegs: {
        sourceAmountCents: 7200,
        sourceCurrency: 'CNY',
        destinationAmountCents: 1000,
        destinationCurrency: 'USD',
        reportingAmountCents: 1000,
        reportingCurrency: 'USD',
        feeTreatment: 'none',
        valuationStatus: 'known',
      },
    };
    render(
      <AccountTransactionsView
        account={account}
        balances={[{ accountId: account.id, currency: 'USD', knownBalanceCents: 101000, unresolvedLegs: 0 }]}
        categories={categories}
        entries={[fx]}
        isLoading={false}
        subjects={subjects}
      />,
    );
    expect(screen.getByRole('slider', { name: 'Ledger balance trend' })).toHaveAttribute(
      'aria-valuetext',
      expect.stringContaining('$10.00'),
    );
    expect(screen.getByRole('button', { name: /Explicit FX/ })).toHaveTextContent('+$10.00');
  });

  it('does not display a guessed native destination amount for a legacy FX transfer', () => {
    const ambiguous: Entry = {
      ...entries[3]!,
      id: 'legacy-fx',
      type: 'transfer',
      accountId: transferTarget.id,
      destinationAccountId: account.id,
      amountCents: 7200,
      transactionCurrency: 'CNY',
      accountCurrency: 'CNY',
      bookReportingCurrency: 'USD',
      note: 'Legacy FX',
    };
    render(
      <AccountTransactionsView
        account={account}
        balances={[{ accountId: account.id, currency: 'USD', knownBalanceCents: 100000, unresolvedLegs: 1 }]}
        categories={categories}
        entries={[ambiguous]}
        isLoading={false}
        subjects={subjects}
      />,
    );
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Legacy FX/ })).toHaveTextContent('Unavailable');
    expect(screen.getByRole('button', { name: /Legacy FX/ })).not.toHaveTextContent('72.00');
  });

  it('does not present an unresolved historical subtotal as a complete balance or chart', () => {
    render(
      <AccountTransactionsView
        account={account}
        balances={[{ accountId: account.id, currency: 'USD', knownBalanceCents: 125800, unresolvedLegs: 1 }]}
        categories={categories}
        entries={entries}
        isLoading={false}
        subjects={subjects}
      />,
    );
    expect(screen.getByRole('region', { name: 'Account balance summary' })).toHaveTextContent('Unavailable');
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
    expect(screen.getByText('Salary')).toBeInTheDocument();
  });
  it('scrubs the interactive balance chart with the keyboard', () => {
    render(
      <AccountTransactionsView
        account={account}
        balances={[{ accountId: account.id, currency: 'USD', knownBalanceCents: 125800, unresolvedLegs: 0 }]}
        categories={categories}
        entries={entries}
        isLoading={false}
        subjects={subjects}
        onOpenEntry={vi.fn()}
      />,
    );

    const slider = screen.getByRole('slider', { name: 'Ledger balance trend' });
    // Zero movement plus four entries yields five data points (indices 0-4).
    expect(slider).toHaveAttribute('aria-valuemax', '4');
    expect(slider).toHaveAttribute('aria-valuenow', '4');
    expect(slider).toHaveAttribute('aria-valuetext', expect.stringContaining('$258.00'));

    fireEvent.focus(slider);
    fireEvent.keyDown(slider, { key: 'Home' });
    expect(slider).toHaveAttribute('aria-valuenow', '0');
    expect(screen.getByText('Opening balance')).toBeInTheDocument();
    expect(screen.getByText('$0.00')).toBeInTheDocument();

    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(slider).toHaveAttribute('aria-valuenow', '1');
    expect(screen.getByText('Jun 10, 2026')).toBeInTheDocument();
    expect(screen.getByText('2026-06-10T12:00:00Z')).toHaveAttribute('datetime', '2026-06-10T12:00:00Z');
    expect(slider).toHaveAttribute('aria-valuetext', expect.stringContaining('2026-06-10T12:00:00Z'));
    expect(screen.getByText('$70.00')).toBeInTheDocument();
    expect(screen.getByText('+$70.00')).toBeInTheDocument();
    // aria-valuetext mirrors the visible tooltip, including the per-point change for screen readers.
    expect(slider).toHaveAttribute('aria-valuetext', expect.stringContaining('+$70.00'));

    // Blurring returns the chart to its latest-balance resting state and hides the tooltip.
    fireEvent.blur(slider);
    expect(slider).toHaveAttribute('aria-valuenow', '4');
    expect(screen.queryByText('Opening balance')).not.toBeInTheDocument();
  });

  it('shows historical zero without adding it as a posting or chart point', () => {
    const zero: Entry = {
      ...entries[0]!,
      id: 'historical-zero',
      informational: true,
      amountCents: 0,
      note: 'Historical zero',
    };
    render(
      <AccountTransactionsView
        account={account}
        balances={[{ accountId: account.id, currency: 'USD', knownBalanceCents: 125000, unresolvedLegs: 0 }]}
        categories={categories}
        entries={[entries[0]!, zero]}
        isLoading={false}
        subjects={subjects}
      />,
    );
    expect(screen.getByRole('slider')).toHaveAttribute('aria-valuemax', '1');
    expect(screen.getByRole('button', { name: /Historical zero/ })).toHaveTextContent(
      'Historical record · no money movement',
    );
  });

  it('filters account entries through source and destination transfer accounts', () => {
    expect(accountEntries(account.id, entries).map((entry) => entry.id)).toEqual([
      'entry-income',
      'entry-rent',
      'entry-transfer-out',
      'entry-transfer-in',
    ]);
    expect(accountEntries(transferTarget.id, entries).map((entry) => entry.id)).toEqual([
      'entry-transfer-out',
      'entry-transfer-in',
    ]);
  });
});

describe('TransactionSearchView', () => {
  it('matches account-scoped transactions by parent category, amount, and historical subject', () => {
    const onOpenEntry = vi.fn();
    render(<ControlledTransactionSearchView onOpenEntry={onOpenEntry} query="" />);

    fireEvent.change(screen.getByRole('textbox', { name: 'Search transactions' }), { target: { value: 'housing' } });
    expect(screen.getByText('Landlord')).toBeInTheDocument();

    fireEvent.change(screen.getByRole('textbox', { name: 'Search transactions' }), { target: { value: '12' } });
    expect(screen.getByText('Landlord')).toBeInTheDocument();

    fireEvent.change(screen.getByRole('textbox', { name: 'Search transactions' }), {
      target: { value: 'family shared' },
    });
    expect(screen.getByText('Landlord')).toBeInTheDocument();

    expect(screen.getByText(/Family shared/)).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Search transactions' }), { target: { value: 'user-1' } });
    expect(screen.queryByText('Landlord')).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox', { name: 'Search transactions' }), {
      target: { value: 'family shared' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Landlord/ }));
    expect(onOpenEntry).toHaveBeenCalledWith('entry-rent');
  });
});

function ControlledTransactionSearchView({
  onOpenEntry,
  query: initialQuery,
}: {
  onOpenEntry: (entryId: string) => void;
  query: string;
}) {
  const [query, setQuery] = useState(initialQuery);

  return (
    <TransactionSearchView
      accounts={[account, transferTarget]}
      categories={categories}
      entries={[entries[1]!]}
      error=""
      isLoading={false}
      subjects={subjects}
      onClose={() => undefined}
      onOpenEntry={onOpenEntry}
      onQueryChange={setQuery}
      query={query}
      title="Search Checking"
    />
  );
}
