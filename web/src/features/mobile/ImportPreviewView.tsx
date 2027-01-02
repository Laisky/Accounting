import { SearchSelect } from '@/components/ui/SearchSelect';
import { useQuery } from '@tanstack/react-query';
import { AlertCircle, CheckCircle2, FileSpreadsheet, UploadCloud } from 'lucide-react';
import { type ChangeEvent, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Spinner } from '@/components/Spinner';
import {
  applyWacaiImport,
  previewWacaiImport,
  planWacaiImportAccounts,
  type ImportApplyResponse,
  type ImportPreviewBatch,
  type ImportTransferLegMappings,
} from '@/lib/api/imports';
import { type BookListItem, type BookSubject } from '@/lib/api/ledger';
import { useBookSubjectMutations } from '@/hooks/useBookSubjects';
import { ApiError } from '@/lib/apiClient';
import { apiErrorMessage } from '@/lib/apiErrorMessage';
import './import-preview.css';
import { ImportAccountMappings } from './ImportAccountMappings';
import { ImportTransferReviews } from './ImportTransferReviews';
import { ImportMonetaryReview } from './ImportMonetaryReview';
import { ImportReviewChecklist, jumpToImportSection, type ImportReviewItem } from './ImportReviewChecklist';

type ImportStage = 'empty' | 'ready' | 'staging' | 'staged' | 'applying' | 'applied' | 'failed';

type PreviewMetric = {
  label: string;
  value: string | number;
};

type ImportPreviewViewProps = {
  books: BookListItem[];
  subjects: BookSubject[];
  onCreateBook: (name: string) => Promise<string>;
  selectedBookId: string;
  setSelectedBookId: (bookID: string) => void;
  onApplied: (result: ImportApplyResponse) => void;
  // onProcessingChange reports a blocking-work label to the shell (empty string when idle).
  onProcessingChange: (label: string) => void;
};

// ImportPreviewView renders the mobile Wacai preview workflow.
export function ImportPreviewView({
  books,
  subjects,
  onApplied,
  onCreateBook,
  onProcessingChange,
  selectedBookId,
  setSelectedBookId,
}: ImportPreviewViewProps) {
  const { t } = useTranslation();
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [stageState, setStage] = useState<ImportStage>('empty');
  const [previewBatch, setPreviewBatch] = useState<ImportPreviewBatch | null>(null);
  const [storedApplyResult, setApplyResult] = useState<ImportApplyResponse | null>(null);
  const scopedResult =
    storedApplyResult?.bookId === selectedBookId && storedApplyResult.batchId === previewBatch?.id
      ? storedApplyResult
      : null;
  const applyResult = scopedResult?.status === 'partial' ? null : scopedResult;
  const partialResult = scopedResult?.status === 'partial' ? scopedResult : null;
  const stage = stageState === 'applied' && !applyResult ? 'staged' : stageState;
  const [previousDestination, setPreviousDestination] = useState(selectedBookId);
  if (previousDestination !== selectedBookId) {
    setPreviousDestination(selectedBookId);
    setApplyResult(null);
    if (stageState === 'applied') setStage('staged');
  }
  const [subjectReview, setSubjectReview] = useState<{ scope: string; mappings: Record<string, string> }>({
    scope: '',
    mappings: {},
  });
  const [newBookName, setNewBookName] = useState('');
  const [failure, setFailure] = useState<{ message: string; bookId?: string }>({ message: '' });
  const error = failure.bookId && failure.bookId !== selectedBookId ? '' : failure.message;
  function setError(message: string, bookId?: string) {
    setFailure({ message, bookId });
  }
  const [isCreatingBook, setIsCreatingBook] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const metrics = usePreviewMetrics(previewBatch);
  const sourceRowCount = previewBatch ? (previewBatch.totalRows ?? previewBatch.rows.length) : 0;
  const emptySource = Boolean(previewBatch && sourceRowCount === 0 && previewBatch.errorCount === 0);
  const sourceSubjects = useMemo(() => sourceSubjectNames(previewBatch), [previewBatch]);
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
  const subjectMutations = useBookSubjectMutations(selectedBookId);
  const subjectLinkPending = subjectMutations.create.isPending || subjectMutations.update.isPending;
  const canLinkSubject = books.some(
    (book) => book.id === selectedBookId && (book.role === 'owner' || book.role === 'administrator'),
  );
  const subjectMappings = subjectReview.scope === accountScope ? subjectReview.mappings : {};
  const accountMappings = accountReview.scope === accountScope ? accountReview.mappings : {};
  const transferLegMappings = transferReview.scope === accountScope ? transferReview.mappings : {};
  const hasTransferMappings = Object.keys(transferLegMappings).length > 0;
  const planEnabled = Boolean(
    previewBatch && !emptySource && selectedBookId && previewBatch.errorCount === 0 && stage === 'staged',
  );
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
  const currentPlan = activePlan.isSuccess && !activePlan.isFetching ? activePlan.data : undefined;
  const appliedAlreadyImported = applyResult
    ? applyResult.replayed
      ? applyResult.importedCount + applyResult.skippedCount
      : applyResult.skippedCount
    : undefined;
  const alreadyImportedCount = applyResult ? appliedAlreadyImported : currentPlan?.alreadyImportedCount;
  const newCount = applyResult ? applyResult.newlyImportedCount : currentPlan?.candidateCount;
  const allAlreadyImportedPlan = Boolean(
    planEnabled && accountPlanReady && currentPlan?.candidateCount === 0 && currentPlan.alreadyImportedCount > 0,
  );
  const allAlreadyImportedApply = Boolean(applyResult?.newlyImportedCount === 0 && (appliedAlreadyImported ?? 0) > 0);
  const terminal = emptySource
    ? 'empty'
    : allAlreadyImportedPlan || allAlreadyImportedApply
      ? 'alreadyImported'
      : undefined;
  const monetaryIssues = currentPlan?.monetaryIssues ?? [];
  const monetaryRows = monetaryIssues.map((issue) => issue.rowNumber);
  const accountsToReview = currentPlan?.requirements.reduce((count, item) => count + item.unresolvedCount, 0);
  const transferReviews = [
    ...new Map(
      [...(baselinePlan.data?.transferReviews ?? []), ...(activePlan.data?.transferReviews ?? [])].map((row) => [
        row.rowNumber,
        row,
      ]),
    ).values(),
  ];
  const actionableTransferRows = new Set(transferReviews.map((review) => review.rowNumber));
  const actionableIssues = monetaryIssues.filter(
    (issue) => issue.action === 'confirm_transfer' && actionableTransferRows.has(issue.rowNumber),
  );
  const unresolvedTransferCount = actionableIssues.length;
  const sourceCorrectionIssues = monetaryIssues.filter((issue) => !actionableIssues.includes(issue));
  const interpretation = terminal ? undefined : (applyResult ?? currentPlan);
  const interpretedCounts = interpretation
    ? [
        { label: t('imports.review.automaticRefunds'), value: interpretation.automaticRefundCount },
        { label: t('imports.review.automaticTransfers'), value: interpretation.automaticTransferCount },
        { label: t('imports.review.automaticUnassigned'), value: interpretation.automaticUnassignedCount ?? 0 },
        { label: t('imports.review.informationalZeros'), value: interpretation.informationalZeroCount },
      ].filter((item) => item.value > 0)
    : [];

  const reviewItems: ImportReviewItem[] = [];
  if (previewBatch && stage === 'staged' && !terminal) {
    if (!selectedBookId) reviewItems.push({ target: 'import-destination', label: t('imports.checklist.destination') });
    if (previewBatch.errorCount)
      reviewItems.push({
        target: 'import-rows',
        label: t('imports.checklist.fileErrors', { count: previewBatch.errorCount }),
      });
    if (accountsToReview)
      reviewItems.push({
        target: 'import-accounts',
        label: t('imports.checklist.accounts', { count: accountsToReview }),
      });
    if (unresolvedTransferCount)
      reviewItems.push({
        target: 'import-transfers',
        label: t('imports.checklist.transfers', { count: unresolvedTransferCount }),
      });
    if (sourceCorrectionIssues.length)
      reviewItems.push({
        target: 'import-amounts',
        label: t('imports.checklist.amounts', { count: sourceCorrectionIssues.length }),
      });
  }
  const readyToImport =
    !subjectLinkPending &&
    Boolean(
      previewBatch &&
      selectedBookId &&
      previewBatch.errorCount === 0 &&
      accountPlanReady &&
      currentPlan &&
      currentPlan.candidateCount > 0 &&
      stage === 'staged',
    );

  const readyCount = currentPlan ? currentPlan.candidateCount - monetaryRows.length : 0;
  const canImportReady = Boolean(
    planEnabled &&
    !subjectLinkPending &&
    currentPlan &&
    readyCount > 0 &&
    monetaryRows.length > 0 &&
    monetaryRows.length === currentPlan.unresolvedCount &&
    monetaryRows.length === currentPlan.monetaryReviewRows?.length &&
    monetaryRows.length === unresolvedTransferCount &&
    !accountsToReview,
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
    setSubjectReview({ scope: '', mappings: {} });
    setAccountReview({ scope: '', mappings: {} });
    setTransferReview({ scope: '', mappings: {} });
    setError('');
    setStage(file ? 'ready' : 'empty');
  }

  // handleClearSelection receives no parameters, clears the selected file and preview, and resets the input element.
  function handleClearSelection() {
    setSelectedFile(null);
    setPreviewBatch(null);
    setApplyResult(null);
    setSubjectReview({ scope: '', mappings: {} });
    setAccountReview({ scope: '', mappings: {} });
    setTransferReview({ scope: '', mappings: {} });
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
      setSubjectReview({ scope: '', mappings: {} });
      setAccountReview({ scope: '', mappings: {} });
      setTransferReview({ scope: '', mappings: {} });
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
  async function handleApplyImport(readyOnly = false) {
    if (!(readyOnly ? canImportReady : readyToImport) || !previewBatch || !selectedBookId) {
      return;
    }

    setStage('applying');
    setError('');
    onProcessingChange(t('imports.stage.applying'));
    try {
      const result = await applyWacaiImport({
        batch: previewBatch,
        bookId: selectedBookId,
        subjectMappings,
        accountMappings,
        transferLegMappings,
        readyOnly: readyOnly ? { readyCount, pendingRows: monetaryRows } : undefined,
      });
      setApplyResult(result);
      setStage(result.status === 'partial' ? 'staged' : 'applied');
      onApplied(result);
    } catch (err) {
      setError(apiErrorMessage(t, err, 'imports.error.applyFailed'), selectedBookId);
      setStage('staged');
    } finally {
      onProcessingChange('');
    }
  }

  // An omitted selection asks the backend to create/reuse an unlinked source subject.
  function handleSubjectMappingChange(sourceName: string, value: string) {
    const mappings = { ...subjectMappings };
    if (!value) delete mappings[sourceName];
    setSubjectReview({ scope: accountScope, mappings: value ? { ...mappings, [sourceName]: value } : mappings });
  }

  // handleCreateDestinationBook receives no parameters and creates a destination book from the typed name.
  async function handleCreateDestinationBook() {
    const name = newBookName.trim() || suggestedBookName.trim();
    if (!name || stage === 'staging' || stage === 'applying' || isCreatingBook) {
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
          blockingCount={
            (!selectedBookId ? 1 : 0) +
            previewBatch.errorCount +
            (accountsToReview ?? 0) +
            unresolvedTransferCount +
            sourceCorrectionIssues.length
          }
          checking={planEnabled && (!activePlan.isSuccess || activePlan.isFetching) && !activePlan.isError}
          checkFailed={planEnabled && activePlan.isError}
          ready={readyToImport}
          partialReady={canImportReady}
          completed={stage === 'applied'}
          working={stage === 'applying'}
          onRetry={() => void activePlan.refetch()}
          terminal={terminal}
          counts={
            applyResult || terminal || accountPlanReady
              ? [
                  { label: t('imports.review.sourceRows'), value: sourceRowCount },
                  {
                    label: t(applyResult ? 'imports.review.imported' : 'imports.review.newTransactions'),
                    value: emptySource ? 0 : newCount,
                  },
                  { label: t('imports.review.skipped'), value: emptySource ? 0 : alreadyImportedCount },
                ]
              : [
                  { label: t('imports.review.sourceRows'), value: sourceRowCount },
                  { label: t('imports.review.accountChoices'), value: accountsToReview },
                  { label: t('imports.review.amountIssues'), value: currentPlan ? monetaryRows.length : undefined },
                ]
          }
        >
          {interpretedCounts.length ? (
            <div className="importAutomaticSummary">
              <span>{t('imports.review.automaticallyHandled')}</span>
              <ul>
                {interpretedCounts.map(({ label, value }) => (
                  <li key={label}>
                    {label}: <strong>{value}</strong>
                  </li>
                ))}
              </ul>
              {interpretation?.automaticTransferCount ||
              interpretation?.informationalZeroCount ||
              interpretation?.automaticUnassignedCount ? (
                <details>
                  <summary>{t('imports.review.interpretationDetails')}</summary>
                  {interpretation.automaticTransferCount ? (
                    <p>{t('imports.review.automaticTransferExplanation')}</p>
                  ) : null}
                  {interpretation.informationalZeroCount ? <p>{t('imports.review.informationalExplanation')}</p> : null}
                  {interpretation.automaticUnassignedCount ? (
                    <p>{t('imports.review.automaticUnassignedExplanation')}</p>
                  ) : null}
                </details>
              ) : null}
            </div>
          ) : null}
          {stage !== 'applied' && !terminal ? (
            <button
              className="mobilePrimaryButton"
              type="button"
              disabled={!readyToImport}
              onClick={() => void handleApplyImport()}
            >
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
          {canImportReady ? (
            <>
              <p>{t('imports.stage.partialExplanation', { count: monetaryRows.length })}</p>
              <button className="mobileSecondaryButton" type="button" onClick={() => void handleApplyImport(true)}>
                {t('imports.stage.applyReady', { count: readyCount })}
              </button>
            </>
          ) : null}
          {partialResult ? (
            <p role="status" className="mobileImportMessage">
              {t('imports.stage.partialApplied', {
                imported: partialResult.newlyImportedCount,
                pending: partialResult.pendingCount,
              })}
            </p>
          ) : null}
          {applyResult && !terminal ? (
            <p className="mobileImportMessage">
              <CheckCircle2 size={18} />
              {t('imports.stage.applied', {
                imported: applyResult.newlyImportedCount,
                skipped: appliedAlreadyImported,
              })}
            </p>
          ) : null}
        </ImportReviewChecklist>
      ) : null}

      <label
        id="import-file"
        tabIndex={-1}
        className={[
          'mobileImportDrop',
          selectedFile && 'mobileImportDropReady',
          previewBatch && 'mobileImportDropCompact',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <input
          ref={inputRef}
          type="file"
          accept=".csv,.xlsx"
          aria-label={t('imports.a11y.uploadFile')}
          disabled={stage === 'staging' || stage === 'applying'}
          onChange={handleFileChange}
        />
        {previewBatch ? <FileSpreadsheet size={20} aria-hidden="true" /> : <UploadCloud size={28} aria-hidden="true" />}
        <strong>{selectedFile?.name ?? t('imports.uploadPrompt')}</strong>
        <span>{selectedFile ? describeFile(selectedFile, t('imports.spreadsheet')) : t('imports.acceptedFormat')}</span>
      </label>

      <div className="mobileImportActions">
        {previewBatch ? (
          <button
            className="mobileSecondaryButton"
            type="button"
            disabled={stage === 'applying'}
            onClick={() => inputRef.current?.click()}
          >
            {t('imports.review.replaceSelectedFile')}
          </button>
        ) : (
          <button
            className="mobilePrimaryButton"
            type="button"
            disabled={!selectedFile || stage === 'staging'}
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
        )}
        <button
          className="mobileSecondaryButton"
          type="button"
          disabled={!selectedFile || stage === 'staging' || stage === 'applying'}
          onClick={handleClearSelection}
        >
          {t('imports.clearFile')}
        </button>
      </div>

      {!emptySource ? (
        <BookDestination
          books={books}
          disabled={stage === 'staging' || stage === 'applying'}
          isCreatingBook={isCreatingBook}
          newBookName={newBookName}
          selectedBookId={selectedBookId}
          suggestedBookName={suggestedBookName}
          onCreateBook={handleCreateDestinationBook}
          onNewBookNameChange={setNewBookName}
          onSelectBook={setSelectedBookId}
        />
      ) : null}

      {error ? (
        <p className="mobileImportMessage mobileImportMessageError">
          <AlertCircle size={18} />
          {error}
        </p>
      ) : null}

      {previewBatch ? (
        <div className="mobileImportPreview" aria-label={t('imports.a11y.previewSummary')}>
          {planEnabled && !terminal && baselinePlan.data ? (
            <ImportAccountMappings
              mode="required"
              plan={activePlan.data ?? baselinePlan.data}
              batch={previewBatch}
              bookId={selectedBookId}
              transferLegMappings={transferLegMappings}
              mappings={accountMappings}
              onChange={handleAccountMappingChange}
            />
          ) : null}
          {planEnabled && !terminal && transferReviews.length ? (
            <ImportTransferReviews
              key={accountScope}
              reviews={transferReviews}
              mappings={transferLegMappings}
              unresolvedRows={currentPlan ? actionableIssues.map((issue) => issue.rowNumber) : undefined}
              onChange={(row, value) => {
                const mappings = { ...transferLegMappings };
                if (value) mappings[String(row)] = value;
                else delete mappings[String(row)];
                setTransferReview({ scope: accountScope, mappings });
              }}
            />
          ) : null}
          {planEnabled && currentPlan && sourceCorrectionIssues.length ? (
            <ImportMonetaryReview
              key={accountScope}
              issues={sourceCorrectionIssues}
              onReplace={() => inputRef.current?.click()}
            />
          ) : null}
          {planEnabled && !terminal && baselinePlan.data ? (
            <ImportAccountMappings
              mode="optional"
              plan={activePlan.data ?? baselinePlan.data}
              batch={previewBatch}
              bookId={selectedBookId}
              transferLegMappings={transferLegMappings}
              mappings={accountMappings}
              onChange={handleAccountMappingChange}
            />
          ) : null}
          {sourceSubjects.length && !terminal ? (
            <details className="importDisclosure">
              <summary>{t('imports.subjectMapping.title')}</summary>
              <SubjectMappings
                key={accountScope}
                mappings={subjectMappings}
                sourceNames={sourceSubjects}
                subjects={subjects}
                disabled={!selectedBookId || stage !== 'staged'}
                onChange={handleSubjectMappingChange}
                canLink={canLinkSubject}
                linking={subjectLinkPending}
                onLink={async (sourceName, identifier, subjectId) => {
                  const subject = subjectId
                    ? await subjectMutations.update.mutateAsync({ subjectId, input: { memberIdentifier: identifier } })
                    : await subjectMutations.create.mutateAsync({
                        name: sourceName || 'Unspecified',
                        memberIdentifier: identifier,
                      });
                  handleSubjectMappingChange(sourceName, subject.id);
                }}
              />
            </details>
          ) : null}
          <details
            id="import-rows"
            tabIndex={-1}
            className="importDisclosure"
            open={previewBatch.errorCount > 0 || undefined}
          >
            <summary>{t('imports.review.fileDetails')}</summary>
            <div className="mobileImportMetrics">
              {metrics.map((metric) => (
                <div key={metric.label}>
                  <span>{metric.label}</span>
                  <strong>{metric.value}</strong>
                </div>
              ))}
            </div>
            {previewBatch.warningCount > 0 ? <p>{t('imports.preview.warningExplanation')}</p> : null}
            <DetectedValues batch={previewBatch} />
            <PreviewRows key={previewBatch.id} batch={previewBatch} />
          </details>
          {stage === 'staged' && !terminal ? (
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
  disabled,
  isCreatingBook,
  newBookName,
  onCreateBook,
  onNewBookNameChange,
  onSelectBook,
  selectedBookId,
  suggestedBookName,
}: {
  books: BookListItem[];
  disabled: boolean;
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
        <SearchSelect
          aria-label={t('imports.destination.select')}
          placeholder={t('imports.destination.choose')}
          value={selectedBookId}
          disabled={disabled || isCreatingBook || !books.length}
          onChange={(event) => onSelectBook(event.target.value)}
        >
          {books.map((book) => (
            <option key={book.id} value={book.id}>
              {book.name}
            </option>
          ))}
        </SearchSelect>
      </label>
      <details className="importNewBookDisclosure" open={!books.length || undefined}>
        <summary>{t('imports.review.createLedger')}</summary>
        {!books.length && suggestedBookName ? (
          <p>{t('imports.review.suggestedLedger', { name: suggestedBookName })}</p>
        ) : null}
        <div className="mobileImportCreateBook">
          <label>
            <span>{t('imports.destination.newBook')}</span>
            <input
              type="text"
              value={newBookName}
              disabled={disabled || isCreatingBook}
              placeholder={suggestedBookName || t('imports.destination.placeholder')}
              onChange={(event) => onNewBookNameChange(event.target.value)}
            />
          </label>
          <button
            className="mobileSecondaryButton"
            type="button"
            disabled={disabled || !createName || isCreatingBook}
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
      </details>
    </div>
  );
}

// Explicit subject mapping is optional and never links or creates a sign-in account.
function SubjectMappings({
  mappings,
  onChange,
  sourceNames,
  subjects,
  disabled,
  canLink,
  linking,
  onLink,
}: {
  mappings: Record<string, string>;
  onChange: (sourceName: string, value: string) => void;
  sourceNames: string[];
  subjects: BookSubject[];
  disabled: boolean;
  canLink: boolean;
  linking: boolean;
  onLink: (sourceName: string, identifier: string, subjectId?: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const activeSubjects = subjects.filter((subject) => !subject.archived);
  if (!sourceNames.length) return null;

  return (
    <section className="mobileImportSubjectMappings" aria-label={t('imports.a11y.subjectMappings')}>
      <div className="mobileImportSectionHeader">
        <span>{t('imports.subjectMapping.title')}</span>
      </div>
      <p>{t('imports.subjectMapping.description')}</p>
      <div className="mobileImportMappingRows">
        {sourceNames.map((sourceName) => {
          const label = sourceName || t('imports.subjectMapping.unspecified');
          const selected = Object.hasOwn(mappings, sourceName) ? mappings[sourceName] : '';
          const matches = activeSubjects.filter((subject) => subject.name === (sourceName || 'Unspecified'));
          const target = selected
            ? activeSubjects.find((subject) => subject.id === selected)
            : matches.length === 1
              ? matches[0]
              : undefined;
          const unambiguous = Boolean(target || (!selected && matches.length === 0));
          return (
            <div key={sourceName} className="mobileImportMappingRow">
              <span>{label}</span>
              <SearchSelect
                value={selected}
                disabled={disabled || linking}
                aria-label={t('imports.subjectMapping.forSource', { name: label })}
                onChange={(event) => onChange(sourceName, event.target.value)}
              >
                <option value="">{t('imports.subjectMapping.automatic')}</option>
                {selected && !activeSubjects.some((subject) => subject.id === selected) ? (
                  <option value={selected} disabled>
                    {t('mobile.subjects.unknown')}
                  </option>
                ) : null}
                {activeSubjects.map((subject) => (
                  <option key={subject.id} value={subject.id}>
                    {subject.name}
                  </option>
                ))}
              </SearchSelect>
              {target?.linkedMemberUserId ? (
                <p className="importSubjectLinked">{t('imports.subjectMapping.linked')}</p>
              ) : null}
              {canLink && unambiguous && !target?.linkedMemberUserId ? (
                <SubjectMemberLink
                  label={label}
                  disabled={disabled || linking}
                  onLink={(identifier) => onLink(sourceName, identifier, target?.id)}
                />
              ) : null}
            </div>
          );
        })}
      </div>
    </section>
  );
}

// SubjectMemberLink deliberately creates only attribution for an already authorized ledger member.
function SubjectMemberLink({
  label,
  disabled,
  onLink,
}: {
  label: string;
  disabled: boolean;
  onLink: (identifier: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [identifier, setIdentifier] = useState('');
  const [failure, setFailure] = useState('');
  async function link() {
    setFailure('');
    try {
      await onLink(identifier.trim());
      setIdentifier('');
    } catch (error) {
      setFailure(
        error instanceof ApiError && error.status === 400
          ? t('imports.subjectMapping.noMatch')
          : apiErrorMessage(t, error, 'mobile.subjects.error'),
      );
    }
  }
  return (
    <div className="importSubjectLink">
      <label>
        <span>{t('imports.subjectMapping.memberIdentifier')}</span>
        <input
          type="text"
          maxLength={254}
          autoComplete="off"
          value={identifier}
          disabled={disabled}
          aria-label={t('imports.subjectMapping.memberForSource', { name: label })}
          onChange={(event) => {
            setIdentifier(event.target.value);
            setFailure('');
          }}
        />
      </label>
      <button type="button" disabled={disabled || !identifier.trim()} onClick={() => void link()}>
        {t('imports.subjectMapping.linkMember')}
      </button>
      {failure ? <p role="alert">{failure}</p> : null}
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

// The complete server-detected list is authoritative, including any normalized
// source labels beyond the preview sample. Do not infer participant or account identity here.
function sourceSubjectNames(batch: ImportPreviewBatch | null): string[] {
  return [...new Set((batch?.detected.members ?? []).map((name) => name.trim()))];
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
