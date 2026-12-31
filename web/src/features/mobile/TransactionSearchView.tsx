import { Search, X } from 'lucide-react';
import { useImeInput } from '@/hooks/useImeInput';
import type { TFunction } from 'i18next';
import { useState } from 'react';
import { Button } from '@/components/ui';
import { useTranslation } from 'react-i18next';
import { Timestamp } from '@/components/Timestamp';
import { utcTimestamp } from '@/lib/timestamp';
import { type Account, type BookSubject, type Category, type Entry } from '@/lib/api/ledger';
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
  hasMore?: boolean;
  hasPrevious?: boolean;
  onPrevious?: () => void;
  onMore?: () => void;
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
  hasMore,
  hasPrevious,
  onPrevious,
  onMore,
}: TransactionSearchViewProps) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState(query);
  const searchInput = useImeInput(draft, setDraft);
  const results = entries;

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

      <form
        className="transactionSearchForm"
        onSubmit={(event) => {
          event.preventDefault();
          onQueryChange(draft.trim());
        }}
      >
        <label className="transactionSearchBox">
          <Search size={18} />
          <input
            autoFocus
            maxLength={200}
            aria-label={t('mobile.search.input')}
            placeholder={t('mobile.search.placeholder')}
            {...searchInput}
          />
        </label>
        <Button type="submit" disabled={!draft.trim() && !query}>
          {t('mobile.search.submit')}
        </Button>
      </form>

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
      {(hasMore || hasPrevious) && !isLoading && !error ? (
        <div className="listFooter">
          {hasPrevious ? (
            <Button variant="secondary" onClick={onPrevious}>
              {t('mobile.search.previous')}
            </Button>
          ) : null}
          {hasMore ? (
            <Button variant="secondary" onClick={onMore}>
              {t('mobile.transactions.feedMore')}
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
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
