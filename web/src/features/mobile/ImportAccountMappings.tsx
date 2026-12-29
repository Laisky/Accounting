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
  return (
    <section
      id="import-accounts"
      tabIndex={-1}
      className="mobileImportMemberMappings"
      aria-label={t('imports.accountMapping.title')}
    >
      <h3>{t('imports.accountMapping.title')}</h3>
      <p>{t('imports.accountMapping.explanation')}</p>
      {plan.requirements.map((requirement) => (
        <MappingGroup
          key={requirement.key}
          requirement={requirement}
          plan={plan}
          mappings={mappings}
          onChange={onChange}
        />
      ))}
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
          {[account.name, account.currency, account.groupName].filter(Boolean).join(' · ')}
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
      <details>
        <summary>{t('imports.accountMapping.rowOverrides')}</summary>
        <p>
          {t('imports.accountMapping.rows')}: {requirement.rowNumbers.slice(0, 8).join(', ')}
          {requirement.rowNumbers.length > 8 ? '…' : ''}
        </p>
        <input
          type="number"
          min="1"
          aria-label={t('imports.accountMapping.rowNumber')}
          value={rowNumber}
          onChange={(event) => setRowNumber(event.target.value)}
        />
        <select
          value={rowChoice}
          aria-label={t('imports.accountMapping.rowAccount')}
          onChange={(event) => setRowChoice(event.target.value)}
        >
          {options}
        </select>
        <button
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
