import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ImportAccountPlan, ImportTransferLegMappings } from '@/lib/api/imports';
type Review = NonNullable<ImportAccountPlan['transferReviews']>[number];
type Legs = ImportTransferLegMappings[string];
type Props = {
  reviews: Review[];
  mappings: ImportTransferLegMappings;
  unresolvedRows?: number[];
  onChange: (row: number, legs: Legs | null) => void;
};
function exactCents(value: string): number | null {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value.trim())) return null;
  const [whole, fraction = ''] = value.trim().split('.');
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}
export function ImportTransferReviews({ reviews, mappings, onChange, unresolvedRows }: Props) {
  const { t } = useTranslation();
  const [page, setPage] = useState(0);
  if (!reviews.length) return null;
  const unresolved = reviews.filter((review) =>
    unresolvedRows ? unresolvedRows.includes(review.rowNumber) : !mappings[String(review.rowNumber)],
  );
  const reviewed = reviews.filter((review) => !unresolved.includes(review));
  const pageCount = Math.max(1, Math.ceil(unresolved.length / 10));
  const current = Math.min(page, pageCount - 1);
  const renderRow = (review: Review) => (
    <ReviewRow
      key={review.rowNumber}
      review={review}
      value={mappings[String(review.rowNumber)]}
      onChange={(legs) => onChange(review.rowNumber, legs)}
    />
  );
  return (
    <section
      id="import-transfers"
      tabIndex={-1}
      className="importReviewSection"
      aria-label={t('imports.transferReview.title')}
    >
      <div className="importReviewSectionHeader">
        <h3>{t('imports.transferReview.title')}</h3>
        <strong>{unresolved.length}</strong>
      </div>
      {unresolved.length ? <p>{t('imports.transferReview.explanation')}</p> : null}
      {unresolved.slice(current * 10, current * 10 + 10).map(renderRow)}
      {pageCount > 1 ? (
        <div className="importReviewPagination">
          <button
            className="mobileSecondaryButton"
            type="button"
            disabled={current === 0}
            onClick={() => setPage(current - 1)}
          >
            {t('imports.preview.previousRows')}
          </button>
          <span>
            {current + 1}/{pageCount}
          </span>
          <button
            className="mobileSecondaryButton"
            type="button"
            disabled={current >= pageCount - 1}
            onClick={() => setPage(current + 1)}
          >
            {t('imports.preview.nextRows')}
          </button>
        </div>
      ) : null}
      {reviewed.length ? (
        <details className="importDisclosure">
          <summary>{t('imports.review.reviewedTransfers', { count: reviewed.length })}</summary>
          {reviewed.map(renderRow)}
        </details>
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
      <div className="importTransferLegs">
        <div>
          <small>{t('imports.review.outgoing')}</small>
          <strong>{review.sourceName}</strong>
          <b>
            {number(review.sourceAmountCents)} {review.sourceCurrency}
          </b>
        </div>
        <div>
          <small>{t('imports.review.incoming')}</small>
          <strong>{review.destinationName}</strong>
          <b>
            {number(review.destinationAmountCents)} {destinationCurrency || '—'}
          </b>
        </div>
      </div>
      <label>
        {t('imports.transferReview.destinationCurrency')}
        <select
          value={destinationCurrency}
          data-import-required={!destinationCurrency}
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
            data-import-required={!reportingCents}
            inputMode="decimal"
            onChange={(e) => {
              setValuation(e.target.value);
              invalidate();
            }}
          />
        </label>
      ) : null}
      <label className="importReviewCheckbox">
        <input
          type="checkbox"
          data-import-required={!confirmed}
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
        className="mobileSecondaryButton"
        disabled={!valid || Boolean(value)}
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
