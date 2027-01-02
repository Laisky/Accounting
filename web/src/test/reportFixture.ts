import type { Account, BookSubject, Category, Entry } from '@/lib/api/ledger';
import type { ReportAggregate, ReportFilters, ReportSection } from '@/lib/api/report';
import {
  buildRankedItems,
  buildDimensionFlowSections,
  buildSubjectFlowSections,
  buildTrendData,
  filterEntries,
  entriesInPeriod,
  type ReportTab,
} from '@/features/reports/reportWorkspaceModel';
import { convertEntryCashflowCents } from '@/lib/money';
import type { TFunction } from 'i18next';

export function fixtureReport(
  entries: Entry[],
  filters: ReportFilters,
  categories: Category[],
  accounts: Account[],
  subjects: BookSubject[],
): ReportAggregate {
  const t = ((key: string) => key) as TFunction;
  const mode = Date.parse(filters.before) - Date.parse(filters.from) > 32 * 86400000 ? 'year' : 'month';
  const date = new Date(filters.from);
  const actual = entriesInPeriod(
    entries.filter((entry) => !filters.subject || entry.subjectId === filters.subject),
    mode,
    date,
  );
  const tab = filters.dimension as ReportTab;
  const rates = new Map([
    ['USD', 1],
    ['CNY', 7.1],
  ]);
  const sections: ReportSection[] = (['all', 'income', 'expense', 'balance'] as const).map((flow) => {
    const selected = filterEntries(actual, flow === 'balance' ? 'all' : flow, mode, date);
    let rows;
    if (tab === 'subject') {
      const group = buildSubjectFlowSections(t, actual, subjects, mode, date, filters.currency, rates);
      rows = group.find((item) => item.flow === (flow === 'all' ? 'balance' : flow))?.items.slice(1) ?? [];
    } else if (flow === 'balance' && (tab === 'category' || tab === 'subcategory')) {
      rows =
        buildDimensionFlowSections(t, actual, tab, categories, accounts, mode, date, filters.currency, rates).find(
          (item) => item.flow === flow,
        )?.items ?? [];
    } else {
      rows = buildRankedItems(t, selected, tab, categories, accounts, filters.currency, rates);
    }
    const normalized = rows.map(({ id, amountCents, count }) => ({ id, amountCents, count }));
    return {
      flow,
      items: normalized.slice((filters.page - 1) * 100, filters.page * 100),
      top: normalized.slice(0, 8),
      count: selected.length,
      groupCount: rows.length,
      totalCents: rows.reduce((total, item) => total + item.amountCents, 0),
      denominator: rows.reduce((total, item) => total + Math.abs(item.amountCents), 0),
      conversionIssueCount: selected.filter(
        (entry) => convertEntryCashflowCents(entry, filters.currency, rates) === null,
      ).length,
    };
  });
  const trend = buildTrendData(actual, mode, date, filters.currency, rates);
  return {
    sections,
    buckets: trend.rows.map(({ id, incomeCents, expenseCents, count }) => ({ id, incomeCents, expenseCents, count })),
    historyCount: actual.length,
    informationalCount: actual.filter((e) => e.informational).length,
    unknownValuationCount: actual.filter((e) => e.transferLegs?.valuationStatus === 'unknown').length,
    page: filters.page,
    pageSize: 100,
  };
}
