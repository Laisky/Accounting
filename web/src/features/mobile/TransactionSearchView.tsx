import { Search, X } from 'lucide-react';
import { useImeInput } from '@/hooks/useImeInput';
import type { TFunction } from 'i18next';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Timestamp } from '@/components/Timestamp';
import { utcTimestamp } from '@/lib/timestamp';
import { type Account, type BookSubject, type Category, type Entry } from '@/lib/api/ledger';
import { formatEntryNativeAmount, formatMoney } from '@/lib/money';
import { EntryNativeAmount } from './EntryNativeAmount';
import { subjectName } from './subject-label';
import './transaction-search.css';

type TransactionSearchViewProps = {
  accounts: Account[];
  categories: Category[];
  entries: Entry[];
  isLoading: boolean;
  error: string;
  subjects: BookSubject[];
  onClose: () => void;
  onOpenEntry?: (entryId: string) => void;
  onQueryChange: (query: string) => void;
  query: string;
  title?: string;
};

// TransactionSearchView receives ledger entries and returns a searchable mobile transaction panel.
export function TransactionSearchView({
  accounts,
  categories,
  entries,
  error,
  isLoading,
  subjects,
  onClose,
  onOpenEntry,
  onQueryChange,
  query,
  title,
}: TransactionSearchViewProps) {
  const { t } = useTranslation();
  const searchInput = useImeInput(query, onQueryChange);
  const results = useMemo(
    () => filterEntries(entries, accounts, categories, subjects, query),
    [accounts, categories, entries, subjects, query],
  );

  return (
    <section className="tabPanel transactionSearchPanel" aria-label={title ?? t('mobile.search.title')}>
      <div className="transactionSearchHeader">
        <div>
          <p>{t('mobile.search.eyebrow')}</p>
          <h1>{title ?? t('mobile.search.title')}</h1>
        </div>
        <button type="button" aria-label={t('mobile.search.close')} onClick={onClose}>
          <X size={22} />
        </button>
      </div>

      <label className="transactionSearchBox">
        <Search size={18} />
        <input
          autoFocus
          aria-label={t('mobile.search.input')}
          placeholder={t('mobile.search.placeholder')}
          {...searchInput}
        />
      </label>

      {error ? <p className="mobileSearchMessage mobileSearchMessageError">{error}</p> : null}
      {isLoading ? <p className="mobileSearchMessage">{t('mobile.search.loading')}</p> : null}

      {!isLoading && !error ? (
        results.length ? (
          <ul className="transactionSearchResults" aria-label={t('mobile.search.results')}>
            {results.map((entry) => {
              const title = entryTitle(entry, categories, t);
              const account = accounts.find((item) => item.id === entry.accountId);
              return (
                <li key={entry.id}>
                  <button
                    type="button"
                    className="transactionSearchResultButton"
                    aria-label={t('mobile.transactions.openEntry', { title })}
                    aria-description={utcTimestamp(entry.occurredAt)}
                    onClick={() => onOpenEntry?.(entry.id)}
                  >
                    <div>
                      <strong>{title}</strong>
                      <span>
                        <Timestamp value={entry.occurredAt}>{formatEntryTime(entry.occurredAt)}</Timestamp>
                        {' / '}
                        {t('mobile.search.resultMeta', {
                          account:
                            account?.name ??
                            t(
                              entry.informational && !entry.accountId
                                ? 'mobile.transactions.noAccountRecorded'
                                : 'mobile.transactions.accountFallback',
                            ),

                          type:
                            entry.type === 'refund'
                              ? t('mobile.transactions.expenseRefund')
                              : transactionTypeLabel(entry.type, t),
                        })}{' '}
                        / {subjectName(entry.subjectId, subjects, t('mobile.subjects.unknown'))}
                      </span>
                      {entry.informational ? <span>{t('mobile.transactions.informational')}</span> : null}
                      {entry.transferLegs?.valuationStatus === 'unknown' ? (
                        <span>{t('mobile.transactions.unvalued')}</span>
                      ) : null}
                    </div>
                    <EntryNativeAmount entry={entry} />
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="emptyState">{query ? t('mobile.search.noResults') : t('mobile.search.empty')}</p>
        )
      ) : null}
    </section>
  );
}

// filterEntries receives entries, ledger dimensions, and a query, and returns matching entries.
function filterEntries(
  entries: Entry[],
  accounts: Account[],
  categories: Category[],
  subjects: BookSubject[],
  query: string,
): Entry[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) {
    return sortEntries(entries);
  }

  return sortEntries(
    entries.filter((entry) => {
      const account = accounts.find((item) => item.id === entry.accountId);
      const destinationAccount = accounts.find((item) => item.id === entry.destinationAccountId);
      const category = categories.find((item) => item.id === entry.categoryId);
      const parentCategory = categories.find((item) => item.id === category?.parentId);
      const subject = subjects.find((item) => item.id === entry.subjectId);
      const haystack = [
        entry.note,
        entry.merchant,
        entry.type,
        entry.transactionCurrency,
        String(entry.amountCents / 100),
        formatMoney(entry.amountCents, entry.transactionCurrency),
        formatEntryNativeAmount(entry),
        account?.name,
        destinationAccount?.name,
        parentCategory?.name,
        category?.name,
        subject?.name,
        ...(entry.tags ?? []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();

      return haystack.includes(normalized);
    }),
  );
}

// entryTitle receives an entry and categories and returns a compact search result title.
function entryTitle(entry: Entry, categories: Category[], t: TFunction): string {
  const category = categories.find((item) => item.id === entry.categoryId);
  return entry.note || entry.merchant || category?.name || transactionTypeLabel(entry.type, t);
}

// transactionTypeLabel maps supported ledger types without exposing raw internal identifiers.
function transactionTypeLabel(type: string, t: TFunction): string {
  return t('mobile.transactions.types.' + type, { defaultValue: t('mobile.transactions.types.unknown') });
}

// formatEntryTime receives an ISO timestamp and returns compact UTC date text for search results.
function formatEntryTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: '2-digit',
    timeZone: 'UTC',
  }).format(date);
}

// sortEntries receives entries and returns them newest first for search review.
function sortEntries(entries: Entry[]): Entry[] {
  return [...entries].sort((left, right) => new Date(right.occurredAt).getTime() - new Date(left.occurredAt).getTime());
}
