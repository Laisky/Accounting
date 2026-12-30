import type { TFunction } from 'i18next';
import type { Account, AccountGroup } from '@/lib/api/ledger';

export const unassignedKind = (account: Account, groups: AccountGroup[] | undefined) =>
  groups?.some((group) => group.id === account.groupId && group.name === 'Wacai unresolved accounts')
    ? /^Wacai Unspecified (source|destination) \([A-Z]{3}\)$/.exec(account.name)?.[1]
    : undefined;

export function assignedAccountsFirst(accounts: Account[], groups: AccountGroup[] | undefined) {
  const assigned = accounts.filter((account) => !unassignedKind(account, groups));
  return assigned.length ? assigned : accounts;
}

export function recordAccountName(account: Account, groups: AccountGroup[] | undefined, t: TFunction) {
  const kind = unassignedKind(account, groups);
  return kind
    ? t(kind === 'destination' ? 'mobile.accounts.unassignedDestinationAccount' : 'mobile.accounts.unassignedAccount', {
        currency: account.currency,
      })
    : account.name;
}
