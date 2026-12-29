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
  const onUpdateEntry = vi.fn<(entryId: string, input: EntryUpdateInput) => Promise<void>>(async () => undefined);
  const onDeleteEntry = vi.fn(async () => undefined);
  render(
    <EntryDetailView
      accounts={accounts}
      books={[]}
      categories={[]}
      entry={detailEntry}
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
  it('preserves full timestamp precision in detail and leaves the stored instant unchanged on metadata-only save', () => {
    const occurredAt = '2026-07-01T08:45:02.123456789-04:00';
    const createdAt = '2026-07-01T17:20:03.123456Z';
    const { onUpdateEntry } = renderDetail({ ...entry, occurredAt, createdAt });
    const expected = '2026-07-01T12:45:02.123456789Z';
    expect(screen.getAllByTitle(expected)).toHaveLength(2);
    expect(screen.getByTitle(createdAt)).toHaveAttribute('datetime', createdAt);
    fireEvent.click(screen.getByRole('button', { name: 'Edit details' }));
    const input = screen.getByLabelText(/Time for/);
    expect(input).toHaveAttribute('title', expected);
    fireEvent.click(screen.getByRole('button', { name: 'Save details' }));
    expect(onUpdateEntry.mock.calls[0]?.[1]).not.toHaveProperty('occurredAt');
    fireEvent.change(input, { target: { value: '2026-07-01T09:30' } });
    expect(input).toHaveAttribute('title', new Date('2026-07-01T09:30').toISOString());
    fireEvent.click(screen.getByRole('button', { name: 'Save details' }));
    expect(onUpdateEntry).toHaveBeenLastCalledWith(
      entry.id,
      expect.objectContaining({ occurredAt: new Date('2026-07-01T09:30').toISOString() }),
    );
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
  it('edits independent native currencies on a known transfer and preserves facts for metadata-only saves', () => {
    const wallet = { ...account, currencies: ['USD', 'CAD'] };
    const transfer: Entry = {
      ...entry,
      subjectId: active.id,
      type: 'transfer',
      accountId: wallet.id,
      destinationAccountId: wallet.id,
      amountCents: 1000,
      transactionCurrency: 'USD',
      accountCurrency: 'USD',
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
    const { onUpdateEntry } = renderDetail(transfer, [wallet]);
    fireEvent.click(screen.getByRole('button', { name: 'Edit details' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save details' }));
    expect(onUpdateEntry.mock.calls[0]?.[1]).not.toHaveProperty('transferLegs');
    expect(onUpdateEntry.mock.calls[0]?.[1]).not.toHaveProperty('accountCurrency');
    fireEvent.change(screen.getByRole('textbox', { name: /Amount for/ }), { target: { value: '20' } });
    fireEvent.change(screen.getByLabelText('Incoming amount'), { target: { value: '28' } });
    expect(screen.getByRole('button', { name: 'Save details' })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /confirm these amounts/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save details' }));
    expect(onUpdateEntry).toHaveBeenLastCalledWith(
      entry.id,
      expect.objectContaining({
        accountId: wallet.id,
        destinationAccountId: wallet.id,
        accountCurrency: 'USD',
        transactionCurrency: 'USD',
        amountCents: 2000,
        transferLegs: {
          sourceAmountCents: 2000,
          sourceCurrency: 'USD',
          destinationAmountCents: 2800,
          destinationCurrency: 'CAD',
          reportingAmountCents: 2000,
          reportingCurrency: 'USD',
          feeTreatment: 'none',
          valuationStatus: 'known',
        },
      }),
    );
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
  it('permits metadata-only editing and no undo on source-qualified zero history without an account', () => {
    const { onUpdateEntry } = renderDetail({
      ...entry,
      subjectId: active.id,
      amountCents: 0,
      informational: true,
      accountId: undefined,
    });
    expect(screen.getByText('Historical record · no money movement')).toBeVisible();
    expect(screen.getAllByText(/No account recorded/)).not.toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Edit details' }));
    expect(screen.getByRole('textbox', { name: /Amount for/ })).toBeDisabled();
    const save = screen.getByRole('button', { name: 'Save details' });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    const payload = onUpdateEntry.mock.calls[0]?.[1];
    expect(payload).not.toHaveProperty('amountCents');
    expect(payload).not.toHaveProperty('transactionCurrency');
    expect(payload).not.toHaveProperty('accountId');
    fireEvent.click(screen.getByRole('button', { name: 'Delete transaction' }));
    expect(screen.getByRole('dialog')).toHaveTextContent('cannot be restored by undo');
  });
});
