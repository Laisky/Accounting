import type { Account } from '@/lib/api/ledger';

export function enabledAccountCurrencies(account: Account | undefined): string[] {
  if (!account) return [];
  const currencies = (account as Account & { currencies?: string[] }).currencies ?? [];
  return [...new Set([account.currency, ...currencies])];
}
