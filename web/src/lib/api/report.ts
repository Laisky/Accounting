import { apiRequest } from '@/lib/apiClient';
import { useQuery } from '@tanstack/react-query';

export type ReportGroup = { id: string; amountCents: number; count: number };
export type ReportSection = {
  flow: 'all' | 'income' | 'expense' | 'balance';
  items: ReportGroup[];
  top: ReportGroup[];
  totalCents: number;
  denominator: number;
  count: number;
  groupCount: number;
  conversionIssueCount: number;
};
export type ReportAggregate = {
  sections: ReportSection[];
  buckets: { id: string; incomeCents: number; expenseCents: number; count: number }[];
  historyCount: number;
  informationalCount: number;
  unknownValuationCount: number;
  page: number;
  pageSize: number;
};
export type ReportFilters = {
  from: string;
  before: string;
  dimension: string;
  currency: string;
  subject: string;
  page: number;
};

export async function fetchReport(
  bookId: string,
  filters: ReportFilters,
  signal?: AbortSignal,
): Promise<ReportAggregate> {
  const query = new URLSearchParams({ ...filters, page: String(filters.page) });
  return apiRequest<ReportAggregate>('/api/v1/books/' + encodeURIComponent(bookId) + '/report?' + query.toString(), {
    signal,
  });
}

export function useReportQuery(bookId: string, filters: ReportFilters, enabled: boolean, rateRevision?: string) {
  return useQuery({
    enabled: Boolean(bookId) && enabled,
    queryKey: ['reports', bookId, filters, rateRevision],
    queryFn: ({ signal }) => fetchReport(bookId, filters, signal),
    staleTime: 60_000,
  });
}
