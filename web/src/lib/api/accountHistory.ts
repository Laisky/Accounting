import { apiRequest } from '@/lib/apiClient';
import type { Entry } from './ledger';

export type AccountHistoryPoint = { occurredAt: string; deltaCents: number | null; balanceCents: number };
export type AccountHistoryRow = { entry: Entry; deltaCents: number | null; balanceCents: number };
export type AccountHistoryMonth = {
  id: string;
  incomeCents: number;
  expenseCents: number;
  endingBalanceCents: number;
  count: number;
};
export type AccountHistory = {
  incomeCents: number;
  expenseCents: number;
  unknownCount: number;
  chart: AccountHistoryPoint[];
  chartCount: number;
  months: AccountHistoryMonth[];
  monthCount: number;
  monthPage: number;
  month: string;
  rows: AccountHistoryRow[];
  rowCount: number;
  rowPage: number;
};

export function accountHistoryKey(
  bookId: string,
  accountId: string,
  currency: string,
  monthPage: number,
  month: string,
  rowPage: number,
) {
  return ['books', bookId, 'entries', 'account-history', accountId, currency, monthPage, month, rowPage] as const;
}
export function fetchAccountHistory(
  bookId: string,
  accountId: string,
  currency: string,
  monthPage = 1,
  month = '',
  rowPage = 1,
  signal?: AbortSignal,
): Promise<AccountHistory> {
  const params = new URLSearchParams({
    account_id: accountId,
    currency,
    month_page: String(monthPage),
    row_page: String(rowPage),
  });
  if (month) params.set('month', month);
  return apiRequest<AccountHistory>(`/api/v1/books/${encodeURIComponent(bookId)}/account-history?${params}`, {
    signal,
  });
}
