import type { TFunction } from 'i18next';
import { type Entry } from '@/lib/api/ledger';
import { convertCurrencyAmountCents } from '@/lib/money';

// entryDetailTitle receives an entry and returns the localized page title for its cashflow direction.
export function entryDetailTitle(entry: Entry | undefined, fallback: string, t: TFunction): string {
  if (!entry) {
    return fallback;
  }
  if (
    entry.type === 'income' ||
    entry.type === 'refund' ||
    entry.type === 'reimbursement' ||
    entry.type === 'borrow' ||
    entry.type === 'repayment'
  ) {
    return t('mobile.entryDetail.incomeTitle');
  }
  if (entry.type === 'transfer') {
    return t('mobile.entryDetail.transferTitle');
  }

  return t('mobile.entryDetail.expenseTitle');
}

// Source-qualified historical records cannot be recreated through ordinary manual entry creation.
export function entryCanRecreate(entry: Entry): boolean {
  return (
    !entry.informational &&
    entry.transferLegs?.valuationStatus !== 'unknown' &&
    entry.transferLegs?.feeTreatment !== 'unclassified' &&
    (Boolean(entry.transferLegs) ||
      convertCurrencyAmountCents(
        entry.amountCents,
        entry.transactionCurrency,
        entry.accountCurrency,
        new Map(),
        entry.exchangeRate,
      ) !== null)
  );
}

// Mirrors server mutation policy; authorization is rechecked by the backend on Save/Delete.
export function canMutateEntry(role: string | undefined, actorId: string, entry: Entry | undefined): boolean {
  return Boolean(
    entry && (role === 'owner' || role === 'administrator' || (role === 'member' && entry.creatorUserId === actorId)),
  );
}
