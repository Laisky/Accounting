import { Check, Search, Star } from 'lucide-react';
import { useImeInput } from '@/hooks/useImeInput';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type Account } from '@/lib/api/ledger';

import { PickerGroup } from './PickerGroup';
import { enabledAccountCurrencies } from '@/lib/accountCurrencies';

type Usage = { accountId: string; count: number };

const classKeys: Record<string, string> = {
  cash: 'cash',
  credit_card: 'creditCard',
  savings: 'savings',
  loan: 'loan',
  payment_platform: 'paymentPlatform',
  investment: 'investment',
};

export function RecordAccountPicker({
  accounts,
  usage,
  selectedId,
  onSelect,
  displayName = (account: Account) => account.name,
}: {
  accounts: Account[];
  usage: Usage[];
  selectedId?: string;
  onSelect: (account: Account) => void;
  displayName?: (account: Account) => string;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const searchInput = useImeInput(query, setQuery);
  const match = query.trim().toLocaleLowerCase();
  const visible = accounts.filter((account) =>
    [
      displayName(account),
      ...enabledAccountCurrencies(account),
      t('mobile.accounts.types.' + (classKeys[account.type] ?? 'cash')),
    ].some((value) => value.toLocaleLowerCase().includes(match)),
  );
  const byId = new Map(visible.map((account) => [account.id, account]));
  const frequent = usage
    .filter((item) => item.count > 0)
    .slice(0, 10)
    .flatMap(({ accountId }) => {
      const account = byId.get(accountId);
      return account ? [account] : [];
    });
  const groups = new Map<string, Account[]>();
  for (const account of visible) {
    const type = classKeys[account.type] ?? 'other';
    groups.set(type, [...(groups.get(type) ?? []), account]);
  }
  function renderGroup(label: string, items: Account[], isFrequent = false) {
    return (
      <PickerGroup
        className="recordAccountPickerGroup"
        key={label}
        label={label}
        count={items.length}
        open={isFrequent || Boolean(match)}
        icon={isFrequent ? <Star size={18} aria-hidden="true" /> : undefined}
      >
        {items.map((account) => (
          <button
            key={account.id}
            type="button"
            className="recordAccountPickerRow"
            onClick={() => onSelect(account)}
            aria-pressed={account.id === selectedId}
            data-action-hint={t('common.actionHints.select', { name: displayName(account) })}
          >
            <span>
              <strong>{displayName(account)}</strong>
              <small>{enabledAccountCurrencies(account).join(' · ')}</small>
            </span>
            {account.id === selectedId ? <Check size={18} aria-hidden="true" /> : null}
          </button>
        ))}
      </PickerGroup>
    );
  }
  return (
    <div className="recordAccountPicker">
      <label className="categorySheetSearch">
        <Search size={18} aria-hidden="true" />
        <input
          aria-label={t('mobile.record.searchAccounts')}
          placeholder={t('mobile.record.searchAccounts')}
          {...searchInput}
        />
      </label>
      <div className="recordAccountPickerBody" key={match}>
        {!match && frequent.length ? renderGroup(t('mobile.record.frequentAccounts'), frequent, true) : null}
        {Object.values(classKeys)
          .concat('other')
          .flatMap((type) => {
            const items = groups.get(type);
            return items
              ? [
                  renderGroup(
                    type === 'other' ? t('mobile.record.otherAccounts') : t('mobile.accounts.types.' + type),
                    items.sort((a, b) => displayName(a).localeCompare(displayName(b)) || a.id.localeCompare(b.id)),
                  ),
                ]
              : [];
          })}
        {!visible.length ? <p className="categorySheetEmpty">{t('mobile.record.noMatchingAccounts')}</p> : null}
      </div>
    </div>
  );
}
