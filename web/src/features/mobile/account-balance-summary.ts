import { convertCurrencyAmountCents } from '@/lib/money';

export type NativeBalance = {
  currency: string;
  balanceCents?: number;
  unresolvedLegs?: number;
};

export type NativeTotal = {
  currency: string;
  cents: number;
};

export type BalanceSummary = {
  converted?: number;
  native: NativeTotal[];
  incomplete: number;
};

// Aggregate native currency subtotals first. Current FX converts only verified,
// complete native balances; it cannot recover an unknown historical posting.
export function summarizeAccountBalances(
  accounts: NativeBalance[],
  displayCurrency: string,
  rates: Map<string, number>,
  kind: 'net' | 'assets' | 'liabilities' = 'net',
): BalanceSummary {
  const totals = new Map<string, bigint>();
  let incomplete = 0;
  for (const account of accounts) {
    if (account.unresolvedLegs !== 0 || !Number.isSafeInteger(account.balanceCents)) {
      incomplete++;
    }
    if (!Number.isSafeInteger(account.balanceCents)) continue;
    const amount = account.balanceCents!;
    const filtered = kind === 'assets' ? Math.max(0, amount) : kind === 'liabilities' ? Math.max(0, -amount) : amount;
    totals.set(account.currency, (totals.get(account.currency) ?? 0n) + BigInt(filtered));
  }
  const native: NativeTotal[] = [];
  let converted = 0;
  let canConvert = incomplete === 0;
  for (const [currency, cents] of totals) {
    const amount = Number(cents);
    if (!Number.isSafeInteger(amount)) {
      incomplete++;
      canConvert = false;
      continue;
    }
    native.push({ currency, cents: amount });
    const value = amount === 0 ? 0 : convertCurrencyAmountCents(amount, currency, displayCurrency, rates);
    if (value === null || !Number.isSafeInteger(value) || !Number.isSafeInteger(converted + value)) {
      canConvert = false;
      continue;
    }
    converted += value;
  }
  native.sort((a, b) => a.currency.localeCompare(b.currency));
  return { native, incomplete, converted: canConvert ? converted : undefined };
}
