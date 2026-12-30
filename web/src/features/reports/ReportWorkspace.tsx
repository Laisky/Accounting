import { useRouteQuery, withBook } from '@/lib/routeQuery';
import { ChevronLeft, ChevronRight, Filter } from 'lucide-react';
import type { KeyboardEvent } from 'react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { CalendarPeriod } from '@/components/Timestamp';
import { useAccountsQuery, useExchangeRatesQuery } from '@/hooks/useAccounts';
import { useBookSubjectsQuery } from '@/hooks/useBookSubjects';
import { useBooksQuery } from '@/hooks/useBooks';
import { useCategoriesQuery } from '@/hooks/useCategories';
import { usePeriodEntriesQuery, useLatestEntryQuery } from '@/hooks/useEntries';
import { LoadingOverlay } from '@/components/LoadingOverlay';
import { buildRateIndex, convertEntryAmountCents, formatMoney } from '@/lib/money';
import { ReportBreakdownPanel, TrendPanel } from './ReportVisuals';

import {
  buildDimensionFlowSections,
  buildDonutSegments,
  buildSubjectFlowSections,
  buildRankedItems,
  buildTrendData,
  filterEntries,
  entriesInPeriod,
  flowSectionHeading,
  flowSectionTitle,
  formatPeriod,
  periodBounds,
  isSectionReportTab,
  subjectReportHeading,
  reportHeading,
  reportTabPath,
  reportTabs,
  reportTitle,
  startOfMonth,
  startOfYear,
  type FlowFilter,
  type ReportTab,
  type SectionReportTab,
  type TimeMode,
} from './reportWorkspaceModel';
import './reports.css';
type ReportWorkspaceProps = {
  activeTab: ReportTab;
  baseCurrency?: string;
  bookId?: string;
  onBookChange?: (bookId: string) => void;
};

// ReportWorkspace renders interactive reporting over real ledger entries.
export function ReportWorkspace({ activeTab, baseCurrency, bookId, onBookChange }: ReportWorkspaceProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { params, patch } = useRouteQuery();
  const flowParam = params.get('flow');
  const flowFilter: FlowFilter = flowParam === 'income' || flowParam === 'expense' ? flowParam : 'all';
  const timeMode: TimeMode = params.get('time') === 'year' ? 'year' : 'month';
  const periodParam = params.get('period');
  const cursorDate = useMemo(() => parseReportPeriod(periodParam, timeMode), [periodParam, timeMode]);
  const [isExpanded, setIsExpanded] = useState(false);
  const isFilterOpen = params.get('filters') === '1';

  const booksQuery = useBooksQuery();
  const accountsQuery = useAccountsQuery();
  const ratesQuery = useExchangeRatesQuery();
  const books = useMemo(() => booksQuery.data ?? [], [booksQuery.data]);
  const accounts = useMemo(() => accountsQuery.data ?? [], [accountsQuery.data]);
  const rates = useMemo(() => ratesQuery.data ?? [], [ratesQuery.data]);
  const requestedBookId = params.get('book');
  const effectiveBookId =
    bookId ??
    (requestedBookId === null ? books[0]?.id || '' : (books.find((book) => book.id === requestedBookId)?.id ?? ''));
  const [periodStart, periodEnd] = periodBounds(cursorDate, timeMode);
  const categoriesQuery = useCategoriesQuery(effectiveBookId);
  const entriesQuery = usePeriodEntriesQuery(effectiveBookId, periodStart.toISOString(), periodEnd.toISOString());
  const emptyPeriod = entriesQuery.isSuccess && entriesQuery.data.length === 0;
  // One newest-first entry is sufficient to offer optional navigation; never pull history.
  const latestQuery = useLatestEntryQuery(emptyPeriod ? effectiveBookId : undefined);
  const latestDate = latestQuery.data ? new Date(latestQuery.data.occurredAt) : undefined;
  const latestPeriod =
    latestDate && !Number.isNaN(latestDate.getTime()) && (latestDate < periodStart || latestDate >= periodEnd)
      ? timeMode === 'year'
        ? startOfYear(latestDate)
        : startOfMonth(latestDate)
      : undefined;
  const subjectsQuery = useBookSubjectsQuery(effectiveBookId);
  const categories = useMemo(() => categoriesQuery.data ?? [], [categoriesQuery.data]);
  const subjects = useMemo(() => subjectsQuery.data ?? [], [subjectsQuery.data]);
  const requestedSubjectId = params.get('subject');
  const selectedSubjectId = subjects.some((subject) => subject.id === requestedSubjectId)
    ? (requestedSubjectId ?? '')
    : '';
  const entries = useMemo(
    () => (entriesQuery.data ?? []).filter((entry) => !selectedSubjectId || entry.subjectId === selectedSubjectId),
    [entriesQuery.data, selectedSubjectId],
  );
  const selectedBook = books.find((book) => book.id === effectiveBookId);
  const reportCurrency = baseCurrency ?? selectedBook?.reportingCurrency ?? 'USD';
  const filteredEntries = useMemo(
    () => filterEntries(entries, flowFilter, timeMode, cursorDate),
    [cursorDate, entries, flowFilter, timeMode],
  );
  const rateIndex = useMemo(() => buildRateIndex(rates), [rates]);
  const rankedItems = useMemo(
    () =>
      activeTab === 'subject'
        ? []
        : buildRankedItems(t, filteredEntries, activeTab, categories, accounts, reportCurrency, rateIndex),
    [activeTab, accounts, categories, filteredEntries, rateIndex, reportCurrency, t],
  );
  const visibleItems = isExpanded ? rankedItems : rankedItems.slice(0, 5);
  const totalCents = rankedItems.reduce((sum, item) => sum + item.amountCents, 0);
  const entryCount = filteredEntries.length;
  const conversionIssueCount = filteredEntries.filter(
    (entry) => convertEntryAmountCents(entry, reportCurrency, rateIndex) === null,
  ).length;
  const historyInPeriod = entriesInPeriod(entries, timeMode, cursorDate);
  const informationalCount = historyInPeriod.filter((entry) => entry.informational).length;
  const unknownValuationCount = historyInPeriod.filter(
    (entry) => entry.transferLegs?.valuationStatus === 'unknown',
  ).length;
  const segments = useMemo(() => buildDonutSegments(rankedItems), [rankedItems]);
  const categorySections = useMemo(
    () =>
      buildDimensionFlowSections(
        t,
        entries,
        'category',
        categories,
        accounts,
        timeMode,
        cursorDate,
        reportCurrency,
        rateIndex,
      ),
    [accounts, categories, cursorDate, entries, rateIndex, reportCurrency, t, timeMode],
  );
  const subcategorySections = useMemo(
    () =>
      buildDimensionFlowSections(
        t,
        entries,
        'subcategory',
        categories,
        accounts,
        timeMode,
        cursorDate,
        reportCurrency,
        rateIndex,
      ),
    [accounts, categories, cursorDate, entries, rateIndex, reportCurrency, t, timeMode],
  );
  const subjectSections = useMemo(
    () => buildSubjectFlowSections(t, entries, subjects, timeMode, cursorDate, reportCurrency, rateIndex),
    [cursorDate, entries, subjects, rateIndex, reportCurrency, t, timeMode],
  );
  const trendRows = useMemo(
    () => buildTrendData(entries, timeMode, cursorDate, reportCurrency, rateIndex),
    [cursorDate, entries, rateIndex, reportCurrency, timeMode],
  );
  const subjectSingleFlow: Extract<FlowFilter, 'expense' | 'income'> = flowFilter === 'income' ? 'income' : 'expense';
  const subjectSingleSection =
    subjectSections.find((section) => section.flow === subjectSingleFlow) ?? subjectSections[0];
  const subjectSingleItems = subjectSingleSection?.items ?? [];
  const subjectSingleSegments = subjectSingleSection?.segments ?? [];
  const sectionReportTab: SectionReportTab = isSectionReportTab(activeTab) ? activeTab : 'category';
  const allFlowSections =
    sectionReportTab === 'category'
      ? categorySections
      : sectionReportTab === 'subcategory'
        ? subcategorySections
        : subjectSections;
  const visibleTotalCents =
    activeTab === 'trend' || flowFilter === 'all'
      ? trendRows.balanceCents
      : activeTab === 'subject'
        ? (subjectSingleItems[0]?.amountCents ?? 0)
        : totalCents;
  const shouldShowFlowSections = flowFilter === 'all' && isSectionReportTab(activeTab);
  const activeTabPanelId = `report-panel-${activeTab}`;
  const activeTabButtonId = `report-tab-${activeTab}`;
  const requiredQueries = effectiveBookId
    ? [booksQuery, accountsQuery, ratesQuery, categoriesQuery, entriesQuery, subjectsQuery]
    : [booksQuery];
  const isLoading = requiredQueries.some((query) => query.isLoading);
  const initialFailure = requiredQueries.some((query) => query.isError && query.data === undefined);
  const error =
    booksQuery.isError || accountsQuery.isError || ratesQuery.isError
      ? t('reports.error.loadFailed')
      : entriesQuery.isError || categoriesQuery.isError || subjectsQuery.isError
        ? t('reports.error.dataFailed')
        : '';

  // Never render temporary empty totals while first loading a book/period; keep cached
  // values on a background refresh and surface failures instead of fabricated zeroes.
  if (initialFailure || isLoading) {
    return (
      <section className="reportWorkspace" aria-label={t('reports.title')} aria-busy={!initialFailure}>
        {initialFailure ? (
          <div role="alert">
            <p className="authError">{error}</p>
            <button
              type="button"
              className="reportTab"
              onClick={() => {
                for (const query of requiredQueries) if (query.isError) void query.refetch();
              }}
            >
              {t('reports.retry')}
            </button>
          </div>
        ) : (
          <LoadingOverlay active label={t('reports.loading')} delayMs={0} fullScreen />
        )}
      </section>
    );
  }
  if (!effectiveBookId) {
    return (
      <section className="reportWorkspace" aria-label={t('reports.title')}>
        <p className="authStatus">{t('reports.noBook')}</p>
      </section>
    );
  }

  // handleTimeStep receives a direction and moves the report cursor by month or year.
  function handleTimeStep(direction: -1 | 1) {
    const next = new Date(cursorDate);
    if (timeMode === 'year') next.setUTCFullYear(next.getUTCFullYear() + direction);
    else next.setUTCMonth(next.getUTCMonth() + direction);
    patch({ period: encodeReportPeriod(next, timeMode), time: timeMode, book: effectiveBookId });
  }

  function handleModeChange(nextMode: TimeMode) {
    patch({ time: nextMode, period: encodeReportPeriod(cursorDate, nextMode), book: effectiveBookId });
  }

  function openTab(tab: ReportTab) {
    void navigate(withBook(reportTabPath(tab) + (params.size ? '?' + params.toString() : ''), effectiveBookId));
    setIsExpanded(false);
  }

  // handleTabKeyDown receives a keyboard event and moves focus through report tabs.
  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      return;
    }

    event.preventDefault();
    let nextIndex: number;
    if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = reportTabs.length - 1;
    } else {
      const direction = event.key === 'ArrowRight' ? 1 : -1;
      nextIndex = (index + direction + reportTabs.length) % reportTabs.length;
    }

    const nextTab = reportTabs[nextIndex];
    if (!nextTab) {
      return;
    }
    openTab(nextTab.id);
    setIsExpanded(false);
    window.requestAnimationFrame(() => document.getElementById(`report-tab-${nextTab.id}`)?.focus());
  }

  return (
    <section className="reportWorkspace" aria-label={t('reports.title')}>
      <div className="reportTopbar">
        <div>
          <p className="eyebrow">{t('reports.eyebrow')}</p>
          <h2>{t('reports.heading')}</h2>
        </div>
        <div className="reportActions">
          <select
            aria-label={t('reports.a11y.book')}
            value={selectedBook?.id ?? ''}
            onChange={(event) => {
              if (onBookChange) onBookChange(event.target.value);
              else patch({ book: event.target.value, subject: null });
              setIsExpanded(false);
            }}
            disabled={!books.length}
          >
            {books.length ? (
              books.map((book) => (
                <option key={book.id} value={book.id}>
                  {book.name}
                </option>
              ))
            ) : (
              <option>{t('common.noBookYet')}</option>
            )}
          </select>
          <button
            className="iconButton"
            type="button"
            aria-expanded={isFilterOpen}
            aria-controls="report-filter-panel"
            aria-label={t('reports.a11y.filters')}
            onClick={() => patch({ filters: isFilterOpen ? null : '1', book: effectiveBookId })}
          >
            <Filter size={18} />
          </button>
        </div>
      </div>

      {isFilterOpen ? (
        <div
          className="reportFilterPanel"
          id="report-filter-panel"
          role="region"
          aria-label={t('reports.a11y.activeFilters')}
        >
          <span>
            <strong>{t('reports.filter.book')}</strong>
            {selectedBook?.name ?? t('reports.noBook')}
          </span>
          <span>
            <strong>{t('reports.filter.subject')}</strong>
            {selectedSubjectId
              ? (subjects.find((subject) => subject.id === selectedSubjectId)?.name ??
                t('reports.labels.unknownSubject'))
              : t('reports.filter.allSubjects')}
          </span>
          <span>
            <strong>{t('reports.filter.flow')}</strong>
            {t(`common.flow.${flowFilter}`)}
          </span>
          <span>
            <strong>{t('reports.filter.period')}</strong>
            <CalendarPeriod value={cursorDate.toISOString().slice(0, timeMode === 'year' ? 4 : 7)}>
              {formatPeriod(cursorDate, timeMode)}
            </CalendarPeriod>
          </span>
          <span>
            <strong>{t('reports.filter.total')}</strong>
            {formatMoney(visibleTotalCents, reportCurrency)}
          </span>
        </div>
      ) : null}

      <div className="reportControls" aria-label={t('reports.a11y.controls')}>
        <select
          aria-label={t('reports.filter.subject')}
          value={selectedSubjectId}
          disabled={!subjects.length || subjectsQuery.isError}
          onChange={(event) => {
            patch({ subject: event.target.value || null, book: effectiveBookId });
            setIsExpanded(false);
          }}
        >
          <option value="">{t('reports.filter.allSubjects')}</option>
          {subjects.map((subject) => (
            <option key={subject.id} value={subject.id}>
              {subject.name}
            </option>
          ))}
        </select>
        <div className="reportSegmented" aria-label={t('reports.a11y.flowFilter')}>
          {(['all', 'expense', 'income'] as FlowFilter[]).map((filter) => (
            <button
              key={filter}
              type="button"
              className={flowFilter === filter ? 'reportSegmentActive' : ''}
              onClick={() => {
                patch({ flow: filter, book: effectiveBookId });
                setIsExpanded(false);
              }}
            >
              {t(`common.flow.${filter}`)}
            </button>
          ))}
        </div>
        <div className="reportSegmented reportTimeMode" aria-label={t('reports.a11y.timeMode')}>
          {(['year', 'month'] as TimeMode[]).map((mode) => (
            <button
              key={mode}
              type="button"
              className={timeMode === mode ? 'reportSegmentActive' : ''}
              onClick={() => handleModeChange(mode)}
            >
              {t(`reports.timeMode.${mode}`)}
            </button>
          ))}
        </div>
        <div className="periodStepper" aria-label={t('reports.a11y.period')}>
          <button type="button" aria-label={t('reports.a11y.prevPeriod')} onClick={() => handleTimeStep(-1)}>
            <ChevronLeft size={18} />
          </button>
          <strong>
            <CalendarPeriod value={cursorDate.toISOString().slice(0, timeMode === 'year' ? 4 : 7)}>
              {formatPeriod(cursorDate, timeMode)}
            </CalendarPeriod>
          </strong>
          <button type="button" aria-label={t('reports.a11y.nextPeriod')} onClick={() => handleTimeStep(1)}>
            <ChevronRight size={18} />
          </button>
        </div>
      </div>

      <div className="reportTabs" role="tablist" aria-label={t('reports.a11y.dimensions')}>
        {reportTabs.map((tab, index) => (
          <button
            key={tab.id}
            id={`report-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-controls={`report-panel-${tab.id}`}
            aria-selected={activeTab === tab.id}
            className={activeTab === tab.id ? 'reportTabActive' : ''}
            tabIndex={activeTab === tab.id ? 0 : -1}
            onKeyDown={(event) => handleTabKeyDown(event, index)}
            onClick={() => {
              openTab(tab.id);
              setIsExpanded(false);
            }}
          >
            {t(`reports.tabs.${tab.id}`)}
          </button>
        ))}
      </div>

      {error ? <p className="authError">{error}</p> : null}
      {emptyPeriod ? (
        <div className="reportEmptyPeriod">
          <p className="authStatus">{t('reports.emptyPeriod', { period: formatPeriod(cursorDate, timeMode) })}</p>
          {latestPeriod ? (
            <button
              className="mobileSecondaryButton"
              type="button"
              onClick={() => {
                patch({ period: encodeReportPeriod(latestPeriod, timeMode), time: timeMode, book: effectiveBookId });
                setIsExpanded(false);
              }}
            >
              {t('reports.latestPeriod', { period: formatPeriod(latestPeriod, timeMode) })}
            </button>
          ) : null}
        </div>
      ) : null}
      {informationalCount > 0 ? (
        <p className="authStatus">{t('reports.informationalExcluded', { value: informationalCount })}</p>
      ) : null}
      {unknownValuationCount > 0 ? (
        <p className="authStatus">{t('reports.unvaluedTransfers', { value: unknownValuationCount })}</p>
      ) : null}
      {conversionIssueCount > 0 ? (
        <p className="authStatus">{t('reports.conversionIssue', { value: conversionIssueCount })}</p>
      ) : null}

      {activeTab === 'trend' ? (
        <TrendPanel
          currencyCode={reportCurrency}
          labelledBy={activeTabButtonId}
          panelId={activeTabPanelId}
          trend={trendRows}
        />
      ) : shouldShowFlowSections ? (
        <section
          className="categorySplitPanel"
          id={activeTabPanelId}
          role="tabpanel"
          aria-labelledby={activeTabButtonId}
        >
          {allFlowSections.map((section) => {
            const isSubjectSection = sectionReportTab === 'subject';
            const sectionTotalCents = isSubjectSection
              ? (section.items[0]?.amountCents ?? 0)
              : section.items.reduce((sum, item) => sum + item.amountCents, 0);
            const sectionEntryCount = isSubjectSection
              ? (section.items[0]?.count ?? 0)
              : section.items.reduce((sum, item) => sum + item.count, 0);
            return (
              <ReportBreakdownPanel
                className="reportPanel categoryFlowPanel"
                currencyCode={reportCurrency}
                entryCount={sectionEntryCount}
                heading={flowSectionHeading(t, sectionReportTab, section.flow)}
                isExpanded={isExpanded}
                items={section.items}
                key={section.flow}
                onToggleExpanded={() => setIsExpanded((current) => !current)}
                segments={section.segments}
                title={flowSectionTitle(t, sectionReportTab, section.flow)}
                totalCents={sectionTotalCents}
                visibleItems={isExpanded ? section.items : section.items.slice(0, 5)}
              />
            );
          })}
        </section>
      ) : activeTab === 'subject' ? (
        <ReportBreakdownPanel
          currencyCode={reportCurrency}
          entryCount={subjectSingleItems[0]?.count ?? 0}
          heading={subjectReportHeading(t, subjectSingleFlow)}
          isExpanded={isExpanded}
          items={subjectSingleItems}
          labelledBy={activeTabButtonId}
          onToggleExpanded={() => setIsExpanded((current) => !current)}
          panelId={activeTabPanelId}
          role="tabpanel"
          segments={subjectSingleSegments}
          title={subjectReportHeading(t, subjectSingleFlow)}
          totalCents={subjectSingleItems[0]?.amountCents ?? 0}
          visibleItems={isExpanded ? subjectSingleItems : subjectSingleItems.slice(0, 5)}
        />
      ) : (
        <ReportBreakdownPanel
          currencyCode={reportCurrency}
          entryCount={entryCount}
          heading={reportHeading(t, activeTab, flowFilter)}
          isExpanded={isExpanded}
          items={rankedItems}
          labelledBy={activeTabButtonId}
          onToggleExpanded={() => setIsExpanded((current) => !current)}
          panelId={activeTabPanelId}
          role="tabpanel"
          segments={segments}
          title={reportTitle(t, activeTab, flowFilter)}
          totalCents={totalCents}
          visibleItems={visibleItems}
        />
      )}
    </section>
  );
}

// Strict user-controlled calendar values avoid invalid Date objects and unbounded queries.
function parseReportPeriod(value: string | null, mode: TimeMode): Date {
  if (mode === 'year' ? /^\d{4}$/.test(value ?? '') : /^\d{4}-(0[1-9]|1[0-2])$/.test(value ?? '')) {
    const year = Number(value?.slice(0, 4));
    if (year >= 100 && year <= 9998) return new Date(value + (mode === 'year' ? '-01-01' : '-01') + 'T00:00:00Z');
  }
  return mode === 'year' ? startOfYear(new Date()) : startOfMonth(new Date());
}

function encodeReportPeriod(value: Date, mode: TimeMode): string {
  return value.toISOString().slice(0, mode === 'year' ? 4 : 7);
}
