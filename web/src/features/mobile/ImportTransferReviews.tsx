import { SearchSelect } from '@/components/ui/SearchSelect';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { normalizeImeNumber, useImeInput } from '@/hooks/useImeInput';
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
  if (!unresolved.length) {
    return (
      <details className="importDisclosure">
        <summary>{t('imports.review.reviewedTransfers', { count: reviewed.length })}</summary>
        {reviewed.map(renderRow)}
      </details>
    );
  }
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
  const [valuation, setValuation] = useState(
    value?.reportingAmountCents == null ? '' : (value.reportingAmountCents / 100).toFixed(2),
  );
  const [confirmedNoFee, setConfirmedNoFee] = useState(value?.feeTreatment === 'none');
  const valuationInput = useImeInput(valuation, (raw) => {
    setValuation(normalizeImeNumber(raw));
    invalidate();
  });
  const sameCurrencyUnequal =
    review.sourceCurrency === destinationCurrency && review.sourceAmountCents !== review.destinationAmountCents;
  const needsOptionalValuation =
    !sameCurrencyUnequal &&
    Boolean(destinationCurrency) &&
    review.reportingCurrency !== review.sourceCurrency &&
    review.reportingCurrency !== destinationCurrency;
  const reportingCents = sameCurrencyUnequal
    ? null
    : review.reportingCurrency === review.sourceCurrency
      ? review.sourceAmountCents
      : review.reportingCurrency === destinationCurrency
        ? review.destinationAmountCents
        : exactCents(valuation);
  const valid = Boolean(
    destinationCurrency && (!needsOptionalValuation || !valuation.trim() || reportingCents !== null),
  );
  function invalidate() {
    if (value) onChange(null);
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
            {number(review.destinationAmountCents)}{' '}
            {destinationCurrency || (
              <span className="importUnknownValue" role="img" aria-label={t('imports.transferReview.unknownCurrency')}>
                ?
              </span>
            )}
          </b>
        </div>
      </div>
      <label>
        {t('imports.transferReview.destinationCurrency')}
        <SearchSelect
          aria-label={t('imports.transferReview.destinationCurrency')}
          value={destinationCurrency}
          data-import-required={!destinationCurrency}
          aria-required={true}
          aria-invalid={!destinationCurrency}
          onChange={(e) => {
            setDestinationCurrency(e.target.value as Legs['destinationCurrency'] | '');
            setConfirmedNoFee(false);
            invalidate();
          }}
        >
          <option value="" disabled>
            {t('imports.transferReview.chooseCurrency')}
          </option>
          {['USD', 'CAD', 'CNY', 'EUR', 'HKD', 'JPY'].map((currency) => (
            <option key={currency} value={currency}>
              {currency}
            </option>
          ))}
        </SearchSelect>
      </label>
      {!destinationCurrency && review.suggestedCurrency ? (
        <p>{t('imports.transferReview.suggestedCurrency', { currency: review.suggestedCurrency })}</p>
      ) : null}
      {needsOptionalValuation ? (
        <label>
          {t('imports.review.optionalValuation', { currency: review.reportingCurrency })}
          <input {...valuationInput} inputMode="decimal" />
        </label>
      ) : null}
      {destinationCurrency && reportingCents === null ? <p>{t('imports.review.unvaluedTransfer')}</p> : null}
      {destinationCurrency && !sameCurrencyUnequal ? (
        <label className="importReviewCheckbox">
          <input
            type="checkbox"
            checked={confirmedNoFee}
            onChange={(e) => {
              setConfirmedNoFee(e.target.checked);
              invalidate();
            }}
          />
          {t('imports.review.optionalNoFee')}
        </label>
      ) : null}
      {sameCurrencyUnequal ? <p>{t('imports.review.unequalSameCurrency')}</p> : null}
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
            reportingAmountCents: reportingCents,
            valuationStatus: reportingCents === null ? 'unknown' : 'known',
            reportingCurrency: review.reportingCurrency,
            feeTreatment: confirmedNoFee && !sameCurrencyUnequal ? 'none' : 'unclassified',
          })
        }
      >
        {value ? t('imports.transferReview.confirmed') : t('imports.transferReview.confirm')}
      </button>
    </div>
  );
}
