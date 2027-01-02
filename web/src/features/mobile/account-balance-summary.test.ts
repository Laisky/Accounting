import { describe, expect, it } from 'vitest';
import { summarizeAccountBalances } from './account-balance-summary';

describe('account balance summary', () => {
  const accounts = [
    { currency: 'USD', balanceCents: 10000, unresolvedLegs: 0 },
    { currency: 'CNY', balanceCents: 72000, unresolvedLegs: 0 },
    { currency: 'USD', balanceCents: -1500, unresolvedLegs: 0 },
  ];
  it('preserves independent native sums without current FX and converts only when possible', () => {
    expect(summarizeAccountBalances(accounts, 'USD', new Map())).toEqual({
      native: [
        { currency: 'CNY', cents: 72000 },
        { currency: 'USD', cents: 8500 },
      ],
      incomplete: 0,
      converted: undefined,
    });
    expect(
      summarizeAccountBalances(
        accounts,
        'USD',
        new Map([
          ['USD', 1],
          ['CNY', 7.2],
        ]),
      ),
    ).toMatchObject({ converted: 18500, incomplete: 0 });
    expect(
      summarizeAccountBalances(
        accounts,
        'USD',
        new Map([
          ['USD', 1],
          ['CNY', 7.2],
        ]),
        'assets',
      ).converted,
    ).toBe(20000);
    expect(
      summarizeAccountBalances(
        accounts,
        'USD',
        new Map([
          ['USD', 1],
          ['CNY', 7.2],
        ]),
        'liabilities',
      ).converted,
    ).toBe(1500);
  });
  it('retains known native subtotal, never treats unresolved or unloaded balances as final', () => {
    expect(
      summarizeAccountBalances(
        [{ currency: 'USD', balanceCents: 12500, unresolvedLegs: 2 }, { currency: 'CNY' }],
        'USD',
        new Map(),
      ),
    ).toEqual({
      native: [{ currency: 'USD', cents: 12500 }],
      incomplete: 2,
      converted: undefined,
    });
    expect(summarizeAccountBalances([], 'USD', new Map())).toEqual({ native: [], incomplete: 0, converted: 0 });
  });
  it('does not require exchange rates to represent a true zero balance', () => {
    expect(
      summarizeAccountBalances([{ currency: 'CNY', balanceCents: 0, unresolvedLegs: 0 }], 'USD', new Map()).converted,
    ).toBe(0);
  });
});
