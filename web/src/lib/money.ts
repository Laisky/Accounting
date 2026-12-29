import type { Entry, ExchangeRate } from './api/ledger';

export const supportedCurrencies = ['USD', 'EUR', 'CNY', 'CAD'] as const;

// buildRateIndex receives API exchange rates and returns a currency-to-units-per-USD map.
export function buildRateIndex(rates: ExchangeRate[]): Map<string, number> {
  const index = new Map<string, number>();
  for (const rate of rates) {
    const value = Number(rate.unitsPerUsd);
    if (!Number.isFinite(value) || value <= 0) {
      continue;
    }
    index.set(normalizeCurrencyCode(rate.currency), value);
  }

  return index;
}

// compactMoney receives cents and returns a dense center-label amount.
export function compactMoney(cents: number): string {
  return (cents / 100).toLocaleString('en-US', { maximumFractionDigits: 0 });
}

// convertEntryAmountCents receives an entry, target currency, and rates and returns converted cents or null when FX is missing.
export function convertEntryAmountCents(
  entry: Entry,
  targetCurrency: string,
  rates: Map<string, number>,
): number | null {
  if (entry.transferLegs) {
    const legs = entry.transferLegs;
    if (legs.valuationStatus === 'unknown' || legs.reportingAmountCents === null) return null;
    const target = normalizeCurrencyCode(targetCurrency);
    if (target === legs.reportingCurrency) return legs.reportingAmountCents;
    if (target === legs.sourceCurrency) return legs.sourceAmountCents;
    if (target === legs.destinationCurrency) return legs.destinationAmountCents;
    return null;
  }
  const sourceCurrency = normalizeCurrencyCode(
    entry.transactionCurrency || entry.bookReportingCurrency || targetCurrency,
  );
  return convertCurrencyAmountCents(entry.amountCents, sourceCurrency, targetCurrency, rates, entry.exchangeRate);
}

// Bookkeeping refunds reverse an expense rather than creating income. Informational history has no postings.
export function entryCashflow(entry: Entry): 'income' | 'expense' | null {
  if (entry.informational) return null;
  if (entry.type === 'income') return 'income';
  if (entry.type === 'expense' || entry.type === 'refund') return 'expense';
  return null;
}

export function convertEntryCashflowCents(
  entry: Entry,
  targetCurrency: string,
  rates: Map<string, number>,
): number | null {
  const amount = convertEntryAmountCents(entry, targetCurrency, rates);
  return amount === null ? null : entry.type === 'refund' ? -amount : amount;
}

// Always render observed native amounts for history rather than a fabricated reporting valuation.
export function formatEntryNativeAmount(entry: Entry): string {
  if (entry.transferLegs) {
    const legs = entry.transferLegs;
    return (
      formatMoney(legs.sourceAmountCents, legs.sourceCurrency) +
      ' → ' +
      formatMoney(legs.destinationAmountCents, legs.destinationCurrency)
    );
  }
  if (entry.informational && !entry.transactionCurrency) return '0';
  const positive = ['income', 'refund', 'reimbursement', 'borrow', 'repayment', 'transfer'].includes(entry.type);
  const signed = entry.amountCents === 0 ? 0 : positive ? Math.abs(entry.amountCents) : -Math.abs(entry.amountCents);
  return formatMoney(signed, entry.transactionCurrency || entry.bookReportingCurrency);
}

// convertCurrencyAmountCents receives cents and source/target currencies and returns converted cents or null when FX is missing.
export function convertCurrencyAmountCents(
  amountCents: number,
  sourceCurrency: string,
  targetCurrency: string,
  rates: Map<string, number>,
  exchangeRate?: string,
): number | null {
  const normalizedSource = normalizeCurrencyCode(sourceCurrency);
  const normalizedTarget = normalizeCurrencyCode(targetCurrency);
  if (normalizedSource === normalizedTarget) {
    return amountCents;
  }

  const rate = parseExchangeRate(exchangeRate);
  if (rate?.from === normalizedSource && rate.to === normalizedTarget) {
    return Math.round(amountCents * rate.rate);
  }
  if (rate?.from === normalizedTarget && rate.to === normalizedSource) {
    return Math.round(amountCents / rate.rate);
  }

  const sourceRate = rates.get(normalizedSource);
  const targetRate = rates.get(normalizedTarget);
  if (!sourceRate || !targetRate) {
    return null;
  }

  return Math.round((amountCents * targetRate) / sourceRate);
}

// formatMoney receives cents and an ISO currency code and returns localized currency text.
export function formatMoney(cents: number, currencyCode: string): string {
  return moneyFormatter(currencyCode).format(cents / 100);
}

// normalizeCurrencyCode receives user or API currency text and returns an uppercase code.
export function normalizeCurrencyCode(value: string): string {
  return value.trim().toUpperCase();
}

// parseExchangeRate receives exchange metadata and returns a normalized rate tuple.
function parseExchangeRate(value?: string): { from: string; to: string; rate: number } | null {
  const match = (value ?? '')
    .trim()
    .toUpperCase()
    .match(/^([A-Z]{3})\/([A-Z]{3})=([0-9]+(?:\.[0-9]+)?)$/);
  if (!match) {
    return null;
  }

  const from = match[1];
  const to = match[2];
  const rateToken = match[3];
  if (!from || !to || !rateToken) {
    return null;
  }

  const rate = Number(rateToken);
  if (!Number.isFinite(rate) || rate <= 0) {
    return null;
  }

  return {
    from,
    to,
    rate,
  };
}

// moneyFormatter receives an ISO currency code and returns a safe localized formatter.
function moneyFormatter(currencyCode: string): Intl.NumberFormat {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currencyCode,
    });
  } catch {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
    });
  }
}
