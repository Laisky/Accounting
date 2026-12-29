import { Package } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Button, EmptyState } from '@/components/ui';
import { CalendarPeriod, Timestamp } from '@/components/Timestamp';
import { utcTimestamp } from '@/lib/timestamp';
import { type Account, type BookSubject, type Category, type Entry, type LedgerSummary } from '@/lib/api/ledger';
import { convertEntryCashflowCents, entryCashflow, formatMoney } from '@/lib/money';
import { EntryNativeAmount } from './EntryNativeAmount';
import { subjectName } from './subject-label';

type HomeViewProps = {
  accounts: Account[];
  bookName: string;
  categories: Category[];
  currencyCode: string;
  entries: Entry[];
  monthlyExpense?: number | null;
  feedLoading?: boolean;
  feedError?: boolean;
  feedLoadingMore?: boolean;
  feedHasMore?: boolean;
  onLoadMore?: () => void;
  onRetry?: () => void;
  onOpenEntry?: (entryId: string) => void;
  onRecordEntry?: () => void;
  rateIndex: Map<string, number>;
  summary: LedgerSummary;
  subjects: BookSubject[];
};

type EntryDayGroup = {
  id: string;
  label: string;
  incomeCents: number;
  expenseCents: number;
  entries: Entry[];
};

// HomeView receives the current ledger snapshot and returns the mobile transaction feed.
export function HomeView({
  accounts,
  bookName,
  categories,
  currencyCode,
  entries,
  monthlyExpense,
  feedLoading,
  feedError,
  feedLoadingMore,
  feedHasMore,
  onLoadMore,
  onRetry,
  onOpenEntry,
  onRecordEntry,
  rateIndex,
  summary,
  subjects,
}: HomeViewProps) {
  const { t } = useTranslation();
  const feedSentinel = useRef<HTMLDivElement>(null);
  const loadRef = useRef(onLoadMore);
  useEffect(() => {
    loadRef.current = onLoadMore;
  }, [onLoadMore]);
  useEffect(() => {
    if (
      !feedHasMore ||
      feedLoadingMore ||
      feedError ||
      !feedSentinel.current ||
      typeof IntersectionObserver === 'undefined'
    )
      return;
    const observer = new IntersectionObserver(
      (observations) => {
        if (observations.some((observation) => observation.isIntersecting)) loadRef.current?.();
      },
      { rootMargin: '200px' },
    );
    observer.observe(feedSentinel.current);
    return () => observer.disconnect();
  }, [feedHasMore, feedLoadingMore, feedError, entries.length]);
  const groups = useMemo(() => groupEntriesByDay(entries, currencyCode, rateIndex), [currencyCode, entries, rateIndex]);
  const monthlyExpenseCents = useMemo(
    () =>
      monthlyExpense === undefined ? currentMonthExpenseCents(entries, currencyCode, rateIndex) : (monthlyExpense ?? 0),
    [currencyCode, entries, rateIndex, monthlyExpense],
  );
  const summaryBalanceCents = convertSummaryBalanceCents(summary, currencyCode, rateIndex);
  const budgetTotalCents = Math.max(monthlyExpenseCents, summaryBalanceCents, 0);
  const remainingCents = Math.max(0, budgetTotalCents - monthlyExpenseCents);
  const progress =
    budgetTotalCents > 0 ? Math.max(0, Math.min(100, Math.round((monthlyExpenseCents / budgetTotalCents) * 100))) : 0;

  return (
    <section className="tabPanel homePanel" aria-label={t('mobile.home.title')}>
      <section className="budgetCard" aria-label={t('mobile.budget.title')}>
        {monthlyExpense === null ? (
          <div>
            <h1>{t('mobile.budget.title')}</h1>
            <p role="status">{t('mobile.transactions.monthTotalPending')}</p>
          </div>
        ) : (
          <>
            <div>
              <h1>{t('mobile.budget.title')}</h1>
              <p>
                {t('mobile.budget.remaining')} <strong>{formatMoney(remainingCents, currencyCode)}</strong>
              </p>
            </div>
            <div
              className="budgetTrack"
              role="meter"
              aria-label={t('mobile.budget.title')}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress}
              aria-valuetext={t('mobile.budget.meter', {
                spent: formatMoney(monthlyExpenseCents, currencyCode),
                total: formatMoney(budgetTotalCents, currencyCode),
                percent: progress,
              })}
            >
              <span style={{ width: `${progress}%` }} />
            </div>
            <footer>
              <span>{t('mobile.budget.total', { amount: formatMoney(budgetTotalCents, currencyCode) })}</span>
              <span>{t('mobile.budget.spent', { amount: formatMoney(monthlyExpenseCents, currencyCode) })}</span>
              <b>{progress}%</b>
            </footer>
          </>
        )}
      </section>
      {summary.unknownValuationCount > 0 ? (
        <p className="authStatus">{t('reports.unvaluedTransfers', { value: summary.unknownValuationCount })}</p>
      ) : null}

      <section
        className="transactionList"
        aria-label={t('mobile.transactions.title')}
        aria-busy={feedLoading || feedLoadingMore || undefined}
      >
        {groups.length ? (
          groups.map((group, index) => (
            <article className="dayGroup" key={group.id}>
              <header>
                <CalendarPeriod value={group.id}>{group.label}</CalendarPeriod>
                <b>
                  {t(
                    feedHasMore && index === groups.length - 1
                      ? 'mobile.transactions.loadedDayTotals'
                      : 'mobile.transactions.dayTotals',
                    {
                      income: formatMoney(group.incomeCents, currencyCode),
                      expense: formatMoney(group.expenseCents, currencyCode),
                    },
                  )}
                </b>
              </header>
              <ul>
                {group.entries.map((entry) => {
                  const category = categories.find((item) => item.id === entry.categoryId);
                  const account = accounts.find((item) => item.id === entry.accountId);
                  const title = entry.note || entry.merchant || category?.name || t('mobile.transactions.category');

                  return (
                    <li key={entry.id}>
                      <button
                        type="button"
                        className="transactionRowButton"
                        aria-label={t('mobile.transactions.openEntry', { title })}
                        aria-description={utcTimestamp(entry.occurredAt)}
                        onClick={() => onOpenEntry?.(entry.id)}
                      >
                        <span className="transactionIcon">
                          <Package size={20} />
                        </span>
                        <div>
                          <strong>{title}</strong>
                          <small>
                            <Timestamp value={entry.occurredAt}>{formatEntryTime(entry.occurredAt)}</Timestamp>{' '}
                            {t('mobile.transactions.entryMeta', {
                              account:
                                account?.name ??
                                t(
                                  entry.informational && !entry.accountId
                                    ? 'mobile.transactions.noAccountRecorded'
                                    : 'mobile.transactions.accountFallback',
                                ),
                              book: bookName,
                            })}{' '}
                            / {subjectName(entry.subjectId, subjects, t('mobile.subjects.unknown'))}
                          </small>
                          {entry.informational ? <small>{t('mobile.transactions.informational')}</small> : null}
                          {entry.type === 'refund' ? <small>{t('mobile.transactions.expenseRefund')}</small> : null}
                          {entry.transferLegs?.valuationStatus === 'unknown' ? (
                            <small>{t('mobile.transactions.unvalued')}</small>
                          ) : null}
                        </div>
                        <EntryNativeAmount entry={entry} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </article>
          ))
        ) : feedLoading || feedError ? null : (
          <EmptyState
            icon={<Package size={22} />}
            title={t('mobile.home.emptyTitle')}
            description={t('mobile.home.emptyBody')}
            actionLabel={onRecordEntry ? t('mobile.home.recordCta') : undefined}
            onAction={onRecordEntry}
          />
        )}
        {feedLoading || feedLoadingMore ? (
          <div className="listFooter" role="status">
            {t('mobile.transactions.feedLoading')}
          </div>
        ) : null}
        {feedError ? (
          <div className="listFooter" role="alert">
            {t('mobile.transactions.feedError')}{' '}
            <Button variant="secondary" size="sm" onClick={onRetry}>
              {t('mobile.transactions.feedRetry')}
            </Button>
          </div>
        ) : null}
        {feedHasMore && !feedError ? (
          <div ref={feedSentinel} className="listFooter">
            <Button variant="secondary" size="sm" disabled={feedLoadingMore} onClick={onLoadMore}>
              {t('mobile.transactions.feedMore')}
            </Button>
          </div>
        ) : null}
        {onLoadMore && !feedHasMore && !feedLoading && !feedError && entries.length > 0 ? (
          <div className="listFooter" role="status">
            {t('mobile.transactions.feedEnd')}
          </div>
        ) : null}
      </section>
    </section>
  );
}

// currentMonthExpenseCents receives entries and returns expense cents for the current UTC month.
function currentMonthExpenseCents(entries: Entry[], currencyCode: string, rates: Map<string, number>): number {
  const now = new Date();
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();

  return entries.reduce((sum, entry) => {
    const occurredAt = new Date(entry.occurredAt);
    if (
      entryCashflow(entry) !== 'expense' ||
      occurredAt.getUTCFullYear() !== year ||
      occurredAt.getUTCMonth() !== month
    ) {
      return sum;
    }

    return sum + (convertEntryCashflowCents(entry, currencyCode, rates) ?? 0);
  }, 0);
}

// formatEntryTime receives an ISO timestamp and returns a compact UTC time label.
function formatEntryTime(value: string): string {
  return new Intl.DateTimeFormat('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'UTC',
  }).format(new Date(value));
}

// formatGroupDate receives an ISO date key and returns the transaction group label.
function formatGroupDate(value: string): string {
  return new Intl.DateTimeFormat('en-US', {
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    timeZone: 'UTC',
  }).format(new Date(`${value}T00:00:00Z`));
}

// groupEntriesByDay receives entries and returns descending UTC day groups with daily totals.
function groupEntriesByDay(entries: Entry[], currencyCode: string, rates: Map<string, number>): EntryDayGroup[] {
  const groups = new Map<string, EntryDayGroup>();
  const sorted = [...entries].sort(
    (left, right) => new Date(right.occurredAt).getTime() - new Date(left.occurredAt).getTime(),
  );

  for (const entry of sorted) {
    const id = entry.occurredAt.slice(0, 10);
    const group = groups.get(id) ?? {
      id,
      label: formatGroupDate(id),
      incomeCents: 0,
      expenseCents: 0,
      entries: [],
    };
    const flow = entryCashflow(entry);
    if (flow) {
      const amountCents = convertEntryCashflowCents(entry, currencyCode, rates) ?? 0;
      if (flow === 'income') group.incomeCents += amountCents;
      else group.expenseCents += amountCents;
    }
    group.entries.push(entry);
    groups.set(id, group);
  }

  return [...groups.values()];
}

// convertSummaryBalanceCents receives the API summary and returns balance cents in the display currency when rates are available.
function convertSummaryBalanceCents(summary: LedgerSummary, currencyCode: string, rates: Map<string, number>): number {
  if (summary.currency === currencyCode) {
    return summary.balanceCents;
  }

  const sourceRate = rates.get(summary.currency);
  const targetRate = rates.get(currencyCode);
  if (!sourceRate || !targetRate) {
    return 0;
  }

  return Math.round((summary.balanceCents * targetRate) / sourceRate);
}
