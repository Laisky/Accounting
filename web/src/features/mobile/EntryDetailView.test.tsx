import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Account, BookMember, BookSubject, Entry } from '@/lib/api/ledger';
import { EntryDetailView } from './EntryDetailView';
import { SessionProvider } from '@/contexts/SessionContext';

const timestamp = '2026-07-01T00:00:00Z';
const account: Account = {
  id: 'wallet',
  userId: 'actor',
  groupId: 'cash',
  name: 'Wallet',
  type: 'cash',
  currency: 'USD',
  currencies: ['USD'],
  openingBalanceCents: 0,
  sharedBookIds: ['ledger'],
  createdAt: timestamp,
  updatedAt: timestamp,
};
const subject: BookSubject = {
  id: 'archived',
  bookId: 'ledger',
  name: 'Family shared',
  archived: true,
  createdAt: timestamp,
  updatedAt: timestamp,
};
const active: BookSubject = { ...subject, id: 'active', name: 'Child expenses', archived: false };
const otherArchived: BookSubject = { ...subject, id: 'other', name: 'Other archived' };
const actor: BookMember = {
  bookId: 'ledger',
  userId: 'actor',
  role: 'owner',
  displayName: 'Actual recorder',
  createdAt: timestamp,
  updatedAt: timestamp,
};
const entry: Entry = {
  id: 'expense',
  bookId: 'ledger',
  subjectId: subject.id,
  creatorUserId: actor.userId,
  informational: false,
  accountId: account.id,
  type: 'expense',
  amountCents: 1234,
  transactionCurrency: 'USD',
  accountCurrency: 'USD',
  bookReportingCurrency: 'USD',
  occurredAt: timestamp,
  note: 'Fixture expense',
  createdAt: timestamp,
  updatedAt: timestamp,
};

function renderDetail(detailEntry = entry, accounts: Account[] = [account]) {
  const onEdit = vi.fn();
  const onDeleteEntry = vi.fn(async () => undefined);
  render(
    <SessionProvider
      actor={{ userId: actor.userId, email: 'fixture@example.test', status: 'active' }}
      runtimeConfig={null}
      onLogout={async () => undefined}
    >
      <EntryDetailView
        accounts={accounts}
        books={[]}
        categories={[]}
        entry={detailEntry}
        isLoading={false}
        isSaving={false}
        members={[actor]}
        subjects={[subject, active, otherArchived]}
        onEdit={onEdit}
        onDeleteEntry={onDeleteEntry}
      />
    </SessionProvider>,
  );
  return { onEdit, onDeleteEntry };
}

describe('EntryDetailView subject attribution', () => {
  it('shows the archived subject independently of the audit recorder', () => {
    renderDetail();
    expect(screen.getByText('Family shared')).toBeVisible();
    expect(screen.getByText('Actual recorder')).toBeVisible();
    expect(screen.getByText('Recorded by').parentElement).toHaveTextContent('Actual recorder');
    expect(screen.getByText('Subject').parentElement).toHaveTextContent('Family shared');
  });
  it('preserves full timestamp precision and invokes dedicated edit action without inline inputs', () => {
    const occurredAt = '2026-07-01T08:45:02.123456789-04:00';
    const { onEdit } = renderDetail({ ...entry, occurredAt });
    expect(screen.getByTitle('2026-07-01T12:45:02.123456789Z')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Edit details' }));
    expect(onEdit).toHaveBeenCalledOnce();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });
  it('warns that deletion cannot be undone for an archived subject', () => {
    renderDetail();
    fireEvent.click(screen.getByRole('button', { name: 'Delete transaction' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete this transaction?' });
    expect(dialog).toHaveTextContent('Deletion cannot be undone');
    expect(dialog).not.toHaveTextContent('You can undo');
  });

  it('displays native legs and unavailable reporting value without inventing a fee, and refuses undo', () => {
    renderDetail({
      ...entry,
      subjectId: active.id,
      type: 'transfer',
      amountCents: 2200,
      transferLegs: {
        sourceAmountCents: 2200,
        sourceCurrency: 'USD',
        destinationAmountCents: 1000,
        destinationCurrency: 'USD',
        reportingCurrency: 'USD',
        reportingAmountCents: null,
        valuationStatus: 'unknown',
        feeTreatment: 'unclassified',
      },
    });
    expect(screen.getAllByText('$22.00')).not.toHaveLength(0);
    expect(screen.getAllByText('→ $10.00')).not.toHaveLength(0);
    expect(screen.getByText('Reporting value unavailable')).toBeVisible();
    expect(screen.getByText('Not classified: $12.00')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Delete transaction' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('cannot be restored by undo');
  });
  it('keeps zero-value historical detail read-only and refuses undo', () => {
    renderDetail({ ...entry, subjectId: active.id, amountCents: 0, informational: true, accountId: undefined });
    expect(screen.getByText('Historical record · no money movement')).toBeVisible();
    expect(screen.getByText('No account recorded')).toBeVisible();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete transaction' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('cannot be restored by undo');
  });
});
