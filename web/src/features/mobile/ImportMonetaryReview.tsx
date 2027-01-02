import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Timestamp } from '@/components/Timestamp';
import type { ImportAccountPlan } from '@/lib/api/imports';

type Issue = NonNullable<ImportAccountPlan['monetaryIssues']>[number];

export function ImportMonetaryReview({ issues, onReplace }: { issues: Issue[]; onReplace: () => void }) {
  const { t } = useTranslation();
  const [pages, setPages] = useState<Record<string, number>>({});
  const groups = new Map<string, Issue[]>();
  for (const issue of issues) {
    const key = issue.reason + ':' + issue.action;
    groups.set(key, [...(groups.get(key) ?? []), issue]);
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
        <strong>{issues.length}</strong>
      </div>
      <p>{t('imports.review.sourceExplanation')}</p>
      <button type="button" className="mobileSecondaryButton" onClick={onReplace}>
        {t('imports.review.replaceFile')}
      </button>

      {[...groups].map(([key, group]) => {
        const first = group[0];
        if (!first) return null;
        const { reason, action } = first;
        const pageCount = Math.ceil(group.length / 10);
        const page = Math.min(pages[key] ?? 0, pageCount - 1);
        const fallbackReason = t('imports.review.reason.unknown');
        const fallbackAction = t('imports.review.nextAction.' + action, {
          defaultValue: t('imports.review.action.unknown'),
        });
        return (
          <details className="importIssueGroup" key={key}>
            <summary data-import-required="true">
              <strong>{t('imports.review.reason.' + reason, { defaultValue: fallbackReason })}</strong>
              <span>{group.length}</span>
            </summary>
            <p>{t('imports.review.action.' + reason, { defaultValue: fallbackAction })}</p>
            <ul className="importIssueRows">
              {group.slice(page * 10, page * 10 + 10).map((issue) => {
                const context = [issue.sourceAccount, issue.sourceType].filter(Boolean).join(' · ');
                return (
                  <li key={issue.rowNumber}>
                    <div>
                      <small>{t('imports.transferReview.row', { row: issue.rowNumber })}</small>
                      {issue.note ? <strong>{issue.note}</strong> : null}
                      {issue.occurredAt || context ? (
                        <span>
                          {issue.occurredAt ? <Timestamp value={issue.occurredAt} focusable /> : null}
                          {issue.occurredAt && context ? ' · ' : null}
                          {context}
                        </span>
                      ) : null}
                    </div>
                    {issue.sourceAmount != null || reason === 'invalid_amount' || reason === 'unsupported_currency' ? (
                      <b>
                        {issue.sourceAmount != null && issue.sourceAmount !== '' ? (
                          issue.sourceAmount
                        ) : (
                          <span
                            className={reason === 'invalid_amount' ? 'importUnknownValue' : undefined}
                            role="img"
                            aria-label={t('imports.review.unknownAmount')}
                          >
                            ?
                          </span>
                        )}{' '}
                        {issue.sourceCurrency || (
                          <span
                            className={reason === 'unsupported_currency' ? 'importUnknownValue' : undefined}
                            role="img"
                            aria-label={t('imports.review.unknownCurrency')}
                          >
                            ?
                          </span>
                        )}
                      </b>
                    ) : null}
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
                  onClick={() => setPages((current) => ({ ...current, [key]: page - 1 }))}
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
                  onClick={() => setPages((current) => ({ ...current, [key]: page + 1 }))}
                >
                  {t('imports.preview.nextRows')}
                </button>
              </div>
            ) : null}
          </details>
        );
      })}
    </section>
  );
}
