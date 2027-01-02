import type { Entry, ExchangeRate } from './api/ledger';

export const displayCurrencies = ['CNY', 'USD', 'CAD', 'HKD', 'JPY'] as const;
export const defaultDisplayCurrencies = ['CNY', 'USD', 'CAD'] as const;
export type RateIndex = ReadonlyMap<string, number | string>;
export type FxSnapshot = { source: string; updatedAt: string; stale: boolean };

export const supportedCurrencies = ['USD', 'EUR', 'CNY', 'CAD', 'HKD', 'JPY'] as const;

// Keep the provider's decimal strings intact for spot display conversion.
export function buildExactRateIndex(rates: ExchangeRate[], includeBootstrap = false): RateIndex {
  const index = new Map<string, string>();
  const now = Date.now();
  for (const rate of rates) {
    const observed = Date.parse(rate.updatedAt);
    if (!includeBootstrap && (rate.source === 'bootstrap' || !Number.isFinite(observed) || observed > now)) continue;
    if (!positiveDecimal(rate.unitsPerUsd)) continue;
    index.set(normalizeCurrencyCode(rate.currency), rate.unitsPerUsd);
  }
  return index;
}

export function displayFxSnapshot(rates: ExchangeRate[]): FxSnapshot | undefined {
  const now = Date.now();
  const real = rates.filter(
    (rate) =>
      rate.source !== 'bootstrap' && Number.isFinite(Date.parse(rate.updatedAt)) && Date.parse(rate.updatedAt) <= now,
  );
  const first = real[0];
  if (!first) return undefined;
  return {
    source: first.source,
    updatedAt: first.updatedAt,
    stale: now - Date.parse(first.updatedAt) > 7 * 60 * 60 * 1000,
  };
}

type Rational = { numerator: bigint; denominator: bigint };
function positiveDecimal(value: number | string | undefined): Rational | null {
  if (value === undefined) return null;
  const match = String(value)
    .trim()
    .match(/^([0-9]+)(?:\.([0-9]+))?(?:e([+-]?[0-9]+))?$/i);
  if (!match || !match[1] || match[1].length + (match[2]?.length ?? 0) > 40) return null;
  const exponent = Number(match[3] ?? '0') - (match[2]?.length ?? 0);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 40) return null;
  const digits = BigInt(match[1] + (match[2] ?? ''));
  if (digits <= 0n) return null;
  return exponent >= 0
    ? { numerator: digits * 10n ** BigInt(exponent), denominator: 1n }
    : { numerator: digits, denominator: 10n ** BigInt(-exponent) };
}

function roundRatio(numerator: bigint, denominator: bigint): number | null {
  const sign = numerator < 0n ? -1n : 1n;
  const abs = numerator * sign;
  const rounded = (abs / denominator + (2n * (abs % denominator) >= denominator ? 1n : 0n)) * sign;
  const result = Number(rounded);
  return Number.isSafeInteger(result) ? result : null;
}

// compactMoney receives cents and returns a dense center-label amount.
export function compactMoney(cents: number): string {
  return (cents / 100).toLocaleString('en-US', { maximumFractionDigits: 0 });
}

// convertEntryAmountCents receives an entry, target currency, and rates and returns converted cents or null when FX is missing.
export function convertEntryAmountCents(entry: Entry, targetCurrency: string, rates: RateIndex): number | null {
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

export function convertEntryCashflowCents(entry: Entry, targetCurrency: string, rates: RateIndex): number | null {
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
  rates: RateIndex,
  exchangeRate?: string,
): number | null {
  if (!Number.isSafeInteger(amountCents)) return null;
  const normalizedSource = normalizeCurrencyCode(sourceCurrency);
  const normalizedTarget = normalizeCurrencyCode(targetCurrency);
  if (normalizedSource === normalizedTarget || amountCents === 0) return amountCents;
  const rate = parseExchangeRate(exchangeRate);
  if (rate?.from === normalizedSource && rate.to === normalizedTarget)
    return roundRatio(BigInt(amountCents) * rate.rate.numerator, rate.rate.denominator);
  if (rate?.from === normalizedTarget && rate.to === normalizedSource)
    return roundRatio(BigInt(amountCents) * rate.rate.denominator, rate.rate.numerator);
  const sourceRate = positiveDecimal(rates.get(normalizedSource));
  const targetRate = positiveDecimal(rates.get(normalizedTarget));
  if (!sourceRate || !targetRate) return null;
  return roundRatio(
    BigInt(amountCents) * targetRate.numerator * sourceRate.denominator,
    targetRate.denominator * sourceRate.numerator,
  );
}

// formatMoney receives cents and an ISO currency code and returns localized currency text.
export function formatMoney(cents: number, currencyCode: string): string {
  try {
    const options: Intl.NumberFormatOptions = { style: 'currency', currency: currencyCode };
    if (normalizeCurrencyCode(currencyCode) === 'JPY' && cents % 100 !== 0) {
      options.minimumFractionDigits = 2;
      options.maximumFractionDigits = 2;
    }
    return new Intl.NumberFormat('en-US', options).format(cents / 100);
  } catch {
    return (
      normalizeCurrencyCode(currencyCode) +
      ' ' +
      (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    );
  }
}

// normalizeCurrencyCode receives user or API currency text and returns an uppercase code.
export function normalizeCurrencyCode(value: string): string {
  return value.trim().toUpperCase();
}

// parseExchangeRate receives exchange metadata and returns a normalized rate tuple.
function parseExchangeRate(value?: string): { from: string; to: string; rate: Rational } | null {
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

  const rate = positiveDecimal(rateToken);
  if (!rate) {
    return null;
  }

  return {
    from,
    to,
    rate,
  };
}

// Convert grouped native totals directly to the selected display currency.
// Null means at least one nonzero native amount cannot be valued.
export function sumNativeAmounts(
  amounts: readonly { amountCents: number; currency: string }[],
  target: string,
  rates: RateIndex,
): number | null {
  const grouped = new Map<string, bigint>();
  for (const { amountCents, currency } of amounts) {
    if (!Number.isSafeInteger(amountCents)) return null;
    grouped.set(currency, (grouped.get(currency) ?? 0n) + BigInt(amountCents));
  }
  let total = 0;
  for (const [currency, amount] of grouped) {
    const converted = convertCurrencyAmountCents(Number(amount), currency, target, rates);
    if (converted === null) return null;
    total += converted;
    if (!Number.isSafeInteger(total)) return null;
  }
  return total;
}
