import { Pencil, Trash2 } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Timestamp } from '@/components/Timestamp';
import { localInputTimestamp, utcTimestamp } from '@/lib/timestamp';
import { ConfirmDialog } from '@/components/ui';
import {
  type Account,
  type BookSubject,
  type Category,
  type Entry,
  type EntryUpdateInput,
  type TransferLegs,
} from '@/lib/api/ledger';
import { enabledAccountCurrencies } from '@/lib/accountCurrencies';
import { EntryNativeAmount } from './EntryNativeAmount';
import { entryCanRecreate } from './entry-detail-utils';
import { toDateTimeLocalValue, toSafeISOString } from './recordEntryUtils';
import './entry-detail-editor.css';

type EntryDetailEditorProps = {
  account?: Account;
  accounts: Account[];
  categories: Category[];
  subjects: BookSubject[];
  entry: Entry;
  isBusy: boolean;
  reportingCurrency?: string;
  openSignal?: number;
  onDeleteEntry: (entryId: string) => Promise<void>;
  onUpdateEntry: (entryId: string, input: EntryUpdateInput) => Promise<void>;
};

// EntryDetailEditor receives one entry and returns an expandable transaction correction form.
export function EntryDetailEditor({
  account,
  accounts,
  categories,
  subjects,
  entry,
  isBusy,
  reportingCurrency,
  openSignal,
  onDeleteEntry,
  onUpdateEntry,
}: EntryDetailEditorProps) {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(false);
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const reporting = reportingCurrency || entry.bookReportingCurrency;
  const [original] = useState(() => buildDraft(entry, accounts, reporting));
  const [draft, setDraft] = useState(original);
  const [noFeeConfirmed, setNoFeeConfirmed] = useState(false);
  const title = entryTitle(entry, categories);
  const originalTime = toDateTimeLocalValue(new Date(entry.occurredAt));
  const draftTime =
    draft.occurredAt === originalTime ? utcTimestamp(entry.occurredAt) : localInputTimestamp(draft.occurredAt);
  const isTransfer = entry.type === 'transfer';
  const monetaryFieldsLocked =
    entry.informational ||
    entry.transferLegs?.valuationStatus === 'unknown' ||
    entry.transferLegs?.feeTreatment === 'unclassified';
  const monetaryChanged =
    !monetaryFieldsLocked &&
    (draft.accountId !== original.accountId ||
      draft.amountCents !== original.amountCents ||
      draft.currency !== original.currency ||
      (isTransfer &&
        (draft.destinationAccountId !== original.destinationAccountId ||
          draft.destinationCurrency !== original.destinationCurrency ||
          draft.destinationAmountCents !== original.destinationAmountCents ||
          draft.reportingAmountCents !== original.reportingAmountCents)));
  const sourceAccount = accounts.find((item) => item.id === draft.accountId);
  const destinationAccount = accounts.find((item) => item.id === draft.destinationAccountId);
  const sourceCurrencies = enabledAccountCurrencies(sourceAccount);
  const destinationCurrencies = enabledAccountCurrencies(destinationAccount);
  const knownReportingCents =
    draft.currency === reporting
      ? draft.amountCents
      : draft.destinationCurrency === reporting
        ? draft.destinationAmountCents
        : draft.reportingAmountCents;
  const validAmount = (amount: number) => Number.isSafeInteger(amount) && amount > 0;
  const sourceValid = Boolean(
    sourceAccount && sourceCurrencies.includes(draft.currency) && validAmount(draft.amountCents),
  );
  const sameCurrency = draft.currency === draft.destinationCurrency;
  const transferValid = Boolean(
    destinationAccount &&
    destinationCurrencies.includes(draft.destinationCurrency) &&
    validAmount(draft.destinationAmountCents) &&
    (draft.accountId !== draft.destinationAccountId || !sameCurrency) &&
    (!sameCurrency || draft.amountCents === draft.destinationAmountCents) &&
    validAmount(knownReportingCents) &&
    (sameCurrency || noFeeConfirmed),
  );
  const canSave =
    (!monetaryChanged || (sourceValid && (!isTransfer || transferValid))) &&
    (draft.subjectId === entry.subjectId ||
      subjects.some((subject) => subject.id === draft.subjectId && !subject.archived));

  useEffect(() => {
    if (openSignal) {
      queueMicrotask(() => setIsOpen(true));
    }
  }, [openSignal]);

  // handleSubmit receives a form event and patches editable transaction details.
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSave) {
      return;
    }

    const monetaryPatch: EntryUpdateInput & { accountCurrency?: string } = monetaryChanged
      ? {
          accountId: draft.accountId,
          amountCents: draft.amountCents,
          transactionCurrency: draft.currency,
          accountCurrency: draft.currency,
          exchangeRate: '',
          ...(isTransfer
            ? {
                destinationAccountId: draft.destinationAccountId,
                transferLegs: {
                  sourceAmountCents: draft.amountCents,
                  sourceCurrency: draft.currency as TransferLegs['sourceCurrency'],
                  destinationAmountCents: draft.destinationAmountCents,
                  destinationCurrency: draft.destinationCurrency as TransferLegs['destinationCurrency'],
                  reportingCurrency: reporting as TransferLegs['reportingCurrency'],
                  reportingAmountCents: knownReportingCents,
                  valuationStatus: 'known',
                  feeTreatment: 'none',
                } satisfies TransferLegs,
              }
            : {}),
        }
      : {};
    await onUpdateEntry(entry.id, {
      ...monetaryPatch,
      ...(draft.subjectId !== entry.subjectId ? { subjectId: draft.subjectId } : {}),
      categoryId: draft.categoryId || undefined,
      merchant: draft.merchant.trim(),
      note: draft.note.trim(),
      ...(draft.occurredAt !== originalTime ? { occurredAt: toSafeISOString(draft.occurredAt) } : {}),
      tags: parseTags(draft.tags),
    });
  }

  return (
    <li aria-label={t('mobile.transactions.entryLabel', { title })} aria-description={utcTimestamp(entry.occurredAt)}>
      <div className="recordRecentSummary">
        <span className="transactionIcon">
          <Pencil size={20} />
        </span>
        <div>
          <strong>{entry.note || entry.merchant || title}</strong>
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
              book: entry.bookId.slice(0, 8),
            })}
          </small>
        </div>
        <EntryNativeAmount entry={entry} />
      </div>
      <div className="recordRecentActions">
        <button
          className="mobileSecondaryButton"
          type="button"
          aria-expanded={isOpen}
          onClick={() => setIsOpen((current) => !current)}
        >
          {t('mobile.transactions.editDetails')}
        </button>
        <button className="mobileDangerButton" type="button" disabled={isBusy} onClick={() => setIsConfirmOpen(true)}>
          <Trash2 size={16} />
          {t('mobile.transactions.deleteEntry')}
        </button>
      </div>
      <ConfirmDialog
        open={isConfirmOpen}
        title={t('mobile.transactions.deleteConfirmTitle')}
        description={t(
          !entryCanRecreate(entry)
            ? 'mobile.transactions.deleteHistoricalNoUndo'
            : subjects.some((subject) => subject.id === entry.subjectId && !subject.archived)
              ? 'mobile.transactions.deleteConfirmBody'
              : 'mobile.transactions.deleteNoUndo',
          { title },
        )}
        confirmLabel={t('mobile.transactions.deleteEntry')}
        cancelLabel={t('common.cancel')}
        destructive
        onCancel={() => setIsConfirmOpen(false)}
        onConfirm={() => {
          setIsConfirmOpen(false);
          void onDeleteEntry(entry.id);
        }}
      />
      {isOpen ? (
        <form
          className="entryDetailForm"
          aria-label={t('mobile.transactions.editFor', { title })}
          onSubmit={handleSubmit}
        >
          <label>
            <span>{t(isTransfer ? 'mobile.record.transferSourceAmount' : 'common.amount')}</span>
            <input
              aria-label={t('mobile.transactions.amountFor', { title })}
              inputMode="decimal"
              value={draft.amount}
              disabled={monetaryFieldsLocked}
              onChange={(event) => {
                setDraft((current) => ({
                  ...current,
                  amount: event.target.value,
                  amountCents: parseAmountToCents(event.target.value),
                }));
                setNoFeeConfirmed(false);
              }}
            />
          </label>
          <label>
            <span>{t('mobile.record.time')}</span>
            <input
              aria-label={t('mobile.transactions.timeFor', { title })}
              type="datetime-local"
              title={draftTime}
              aria-description={draftTime}
              value={draft.occurredAt}
              onChange={(event) => setDraft((current) => ({ ...current, occurredAt: event.target.value }))}
            />
          </label>
          <label>
            <span>{t('mobile.record.account')}</span>
            <select
              aria-label={t('mobile.transactions.accountFor', { title })}
              value={draft.accountId}
              disabled={monetaryFieldsLocked}
              onChange={(event) => {
                const next = accounts.find((item) => item.id === event.target.value);
                setDraft((current) => ({
                  ...current,
                  accountId: event.target.value,
                  currency: enabledAccountCurrencies(next).includes(current.currency)
                    ? current.currency
                    : (next?.currency ?? ''),
                }));
                setNoFeeConfirmed(false);
              }}
            >
              {entry.informational && !entry.accountId ? (
                <option value="">{t('mobile.transactions.noAccountRecorded')}</option>
              ) : null}
              {accounts.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>{t('mobile.entryDetail.subject')}</span>
            <select
              value={draft.subjectId}
              onChange={(event) => setDraft((current) => ({ ...current, subjectId: event.target.value }))}
            >
              {!subjects.some((subject) => subject.id === entry.subjectId) ? (
                <option value={entry.subjectId}>{t('mobile.subjects.unknown')}</option>
              ) : null}
              {subjects
                .filter((subject) => !subject.archived || subject.id === entry.subjectId)
                .map((subject) => (
                  <option key={subject.id} value={subject.id}>
                    {subject.archived ? t('mobile.subjects.archivedName', { name: subject.name }) : subject.name}
                  </option>
                ))}
            </select>
          </label>
          <label>
            <span>{t('mobile.transactions.category')}</span>
            <select
              aria-label={t('mobile.transactions.categoryFor', { title })}
              value={draft.categoryId}
              onChange={(event) => setDraft((current) => ({ ...current, categoryId: event.target.value }))}
            >
              <option value="">{t('mobile.record.categoryFallback')}</option>
              {categories
                .filter((category) => !category.archived)
                .map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}
                  </option>
                ))}
            </select>
          </label>
          <label>
            <span>{t(isTransfer ? 'mobile.transactions.sourceCurrency' : 'mobile.record.currency')}</span>
            <select
              aria-label={t('mobile.transactions.currencyFor', { title })}
              value={draft.currency}
              disabled={monetaryFieldsLocked}
              onChange={(event) => {
                setDraft((current) => ({ ...current, currency: event.target.value }));
                setNoFeeConfirmed(false);
              }}
            >
              {!sourceCurrencies.includes(draft.currency) ? (
                <option value={draft.currency} disabled>
                  {draft.currency}
                </option>
              ) : null}
              {sourceCurrencies.map((currency) => (
                <option key={currency} value={currency}>
                  {currency}
                </option>
              ))}
            </select>
          </label>
          {isTransfer ? (
            <>
              <label>
                <span>{t('mobile.record.destination')}</span>
                <select
                  value={draft.destinationAccountId}
                  disabled={monetaryFieldsLocked}
                  onChange={(event) => {
                    const next = accounts.find((item) => item.id === event.target.value);
                    setDraft((current) => ({
                      ...current,
                      destinationAccountId: event.target.value,
                      destinationCurrency: enabledAccountCurrencies(next).includes(current.destinationCurrency)
                        ? current.destinationCurrency
                        : (next?.currency ?? ''),
                    }));
                    setNoFeeConfirmed(false);
                  }}
                >
                  <option value="">{t('mobile.record.destination')}</option>
                  {accounts.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>{t('mobile.transactions.destinationCurrency')}</span>
                <select
                  value={draft.destinationCurrency}
                  disabled={monetaryFieldsLocked}
                  onChange={(event) => {
                    setDraft((current) => ({ ...current, destinationCurrency: event.target.value }));
                    setNoFeeConfirmed(false);
                  }}
                >
                  {!destinationCurrencies.includes(draft.destinationCurrency) ? (
                    <option value={draft.destinationCurrency} disabled>
                      {draft.destinationCurrency}
                    </option>
                  ) : null}
                  {destinationCurrencies.map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span>{t('mobile.record.transferDestinationAmount')}</span>
                <input
                  inputMode="decimal"
                  value={draft.destinationAmount}
                  disabled={monetaryFieldsLocked}
                  onChange={(event) => {
                    setDraft((current) => ({
                      ...current,
                      destinationAmount: event.target.value,
                      destinationAmountCents: parseAmountToCents(event.target.value),
                    }));
                    setNoFeeConfirmed(false);
                  }}
                />
              </label>
              {!monetaryFieldsLocked && draft.currency !== reporting && draft.destinationCurrency !== reporting ? (
                <label>
                  <span>
                    {t('mobile.record.transferReportingAmount')} ({reporting})
                  </span>
                  <input
                    inputMode="decimal"
                    value={draft.reportingAmount}
                    onChange={(event) => {
                      setDraft((current) => ({
                        ...current,
                        reportingAmount: event.target.value,
                        reportingAmountCents: parseAmountToCents(event.target.value),
                      }));
                      setNoFeeConfirmed(false);
                    }}
                  />
                </label>
              ) : null}
              {!monetaryFieldsLocked && monetaryChanged && !sameCurrency ? (
                <label className="entryTransferConfirmation">
                  <input
                    type="checkbox"
                    checked={noFeeConfirmed}
                    onChange={(event) => setNoFeeConfirmed(event.target.checked)}
                  />
                  <span>{t('mobile.record.transferNoFee')}</span>
                </label>
              ) : null}
            </>
          ) : null}
          <label>
            <span>{t('mobile.transactions.merchant')}</span>
            <input
              aria-label={t('mobile.transactions.merchantFor', { title })}
              value={draft.merchant}
              onChange={(event) => setDraft((current) => ({ ...current, merchant: event.target.value }))}
            />
          </label>
          <label>
            <span>{t('mobile.transactions.tags')}</span>
            <input
              aria-label={t('mobile.transactions.tagsFor', { title })}
              value={draft.tags}
              onChange={(event) => setDraft((current) => ({ ...current, tags: event.target.value }))}
            />
          </label>
          <label>
            <span>{t('common.note')}</span>
            <input
              aria-label={t('mobile.transactions.noteFor', { title })}
              value={draft.note}
              onChange={(event) => setDraft((current) => ({ ...current, note: event.target.value }))}
            />
          </label>
          <button className="mobilePrimaryButton" type="submit" disabled={isBusy || !canSave}>
            {t('mobile.transactions.saveDetails')}
          </button>
        </form>
      ) : null}
    </li>
  );
}

// buildDraft receives an entry and returns editable form state.
function buildDraft(entry: Entry, accounts: Account[], reporting: string) {
  const legs = entry.transferLegs;
  const isTransfer = entry.type === 'transfer';
  const sourceNative = legs?.sourceCurrency ?? entry.accountCurrency ?? entry.transactionCurrency;
  const destinationDefault = accounts.find((item) => item.id === entry.destinationAccountId)?.currency;
  const legacyTransferKnown =
    isTransfer && !legs && entry.transactionCurrency === sourceNative && destinationDefault === sourceNative;
  const amount = isTransfer && !legs && entry.transactionCurrency !== sourceNative ? 0 : entry.amountCents;
  const destinationAmount = legs?.destinationAmountCents ?? (legacyTransferKnown ? entry.amountCents : 0);
  return {
    accountId: entry.accountId ?? '',
    subjectId: entry.subjectId,
    amount: amount > 0 || entry.informational ? centsToAmountInput(amount) : '',
    amountCents: amount,
    categoryId: entry.categoryId ?? '',
    currency: (isTransfer ? sourceNative : entry.transactionCurrency) || entry.bookReportingCurrency || 'USD',
    destinationAccountId: entry.destinationAccountId ?? '',
    destinationCurrency: legs?.destinationCurrency ?? destinationDefault ?? '',
    destinationAmount: destinationAmount > 0 ? centsToAmountInput(destinationAmount) : '',
    destinationAmountCents: destinationAmount,
    reportingAmount:
      legs?.reportingCurrency === reporting && legs.reportingAmountCents
        ? centsToAmountInput(legs.reportingAmountCents)
        : '',
    reportingAmountCents: legs?.reportingCurrency === reporting ? (legs.reportingAmountCents ?? 0) : 0,
    merchant: entry.merchant ?? '',
    note: entry.note ?? '',
    occurredAt: toDateTimeLocalValue(new Date(entry.occurredAt)),
    tags: entry.tags?.join(', ') ?? '',
  };
}

// centsToAmountInput receives cents and returns decimal input text.
function centsToAmountInput(cents: number): string {
  return String(Math.round(cents) / 100);
}

// entryTitle receives an entry and categories and returns a stable display title.
function entryTitle(entry: Entry, categories: Category[]): string {
  const category = categories.find((item) => item.id === entry.categoryId);
  return entry.note || entry.merchant || category?.name || entry.type;
}

// formatEntryTime receives an ISO timestamp and returns compact UTC time text.
function formatEntryTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone: 'UTC',
  }).format(date);
}

// parseAmountToCents receives decimal amount text and returns whole cents.
function parseAmountToCents(value: string): number {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim())) return 0;
  const [major, minor = ''] = value.trim().split('.');
  const cents = Number(major) * 100 + Number(minor.padEnd(2, '0'));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : 0;
}

// parseTags receives comma-separated text and returns normalized tag names.
function parseTags(value: string): string[] {
  return value
    .split(',')
    .map((tag) => tag.trim())
    .filter(Boolean)
    .slice(0, 20);
}
