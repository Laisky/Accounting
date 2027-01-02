import { describe, expect, it } from 'vitest';
import { buildExactRateIndex, convertCurrencyAmountCents, sumNativeAmounts, formatMoney } from './money';

describe('native-only display FX', () => {
  const rates = new Map([
    ['USD', '1'],
    ['CAD', '1.444997'],
    ['CNY', '6.6667'],
    ['HKD', '7.8112'],
    ['JPY', '151.993'],
  ]);
  it('calculates exact cross rates and groups native amounts before rounding', () => {
    expect(convertCurrencyAmountCents(12345, 'USD', 'CAD', rates)).toBe(17838);
    expect(convertCurrencyAmountCents(-100, 'CAD', 'USD', rates)).toBe(-69);
    expect(
      sumNativeAmounts(
        [
          { currency: 'USD', amountCents: 1 },
          { currency: 'USD', amountCents: 1 },
        ],
        'CAD',
        rates,
      ),
    ).toBe(3);
    expect(sumNativeAmounts([{ currency: 'CHF', amountCents: 300 }], 'CAD', rates)).toBeNull();
    expect(convertCurrencyAmountCents(123, 'CHF', 'CHF', rates)).toBe(123);
  });
  it('preserves fractional legacy JPY and rejects fabricated bootstrap display rates', () => {
    expect(formatMoney(12345, 'JPY')).toContain('123.45');
    expect(
      buildExactRateIndex([
        { currency: 'CAD', unitsPerUsd: '1.36', source: 'bootstrap', updatedAt: new Date().toISOString() },
      ]).has('CAD'),
    ).toBe(false);
  });
});
