import { useTranslation } from 'react-i18next';
import { EntityLink } from '@/components/EntityLink';
import type { Account, BookSubject, Category, Entry } from '@/lib/api/ledger';

export function EntryEntityLinks({
  entry,
  accounts,
  categories,
  subjects,
  bookName,
}: {
  entry: Entry;
  accounts: Account[];
  categories: Category[];
  subjects: BookSubject[];
  bookName?: string;
}) {
  const { t } = useTranslation();
  const account = accounts.find((a) => a.id === entry.accountId);
  const destination = accounts.find((a) => a.id === entry.destinationAccountId);
  const category = categories.find((c) => c.id === entry.categoryId);
  const subject = subjects.find((s) => s.id === entry.subjectId);
  return (
    <div className="entryEntityLinks">
      {account ? (
        <EntityLink
          kind="account"
          value={account.id}
          bookId={entry.bookId}
          currency={entry.transferLegs?.sourceCurrency || entry.accountCurrency}
        >
          {account.name}
        </EntityLink>
      ) : entry.accountId || entry.informational ? (
        <span>
          {t(
            entry.informational && !entry.accountId
              ? 'mobile.transactions.noAccountRecorded'
              : 'mobile.transactions.otherMemberAccount',
          )}
        </span>
      ) : null}
      {destination ? (
        <EntityLink
          kind="account"
          value={destination.id}
          bookId={entry.bookId}
          currency={entry.transferLegs?.destinationCurrency}
        >
          {destination.name}
        </EntityLink>
      ) : entry.destinationAccountId ? (
        <span>{t('mobile.transactions.otherMemberAccount')}</span>
      ) : null}
      {category ? (
        <EntityLink kind="category" value={category.id} bookId={entry.bookId}>
          {category.name}
        </EntityLink>
      ) : null}
      {subject ? (
        <EntityLink kind="subject" value={subject.id} bookId={entry.bookId}>
          {subject.name}
        </EntityLink>
      ) : (
        t('mobile.subjects.unknown')
      )}
      {bookName ? (
        <EntityLink kind="book" value={entry.bookId} bookId={entry.bookId}>
          {bookName}
        </EntityLink>
      ) : null}
      {entry.merchant ? (
        <EntityLink kind="merchant" value={entry.merchant} bookId={entry.bookId}>
          {entry.merchant}
        </EntityLink>
      ) : null}
      {entry.tags?.map((tag) => (
        <EntityLink key={tag} kind="tag" value={tag} bookId={entry.bookId}>
          {tag}
        </EntityLink>
      ))}
    </div>
  );
}
