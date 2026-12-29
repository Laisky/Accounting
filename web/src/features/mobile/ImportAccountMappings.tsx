import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type ImportAccountPlan } from '@/lib/api/imports';

type Requirement = ImportAccountPlan['requirements'][number];
type Props = {
  plan: ImportAccountPlan;
  mappings: Record<string, string>;
  onChange: (key: string, value: string) => void;
};

export function ImportAccountMappings({ plan, mappings, onChange }: Props) {
  const { t } = useTranslation();
  if (!plan.requirements.length) return null;
  const unresolved = plan.requirements.filter((requirement) => requirement.unresolvedCount > 0);
  const reviewed = plan.requirements.filter((requirement) => requirement.unresolvedCount === 0);
  const renderGroup = (requirement: Requirement) => (
    <MappingGroup key={requirement.key} requirement={requirement} plan={plan} mappings={mappings} onChange={onChange} />
  );
  if (!unresolved.length) {
    return (
      <details className="importDisclosure">
        <summary>{t('imports.review.reviewedAccounts', { count: reviewed.length })}</summary>
        {reviewed.map(renderGroup)}
      </details>
    );
  }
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
      {reviewed.length ? (
        <details className="importDisclosure">
          <summary>{t('imports.review.reviewedAccounts', { count: reviewed.length })}</summary>
          {reviewed.map(renderGroup)}
        </details>
      ) : null}
    </section>
  );
}

function MappingGroup({ requirement, plan, mappings, onChange }: Props & { requirement: Requirement }) {
  const { t } = useTranslation();
  const [rowNumber, setRowNumber] = useState('');
  const [rowChoice, setRowChoice] = useState('');
  const label = [
    requirement.sourceBook,
    requirement.currency,
    t('imports.accountMapping.' + requirement.side),
    requirement.sourceName || t('imports.accountMapping.blank'),
  ]
    .filter(Boolean)
    .join(' · ');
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
  const numericRow = Number(rowNumber);
  const rowInGroup = requirement.rowNumbers.includes(numericRow);
  return (
    <div className="mobileImportMappingGroup">
      <label>
        <strong>{label}</strong>
        <span>
          {t('imports.accountMapping.' + requirement.reason)} ({requirement.rowNumbers.length})
        </span>
        <select
          aria-label={label}
          data-import-required={requirement.unresolvedCount > 0}
          value={mappings[requirement.key] || requirement.rememberedAccountId || ''}
          onChange={(event) => onChange(requirement.key, event.target.value)}
        >
          {options}
        </select>
      </label>
      <details className="importDisclosure">
        <summary>{t('imports.accountMapping.rowOverrides')}</summary>
        <p>
          {t('imports.accountMapping.rows')}: {requirement.rowNumbers.slice(0, 8).join(', ')}
          {requirement.rowNumbers.length > 8 ? '…' : ''}
        </p>
        <div className="importReviewFieldGrid">
          <label>
            {t('imports.accountMapping.rowNumber')}
            <input
              type="number"
              min="1"
              aria-label={t('imports.accountMapping.rowNumber')}
              value={rowNumber}
              onChange={(event) => setRowNumber(event.target.value)}
            />
          </label>
          <label>
            {t('imports.accountMapping.rowAccount')}
            <select
              value={rowChoice}
              aria-label={t('imports.accountMapping.rowAccount')}
              onChange={(event) => setRowChoice(event.target.value)}
            >
              {options}
            </select>
          </label>
        </div>
        <button
          className="mobileSecondaryButton"
          type="button"
          disabled={!rowInGroup || !rowChoice}
          onClick={() => {
            onChange(rowKey(numericRow), rowChoice);
            setRowNumber('');
            setRowChoice('');
          }}
        >
          {t('imports.accountMapping.setOverride')}
        </button>
        {requirement.rowNumbers
          .filter((row) => mappings[rowKey(row)])
          .map((row) => (
            <p key={row}>
              {t('imports.accountMapping.rowNumber')}: {row}
              <button type="button" onClick={() => onChange(rowKey(row), '')}>
                {t('imports.accountMapping.removeOverride')}
              </button>
            </p>
          ))}
      </details>
    </div>
  );
}
