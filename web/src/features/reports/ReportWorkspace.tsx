import { useScopedWarning } from '@/contexts/NoticeContext';
import { SearchSelect } from '@/components/ui/SearchSelect';
import { useRouteQuery, withBook } from '@/lib/routeQuery';
import { ChevronLeft, ChevronRight, Filter } from 'lucide-react';
import type { KeyboardEvent } from 'react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import { CalendarPeriod } from '@/components/Timestamp';
import { useAccountsQuery } from '@/hooks/useAccounts';
import { useBookSubjectsQuery } from '@/hooks/useBookSubjects';
import { useBooksQuery } from '@/hooks/useBooks';
import { useCategoriesQuery } from '@/hooks/useCategories';
import { useLatestEntryQuery } from '@/hooks/useEntries';
import { useReportQuery, type ReportGroup, type ReportSection } from '@/lib/api/report';
import { LoadingOverlay } from '@/components/LoadingOverlay';
import { formatMoney, type FxSnapshot } from '@/lib/money';
import { FxDisplayNotice } from '@/components/FxDisplayNotice';
import { ReportBreakdownPanel, TrendPanel, type RankedItem } from './ReportVisuals';
import { EntityLink } from '@/components/EntityLink';

import {
  buildDonutSegments,
  buildTrendData,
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
  fxSnapshot?: FxSnapshot;
  bookId?: string;
  onBookChange?: (bookId: string) => void;
};

// ReportWorkspace renders interactive reporting over real ledger entries.
export function ReportWorkspace({ activeTab, baseCurrency, fxSnapshot, bookId, onBookChange }: ReportWorkspaceProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { params, patch } = useRouteQuery();
  const flowParam = params.get('flow');
  const flowFilter: FlowFilter = flowParam === 'income' || flowParam === 'expense' ? flowParam : 'all';
  const timeMode: TimeMode = params.get('time') === 'year' ? 'year' : 'month';
  const periodParam = params.get('period');
  const cursorDate = useMemo(() => parseReportPeriod(periodParam, timeMode), [periodParam, timeMode]);
  const [rankedView, setRankedView] = useState({ key: '', expanded: false, page: 1 });
  const isFilterOpen = params.get('filters') === '1';

  const booksQuery = useBooksQuery();
  const accountsQuery = useAccountsQuery();
  const books = useMemo(() => booksQuery.data ?? [], [booksQuery.data]);
  const accounts = useMemo(() => accountsQuery.data ?? [], [accountsQuery.data]);
  const requestedBookId = params.get('book');
  const effectiveBookId =
    bookId ??
    (requestedBookId === null ? books[0]?.id || '' : (books.find((book) => book.id === requestedBookId)?.id ?? ''));
  const [periodStart, periodEnd] = periodBounds(cursorDate, timeMode);
  const categoriesQuery = useCategoriesQuery(effectiveBookId);
  const subjectsQuery = useBookSubjectsQuery(effectiveBookId);
  const categories = useMemo(() => categoriesQuery.data ?? [], [categoriesQuery.data]);
  const subjects = useMemo(() => subjectsQuery.data ?? [], [subjectsQuery.data]);
  const requestedSubjectId = params.get('subject');
  const selectedSubjectId = subjects.some((subject) => subject.id === requestedSubjectId)
    ? (requestedSubjectId ?? '')
    : '';
  const invalidSubject = Boolean(requestedSubjectId && subjectsQuery.isSuccess && !selectedSubjectId);
  const selectedBook = books.find((book) => book.id === effectiveBookId);
  const bookReportCurrency = selectedBook?.reportingCurrency ?? 'USD';
  const requestedCurrency = baseCurrency ?? bookReportCurrency;
  const reportCurrency = requestedCurrency;
  const rankedKey = JSON.stringify([
    effectiveBookId,
    activeTab,
    periodStart.toISOString(),
    periodEnd.toISOString(),
    flowFilter,
    selectedSubjectId,
    reportCurrency,
  ]);
  const initialRanked = { key: rankedKey, expanded: false, page: 1 };
  const currentRanked = rankedView.key === rankedKey ? rankedView : initialRanked;
  const isExpanded = currentRanked.expanded,
    groupPage = currentRanked.page;
  function setIsExpanded(next: boolean | ((current: boolean) => boolean)) {
    setRankedView((previous) => {
      const state = previous.key === rankedKey ? previous : initialRanked;
      return { ...state, expanded: typeof next === 'function' ? next(state.expanded) : next };
    });
  }
  function setGroupPage(next: number | ((current: number) => number)) {
    setRankedView((previous) => {
      const state = previous.key === rankedKey ? previous : initialRanked;
      return { ...state, page: typeof next === 'function' ? next(state.page) : next };
    });
  }

  const entriesQuery = useReportQuery(
    effectiveBookId,
    {
      from: periodStart.toISOString(),
      before: periodEnd.toISOString(),
      currency: reportCurrency,
      dimension: activeTab,
      subject: selectedSubjectId,
      page: groupPage,
    },
    subjectsQuery.isSuccess && booksQuery.isSuccess && !invalidSubject,
    fxSnapshot ? fxSnapshot.source + ':' + fxSnapshot.updatedAt : 'none',
  );
  const aggregate = entriesQuery.data;
  const actualReportCurrency = reportCurrency;
  const emptyPeriod = !invalidSubject && entriesQuery.isSuccess && !selectedSubjectId && aggregate?.historyCount === 0;
  const latestQuery = useLatestEntryQuery(emptyPeriod ? effectiveBookId : undefined);
  const latestDate = latestQuery.data ? new Date(latestQuery.data.occurredAt) : undefined;
  const latestPeriod =
    latestDate && !Number.isNaN(latestDate.getTime()) && (latestDate < periodStart || latestDate >= periodEnd)
      ? timeMode === 'year'
        ? startOfYear(latestDate)
        : startOfMonth(latestDate)
      : undefined;
  function labelFor(id: string): string {
    switch (activeTab) {
      case 'category':
      case 'subcategory':
        return categories.find((item) => item.id === id)?.name ?? t('reports.labels.uncategorized');
      case 'account':
        return (
          accounts.find((item) => item.id === id)?.name ??
          t(id === 'unassigned-account' ? 'reports.labels.unassignedAccount' : 'mobile.transactions.otherMemberAccount')
        );
      case 'subject':
        return subjects.find((item) => item.id === id)?.name ?? t('reports.labels.unknownSubject');
      case 'merchant':
        return id === 'no-merchant' ? t('reports.labels.noMerchant') : id;
      case 'tag':
        return id === 'no-tag' ? t('reports.labels.noTag') : id;
      default:
        return t('reports.tabs.trend');
    }
  }
  function rank(groups: ReportGroup[], section: ReportSection): RankedItem[] {
    return groups.map((group) => ({
      ...group,
      label: labelFor(group.id),
      percent: section.denominator > 0 ? (Math.abs(group.amountCents) / section.denominator) * 100 : 0,
    }));
  }
  function renderSection(flow: ReportSection['flow']) {
    const section = aggregate?.sections.find((item) => item.flow === flow);
    const items = section ? rank(section.items, section) : [];
    const top = section ? rank(section.top, section) : [];
    const totalCents = section?.totalCents ?? 0;
    const count = (section?.count ?? 0) - (section?.conversionIssueCount ?? 0);
    if (activeTab === 'subject' && section?.groupCount) {
      items.unshift({
        id: 'subject-total',
        label: t('reports.subject.total'),
        amountCents: totalCents,
        count,
        percent: section.denominator > 0 ? 100 : 0,
      });
    }
    return {
      flow,
      items,
      segments: buildDonutSegments(top, section?.denominator),
      totalCents,
      count,
      groupCount: section?.groupCount ?? 0,
    };
  }
  const section = renderSection(flowFilter);
  const rankedItems = section.items;
  const visibleItems = isExpanded ? rankedItems : rankedItems.slice(0, 5);
  function entityLabel(item: RankedItem, tab: ReportTab) {
    const kind = tab === 'subcategory' ? 'category' : tab;
    if (kind === 'trend' || !effectiveBookId) return item.label;
    if (kind === 'category' && !categories.some((c) => c.id === item.id)) return item.label;
    if (kind === 'subject' && !subjects.some((s) => s.id === item.id)) return item.label;
    if (kind === 'account' && !accounts.some((a) => a.id === item.id)) return item.label;
    if (kind === 'merchant' && item.id === 'no-merchant') return item.label;
    if (kind === 'tag' && item.id === 'no-tag') return item.label;
    return (
      <EntityLink kind={kind} value={item.id} bookId={effectiveBookId}>
        {item.label}
      </EntityLink>
    );
  }
  const totalCents = section.totalCents;
  const entryCount = aggregate?.sections.find((item) => item.flow === flowFilter)?.count ?? 0;
  const conversionIssueCount = aggregate?.sections.find((item) => item.flow === flowFilter)?.conversionIssueCount ?? 0;
  const informationalCount = aggregate?.informationalCount ?? 0;
  const unknownValuationCount = aggregate?.unknownValuationCount ?? 0;
  const warningScope = JSON.stringify([
    effectiveBookId,
    periodStart.toISOString(),
    periodEnd.toISOString(),
    selectedSubjectId,
  ]);
  const warningContext = [
    selectedBook?.name,
    formatPeriod(cursorDate, timeMode),
    subjects.find((subject) => subject.id === selectedSubjectId)?.name,
  ]
    .filter(Boolean)
    .join(' · ');
  const reportReady = entriesQuery.isSuccess && Boolean(effectiveBookId) && !invalidSubject && Boolean(aggregate);
  useScopedWarning(
    warningScope + ':informational',
    reportReady ? informationalCount : undefined,
    t('reports.informationalExcluded', { value: informationalCount }),
    warningContext,
  );
  useScopedWarning(
    warningScope + ':unvalued',
    reportReady ? unknownValuationCount : undefined,
    t('reports.unvaluedTransfers', { value: unknownValuationCount }),
    warningContext,
  );
  useScopedWarning(
    warningScope + ':conversion:' + reportCurrency + ':' + flowFilter,
    reportReady ? conversionIssueCount : undefined,
    t('reports.conversionIssue', { value: conversionIssueCount }),
    warningContext + ' · ' + reportCurrency,
  );
  const segments = section.segments;
  const trendRows = buildTrendData([], timeMode, cursorDate, actualReportCurrency, new Map());
  const bucketIndex = new Map((aggregate?.buckets ?? []).map((bucket) => [bucket.id, bucket]));
  for (const row of trendRows.rows) {
    const bucket = bucketIndex.get(row.id);
    if (bucket) {
      row.incomeCents = bucket.incomeCents;
      row.expenseCents = bucket.expenseCents;
      row.balanceCents = bucket.incomeCents - bucket.expenseCents;
      row.count = bucket.count;
    }
    trendRows.incomeCents += row.incomeCents;
    trendRows.expenseCents += row.expenseCents;
    trendRows.balanceCents += row.balanceCents;
    trendRows.entryCount += row.count;
  }
  const subjectSingleFlow: Extract<FlowFilter, 'expense' | 'income'> = flowFilter === 'income' ? 'income' : 'expense';
  const subjectSingleSection = renderSection(subjectSingleFlow);
  const subjectSingleItems = subjectSingleSection.items;
  const subjectSingleSegments = subjectSingleSection.segments;
  const sectionReportTab: SectionReportTab = isSectionReportTab(activeTab) ? activeTab : 'category';
  const allFlowSections = (['expense', 'income', 'balance'] as const).map((flow) => ({ ...renderSection(flow), flow }));
  const visibleTotalCents =
    activeTab === 'trend' || flowFilter === 'all'
      ? trendRows.balanceCents
      : activeTab === 'subject'
        ? subjectSingleSection.totalCents
        : totalCents;
  const shouldShowFlowSections = flowFilter === 'all' && isSectionReportTab(activeTab);
  const maximumGroups = shouldShowFlowSections
    ? Math.max(...allFlowSections.map((item) => item.groupCount))
    : activeTab === 'subject'
      ? subjectSingleSection.groupCount
      : section.groupCount;
  const pageCount = Math.max(1, Math.ceil(maximumGroups / (aggregate?.pageSize ?? 100)));
  function toggleExpanded() {
    setIsExpanded((current) => !current);
    setGroupPage(1);
  }
  const activeTabPanelId = `report-panel-${activeTab}`;
  const activeTabButtonId = `report-tab-${activeTab}`;
  const requiredQueries = effectiveBookId
    ? [booksQuery, accountsQuery, categoriesQuery, entriesQuery, subjectsQuery]
    : [booksQuery];
  const isLoading = requiredQueries.some((query) => query.isLoading);
  const initialFailure = requiredQueries.some((query) => query.isError && query.data === undefined);
  const error =
    booksQuery.isError || accountsQuery.isError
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
  if (invalidSubject)
    return (
      <section className="reportWorkspace" aria-label={t('reports.title')}>
        <p className="authError" role="alert">
          {t('mobile.subjects.notFound')}
        </p>
      </section>
    );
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
    setGroupPage(1);
    patch({ period: encodeReportPeriod(next, timeMode), time: timeMode, book: effectiveBookId });
  }

  function handleModeChange(nextMode: TimeMode) {
    setGroupPage(1);
    patch({ time: nextMode, period: encodeReportPeriod(cursorDate, nextMode), book: effectiveBookId });
  }

  function openTab(tab: ReportTab) {
    void navigate(withBook(reportTabPath(tab) + (params.size ? '?' + params.toString() : ''), effectiveBookId));
    setIsExpanded(false);
    setGroupPage(1);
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
    setGroupPage(1);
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
          <SearchSelect
            aria-label={t('reports.a11y.book')}
            value={selectedBook?.id ?? ''}
            onChange={(event) => {
              if (onBookChange) onBookChange(event.target.value);
              else patch({ book: event.target.value, subject: null });
              setIsExpanded(false);
              setGroupPage(1);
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
          </SearchSelect>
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
            {formatMoney(visibleTotalCents, actualReportCurrency)}
          </span>
        </div>
      ) : null}

      <FxDisplayNotice
        sourceCurrency={bookReportCurrency}
        targetCurrency={requestedCurrency}
        snapshot={fxSnapshot}
        available={Boolean(fxSnapshot)}
      />
      <div className="reportControls" aria-label={t('reports.a11y.controls')}>
        <SearchSelect
          aria-label={t('reports.filter.subject')}
          value={selectedSubjectId}
          disabled={!subjects.length || subjectsQuery.isError}
          onChange={(event) => {
            patch({ subject: event.target.value || null, book: effectiveBookId });
            setIsExpanded(false);
            setGroupPage(1);
          }}
        >
          <option value="">{t('reports.filter.allSubjects')}</option>
          {subjects.map((subject) => (
            <option key={subject.id} value={subject.id}>
              {subject.name}
            </option>
          ))}
        </SearchSelect>
        <div className="reportSegmented" aria-label={t('reports.a11y.flowFilter')}>
          {(['all', 'expense', 'income'] as FlowFilter[]).map((filter) => (
            <button
              key={filter}
              type="button"
              className={flowFilter === filter ? 'reportSegmentActive' : ''}
              onClick={() => {
                patch({ flow: filter, book: effectiveBookId });
                setIsExpanded(false);
                setGroupPage(1);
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
              setGroupPage(1);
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
                setGroupPage(1);
              }}
            >
              {t('reports.latestPeriod', { period: formatPeriod(latestPeriod, timeMode) })}
            </button>
          ) : null}
        </div>
      ) : null}
      {activeTab === 'trend' ? (
        <TrendPanel
          currencyCode={actualReportCurrency}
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
            const sectionTotalCents = section.totalCents;
            const sectionEntryCount = section.count;
            return (
              <ReportBreakdownPanel
                className="reportPanel categoryFlowPanel"
                currencyCode={actualReportCurrency}
                entryCount={sectionEntryCount}
                heading={flowSectionHeading(t, sectionReportTab, section.flow)}
                isExpanded={isExpanded}
                items={section.items}
                groupCount={section.groupCount + (activeTab === 'subject' ? 1 : 0)}
                renderEntityLabel={(item) => entityLabel(item, sectionReportTab)}
                key={section.flow}
                onToggleExpanded={toggleExpanded}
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
          currencyCode={actualReportCurrency}
          entryCount={subjectSingleItems[0]?.count ?? 0}
          heading={subjectReportHeading(t, subjectSingleFlow)}
          isExpanded={isExpanded}
          items={subjectSingleItems}
          groupCount={subjectSingleSection.groupCount + 1}
          renderEntityLabel={(item) => entityLabel(item, 'subject')}
          labelledBy={activeTabButtonId}
          onToggleExpanded={toggleExpanded}
          panelId={activeTabPanelId}
          role="tabpanel"
          segments={subjectSingleSegments}
          title={subjectReportHeading(t, subjectSingleFlow)}
          totalCents={subjectSingleItems[0]?.amountCents ?? 0}
          visibleItems={isExpanded ? subjectSingleItems : subjectSingleItems.slice(0, 5)}
        />
      ) : (
        <ReportBreakdownPanel
          currencyCode={actualReportCurrency}
          entryCount={entryCount}
          heading={reportHeading(t, activeTab, flowFilter)}
          isExpanded={isExpanded}
          items={rankedItems}
          groupCount={section.groupCount}
          renderEntityLabel={(item) => entityLabel(item, activeTab)}
          labelledBy={activeTabButtonId}
          onToggleExpanded={toggleExpanded}
          panelId={activeTabPanelId}
          role="tabpanel"
          segments={segments}
          title={reportTitle(t, activeTab, flowFilter)}
          totalCents={totalCents}
          visibleItems={visibleItems}
        />
      )}
      {isExpanded && activeTab !== 'trend' && pageCount > 1 ? (
        <div className="reportSegmented">
          <button type="button" disabled={groupPage === 1} onClick={() => setGroupPage((current) => current - 1)}>
            {t('imports.preview.previousRows')}
          </button>
          <span>
            {groupPage}/{pageCount}
          </span>
          <button
            type="button"
            disabled={groupPage >= pageCount}
            onClick={() => setGroupPage((current) => current + 1)}
          >
            {t('imports.preview.nextRows')}
          </button>
        </div>
      ) : null}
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
