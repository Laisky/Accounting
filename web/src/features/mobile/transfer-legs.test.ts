import { describe, expect, it } from 'vitest';
import { type Entry } from '@/lib/api/ledger';
import { convertEntryAmountCents, entryCashflow, formatEntryNativeAmount } from '@/lib/money';
import { explicitAccountLeg } from './account-transaction-utils';

const entry: Entry = {
  id: 'synthetic-transfer',
  bookId: 'b',
  creatorUserId: 'owner',
  informational: false,
  subjectId: 'subject-1',
  type: 'transfer',
  accountId: 'source',
  destinationAccountId: 'destination',
  amountCents: 7200,
  transactionCurrency: 'CNY',
  accountCurrency: 'CNY',
  bookReportingCurrency: 'USD',
  occurredAt: '2026-07-01T00:00:00Z',
  createdAt: '2026-07-01T00:00:00Z',
  updatedAt: '2026-07-01T00:00:00Z',
  transferLegs: {
    sourceAmountCents: 7200,
    sourceCurrency: 'CNY',
    destinationAmountCents: 1000,
    destinationCurrency: 'USD',
    reportingAmountCents: 1000,
    reportingCurrency: 'USD',
    feeTreatment: 'none',
    valuationStatus: 'known',
  },
};
describe('explicit transfer leg display', () => {
  it('selects independently signed principal in each own currency', () => {
    expect(explicitAccountLeg('source', entry)).toEqual({ cents: -7200, currency: 'CNY' });
    expect(explicitAccountLeg('destination', entry)).toEqual({ cents: 1000, currency: 'USD' });
    expect(explicitAccountLeg('unrelated', entry)).toBeUndefined();
  });
  it('never substitutes current exchange rates for a frozen transfer valuation', () => {
    const rates = new Map([
      ['CNY', 4],
      ['USD', 1],
      ['EUR', 0.9],
    ]);
    expect(convertEntryAmountCents(entry, 'USD', rates)).toBe(1000);
    expect(convertEntryAmountCents(entry, 'CNY', rates)).toBe(7200);
    expect(convertEntryAmountCents(entry, 'EUR', rates)).toBeNull();
  });
  it('retains exact native amounts when reporting is unknown and never estimates using current rates', () => {
    const unknown: Entry = {
      ...entry,
      transferLegs: {
        ...entry.transferLegs!,
        feeTreatment: 'unclassified',
        valuationStatus: 'unknown',
        reportingAmountCents: null,
      },
    };
    expect(explicitAccountLeg('source', unknown)).toEqual({ cents: -7200, currency: 'CNY' });
    expect(explicitAccountLeg('destination', unknown)).toEqual({ cents: 1000, currency: 'USD' });
    expect(
      convertEntryAmountCents(
        unknown,
        'USD',
        new Map([
          ['USD', 1],
          ['CNY', 7],
        ]),
      ),
    ).toBeNull();
    expect(convertEntryAmountCents(unknown, 'CNY', new Map())).toBeNull();
    expect(formatEntryNativeAmount(unknown)).toBe('CN¥72.00 → $10.00');
  });
  it('excludes imported informational zero from cashflow and avoids fabricating currency', () => {
    const zero: Entry = {
      ...entry,
      type: 'expense',
      transferLegs: undefined,
      informational: true,
      amountCents: 0,
      transactionCurrency: '',
    };
    expect(entryCashflow(zero)).toBeNull();
    expect(formatEntryNativeAmount(zero)).toBe('0');
  });
});
