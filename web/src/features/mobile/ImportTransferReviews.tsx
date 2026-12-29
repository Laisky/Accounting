import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ImportAccountPlan, ImportTransferLegMappings } from '@/lib/api/imports';
type Review = NonNullable<ImportAccountPlan['transferReviews']>[number];
type Legs = ImportTransferLegMappings[string];
type Props = {
  reviews: Review[];
  mappings: ImportTransferLegMappings;
  onChange: (row: number, legs: Legs | null) => void;
};
function exactCents(value: string): number | null {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim())) return null;
  const [whole, fraction = ''] = value.trim().split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}
export function ImportTransferReviews({ reviews, mappings, onChange }: Props) {
  const { t } = useTranslation();
  const [page, setPage] = useState(0);
  if (!reviews.length) return null;
  const pageCount = Math.ceil(reviews.length / 10);
  const current = Math.min(page, pageCount - 1);
  return (
    <section
      id="import-transfers"
      tabIndex={-1}
      className="mobileImportMemberMappings"
      aria-label={t('imports.transferReview.title')}
    >
      <h3>{t('imports.transferReview.title')}</h3>
      <p>{t('imports.transferReview.explanation')}</p>
      {reviews.slice(current * 10, current * 10 + 10).map((review) => (
        <ReviewRow
          key={review.rowNumber}
          review={review}
          value={mappings[String(review.rowNumber)]}
          onChange={(legs) => onChange(review.rowNumber, legs)}
        />
      ))}
      {pageCount > 1 ? (
        <div>
          <button
            type="button"
            aria-label={t('imports.preview.previousRows')}
            disabled={current === 0}
            onClick={() => setPage(current - 1)}
          >
            ‹
          </button>{' '}
          {current + 1}/{pageCount}{' '}
          <button
            type="button"
            aria-label={t('imports.preview.nextRows')}
            disabled={current >= pageCount - 1}
            onClick={() => setPage(current + 1)}
          >
            ›
          </button>
        </div>
      ) : null}
    </section>
  );
}
function ReviewRow({
  review,
  value,
  onChange,
}: {
  review: Review;
  value?: Legs;
  onChange: (legs: Legs | null) => void;
}) {
  const { t } = useTranslation();
  const [destinationCurrency, setDestinationCurrency] = useState<Legs['destinationCurrency'] | ''>(
    value?.destinationCurrency ?? '',
  );
  const [valuation, setValuation] = useState(value ? (value.reportingAmountCents / 100).toFixed(2) : '');
  const [confirmed, setConfirmed] = useState(Boolean(value));
  const reportingCents =
    review.reportingCurrency === review.sourceCurrency
      ? review.sourceAmountCents
      : review.reportingCurrency === destinationCurrency
        ? review.destinationAmountCents
        : exactCents(valuation);
  const valid = Boolean(
    destinationCurrency &&
    confirmed &&
    reportingCents &&
    (review.sourceCurrency !== destinationCurrency || review.sourceAmountCents === review.destinationAmountCents),
  );
  function invalidate() {
    setConfirmed(false);
    onChange(null);
  }
  const number = (v: number) => (v / 100).toFixed(2);
  return (
    <div className="mobileImportMappingGroup">
      <strong>{t('imports.transferReview.row', { row: review.rowNumber })}</strong>
      <p>
        {review.sourceName} · {number(review.sourceAmountCents)} {review.sourceCurrency} → {review.destinationName} ·{' '}
        {number(review.destinationAmountCents)}
      </p>
      <label>
        {t('imports.transferReview.destinationCurrency')}
        <select
          value={destinationCurrency}
          onChange={(e) => {
            setDestinationCurrency(e.target.value as Legs['destinationCurrency'] | '');
            invalidate();
          }}
        >
          <option value="">{t('imports.accountMapping.choose')}</option>
          {['USD', 'CAD', 'CNY', 'EUR'].map((currency) => (
            <option key={currency} value={currency}>
              {currency}
            </option>
          ))}
        </select>
      </label>
      {review.reportingCurrency !== review.sourceCurrency && review.reportingCurrency !== destinationCurrency ? (
        <label>
          {t('imports.transferReview.reportingAmount', { currency: review.reportingCurrency })}
          <input
            value={valuation}
            inputMode="decimal"
            onChange={(e) => {
              setValuation(e.target.value);
              invalidate();
            }}
          />
        </label>
      ) : null}
      <label>
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(e) => {
            setConfirmed(e.target.checked);
            if (!e.target.checked) onChange(null);
          }}
        />{' '}
        {t('imports.transferReview.noFee')}
      </label>
      {review.sourceCurrency === destinationCurrency && review.sourceAmountCents !== review.destinationAmountCents ? (
        <p>{t('imports.transferReview.feeRequired')}</p>
      ) : null}
      <button
        type="button"
        disabled={!valid}
        onClick={() =>
          onChange({
            sourceAmountCents: review.sourceAmountCents,
            sourceCurrency: review.sourceCurrency,
            destinationAmountCents: review.destinationAmountCents,
            destinationCurrency: destinationCurrency as Legs['destinationCurrency'],
            reportingAmountCents: reportingCents!,
            reportingCurrency: review.reportingCurrency,
            feeTreatment: 'none',
          })
        }
      >
        {value ? t('imports.transferReview.confirmed') : t('imports.transferReview.confirm')}
      </button>
    </div>
  );
}
