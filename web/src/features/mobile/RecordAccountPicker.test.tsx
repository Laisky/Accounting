import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { type Account } from '@/lib/api/ledger';
import { enabledAccountCurrencies } from '@/lib/accountCurrencies';
import { RecordAccountPicker } from './RecordAccountPicker';

function account(id: string, name: string, type: string, currency: string, currencies: string[]): Account {
  return {
    id,
    name,
    type,
    currency,
    currencies,
    userId: 'user',
    groupId: 'group',
    openingBalanceCents: 0,
    createdAt: '2026-07-01T00:00:00Z',
    updatedAt: '2026-07-01T00:00:00Z',
  };
}

describe('Record account picker', () => {
  const travel = account('travel', 'Travel wallet', 'cash', 'USD', ['CAD', 'USD', 'CAD']);
  const savings = account('savings', 'Family savings', 'savings', 'CAD', ['CAD']);
  const unknown = account('other', 'Other wallet', 'custom', 'EUR', ['EUR']);
  const wallet = account('wallet', 'Daily wallet', 'cash', 'USD', ['USD']);

  it('lists frequent accounts above complete collapsed type groups, preserves selection, and supports currency/type/name search', () => {
    const onSelect = vi.fn();
    render(
      <RecordAccountPicker
        accounts={[wallet, travel, savings, unknown]}
        usage={[
          { accountId: 'travel', count: 5 },
          { accountId: 'missing', count: 3 },
          { accountId: 'savings', count: 0 },
        ]}
        selectedId="travel"
        onSelect={onSelect}
      />,
    );
    const frequent = screen.getByLabelText('Frequently used');
    const selected = within(frequent).getByRole('button', { name: /Travel wallet/ });
    expect(selected).toHaveAttribute('aria-pressed', 'true');
    expect(selected).toHaveTextContent('USD · CAD');
    expect(screen.getAllByRole('button', { name: /Travel wallet/ })).toHaveLength(2);
    const cash = screen.getByLabelText('Cash');
    const other = screen.getByLabelText('Other accounts');
    expect(cash).not.toHaveAttribute('open');
    expect(other).not.toHaveAttribute('open');
    expect(within(cash).getByText('Daily wallet')).toBeInTheDocument();
    expect(within(other).getByText('Other wallet')).toBeInTheDocument();

    const search = screen.getByRole('textbox', { name: 'Search accounts' });
    fireEvent.change(search, { target: { value: ' cAd ' } });
    expect(screen.getAllByRole('button')).toHaveLength(2);
    const option = screen.getByRole('button', { name: /Family savings/ });
    expect(option).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(option);
    expect(onSelect).toHaveBeenCalledWith(savings);
    fireEvent.change(search, { target: { value: 'Savings' } });
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.change(search, { target: { value: 'other wallet' } });
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('button')).toHaveTextContent('Other wallet');
    fireEvent.change(search, { target: { value: 'nonexistent' } });
    expect(screen.getByText('No matching accounts')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('orders the default currency first, deduplicates enabled currencies and treats no selected account as empty', () => {
    expect(enabledAccountCurrencies(travel)).toEqual(['USD', 'CAD']);
    expect(enabledAccountCurrencies(account('empty', 'Empty', 'cash', 'EUR', []))).toEqual(['EUR']);
    expect(enabledAccountCurrencies(undefined)).toEqual([]);
  });
});
