import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ImportAccountPlan, ImportPreviewBatch } from '@/lib/api/imports';

type Reason = NonNullable<ImportAccountPlan['monetaryReviewReasons']>[string] | 'unknown';
type Row = ImportPreviewBatch['rows'][number];

export function ImportMonetaryReview({
  plan,
  rows,
  sample,
  onReplace,
}: {
  plan: ImportAccountPlan;
  rows: number[];
  sample: Row[];
  onReplace: () => void;
}) {
  const { t } = useTranslation();
  const [pages, setPages] = useState<Record<string, number>>({});
  const byRow = new Map(sample.map((row) => [row.rowNumber, row]));
  const groups = new Map<Reason, number[]>();
  for (const row of rows) {
    const reason = plan.monetaryReviewReasons?.[String(row)] ?? 'unknown';
    groups.set(reason, [...(groups.get(reason) ?? []), row]);
  }
  return (
    <section
      id="import-amounts"
      tabIndex={-1}
      className="importReviewSection"
      aria-label={t('imports.review.sourceIssues')}
    >
      <div className="importReviewSectionHeader">
        <h3>{t('imports.review.sourceIssues')}</h3>
        <strong>{rows.length}</strong>
      </div>
      <p>{t('imports.review.sourceExplanation')}</p>
      {[...groups].map(([reason, group]) => {
        const pageCount = Math.ceil(group.length / 10);
        const page = Math.min(pages[reason] ?? 0, pageCount - 1);
        return (
          <details className="importIssueGroup" key={reason}>
            <summary>
              <strong>{t('imports.review.reason.' + reason)}</strong>
              <span>{group.length}</span>
            </summary>
            <p>{t('imports.review.action.' + reason)}</p>
            <ul className="importIssueRows">
              {group.slice(page * 10, page * 10 + 10).map((number) => {
                const row = byRow.get(number);
                const title = row?.note || row?.merchant || row?.category;
                const context = [row?.occurredAt, row?.account, row?.destinationAccount].filter(Boolean).join(' · ');
                return (
                  <li key={number}>
                    <div>
                      <small>{t('imports.transferReview.row', { row: number })}</small>
                      {title ? <strong>{title}</strong> : null}
                      {context ? <span>{context}</span> : null}
                    </div>
                    {row?.amount ? <b>{[row.currency, row.amount].filter(Boolean).join(' ')}</b> : null}
                  </li>
                );
              })}
            </ul>
            {pageCount > 1 ? (
              <div className="importReviewPagination">
                <button
                  type="button"
                  className="mobileSecondaryButton"
                  disabled={page === 0}
                  onClick={() => setPages((current) => ({ ...current, [reason]: page - 1 }))}
                >
                  {t('imports.preview.previousRows')}
                </button>
                <span>
                  {page + 1}/{pageCount}
                </span>
                <button
                  type="button"
                  className="mobileSecondaryButton"
                  disabled={page + 1 >= pageCount}
                  onClick={() => setPages((current) => ({ ...current, [reason]: page + 1 }))}
                >
                  {t('imports.preview.nextRows')}
                </button>
              </div>
            ) : null}
          </details>
        );
      })}
      <button type="button" className="mobileSecondaryButton" onClick={onReplace}>
        {t('imports.review.replaceFile')}
      </button>
    </section>
  );
}
