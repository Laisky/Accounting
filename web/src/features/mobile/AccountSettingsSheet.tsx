import { SearchSelect } from '@/components/ui/SearchSelect';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Sheet } from '@/components/ui';
import { useNotice } from '@/contexts/NoticeContext';
import { useAccountGroupsQuery, useUpdateAccountSettingsMutation } from '@/hooks/useAccounts';
import { enabledAccountCurrencies } from '@/lib/accountCurrencies';
import { type Account } from '@/lib/api/ledger';
import { type components } from '@/lib/api/generated/schema';
type AccountType = NonNullable<components['schemas']['AccountSettingsUpdateRequest']['type']>;
import { supportedCurrencies } from '@/lib/money';
import './accounts.css';

export function CurrencyChoices({
  defaultCurrency,
  selected,
  locked = [],
  onChange,
}: {
  defaultCurrency: string;
  selected: string[];
  locked?: string[];
  onChange: (currencies: string[]) => void;
}) {
  const { t } = useTranslation();
  const [choice, setChoice] = useState('');
  const remaining = supportedCurrencies.filter((code) => code !== defaultCurrency && !selected.includes(code));
  return (
    <fieldset className="accountCurrencyChoices">
      <legend>{t('mobile.accounts.additionalCurrencies')}</legend>
      {selected
        .filter((code) => code !== defaultCurrency)
        .map((code) => (
          <span key={code} className="accountCurrencyChip">
            {code}
            {!locked.includes(code) ? (
              <button
                type="button"
                onClick={() => onChange(selected.filter((currency) => currency !== code))}
                aria-label={t('mobile.accounts.removeCurrency', { currency: code })}
              >
                ×
              </button>
            ) : null}
          </span>
        ))}
      <div className="accountCurrencyAdd">
        <SearchSelect
          value={choice}
          onChange={(event) => setChoice(event.target.value)}
          aria-label={t('mobile.accounts.additionalCurrencies')}
        >
          <option value="">{t('mobile.accounts.selectCurrency')}</option>
          {remaining.map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </SearchSelect>
        <button
          type="button"
          disabled={!remaining.some((code) => code === choice)}
          onClick={() => {
            onChange([...selected, choice]);
            setChoice('');
          }}
        >
          {t('mobile.accounts.addCurrency')}
        </button>
      </div>
    </fieldset>
  );
}

// AccountSettingsSheet exposes all safe owner-editable settings without rewriting historical postings.
export function AccountSettingsSheet({ account, onClose }: { account: Account; onClose: () => void }) {
  const { t } = useTranslation();
  const { notifyStatus } = useNotice();
  const update = useUpdateAccountSettingsMutation();
  const groups = useAccountGroupsQuery().data ?? [];
  const current = enabledAccountCurrencies(account);
  const [name, setName] = useState(account.name);
  const [type, setType] = useState(account.type as AccountType);
  const [groupId, setGroupId] = useState(account.groupId);
  const [currencies, setCurrencies] = useState(current);
  const [failed, setFailed] = useState(false);
  const changed =
    name.trim() !== account.name ||
    type !== account.type ||
    groupId !== account.groupId ||
    currencies.length > current.length;
  const canSave = name.trim().length > 0 && changed && !update.isPending;
  return (
    <Sheet open title={t('mobile.accounts.editAccountNamed', { name: account.name })} onClose={onClose}>
      <form
        className="accountCreateForm"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!canSave) return;
          setFailed(false);
          try {
            await update.mutateAsync({
              accountId: account.id,
              input: {
                ...(name.trim() !== account.name ? { name: name.trim() } : {}),
                ...(type !== account.type ? { type } : {}),
                ...(groupId !== account.groupId ? { groupId } : {}),
                ...(currencies.length > current.length ? { currencies } : {}),
              },
            });
            notifyStatus(t('mobile.accounts.accountUpdated'));
            onClose();
          } catch {
            setFailed(true);
          }
        }}
      >
        <label>
          <span>{t('mobile.accounts.accountName')}</span>
          <input maxLength={120} value={name} onChange={(event) => setName(event.target.value)} required />
        </label>
        <label>
          <span>{t('mobile.accounts.type')}</span>
          <SearchSelect
            aria-label={t('mobile.accounts.type')}
            value={type}
            onChange={(event) => setType(event.target.value as AccountType)}
          >
            <option value="cash">{t('mobile.accounts.types.cash')}</option>
            <option value="credit_card">{t('mobile.accounts.types.creditCard')}</option>
            <option value="savings">{t('mobile.accounts.types.savings')}</option>
            <option value="loan">{t('mobile.accounts.types.loan')}</option>
            <option value="payment_platform">{t('mobile.accounts.types.paymentPlatform')}</option>
            <option value="investment">{t('mobile.accounts.types.investment')}</option>
          </SearchSelect>
        </label>
        {groups.length ? (
          <label>
            <span>{t('mobile.accounts.accountGroup')}</span>
            <SearchSelect
              aria-label={t('mobile.accounts.accountGroup')}
              value={groupId}
              onChange={(event) => setGroupId(event.target.value)}
            >
              {groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name}
                </option>
              ))}
            </SearchSelect>
          </label>
        ) : null}
        <p>{t('mobile.accounts.defaultCurrencyHint', { currency: account.currency })}</p>
        <CurrencyChoices
          defaultCurrency={account.currency}
          selected={currencies}
          locked={current}
          onChange={setCurrencies}
        />
        <p>{t('mobile.accounts.currencyHistoryHint')}</p>
        {failed ? <p role="alert">{t('mobile.accounts.accountUpdateFailed')}</p> : null}
        <button type="submit" disabled={!canSave}>
          {t('mobile.accounts.saveAccount')}
        </button>
      </form>
    </Sheet>
  );
}
