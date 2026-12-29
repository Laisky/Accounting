import { useQuery } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, FileSpreadsheet, UploadCloud } from 'lucide-react';
import { type ChangeEvent, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Spinner } from '@/components/Spinner';
import { type AuthActor } from '@/lib/api/auth';
import {
  applyWacaiImport,
  previewWacaiImport,
  planWacaiImportAccounts,
  type ImportApplyResponse,
  type ImportPreviewBatch,
  type ImportTransferLegMappings,
  type ImportAccountPlan,
} from '@/lib/api/imports';
import { type BookListItem, type BookMember } from '@/lib/api/ledger';
import { apiErrorMessage } from '@/lib/apiErrorMessage';
import './import-preview.css';
import { ImportAccountMappings } from './ImportAccountMappings';
import { ImportTransferReviews } from './ImportTransferReviews';
import { ImportReviewChecklist, jumpToImportSection, type ImportReviewItem } from './ImportReviewChecklist';

type ImportStage = 'empty' | 'ready' | 'staging' | 'staged' | 'applying' | 'applied' | 'failed';

type PreviewMetric = {
  label: string;
  value: string | number;
};

type ImportPreviewViewProps = {
  actor: AuthActor;
  books: BookListItem[];
  members: BookMember[];
  onCreateBook: (name: string) => Promise<string>;
  selectedBookId: string;
  setSelectedBookId: (bookID: string) => void;
  onApplied: () => void;
  // onProcessingChange reports a blocking-work label to the shell (empty string when idle).
  onProcessingChange: (label: string) => void;
};

type MemberMappingRequirement = {
  sourceName: string;
  suggestedUserID: string;
};

// ImportPreviewView renders the mobile Wacai preview workflow.
export function ImportPreviewView({
  actor,
  books,
  members,
  onApplied,
  onCreateBook,
  onProcessingChange,
  selectedBookId,
  setSelectedBookId,
}: ImportPreviewViewProps) {
  const { t } = useTranslation();
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [stage, setStage] = useState<ImportStage>('empty');
  const [previewBatch, setPreviewBatch] = useState<ImportPreviewBatch | null>(null);
  const [applyResult, setApplyResult] = useState<ImportApplyResponse | null>(null);
  const [memberMappings, setMemberMappings] = useState<Record<string, string>>({});
  const [newBookName, setNewBookName] = useState('');
  const [error, setError] = useState('');
  const [isCreatingBook, setIsCreatingBook] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const metrics = usePreviewMetrics(previewBatch);
  const memberRequirements = useMemberMappingRequirements(previewBatch, actor, members);
  const effectiveMemberMappings = useEffectiveMemberMappings(memberRequirements, memberMappings);
  const missingMembers = memberRequirements.filter((requirement) => !effectiveMemberMappings[requirement.sourceName]);
  const hasMissingMemberMappings = missingMembers.length > 0;
  const suggestedBookName = previewBatch?.detected.books?.[0] ?? '';
  const [accountReview, setAccountReview] = useState<{ scope: string; mappings: Record<string, string> }>({
    scope: '',
    mappings: {},
  });
  const [transferReview, setTransferReview] = useState<{ scope: string; mappings: ImportTransferLegMappings }>({
    scope: '',
    mappings: {},
  });
  const accountScope = selectedBookId + ':' + (previewBatch?.id ?? '');
  const accountMappings = accountReview.scope === accountScope ? accountReview.mappings : {};
  const transferLegMappings = transferReview.scope === accountScope ? transferReview.mappings : {};
  const hasTransferMappings = Object.keys(transferLegMappings).length > 0;
  const planEnabled = Boolean(previewBatch && selectedBookId && previewBatch.errorCount === 0 && stage === 'staged');
  const baselinePlan = useQuery({
    queryKey: ['imports', 'account-plan', accountScope],
    queryFn: ({ signal }) => planWacaiImportAccounts(previewBatch!, selectedBookId, {}, signal),
    enabled: planEnabled,
  });
  const hasAccountMappings = Object.keys(accountMappings).length > 0;
  const reviewedPlan = useQuery({
    queryKey: ['imports', 'account-plan', accountScope, accountMappings, transferLegMappings],
    queryFn: ({ signal }) =>
      planWacaiImportAccounts(previewBatch!, selectedBookId, accountMappings, signal, transferLegMappings),
    enabled: planEnabled && (hasAccountMappings || hasTransferMappings),
  });
  const activePlan = hasAccountMappings || hasTransferMappings ? reviewedPlan : baselinePlan;
  const accountPlanReady = activePlan.isSuccess && !activePlan.isFetching && activePlan.data.unresolvedCount === 0;
  const reviewItems: ImportReviewItem[] = [];
  if (previewBatch && stage === 'staged') {
    if (!selectedBookId) reviewItems.push({ target: 'import-destination', label: t('imports.checklist.destination') });
    if (missingMembers.length)
      reviewItems.push({
        target: 'import-members',
        label: t('imports.checklist.members', { count: missingMembers.length }),
      });
    if (previewBatch.errorCount)
      reviewItems.push({
        target: 'import-rows',
        label: t('imports.checklist.fileErrors', { count: previewBatch.errorCount }),
      });
    if (activePlan.isSuccess && !activePlan.isFetching) {
      const plan = activePlan.data;
      const accounts = plan.requirements.reduce((count, requirement) => count + requirement.unresolvedCount, 0);
      const monetaryRows = plan.monetaryReviewRows ?? [];
      const transfers = monetaryRows.filter(
        (row) => plan.monetaryReviewReasons?.[String(row)] === 'distinct_transfer_legs',
      ).length;
      const amounts = monetaryRows.length - transfers;
      if (accounts)
        reviewItems.push({ target: 'import-accounts', label: t('imports.checklist.accounts', { count: accounts }) });
      if (transfers)
        reviewItems.push({
          target: plan.transferReviews?.length ? 'import-transfers' : 'import-amounts',
          label: t('imports.checklist.transfers', { count: transfers }),
        });
      if (amounts)
        reviewItems.push({ target: 'import-amounts', label: t('imports.checklist.amounts', { count: amounts }) });
    }
  }
  const readyToImport = Boolean(
    previewBatch &&
    selectedBookId &&
    previewBatch.errorCount === 0 &&
    !hasMissingMemberMappings &&
    accountPlanReady &&
    stage === 'staged',
  );

  function handleAccountMappingChange(key: string, value: string) {
    const mappings = { ...accountMappings };
    if (value) mappings[key] = value;
    else delete mappings[key];
    setAccountReview({ scope: accountScope, mappings });
  }

  // handleFileChange receives a file input event, stores the selected import file, and clears stale preview data.
  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0] ?? null;
    setSelectedFile(file);
    setPreviewBatch(null);
    setApplyResult(null);
    setMemberMappings({});
    setError('');
    setStage(file ? 'ready' : 'empty');
  }

  // handleClearSelection receives no parameters, clears the selected file and preview, and resets the input element.
  function handleClearSelection() {
    setSelectedFile(null);
    setPreviewBatch(null);
    setApplyResult(null);
    setMemberMappings({});
    setError('');
    setStage('empty');
    if (inputRef.current) {
      inputRef.current.value = '';
    }
  }

  // handleStageImport receives no parameters, uploads the selected file, and stores the returned preview batch.
  async function handleStageImport() {
    if (!selectedFile) {
      return;
    }

    setStage('staging');
    setError('');
    onProcessingChange(t('imports.stage.staging'));
    try {
      const batch = await previewWacaiImport(selectedFile);
      setPreviewBatch(batch);
      setApplyResult(null);
      setMemberMappings(defaultMemberMappings(batch, actor, members));
      setStage('staged');
    } catch (err) {
      setPreviewBatch(null);
      setError(apiErrorMessage(t, err, 'imports.error.previewFailed'));
      setStage('failed');
    } finally {
      onProcessingChange('');
    }
  }

  // handleApplyImport receives no parameters, applies the staged batch, and refreshes surrounding ledger data.
  async function handleApplyImport() {
    if (
      !previewBatch ||
      !selectedBookId ||
      previewBatch.errorCount > 0 ||
      hasMissingMemberMappings ||
      !accountPlanReady
    ) {
      return;
    }

    setStage('applying');
    setError('');
    onProcessingChange(t('imports.stage.applying'));
    try {
      const result = await applyWacaiImport({
        batch: previewBatch,
        bookId: selectedBookId,
        memberMappings: effectiveMemberMappings,
        accountMappings,
        transferLegMappings,
      });
      setApplyResult(result);
      setStage('applied');
      onApplied();
    } catch (err) {
      setError(apiErrorMessage(t, err, 'imports.error.applyFailed'));
      setStage('staged');
    } finally {
      onProcessingChange('');
    }
  }

  // handleMemberMappingChange receives a source name and stores the typed uid or email reference.
  function handleMemberMappingChange(sourceName: string, value: string) {
    setMemberMappings((current) => ({ ...current, [sourceName]: value }));
  }

  // handleCreateDestinationBook receives no parameters and creates a destination book from the typed name.
  async function handleCreateDestinationBook() {
    const name = newBookName.trim() || suggestedBookName.trim();
    if (!name) {
      return;
    }

    setIsCreatingBook(true);
    setError('');
    try {
      const bookID = await onCreateBook(name);
      setSelectedBookId(bookID);
      setNewBookName('');
    } catch (err) {
      setError(apiErrorMessage(t, err, 'imports.error.bookCreateFailed'));
    } finally {
      setIsCreatingBook(false);
    }
  }

  return (
    <section className="tabPanel importPanel" aria-label={t('imports.a11y.importData')}>
      <div className="panelIntro">
        <p>{t('imports.dataImport')}</p>
        <h1>{t('imports.chooseSource')}</h1>
      </div>

      {previewBatch ? (
        <ImportReviewChecklist
          batchId={previewBatch.id}
          items={reviewItems}
          checking={planEnabled && (!activePlan.isSuccess || activePlan.isFetching) && !activePlan.isError}
          checkFailed={planEnabled && activePlan.isError}
          ready={readyToImport}
          completed={stage === 'applied'}
          working={stage === 'applying'}
          onRetry={() => void activePlan.refetch()}
        >
          {stage !== 'applied' ? (
            <button className="mobilePrimaryButton" type="button" disabled={!readyToImport} onClick={handleApplyImport}>
              {stage === 'applying' ? (
                <>
                  <Spinner size={16} />
                  {t('imports.stage.applying')}
                </>
              ) : (
                t('imports.stage.apply')
              )}
            </button>
          ) : null}
          {applyResult ? (
            <p className="mobileImportMessage">
              <CheckCircle2 size={18} />
              {t('imports.stage.applied', { imported: applyResult.importedCount, skipped: applyResult.skippedCount })}
            </p>
          ) : null}
        </ImportReviewChecklist>
      ) : null}

      <label className={`mobileImportDrop ${selectedFile ? 'mobileImportDropReady' : ''}`}>
        <input
          ref={inputRef}
          type="file"
          accept=".csv,.xlsx"
          aria-label={t('imports.a11y.uploadFile')}
          disabled={stage === 'staging' || stage === 'applying'}
          onChange={handleFileChange}
        />
        <UploadCloud size={28} />
        <strong>{selectedFile?.name ?? t('imports.uploadPrompt')}</strong>
        <span>{selectedFile ? describeFile(selectedFile, t('imports.spreadsheet')) : t('imports.acceptedFormat')}</span>
      </label>

      <div className="mobileImportActions">
        <button
          className="mobilePrimaryButton"
          type="button"
          disabled={!selectedFile || stage === 'staging' || stage === 'applying' || Boolean(previewBatch)}
          onClick={handleStageImport}
        >
          {stage === 'staging' ? (
            <>
              <Spinner size={16} />
              {t('imports.stage.staging')}
            </>
          ) : (
            t('imports.stage.stage')
          )}
        </button>
        <button
          className="mobileSecondaryButton"
          type="button"
          disabled={!selectedFile || stage === 'staging' || stage === 'applying'}
          onClick={handleClearSelection}
        >
          {t('imports.clearFile')}
        </button>
      </div>

      <BookDestination
        books={books}
        isCreatingBook={isCreatingBook}
        newBookName={newBookName}
        selectedBookId={selectedBookId}
        suggestedBookName={suggestedBookName}
        onCreateBook={handleCreateDestinationBook}
        onNewBookNameChange={setNewBookName}
        onSelectBook={setSelectedBookId}
      />

      {error ? (
        <p className="mobileImportMessage mobileImportMessageError">
          <AlertCircle size={18} />
          {error}
        </p>
      ) : null}

      {previewBatch ? (
        <div className="mobileImportPreview" aria-label={t('imports.a11y.previewSummary')}>
          <div className="mobileImportMetrics">
            {metrics.map((metric) => (
              <div key={metric.label}>
                <span>{metric.label}</span>
                <strong>{metric.value}</strong>
              </div>
            ))}
          </div>

          <DetectedValues batch={previewBatch} />
          <MemberMappings
            mappings={memberMappings}
            requirements={memberRequirements}
            onChange={handleMemberMappingChange}
          />
          {planEnabled && baselinePlan.data ? (
            <ImportAccountMappings
              plan={activePlan.data ?? baselinePlan.data}
              mappings={accountMappings}
              onChange={handleAccountMappingChange}
            />
          ) : null}
          {planEnabled && (baselinePlan.data || activePlan.data) ? (
            <ImportTransferReviews
              key={accountScope}
              reviews={[
                ...new Map(
                  [...(baselinePlan.data?.transferReviews ?? []), ...(activePlan.data?.transferReviews ?? [])].map(
                    (row) => [row.rowNumber, row],
                  ),
                ).values(),
              ]}
              mappings={transferLegMappings}
              onChange={(row, value) => {
                const mappings = { ...transferLegMappings };
                if (value) mappings[String(row)] = value;
                else delete mappings[String(row)];
                setTransferReview({ scope: accountScope, mappings });
              }}
            />
          ) : null}
          {planEnabled && activePlan.isFetching ? <p>{t('imports.accountMapping.checking')}</p> : null}
          {planEnabled && activePlan.isError ? (
            <p className="mobileImportMessage mobileImportMessageError">{t('imports.accountMapping.error')}</p>
          ) : null}
          {planEnabled && activePlan.data && activePlan.data.unresolvedCount > 0 ? (
            <p className="mobileImportMessage mobileImportMessageWarning">
              {t('imports.accountMapping.unresolved', { count: activePlan.data.unresolvedCount })}
            </p>
          ) : null}
          {planEnabled && activePlan.data && (activePlan.data.monetaryReviewRows?.length || 0) > 0 ? (
            <MonetaryReviewSummary key={accountScope} plan={activePlan.data} />
          ) : null}
          <div id="import-rows" tabIndex={-1}>
            <PreviewRows batch={previewBatch} />
          </div>
          {stage === 'staged' ? (
            <button
              className="mobileSecondaryButton"
              type="button"
              onClick={() => jumpToImportSection('import-checklist')}
            >
              {t('imports.checklist.back')}
            </button>
          ) : null}
        </div>
      ) : (
        <div className="mobileImportEmpty">
          <FileSpreadsheet size={24} />
          <span>{t('imports.noFileSelected')}</span>
        </div>
      )}
    </section>
  );
}

// BookDestination receives book state and renders destination selection plus a create-book path.
function BookDestination({
  books,
  isCreatingBook,
  newBookName,
  onCreateBook,
  onNewBookNameChange,
  onSelectBook,
  selectedBookId,
  suggestedBookName,
}: {
  books: BookListItem[];
  isCreatingBook: boolean;
  newBookName: string;
  onCreateBook: () => void;
  onNewBookNameChange: (name: string) => void;
  onSelectBook: (bookID: string) => void;
  selectedBookId: string;
  suggestedBookName: string;
}) {
  const { t } = useTranslation();
  const createName = newBookName.trim() || suggestedBookName.trim();

  return (
    <div
      id="import-destination"
      tabIndex={-1}
      className="mobileImportDestination"
      aria-label={t('imports.a11y.destinationBook')}
    >
      <div className="mobileImportSectionHeader">
        <span>{t('imports.destination.title')}</span>
        <strong>{books.find((book) => book.id === selectedBookId)?.name ?? t('imports.destination.none')}</strong>
      </div>
      <label>
        <span>{t('imports.destination.select')}</span>
        <select value={selectedBookId} disabled={!books.length} onChange={(event) => onSelectBook(event.target.value)}>
          {books.map((book) => (
            <option key={book.id} value={book.id}>
              {book.name}
            </option>
          ))}
        </select>
      </label>
      <div className="mobileImportCreateBook">
        <label>
          <span>{t('imports.destination.newBook')}</span>
          <input
            type="text"
            value={newBookName}
            placeholder={suggestedBookName || t('imports.destination.placeholder')}
            onChange={(event) => onNewBookNameChange(event.target.value)}
          />
        </label>
        <button
          className="mobileSecondaryButton"
          type="button"
          disabled={!createName || isCreatingBook}
          onClick={onCreateBook}
        >
          {isCreatingBook ? (
            <>
              <Spinner size={15} />
              {t('imports.destination.creating')}
            </>
          ) : (
            t('imports.destination.create')
          )}
        </button>
      </div>
    </div>
  );
}

// MemberMappings receives required source members and renders uid/email mapping controls.
function MemberMappings({
  mappings,
  onChange,
  requirements,
}: {
  mappings: Record<string, string>;
  onChange: (sourceName: string, value: string) => void;
  requirements: MemberMappingRequirement[];
}) {
  const { t } = useTranslation();

  if (!requirements.length) {
    return null;
  }

  return (
    <div
      id="import-members"
      tabIndex={-1}
      className="mobileImportMemberMappings"
      aria-label={t('imports.a11y.memberMappings')}
    >
      <div className="mobileImportSectionHeader">
        <span>{t('imports.memberMapping.title')}</span>
        <strong>{t('imports.memberMapping.required', { value: requirements.length })}</strong>
      </div>
      <p>{t('imports.memberMapping.description')}</p>
      <div className="mobileImportMappingRows">
        {requirements.map((requirement) => (
          <label key={requirement.sourceName} className="mobileImportMappingRow">
            <span>{requirement.sourceName}</span>
            <input
              type="text"
              autoCapitalize="none"
              autoCorrect="off"
              value={mappings[requirement.sourceName] ?? ''}
              placeholder={requirement.suggestedUserID || t('imports.memberMapping.placeholder')}
              aria-label={t('imports.memberMapping.userReference', { name: requirement.sourceName })}
              data-import-required={!mappings[requirement.sourceName]?.trim() && !requirement.suggestedUserID}
              onChange={(event) => onChange(requirement.sourceName, event.target.value)}
            />
            {requirement.suggestedUserID ? (
              <small>{t('imports.memberMapping.matched', { value: requirement.suggestedUserID })}</small>
            ) : null}
          </label>
        ))}
      </div>
    </div>
  );
}

// DetectedValues receives a preview batch and returns discovered import dimensions.
function DetectedValues({ batch }: { batch: ImportPreviewBatch }) {
  const { t } = useTranslation();
  const values = [
    { key: 'books', label: t('imports.detected.books'), values: batch.detected.books },
    { key: 'accounts', label: t('imports.detected.accounts'), values: batch.detected.accounts },
    { key: 'categories', label: t('imports.detected.categories'), values: batch.detected.categories },
    { key: 'currencies', label: t('imports.detected.currencies'), values: batch.detected.currencies },
    { key: 'members', label: t('imports.detected.members'), values: batch.detected.members },
    { key: 'merchants', label: t('imports.detected.merchants'), values: batch.detected.merchants },
    { key: 'tags', label: t('imports.detected.tags'), values: batch.detected.tags },
  ];

  return (
    <div className="mobileImportDetected" aria-label={t('imports.a11y.detectedValues')}>
      {values.map((item) => (
        <div key={item.key}>
          <span>{item.label}</span>
          <strong>{item.values?.length ? item.values.join(', ') : t('imports.none')}</strong>
        </div>
      ))}
    </div>
  );
}

// PreviewRows receives a preview batch and returns the first parsed rows with diagnostics.
function PreviewRows({ batch }: { batch: ImportPreviewBatch }) {
  const { t } = useTranslation();
  const [page, setPage] = useState(0);
  const pageSize = 10;
  const pages = Math.max(1, Math.ceil(batch.rows.length / pageSize));
  const currentPage = Math.min(page, pages - 1);
  const rows = batch.rows.slice(currentPage * pageSize, (currentPage + 1) * pageSize);

  if (!rows.length) {
    return <p className="emptyState">{t('imports.noPreviewRows')}</p>;
  }

  return (
    <div>
      <p>{t('imports.preview.sampled', { shown: batch.rows.length, total: batch.totalRows ?? batch.rows.length })}</p>
      <ul className="mobileImportRows" aria-label={t('imports.a11y.rowDiagnostics')}>
        {rows.map((row) => {
          const context = previewRowContext(row);
          return (
            <li key={row.rowNumber}>
              <div>
                <span>{t('imports.rowNumber', { value: row.rowNumber })}</span>
                <strong>{previewRowTitle(row, t('imports.unmappedRow'))}</strong>
              </div>
              <b>{row.amount ? `${row.currency ?? ''} ${row.amount}`.trim() : t('imports.none')}</b>
              {context ? <p>{context}</p> : null}
              {row.errors?.length || row.warnings?.length ? (
                <small>{[...(row.errors ?? []), ...(row.warnings ?? [])].join('; ')}</small>
              ) : null}
            </li>
          );
        })}
      </ul>
      {pages > 1 ? (
        <div className="accountControls">
          <button type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>
            {t('imports.preview.previousRows')}
          </button>
          <span>
            {currentPage + 1}/{pages}
          </span>
          <button type="button" disabled={currentPage + 1 >= pages} onClick={() => setPage(currentPage + 1)}>
            {t('imports.preview.nextRows')}
          </button>
        </div>
      ) : null}
    </div>
  );
}

// usePreviewMetrics receives an import preview batch and returns compact metric labels for the mobile summary.
function usePreviewMetrics(batch: ImportPreviewBatch | null): PreviewMetric[] {
  const { t } = useTranslation();

  return useMemo(() => {
    if (!batch) {
      return [];
    }

    return [
      { label: t('imports.facts.rows'), value: batch.totalRows ?? batch.rows.length },
      { label: t('imports.preview.warnings'), value: batch.warningCount },
      { label: t('imports.preview.errors'), value: batch.errorCount },
    ];
  }, [batch, t]);
}

function MonetaryReviewSummary({ plan }: { plan: ImportAccountPlan }) {
  const { t } = useTranslation();
  const [page, setPage] = useState(0);
  const rows = plan.monetaryReviewRows ?? [];
  const totalPages = Math.max(1, Math.ceil(rows.length / 10));
  const current = Math.min(page, totalPages - 1);
  return (
    <section id="import-amounts" tabIndex={-1} className="mobileImportMessage mobileImportMessageError">
      <p>{t('imports.accountMapping.monetaryReview', { count: rows.length, rows: rows.slice(0, 12).join(', ') })}</p>
      <details>
        <summary>{t('imports.accountMapping.reviewDetails')}</summary>
        <ul>
          {rows.slice(current * 10, current * 10 + 10).map((row) => (
            <li key={row}>
              {t('imports.transferReview.row', { row })}:{' '}
              {t('imports.accountMapping.' + (plan.monetaryReviewReasons?.[String(row)] ?? 'invalid_amount'))}
            </li>
          ))}
        </ul>
        {totalPages > 1 ? (
          <div>
            <button
              type="button"
              aria-label={t('imports.preview.previousRows')}
              disabled={current === 0}
              onClick={() => setPage(current - 1)}
            >
              ‹
            </button>{' '}
            {current + 1}/{totalPages}{' '}
            <button
              type="button"
              aria-label={t('imports.preview.nextRows')}
              disabled={current >= totalPages - 1}
              onClick={() => setPage(current + 1)}
            >
              ›
            </button>
          </div>
        ) : null}
      </details>
    </section>
  );
}

// useMemberMappingRequirements receives preview data and returns non-self source members that need resolution.
function useMemberMappingRequirements(
  batch: ImportPreviewBatch | null,
  actor: AuthActor,
  members: BookMember[],
): MemberMappingRequirement[] {
  return useMemo(() => {
    if (!batch) {
      return [];
    }

    return memberMappingRequirements(batch, actor, members);
  }, [actor, batch, members]);
}

// useEffectiveMemberMappings receives requirements and typed values, then returns the mappings to submit.
function useEffectiveMemberMappings(
  requirements: MemberMappingRequirement[],
  mappings: Record<string, string>,
): Record<string, string> {
  return useMemo(() => {
    const effectiveMappings: Record<string, string> = {};
    for (const requirement of requirements) {
      const userReference = mappings[requirement.sourceName]?.trim() || requirement.suggestedUserID.trim();
      if (userReference) {
        effectiveMappings[requirement.sourceName] = userReference;
      }
    }

    return effectiveMappings;
  }, [mappings, requirements]);
}

// defaultMemberMappings receives preview data and returns known member-name matches.
function defaultMemberMappings(
  batch: ImportPreviewBatch,
  actor: AuthActor,
  members: BookMember[],
): Record<string, string> {
  return Object.fromEntries(
    memberMappingRequirements(batch, actor, members)
      .filter((requirement) => requirement.suggestedUserID)
      .map((requirement) => [requirement.sourceName, requirement.suggestedUserID]),
  );
}

// memberMappingRequirements receives preview data and returns unique non-self source members with optional known matches.
function memberMappingRequirements(
  batch: ImportPreviewBatch,
  actor: AuthActor,
  members: BookMember[],
): MemberMappingRequirement[] {
  const names: string[] = [];
  for (const row of batch.rows) {
    if (row.errors?.length) {
      continue;
    }
    for (const sourceName of [row.member, ...(row.participants ?? [])]) {
      const normalized = normalizeImportMemberName(sourceName);
      if (
        !normalized ||
        isSelfImportMember(normalized, actor) ||
        names.some((name) => normalizeImportMemberName(name) === normalized)
      ) {
        continue;
      }
      names.push(sourceName ?? '');
    }
  }

  // The complete backend detected-member list includes names after the preview
  // sample. Never skip their required mappings simply because rows are sampled.
  if ((batch.totalRows ?? batch.rows.length) > batch.rows.length) {
    for (const sourceName of batch.detected.members ?? []) {
      const normalized = normalizeImportMemberName(sourceName);
      if (
        normalized &&
        !isSelfImportMember(normalized, actor) &&
        !names.some((name) => normalizeImportMemberName(name) === normalized)
      ) {
        names.push(sourceName);
      }
    }
  }

  return names.map((sourceName) => {
    const knownMember = members.find((member) => {
      const sourceKey = normalizeImportMemberName(sourceName);
      return (
        normalizeImportMemberName(member.userId) === sourceKey ||
        normalizeImportMemberName(member.displayName) === sourceKey
      );
    });

    return { sourceName, suggestedUserID: knownMember?.userId ?? '' };
  });
}

// isSelfImportMember reports whether a source member name identifies the current actor.
function isSelfImportMember(sourceName: string, actor: AuthActor): boolean {
  return [
    'self',
    'me',
    'myself',
    '自己',
    normalizeImportMemberName(actor.userId),
    normalizeImportMemberName(actor.email),
  ].includes(sourceName);
}

// normalizeImportMemberName receives a source name and returns a case-insensitive mapping key.
function normalizeImportMemberName(sourceName?: string): string {
  return (sourceName ?? '').trim().toLowerCase();
}

// previewRowTitle receives a preview row and fallback copy and returns a compact row title.
function previewRowTitle(row: ImportPreviewBatch['rows'][number], fallback: string): string {
  return row.note || row.merchant || row.category || row.sourceType || row.type || fallback;
}

// previewRowContext receives a preview row and returns account/member context for review.
function previewRowContext(row: ImportPreviewBatch['rows'][number]): string {
  const parts = [
    [row.account, row.destinationAccount].filter(Boolean).join(' -> '),
    row.member,
    row.payerPayee,
    row.participants?.join(', '),
    row.attribute,
    row.tags?.join(', '),
  ].filter(Boolean);

  return parts.join(' | ');
}

// describeFile receives a selected file and returns a compact display name with size.
function describeFile(file: File, fallbackType: string): string {
  const size = Math.max(file.size / 1024, 1).toFixed(0);
  return `${file.type || fallbackType} - ${size} KB`;
}
