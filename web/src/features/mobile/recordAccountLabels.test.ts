import { describe, expect, it } from 'vitest';
import type { Account, AccountGroup } from '@/lib/api/ledger';
import { assignedAccountsFirst, unassignedKind } from './recordAccountLabels';

const groups = [
  { id: 'reserved', name: 'Wacai unresolved accounts' },
  { id: 'normal', name: 'Wallets' },
] as AccountGroup[];
const account = (id: string, name: string, groupId: string) => ({ id, name, groupId, currency: 'CAD' }) as Account;
const source = account('placeholder-source', 'Wacai Unspecified source (CAD)', 'reserved');
const destination = account('placeholder-destination', 'Wacai Unspecified destination (USD)', 'reserved');
const ordinary = account('ordinary', 'Household wallet', 'normal');
const identicallyNamed = account('not-reserved', source.name, 'normal');

describe('Record automatic account recommendation', () => {
  it('recognizes only reserved importer placeholders, not independently named accounts', () => {
    expect(unassignedKind(source, groups)).toBe('source');
    expect(unassignedKind(destination, groups)).toBe('destination');
    expect(unassignedKind(identicallyNamed, groups)).toBeUndefined();
  });
  it('prefers eligible ordinary accounts without deleting historic placeholder access', () => {
    expect(assignedAccountsFirst([source, ordinary, destination, identicallyNamed], groups)).toEqual([
      ordinary,
      identicallyNamed,
    ]);
    expect(assignedAccountsFirst([source, destination], groups)).toEqual([source, destination]);
    expect(assignedAccountsFirst([], groups)).toEqual([]);
  });
});
