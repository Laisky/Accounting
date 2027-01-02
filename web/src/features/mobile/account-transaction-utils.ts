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

// A physical account can have both transfer legs, each in its own native currency.
// An ordinary historical conversion without a frozen native amount must remain unknown.
export function accountCurrencyMovement(
  accountId: string,
  currency: string,
  accountDefault: string,
  entry: Entry,
  enabledCurrencies: string[] = [accountDefault],
): number | null | undefined {
  const source = entry.accountId === accountId;
  const destination = entry.type === 'transfer' && entry.destinationAccountId === accountId;
  if (!source && !destination) return undefined;
  if (entry.informational) {
    return currency === (entry.accountCurrency || entry.transactionCurrency || accountDefault) ? 0 : undefined;
  }
  const legs = entry.transferLegs;
  if (legs) {
    let touched = false;
    let cents = 0;
    if (source && legs.sourceCurrency === currency) {
      touched = true;
      cents -= legs.sourceAmountCents;
    }
    if (destination && legs.destinationCurrency === currency) {
      touched = true;
      cents += legs.destinationAmountCents;
    }
    return touched ? cents : undefined;
  }
  if (source && destination) return currency === accountDefault ? null : undefined;
  if (destination) {
    // Old transfers lacked explicit destination evidence. Preserve its default-currency
    // historical slot, never infer a foreign receipt from the source transaction.
    const nativeDestination = enabledCurrencies.includes(entry.transactionCurrency)
      ? entry.transactionCurrency
      : accountDefault;
    return currency === nativeDestination
      ? entry.transactionCurrency === currency
        ? Math.abs(entry.amountCents)
        : null
      : undefined;
  }
  const native = entry.accountCurrency || accountDefault;
  if (currency !== native) return undefined;
  if (entry.transactionCurrency !== native) return null;
  const positive = ['income', 'refund', 'reimbursement', 'borrow', 'repayment'].includes(entry.type);
  return positive ? Math.abs(entry.amountCents) : -Math.abs(entry.amountCents);
}
