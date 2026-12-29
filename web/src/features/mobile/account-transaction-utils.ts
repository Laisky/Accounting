import { type Entry } from '@/lib/api/ledger';

// accountEntries receives entries and returns only those that affect the selected account.
export function accountEntries(accountId: string, entries: Entry[]): Entry[] {
  return entries.filter((entry) => entry.accountId === accountId || entry.destinationAccountId === accountId);
}

// Explicit transfers carry two independent native principal amounts. Do not
// interpret the legacy transaction amount as the destination amount.
export function explicitAccountLeg(accountId: string, entry: Entry): { cents: number; currency: string } | undefined {
  const legs = entry.transferLegs;
  if (!legs) return undefined;
  if (entry.accountId === accountId) return { cents: -legs.sourceAmountCents, currency: legs.sourceCurrency };
  if (entry.destinationAccountId === accountId)
    return { cents: legs.destinationAmountCents, currency: legs.destinationCurrency };
  return undefined;
}
