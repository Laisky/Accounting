import { SearchSelect } from '@/components/ui/SearchSelect';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  planWacaiImportAccounts,
  type ImportAccountPlan,
  type ImportPreviewBatch,
  type ImportTransferLegMappings,
} from '@/lib/api/imports';

type Requirement = ImportAccountPlan['requirements'][number];
type Props = {
  plan: ImportAccountPlan;
  mode: 'required' | 'optional';
  batch: ImportPreviewBatch;
  bookId: string;
  transferLegMappings: ImportTransferLegMappings;
  mappings: Record<string, string>;
  onChange: (key: string, value: string) => void;
};

export function ImportAccountMappings(props: Props) {
  const { t } = useTranslation();
  const { plan, mode } = props;
  if (!plan.requirements.length) return null;
  const unresolved = plan.requirements.filter((requirement) => requirement.unresolvedCount > 0);
  const reviewed = plan.requirements.filter((requirement) => requirement.unresolvedCount === 0);
  const renderGroup = (requirement: Requirement) => (
    <MappingGroup key={requirement.key} requirement={requirement} {...props} />
  );
  if (mode === 'optional') {
    if (!reviewed.length) return null;
    return (
      <details className="importDisclosure">
        <summary>{t('imports.review.reviewedAccounts', { count: reviewed.length })}</summary>
        {reviewed.map(renderGroup)}
      </details>
    );
  }
  if (!unresolved.length) return null;
  return (
    <section
      id="import-accounts"
      tabIndex={-1}
      className="importReviewSection"
      aria-label={t('imports.accountMapping.title')}
    >
      <div className="importReviewSectionHeader">
        <h3>{t('imports.accountMapping.title')}</h3>
        <strong>{unresolved.reduce((count, item) => count + item.unresolvedCount, 0)}</strong>
      </div>
      {unresolved.length ? <p>{t('imports.accountMapping.explanation')}</p> : null}
      {unresolved.map(renderGroup)}
    </section>
  );
}

function MappingGroup({
  requirement,
  plan,
  mappings,
  onChange,
  batch,
  bookId,
  transferLegMappings,
}: Props & { requirement: Requirement }) {
  const { t } = useTranslation();
  const [bulk, setBulk] = useState(mappings[requirement.key] ?? requirement.rememberedAccountId ?? '');
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const side = t('imports.accountMapping.' + requirement.side);
  const label = [
    requirement.sourceBook,
    requirement.currency,
    side,
    requirement.sourceName || t('imports.accountMapping.blank'),
  ]
    .filter(Boolean)
    .join(' · ');
  const title = t(
    requirement.side === 'source' ? 'imports.accountMapping.outgoing' : 'imports.accountMapping.incoming',
  );
  const count = requirement.rowNumbers.length;
  const current = mappings[requirement.key] ?? requirement.rememberedAccountId ?? '';
  const review = useQuery({
    queryKey: [
      'imports',
      'account-review-rows',
      batch.id,
      bookId,
      requirement.key,
      page,
      mappings,
      transferLegMappings,
    ],
    queryFn: ({ signal }) =>
      planWacaiImportAccounts(batch, bookId, mappings, signal, transferLegMappings, { group: requirement.key, page }),
    enabled: open,
  });
  const details = review.data?.review;
  const options = (
    <>
      <option value="">{t('imports.accountMapping.choose')}</option>
      {requirement.placeholderAllowed && (
        <option value="$placeholder">{t('imports.accountMapping.placeholder')}</option>
      )}
      {requirement.createAllowed && <option value="$new">{t('imports.accountMapping.create')}</option>}
      {plan.accounts.map((account) => (
        <option key={account.id} value={account.id}>
          {[account.name, account.currencies.join(' / '), account.groupName].filter(Boolean).join(' · ')}
          {!account.currencies.includes(requirement.currency)
            ? ' · ' + t('imports.accountMapping.enablesCurrency', { currency: requirement.currency })
            : ''}
        </option>
      ))}
    </>
  );
  const rowKey = (n: number) => 'row:' + n + ':' + requirement.side;
  return (
    <article
      className="mobileImportMappingGroup importAccountReviewGroup"
      data-blocking={requirement.unresolvedCount > 0}
    >
      <header>
        <strong>
          {title} · {t('imports.accountMapping.transactionCount', { count })}
        </strong>
        <small>
          {[requirement.sourceBook, requirement.currency, requirement.sourceName || t('imports.accountMapping.blank')]
            .filter(Boolean)
            .join(' · ')}
        </small>
      </header>
      <p>
        {t(
          requirement.reason === 'missing_account'
            ? requirement.side === 'source'
              ? 'imports.accountMapping.missingSource'
              : 'imports.accountMapping.missingDestination'
            : 'imports.accountMapping.' + requirement.reason,
        )}
      </p>
      {requirement.unresolvedCount > 0 ? (
        <p className="importRequiredMarker">
          {t('imports.accountMapping.unresolved', { count: requirement.unresolvedCount })}
        </p>
      ) : (
        <p>{t('imports.accountMapping.resolved')}</p>
      )}
      {requirement.placeholderAllowed ? (
        <p className="importUnassignedExplanation">{t('imports.accountMapping.unassignedExplanation')}</p>
      ) : null}
      <label>
        <strong>
          {t(count === 1 ? 'imports.accountMapping.bulkChoiceOne' : 'imports.accountMapping.bulkChoice', { count })}
        </strong>
        <SearchSelect
          aria-label={label}
          data-import-required={requirement.unresolvedCount > 0}
          aria-invalid={requirement.unresolvedCount > 0 && !bulk}
          value={bulk}
          onChange={(event) => setBulk(event.target.value)}
        >
          {options}
        </SearchSelect>
      </label>
      <button
        type="button"
        className="mobileSecondaryButton"
        disabled={!bulk || bulk === current}
        onClick={() => onChange(requirement.key, bulk)}
      >
        {t(count === 1 ? 'imports.accountMapping.applyBulkOne' : 'imports.accountMapping.applyBulk', { count })}
      </button>
      {current ? <p>{t('imports.accountMapping.bulkApplied')}</p> : null}
      <details className="importDisclosure" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary>{t('imports.accountMapping.rowOverrides', { count })}</summary>
        <p>{t('imports.accountMapping.individualExplanation')}</p>
        {review.isPending || review.isFetching ? <p role="status">{t('imports.accountMapping.checking')}</p> : null}
        {review.isError ? (
          <p role="alert">
            {t('imports.accountMapping.error')}{' '}
            <button type="button" onClick={() => void review.refetch()}>
              {t('imports.checklist.retry')}
            </button>
          </p>
        ) : null}
        {details?.rows.map((row) => (
          <div className="importAccountReviewRow" key={row.rowNumber}>
            <div>
              <strong>
                {row.occurredAt || t('imports.review.notRecorded')} · {row.amount} {row.currency}
              </strong>
              <small>
                {t('imports.accountMapping.rowNumber')}: {row.rowNumber} · {row.type}{' '}
                {row.category ? '· ' + row.category : ''}
              </small>
              <small className={row.needsAction ? 'importRequiredMarker' : undefined}>
                {t(row.needsAction ? 'imports.accountMapping.rowNeedsAction' : 'imports.accountMapping.rowResolved')}
              </small>
              {row.note ? <p>{row.note}</p> : null}
              {row.merchant ? <small>{row.merchant}</small> : null}
              {row.type === 'transfer' ? (
                <small>
                  {row.account || t('imports.review.notRecorded')} →{' '}
                  {row.destinationAccount || t('imports.review.notRecorded')}
                </small>
              ) : row.account ? (
                <small>{row.account}</small>
              ) : null}
            </div>
            <RowChoice
              label={t('imports.accountMapping.rowAccount') + ' ' + row.rowNumber}
              value={mappings[rowKey(row.rowNumber)] || ''}
              options={options}
              onApply={(value) => onChange(rowKey(row.rowNumber), value)}
            />
          </div>
        ))}
        {details && (
          <div className="importAccountReviewPagination">
            <button
              type="button"
              className="mobileSecondaryButton"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              {t('imports.accountMapping.previous')}
            </button>
            <span>
              {t('imports.accountMapping.page', {
                page,
                total: Math.max(1, Math.ceil(details.total / details.pageSize)),
              })}
            </span>
            <button
              type="button"
              className="mobileSecondaryButton"
              disabled={page * details.pageSize >= details.total}
              onClick={() => setPage(page + 1)}
            >
              {t('imports.accountMapping.next')}
            </button>
          </div>
        )}
      </details>
    </article>
  );
}

function RowChoice({
  label,
  value,
  options,
  onApply,
}: {
  label: string;
  value: string;
  options: React.ReactNode;
  onApply: (value: string) => void;
}) {
  const { t } = useTranslation();
  const [choice, setChoice] = useState(value);
  return (
    <div className="importReviewFieldGrid">
      <label>
        {label}
        <SearchSelect aria-label={label} value={choice} onChange={(event) => setChoice(event.target.value)}>
          {options}
        </SearchSelect>
      </label>
      <button
        type="button"
        className="mobileSecondaryButton"
        disabled={!choice || choice === value}
        onClick={() => onApply(choice)}
      >
        {t('imports.accountMapping.setOverride')}
      </button>
      {value ? (
        <button
          type="button"
          className="mobileSecondaryButton"
          onClick={() => {
            setChoice('');
            onApply('');
          }}
        >
          {t('imports.accountMapping.removeOverride')}
        </button>
      ) : null}
    </div>
  );
}
