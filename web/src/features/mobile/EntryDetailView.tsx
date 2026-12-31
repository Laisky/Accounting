import { CalendarDays } from 'lucide-react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { EntityLink } from '@/components/EntityLink';
import { Timestamp } from '@/components/Timestamp';
import {
  type Account,
  type BookListItem,
  type BookMember,
  type BookSubject,
  type Category,
  type Entry,
  type EntryUpdateInput,
} from '@/lib/api/ledger';
import { formatMoney } from '@/lib/money';
import { enabledAccountCurrencies } from '@/lib/accountCurrencies';
import { EntryNativeAmount } from './EntryNativeAmount';
import { EntryDetailEditor } from './EntryDetailEditor';
import { subjectName } from './subject-label';
import './entry-detail.css';

type EntryDetailViewProps = {
  accounts: Account[];
  books: BookListItem[];
  categories: Category[];
  entry?: Entry;
  editorOpen?: boolean;
  onEditorOpenChange?: (open: boolean) => void;
  error?: string;
  isLoading: boolean;
  isSaving: boolean;
  members: BookMember[];
  subjects: BookSubject[];
  onDeleteEntry: (entryId: string) => Promise<void>;
  onUpdateEntry: (entryId: string, input: EntryUpdateInput) => Promise<void>;
};

type DetailRow = {
  label: string;
  value: ReactNode;
};

// EntryDetailView receives one ledger entry and returns the mobile bill detail page.
export function EntryDetailView({
  accounts,
  books,
  categories,
  editorOpen,
  onEditorOpenChange,
  entry,
  error,
  isLoading,
  isSaving,
  members,
  subjects,
  onDeleteEntry,
  onUpdateEntry,
}: EntryDetailViewProps) {
  const { t } = useTranslation();

  if (isLoading) {
    return (
      <section className="tabPanel entryDetailPanel" aria-label={t('mobile.entryDetail.title')}>
        <p className="mobileSearchMessage">{t('mobile.entryDetail.loading')}</p>
      </section>
    );
  }

  if (!entry) {
    return (
      <section className="tabPanel entryDetailPanel" aria-label={t('mobile.entryDetail.title')}>
        {error ? <p className="mobileInlineError">{error}</p> : null}
        <p className="emptyState">{t('mobile.entryDetail.notFound')}</p>
      </section>
    );
  }

  const account = accounts.find((item) => item.id === entry.accountId);
  const category = categories.find((item) => item.id === entry.categoryId);
  const parentCategory = categories.find((item) => item.id === category?.parentId);
  const book = books.find((item) => item.id === entry.bookId);
  const title = entryTitle(entry, category, parentCategory, t('mobile.transactions.category'));
  const rows: DetailRow[] = [
    {
      label: t('mobile.entryDetail.time'),
      value: (
        <Timestamp value={entry.occurredAt} focusable>
          {formatDetailDate(entry.occurredAt)}
        </Timestamp>
      ),
    },
    {
      label: t('mobile.entryDetail.account'),
      value: account ? (
        <EntityLink
          kind="account"
          value={account.id}
          bookId={entry.bookId}
          currency={entry.transferLegs?.sourceCurrency || entry.accountCurrency}
        >
          {account.name}
          {entry.type === 'transfer' && entry.transferLegs
            ? ' · ' + entry.transferLegs.sourceCurrency
            : enabledAccountCurrencies(account).length > 1 && entry.accountCurrency
              ? ' · ' + entry.accountCurrency
              : ''}
        </EntityLink>
      ) : (
        t(
          entry.informational && !entry.accountId
            ? 'mobile.transactions.noAccountRecorded'
            : 'mobile.transactions.accountFallback',
        )
      ),
    },
    {
      label: t('mobile.entryDetail.subject'),
      value: subjects.some((subject) => subject.id === entry.subjectId) ? (
        <EntityLink kind="subject" value={entry.subjectId} bookId={entry.bookId}>
          {subjectName(entry.subjectId, subjects, t('mobile.subjects.unknown'))}
        </EntityLink>
      ) : (
        t('mobile.subjects.unknown')
      ),
    },
    {
      label: t('mobile.entryDetail.merchant'),
      value: entry.merchant ? (
        <EntityLink kind="merchant" value={entry.merchant} bookId={entry.bookId}>
          {entry.merchant}
        </EntityLink>
      ) : (
        t('mobile.entryDetail.noMerchant')
      ),
    },
    { label: t('mobile.entryDetail.reimbursement'), value: t('mobile.entryDetail.notReimbursed') },
  ];
  if (entry.informational) {
    rows.push({ label: t('mobile.entryDetail.history'), value: t('mobile.transactions.informational') });
  } else if (entry.type === 'refund') {
    rows.push({ label: t('mobile.entryDetail.history'), value: t('mobile.transactions.expenseRefund') });
  }
  const legs = entry.transferLegs;
  if (entry.type === 'transfer') {
    const destination = accounts.find((item) => item.id === entry.destinationAccountId);
    rows.push({
      label: t('mobile.record.destination'),
      value: destination ? (
        <EntityLink kind="account" value={destination.id} bookId={entry.bookId} currency={legs?.destinationCurrency}>
          {destination.name + (legs ? ' · ' + legs.destinationCurrency : '')}
        </EntityLink>
      ) : (
        t('mobile.transactions.accountFallback')
      ),
    });
  }
  if (legs) {
    rows.push({
      label: t('mobile.entryDetail.reportingValue'),
      value:
        legs.valuationStatus === 'unknown' || legs.reportingAmountCents === null
          ? t('mobile.transactions.unvalued')
          : formatMoney(legs.reportingAmountCents, legs.reportingCurrency),
    });
    if (legs.feeTreatment === 'unclassified') {
      rows.push({
        label: t('mobile.entryDetail.transferDifference'),
        value:
          t('mobile.transactions.unclassifiedDifference') +
          (legs.sourceCurrency === legs.destinationCurrency
            ? ': ' + formatMoney(Math.abs(legs.sourceAmountCents - legs.destinationAmountCents), legs.sourceCurrency)
            : ''),
      });
    }
  }
  const auditRows: DetailRow[] = [
    {
      label: t('mobile.entryDetail.book'),
      value: book ? (
        <EntityLink kind="book" value={book.id} bookId={entry.bookId}>
          {book.name}
        </EntityLink>
      ) : (
        entry.bookId
      ),
    },
    { label: t('mobile.entryDetail.creator'), value: memberName(entry.creatorUserId, members) },
    {
      label: t('mobile.entryDetail.recordedAt'),
      value: (
        <Timestamp value={entry.createdAt} focusable>
          {formatDetailDate(entry.createdAt)}
        </Timestamp>
      ),
    },
  ];

  return (
    <section className="tabPanel entryDetailPanel" aria-label={t('mobile.entryDetail.label', { title })}>
      <section className="entryDetailHero" aria-label={t('mobile.entryDetail.summary')}>
        <span className="transactionIcon">
          <CalendarDays size={21} />
        </span>
        <div>
          <strong>{title}</strong>
          <small>
            {category ? (
              <>
                {parentCategory ? (
                  <>
                    <EntityLink kind="category" value={parentCategory.id} bookId={entry.bookId}>
                      {parentCategory.name}
                    </EntityLink>
                    {' / '}
                  </>
                ) : null}
                <EntityLink kind="category" value={category.id} bookId={entry.bookId}>
                  {category.name}
                </EntityLink>
              </>
            ) : (
              t('mobile.transactions.category')
            )}
          </small>
        </div>
        <EntryNativeAmount entry={entry} />
      </section>

      <section className="entryDetailCard" aria-label={t('mobile.entryDetail.facts')}>
        {rows.map((row) => (
          <div className="entryDetailRow" key={row.label}>
            <span>{row.label}</span>
            <strong>{row.value}</strong>
          </div>
        ))}
      </section>

      <section className="entryDetailCard" aria-label={t('mobile.entryDetail.source')}>
        <div className="entryDetailRow">
          <span>{t('mobile.entryDetail.source')}</span>
          <strong>
            {entry.tags?.length
              ? entry.tags.map((tag, index) => (
                  <span key={tag}>
                    {index ? ', ' : ''}
                    <EntityLink kind="tag" value={tag} bookId={entry.bookId}>
                      {tag}
                    </EntityLink>
                  </span>
                ))
              : t('mobile.entryDetail.manualSource')}
          </strong>
        </div>
      </section>

      <section className="entryDetailNote" aria-label={t('mobile.entryDetail.note')}>
        {entry.note || t('mobile.entryDetail.noNote')}
      </section>

      <ul className="entryDetailEditorList">
        <EntryDetailEditor
          key={entry.id + ':' + entry.updatedAt}
          account={account}
          accounts={accounts}
          categories={categories}
          entry={entry}
          subjects={subjects}
          isBusy={isSaving}
          reportingCurrency={book?.reportingCurrency ?? entry.bookReportingCurrency}
          open={editorOpen}
          onOpenChange={onEditorOpenChange}
          onDeleteEntry={onDeleteEntry}
          onUpdateEntry={onUpdateEntry}
        />
      </ul>

      <footer className="entryDetailAudit">
        {auditRows.map((row) => (
          <p key={row.label}>
            <span>{row.label}</span>
            <strong>{row.value}</strong>
          </p>
        ))}
        <small>{t('mobile.entryDetail.editPolicy')}</small>
      </footer>
    </section>
  );
}

// entryTitle receives an entry and category context, then returns the display title.
function entryTitle(
  entry: Entry,
  category: Category | undefined,
  parentCategory: Category | undefined,
  fallback: string,
): string {
  return entry.note || entry.merchant || categoryPath(category, parentCategory) || fallback;
}

// categoryPath receives an optional category and parent and returns their readable hierarchy.
function categoryPath(category: Category | undefined, parentCategory: Category | undefined): string {
  return [parentCategory?.name, category?.name].filter(Boolean).join(' / ');
}

// memberName receives a user id and members, then returns the display name used in detail rows.
function memberName(userId: string, members: BookMember[]): string {
  const member = members.find((item) => item.userId === userId);
  return member?.displayName || userId;
}

// formatDetailDate receives an ISO timestamp and returns a stable UTC detail timestamp.
function formatDetailDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  const hour = String(date.getUTCHours()).padStart(2, '0');
  const minute = String(date.getUTCMinutes()).padStart(2, '0');
  return `${year}/${month}/${day} ${hour}:${minute}`;
}
