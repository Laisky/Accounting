import { AlertCircle, CheckCircle2, ArrowDown, Info } from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

export type ImportReviewItem = { label: string; target: string };

export function jumpToImportSection(id: string) {
  const target = document.getElementById(id);
  if (!target) return;
  target.scrollIntoView?.({ block: 'start', behavior: 'instant' });
  if (target instanceof HTMLDetailsElement) target.open = true;
  const field =
    target.querySelector<HTMLElement>('[data-import-required="true"]') ??
    target.querySelector<HTMLElement>('input:not([disabled]), select:not([disabled]), summary, button:not([disabled])');
  const bounds = field?.getBoundingClientRect();
  if (bounds && (bounds.bottom < 0 || bounds.top > window.innerHeight))
    field?.scrollIntoView?.({ block: 'nearest', behavior: 'instant' });
  (field ?? target).focus({ preventScroll: true });
}

export function ImportReviewChecklist({
  batchId,
  items,
  blockingCount,
  checking,
  checkFailed,
  ready,
  partialReady,
  completed,
  terminal,
  working,
  onRetry,
  children,
  counts,
}: {
  batchId: string;
  items: ImportReviewItem[];
  blockingCount: number;
  checking: boolean;
  checkFailed: boolean;
  ready: boolean;
  partialReady?: boolean;
  completed: boolean;
  terminal?: 'alreadyImported' | 'empty';
  working: boolean;
  onRetry: () => void;
  children: ReactNode;
  counts: { label: string; value: number | undefined }[];
}) {
  const { t } = useTranslation();
  const summaryRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    // Focus once when a new file is uploaded. Ongoing validation must not steal focus from the user's input.
    summaryRef.current?.scrollIntoView?.({ block: 'start', behavior: 'instant' });
    summaryRef.current?.focus({ preventScroll: true });
  }, [batchId]);

  const message = terminal
    ? t('imports.review.' + terminal)
    : completed
      ? ''
      : working
        ? t('imports.stage.applying')
        : checkFailed
          ? t('imports.checklist.checkFailed')
          : items.length
            ? t(partialReady ? 'imports.checklist.partialBlocked' : 'imports.checklist.blocked')
            : checking
              ? t('imports.checklist.checking')
              : ready
                ? t('imports.checklist.ready')
                : t('imports.checklist.blocked');
  return (
    <section
      id="import-checklist"
      ref={summaryRef}
      className="importReviewChecklist"
      data-ready={ready || completed || terminal === 'alreadyImported'}
      data-blocking={items.length > 0 || checkFailed}
      aria-label={t('imports.checklist.title')}
      tabIndex={-1}
    >
      <div className="importChecklistHeading">
        {ready || completed || terminal === 'alreadyImported' ? (
          <CheckCircle2 size={20} aria-hidden="true" />
        ) : items.length || checkFailed ? (
          <AlertCircle size={20} aria-hidden="true" />
        ) : (
          <Info size={20} aria-hidden="true" />
        )}
        <div>
          <h2>
            {completed && !terminal
              ? t('imports.review.completedTitle')
              : checkFailed
                ? t('imports.checklist.checkFailed')
                : items.length
                  ? t(partialReady ? 'imports.checklist.fullImportRequired' : 'imports.checklist.actionRequired', {
                      count: blockingCount,
                    })
                  : t('imports.checklist.title')}
          </h2>
          {!completed ? <p>{t('imports.stage.staged')}</p> : null}
        </div>
      </div>
      {message ? <p role="status">{message}</p> : null}
      <dl className="importReviewCounts">
        {counts.map(({ label, value }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value === undefined ? '—' : value}</dd>
          </div>
        ))}
      </dl>
      {items.length ? (
        <ul>
          {items.map((item) => (
            <li key={item.target + item.label}>
              <button type="button" onClick={() => jumpToImportSection(item.target)}>
                <span>{item.label}</span>
                <ArrowDown size={16} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {checkFailed ? (
        <button type="button" className="mobileSecondaryButton" onClick={onRetry}>
          {t('imports.checklist.retry')}
        </button>
      ) : null}
      {children}
    </section>
  );
}
