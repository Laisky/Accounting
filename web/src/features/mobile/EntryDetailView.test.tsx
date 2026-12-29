import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Account, BookMember, BookSubject, Entry, EntryUpdateInput } from '@/lib/api/ledger';
import { EntryDetailView } from './EntryDetailView';

const timestamp = '2026-07-01T00:00:00Z';
const account: Account = {
  id: 'wallet',
  userId: 'actor',
  groupId: 'cash',
  name: 'Wallet',
  type: 'cash',
  currency: 'USD',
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

function renderDetail() {
  const onUpdateEntry = vi.fn<(entryId: string, input: EntryUpdateInput) => Promise<void>>(async () => undefined);
  const onDeleteEntry = vi.fn(async () => undefined);
  render(
    <EntryDetailView
      accounts={[account]}
      books={[]}
      categories={[]}
      entry={entry}
      isLoading={false}
      isSaving={false}
      members={[actor]}
      subjects={[subject, active, otherArchived]}
      onUpdateEntry={onUpdateEntry}
      onDeleteEntry={onDeleteEntry}
    />,
  );
  return { onUpdateEntry, onDeleteEntry };
}

describe('EntryDetailView subject attribution', () => {
  it('shows the archived subject independently of the audit recorder', () => {
    renderDetail();
    expect(screen.getByText('Family shared')).toBeVisible();
    expect(screen.getByText('Actual recorder')).toBeVisible();
    expect(screen.getByText('Recorded by').parentElement).toHaveTextContent('Actual recorder');
    expect(screen.getByText('Subject').parentElement).toHaveTextContent('Family shared');
  });
  it('warns that deletion cannot be undone for an archived subject', () => {
    renderDetail();
    fireEvent.click(screen.getByRole('button', { name: 'Delete transaction' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete this transaction?' });
    expect(dialog).toHaveTextContent('Deletion cannot be undone');
    expect(dialog).not.toHaveTextContent('You can undo');
  });

  it('retains the original archived subject when other details change, and permits explicit reassignment only to active subjects', async () => {
    const { onUpdateEntry } = renderDetail();
    fireEvent.click(screen.getByRole('button', { name: 'Edit details' }));
    const select = screen.getByRole('combobox', { name: 'Subject' });
    expect(select).toHaveValue(subject.id);
    expect(within(select).queryByRole('option', { name: /Other archived/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save details' }));
    expect(onUpdateEntry).toHaveBeenCalledTimes(1);
    expect(onUpdateEntry.mock.calls[0]?.[1]).not.toHaveProperty('subjectId');
    fireEvent.change(select, { target: { value: active.id } });
    fireEvent.click(screen.getByRole('button', { name: 'Save details' }));
    expect(onUpdateEntry).toHaveBeenLastCalledWith(entry.id, expect.objectContaining({ subjectId: active.id }));
  });
});
