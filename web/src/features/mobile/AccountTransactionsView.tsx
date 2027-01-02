import { ArrowDownLeft, ArrowUpRight, ChevronDown, Pencil } from 'lucide-react';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarPeriod, Timestamp } from '@/components/Timestamp';
import { utcTimestamp } from '@/lib/timestamp';
import { type Account, type AccountBalance, type BookSubject, type Category, type Entry } from '@/lib/api/ledger';
import { useQuery } from '@tanstack/react-query';
import {
  accountHistoryKey,
  fetchAccountHistory,
  type AccountHistory,
  type AccountHistoryPoint,
} from '@/lib/api/accountHistory';
import { formatMoney } from '@/lib/money';
import { accountEntries, accountCurrencyMovement } from './account-transaction-utils';
import { enabledAccountCurrencies } from '@/lib/accountCurrencies';
import { EntryEntityLinks } from './EntryEntityLinks';
import './account-transactions.css';

type AccountTransactionsViewProps = {
  account?: Account;
  accounts?: Account[];
  balances: AccountBalance[];
  categories: Category[];
  entries: Entry[];
  history?: AccountHistory;
  historyRestricted?: boolean;
  bookId?: string;
  historyMonthPage?: number;
  onHistoryMonthPageChange?: (page: number) => void;
  error?: string;
  isLoading: boolean;
  subjects: BookSubject[];
  onEditAccount?: () => void;
  onOpenEntry?: (entryId: string) => void;
  routeCurrency?: string;
  onCurrencyChange?: (currency: string) => void;
};

type BalancePoint = {
  entry: Entry;
  deltaCents: number | null;
  balanceCents: number;
};

type MonthGroup = {
  id: string;
  label: string;
  year: string;
  incomeCents: number;
  expenseCents: number;
  endingBalanceCents: number;
  expanded: boolean;
  points: BalancePoint[];
};

// AccountTransactionsView receives one account and returns its balance timeline plus monthly transactions.
export function AccountTransactionsView({
  account,
  accounts,
  balances,
  categories,
  entries,
  history,
  historyRestricted = false,
  bookId,
  historyMonthPage = 1,
  onHistoryMonthPageChange,
  error,
  isLoading,
  subjects,
  onOpenEntry,
  onEditAccount,
  routeCurrency,
  onCurrencyChange,
}: AccountTransactionsViewProps) {
  const { t } = useTranslation();
  const [expandedMonthIds, setExpandedMonthIds] = useState<ReadonlySet<string>>(() => new Set());
  const currencies = enabledAccountCurrencies(account);
  const [localCurrency, setSelectedCurrency] = useState('');
  const selectedCurrency = routeCurrency ?? localCurrency;
  const currency = currencies.includes(selectedCurrency) ? selectedCurrency : (account?.currency ?? '');
  const nativeBalances = balances;
  const accountPoints = useMemo(
    () => (account ? buildBalancePoints(account, currency, entries) : []),
    [account, currency, entries],
  );
  const postingPoints = useMemo(() => accountPoints.filter((point) => !point.entry.informational), [accountPoints]);
  const monthGroups = useMemo(
    () =>
      history
        ? history.months.map((month, index) => {
            const date = new Date(month.id + '-01T00:00:00Z');
            return {
              ...month,
              label: new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(date),
              year: month.id.slice(0, 4),
              expanded: expandedMonthIds.has(month.id) || index === 0,
              points: [],
            };
          })
        : buildMonthGroups(accountPoints, expandedMonthIds),
    [accountPoints, expandedMonthIds, history],
  );
  const selectedBalance = nativeBalances.find((item) => item.currency === currency);
  const currentBalanceCents =
    selectedBalance && selectedBalance.unresolvedLegs === 0 && Number.isSafeInteger(selectedBalance.knownBalanceCents)
      ? selectedBalance.knownBalanceCents
      : undefined;
  const movementKnown =
    currentBalanceCents !== undefined &&
    (bookId
      ? Boolean(history && history.unknownCount === 0)
      : postingPoints.every((point) => point.deltaCents !== null && Number.isSafeInteger(point.deltaCents)));
  const totalIncomeCents =
    history?.incomeCents ?? accountPoints.reduce((sum, point) => sum + Math.max(0, point.deltaCents ?? 0), 0);
  const totalExpenseCents =
    history?.expenseCents ??
    Math.abs(accountPoints.reduce((sum, point) => sum + Math.min(0, point.deltaCents ?? 0), 0));

  // handleToggleMonth receives a month id and toggles transaction visibility for that month.
  function handleToggleMonth(monthId: string) {
    setExpandedMonthIds((current) => {
      const next = new Set(current);
      if (next.has(monthId)) {
        next.delete(monthId);
      } else {
        next.add(monthId);
      }

      return next;
    });
  }

  if (!account) {
    return (
      <section className="tabPanel accountTransactionsPanel" aria-label={t('mobile.accountDetail.title')}>
        <p className="emptyState">{t('mobile.accountDetail.notFound')}</p>
      </section>
    );
  }

  return (
    <section
      className="tabPanel accountTransactionsPanel"
      aria-label={t('mobile.accountDetail.label', { name: account.name })}
    >
      {onEditAccount ? (
        <div className="accountDetailActions">
          <button type="button" className="accountCurrenciesEdit" onClick={onEditAccount}>
            <Pencil size={16} aria-hidden="true" /> {t('mobile.accounts.editAccount')}
          </button>
        </div>
      ) : null}
      <section className="accountBalanceHero" aria-label={t('mobile.accountDetail.summary')}>
        {currencies.length > 1 ? (
          <div className="accountCurrencyChoices" role="group" aria-label={t('mobile.accountDetail.currencyBalances')}>
            {currencies.map((code) => {
              const row = nativeBalances.find((item) => item.currency === code);
              return (
                <button
                  key={code}
                  type="button"
                  aria-pressed={code === currency}
                  data-action-hint={t('common.actionHints.currencyBalance', { currency: code })}
                  onClick={() => {
                    if (onCurrencyChange) onCurrencyChange(code);
                    else setSelectedCurrency(code);
                    setExpandedMonthIds(new Set());
                  }}
                >
                  <span>{code}</span>
                  <strong>
                    {row && row.unresolvedLegs === 0 && Number.isSafeInteger(row.knownBalanceCents)
                      ? formatMoney(row.knownBalanceCents, code)
                      : t('mobile.accounts.balanceUnavailable')}
                  </strong>
                </button>
              );
            })}
          </div>
        ) : null}
        <div className="accountBalanceHeroText">
          <span>{t('mobile.accountDetail.balance')}</span>
          <strong>
            {currentBalanceCents === undefined
              ? t('mobile.accounts.balanceUnavailable')
              : formatMoney(currentBalanceCents, currency)}
          </strong>
        </div>
        <small>{t('mobile.accounts.balanceScope')}</small>
        {historyRestricted ? (
          <p>{t('mobile.accountDetail.historyRestricted')}</p>
        ) : (
          <p>{t('mobile.accountDetail.ledgerMovement')}</p>
        )}
        {!historyRestricted && movementKnown && currentBalanceCents !== undefined ? (
          <InteractiveBalanceChart
            key={currency}
            currency={currency}
            openingBalanceCents={0}
            points={postingPoints}
            projected={history?.chart}
          />
        ) : !historyRestricted ? (
          <p>{t('mobile.accountDetail.movementUnavailable')}</p>
        ) : null}
        {history && history.chartCount > history.chart.length ? (
          <small>{t('mobile.accountDetail.sampledChart')}</small>
        ) : null}
        <footer>
          <span>
            {t('mobile.accountDetail.totalIn', {
              amount: !historyRestricted && movementKnown ? formatMoney(totalIncomeCents, currency) : '—',
            })}
          </span>
          <span>
            {t('mobile.accountDetail.totalOut', {
              amount: !historyRestricted && movementKnown ? formatMoney(totalExpenseCents, currency) : '—',
            })}
          </span>
        </footer>
      </section>

      {isLoading ? <p className="mobileSearchMessage">{t('mobile.accountDetail.loading')}</p> : null}
      {error ? <p className="mobileInlineError">{error}</p> : null}

      {!historyRestricted && !isLoading && !error && monthGroups.length ? (
        <div className="accountMonthList">
          {monthGroups.map((month) => (
            <article key={month.id} className={`accountMonth ${month.expanded ? 'accountMonthOpen' : ''}`}>
              <button
                type="button"
                className="accountMonthHeader"
                aria-expanded={month.expanded}
                data-action-hint={t(month.expanded ? 'common.actionHints.collapse' : 'common.actionHints.expand', {
                  name: month.label + ' ' + month.year,
                })}
                onClick={() => handleToggleMonth(month.id)}
              >
                <span>
                  <strong>
                    <CalendarPeriod value={month.id}>{month.label}</CalendarPeriod>
                  </strong>
                  <small>{month.year}</small>
                </span>
                <em>
                  {t('mobile.accountDetail.monthFlows', {
                    income: movementKnown ? formatMoney(month.incomeCents, currency) : '—',
                    expense: movementKnown ? formatMoney(month.expenseCents, currency) : '—',
                  })}
                </em>
                <b>
                  {movementKnown ? formatMoney(month.endingBalanceCents, currency) : '—'}
                  <small>{t('mobile.accountDetail.ledgerMovement')}</small>
                </b>
                <ChevronDown size={18} aria-hidden="true" />
              </button>

              {month.expanded ? (
                bookId && history ? (
                  <PagedHistoryRows
                    key={account.id + currency + month.id}
                    bookId={bookId}
                    accountId={account.id}
                    currency={currency}
                    month={month.id}
                    monthPage={historyMonthPage}
                    initial={history.month === month.id ? history : undefined}
                    categories={categories}
                    accounts={accounts ?? [account]}
                    subjects={subjects}
                    movementKnown={movementKnown}
                    onOpenEntry={onOpenEntry}
                  />
                ) : (
                  <HistoryRows
                    points={month.points}
                    categories={categories}
                    accounts={accounts ?? [account]}
                    subjects={subjects}
                    currency={currency}
                    movementKnown={movementKnown}
                    onOpenEntry={onOpenEntry}
                  />
                )
              ) : null}
            </article>
          ))}
          {history && history.monthCount > 24 ? (
            <div className="accountHistoryPager">
              <button
                className="mobileSecondaryButton"
                type="button"
                disabled={historyMonthPage <= 1}
                onClick={() => onHistoryMonthPageChange?.(historyMonthPage - 1)}
              >
                {t('mobile.accountDetail.previousPage')}
              </button>
              <span>
                {historyMonthPage} / {Math.ceil(history.monthCount / 24)}
              </span>
              <button
                className="mobileSecondaryButton"
                type="button"
                disabled={historyMonthPage * 24 >= history.monthCount}
                onClick={() => onHistoryMonthPageChange?.(historyMonthPage + 1)}
              >
                {t('mobile.accountDetail.nextPage')}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {!historyRestricted && !isLoading && !error && !monthGroups.length ? (
        <p className="emptyState">{t('mobile.accountDetail.empty')}</p>
      ) : null}
    </section>
  );
}

type HistoryRowsProps = {
  accounts: Account[];
  points: BalancePoint[];
  categories: Category[];
  subjects: BookSubject[];
  currency: string;
  movementKnown: boolean;
  onOpenEntry?: (id: string) => void;
};
function HistoryRows({
  points,
  accounts,
  categories,
  subjects,
  currency,
  movementKnown,
  onOpenEntry,
}: HistoryRowsProps) {
  const { t } = useTranslation();
  return (
    <ul className="accountTransactionList">
      {[...points].reverse().map((point) => (
        <li key={point.entry.id}>
          <button
            type="button"
            className="accountTransactionButton"
            aria-description={utcTimestamp(point.entry.occurredAt)}
            aria-label={t('mobile.transactions.openEntry', {
              title: entryTitle(point.entry, categories, t('mobile.transactions.accountFallback')),
            })}
            onClick={() => onOpenEntry?.(point.entry.id)}
          >
            <span
              className={`accountTransactionIcon ${(point.deltaCents ?? -1) >= 0 ? 'accountTransactionIconIncome' : ''}`}
            >
              {(point.deltaCents ?? -1) >= 0 ? <ArrowDownLeft size={20} /> : <ArrowUpRight size={20} />}
            </span>
            <div>
              <strong>{entryTitle(point.entry, categories, t('mobile.transactions.accountFallback'))}</strong>
              <small>
                <Timestamp value={point.entry.occurredAt}>{formatEntryTime(point.entry.occurredAt)}</Timestamp>
              </small>
              {point.entry.informational ? <small>{t('mobile.transactions.informational')}</small> : null}
              {point.entry.type === 'refund' ? <small>{t('mobile.transactions.expenseRefund')}</small> : null}
              {point.entry.transferLegs?.valuationStatus === 'unknown' ? (
                <small>{t('mobile.transactions.unvalued')}</small>
              ) : null}
            </div>
            <b className={(point.deltaCents ?? -1) >= 0 ? 'accountTransactionIncome' : undefined}>
              {point.deltaCents === null
                ? t('mobile.accounts.balanceUnavailable')
                : formatSignedMoney(point.deltaCents, currency)}
              {movementKnown ? (
                <small>
                  {t('mobile.accountDetail.ledgerMovement')}: {formatMoney(point.balanceCents, currency)}
                </small>
              ) : null}
            </b>
          </button>
          <EntryEntityLinks entry={point.entry} accounts={accounts} categories={categories} subjects={subjects} />
        </li>
      ))}
    </ul>
  );
}
function PagedHistoryRows({
  bookId,
  accountId,
  currency,
  month,
  monthPage,
  initial,
  ...props
}: Omit<HistoryRowsProps, 'points'> & {
  bookId: string;
  accountId: string;
  month: string;
  monthPage: number;
  initial?: AccountHistory;
}) {
  const { t } = useTranslation();
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: accountHistoryKey(bookId, accountId, currency, monthPage, month, page),
    queryFn: ({ signal }) => fetchAccountHistory(bookId, accountId, currency, monthPage, month, page, signal),
    initialData: page === 1 ? initial : undefined,
  });
  if (query.isLoading) return <p className="mobileSearchMessage">{t('mobile.accountDetail.loading')}</p>;
  if (query.isError) return <p className="mobileInlineError">{t('mobile.accountDetail.error')}</p>;
  const rows = query.data?.rows ?? [];
  const total = query.data?.rowCount ?? 0;
  return (
    <>
      <HistoryRows {...props} currency={currency} points={[...rows].reverse()} />
      {total > 50 ? (
        <div className="accountHistoryPager">
          <button
            className="mobileSecondaryButton"
            type="button"
            disabled={page === 1}
            onClick={() => setPage(page - 1)}
          >
            {t('mobile.accountDetail.previousPage')}
          </button>
          <span>
            {page} / {Math.ceil(total / 50)}
          </span>
          <button
            className="mobileSecondaryButton"
            type="button"
            disabled={page * 50 >= total}
            onClick={() => setPage(page + 1)}
          >
            {t('mobile.accountDetail.nextPage')}
          </button>
        </div>
      ) : null}
    </>
  );
}

// buildBalancePoints receives an account and entries, then returns chronological running balances.
function buildBalancePoints(account: Account, currency: string, entries: Entry[]): BalancePoint[] {
  let balanceCents = 0;
  const points: BalancePoint[] = [];
  for (const entry of accountEntries(account.id, entries).sort(
    (left, right) =>
      new Date(left.occurredAt).getTime() - new Date(right.occurredAt).getTime() || left.id.localeCompare(right.id),
  )) {
    const deltaCents = accountCurrencyMovement(
      account.id,
      currency,
      account.currency,
      entry,
      enabledAccountCurrencies(account),
    );
    if (deltaCents === undefined) continue;
    balanceCents += deltaCents ?? 0;
    points.push({ entry, deltaCents, balanceCents });
  }
  return points;
}

// buildMonthGroups receives balance points and returns newest-first month summaries.
function buildMonthGroups(points: BalancePoint[], expandedMonthIds: ReadonlySet<string>): MonthGroup[] {
  const groups = new Map<string, BalancePoint[]>();
  for (const point of points) {
    const date = new Date(point.entry.occurredAt);
    const id = Number.isNaN(date.getTime())
      ? 'unknown'
      : `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
    groups.set(id, [...(groups.get(id) ?? []), point]);
  }

  return [...groups.entries()]
    .sort(([left], [right]) => right.localeCompare(left))
    .map(([id, monthPoints], index) => {
      const lastPoint = monthPoints.at(-1);
      const date = new Date(monthPoints[0]?.entry.occurredAt ?? '');
      const fallback = id === 'unknown';
      return {
        id,
        label: fallback ? id : new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(date),
        year: fallback ? '' : String(date.getUTCFullYear()),
        incomeCents: monthPoints.reduce((sum, point) => sum + Math.max(0, point.deltaCents ?? 0), 0),
        expenseCents: Math.abs(monthPoints.reduce((sum, point) => sum + Math.min(0, point.deltaCents ?? 0), 0)),
        endingBalanceCents: lastPoint?.balanceCents ?? 0,
        expanded: expandedMonthIds.has(id) || index === 0,
        points: monthPoints,
      };
    });
}

type ChartPoint = {
  cents: number;
  label: string;
  deltaCents: number | null;
  timestamp?: string;
};

// Vertical inset (in viewBox units) that keeps the line and markers off the chart edges.
const CHART_TOP = 14;
const CHART_BOTTOM = 86;

// InteractiveBalanceChart receives balance points and renders a scrubbable account balance timeline.
function InteractiveBalanceChart({
  currency,
  openingBalanceCents,
  points,
  projected,
}: {
  currency: string;
  openingBalanceCents: number;
  points: BalancePoint[];
  projected?: AccountHistoryPoint[];
}) {
  const { t } = useTranslation();
  const gradientId = useId();
  const trackRef = useRef<HTMLDivElement>(null);
  const series = useMemo(
    () =>
      projected
        ? [
            { cents: openingBalanceCents, label: t('mobile.accountDetail.opening'), deltaCents: null },
            ...projected.map((point) => ({
              cents: point.balanceCents,
              label: formatPointDate(point.occurredAt),
              timestamp: utcTimestamp(point.occurredAt),
              deltaCents: point.deltaCents,
            })),
          ]
        : buildChartSeries(openingBalanceCents, points, t('mobile.accountDetail.opening')),
    [openingBalanceCents, points, projected, t],
  );
  const pointCount = series.length;
  // scrubIndex is null while resting so `active` always tracks the latest point, even as entries load in.
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  const [isActive, setIsActive] = useState(false);
  const active = Math.min(Math.max(scrubIndex ?? pointCount - 1, 0), pointCount - 1);
  const activePoint = series[active] ?? series[pointCount - 1]!;

  const values = series.map((point) => point.cents);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  const xFor = (index: number) => (pointCount <= 1 ? 50 : (index / (pointCount - 1)) * 100);
  const yFor = (value: number) => (span === 0 ? 50 : CHART_TOP + ((max - value) / span) * (CHART_BOTTOM - CHART_TOP));
  const linePath =
    pointCount >= 2
      ? series
          .map((point, index) => `${index === 0 ? 'M' : 'L'} ${xFor(index).toFixed(2)} ${yFor(point.cents).toFixed(2)}`)
          .join(' ')
      : '';
  const areaPath = linePath ? `${linePath} L ${xFor(pointCount - 1).toFixed(2)} 100 L ${xFor(0).toFixed(2)} 100 Z` : '';
  const activeX = xFor(active);
  const tooltipLeft = Math.min(84, Math.max(16, activeX));
  const valueText =
    activePoint.deltaCents != null && activePoint.deltaCents !== 0
      ? t('mobile.accountDetail.chartPointChange', {
          date: activePoint.timestamp ?? activePoint.label,
          amount: formatMoney(activePoint.cents, currency),
          change: formatSignedMoney(activePoint.deltaCents, currency),
        })
      : t('mobile.accountDetail.chartPoint', {
          date: activePoint.timestamp ?? activePoint.label,
          amount: formatMoney(activePoint.cents, currency),
        });

  // indexFromClientX receives a pointer x coordinate and returns the nearest data point index.
  function indexFromClientX(clientX: number): number {
    const rect = trackRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || pointCount <= 1) {
      return pointCount - 1;
    }

    const ratio = (clientX - rect.left) / rect.width;
    return Math.round(Math.min(1, Math.max(0, ratio)) * (pointCount - 1));
  }

  // startScrub activates the scrubber at the point nearest the pointer x coordinate.
  function startScrub(clientX: number) {
    setIsActive(true);
    setScrubIndex(indexFromClientX(clientX));
  }

  // endScrub clears the scrubber and returns the chart to its latest-balance resting state.
  function endScrub() {
    setIsActive(false);
    setScrubIndex(null);
  }

  // handlePointerDown captures the pointer and starts scrubbing at the contact position.
  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    event.currentTarget.setPointerCapture?.(event.pointerId);
    startScrub(event.clientX);
  }

  // handlePointerMove scrubs the active point while hovering (mouse) or dragging (touch).
  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    startScrub(event.clientX);
  }

  // handlePointerLeave resets when the mouse leaves; touch/pen reset on pointer up or cancel instead.
  function handlePointerLeave(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType !== 'mouse') {
      return;
    }

    endScrub();
  }

  // handlePointerEnd resets touch/pen input on release or cancel (e.g. when a vertical page scroll takes over).
  function handlePointerEnd(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === 'mouse') {
      return;
    }

    endScrub();
  }

  // handleKeyDown moves the active point with arrow, Home, and End keys.
  function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    let next: number;
    switch (event.key) {
      case 'ArrowRight':
      case 'ArrowUp':
        next = Math.min(pointCount - 1, active + 1);
        break;
      case 'ArrowLeft':
      case 'ArrowDown':
        next = Math.max(0, active - 1);
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = pointCount - 1;
        break;
      default:
        return;
    }

    event.preventDefault();
    setIsActive(true);
    setScrubIndex(next);
  }

  return (
    <div className="accountBalanceChart">
      <svg className="accountBalanceChartSvg" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="oklch(100% 0 0 / 42%)" />
            <stop offset="100%" stopColor="oklch(100% 0 0 / 0%)" />
          </linearGradient>
        </defs>
        {areaPath ? <path className="accountBalanceArea" d={areaPath} fill={`url(#${gradientId})`} /> : null}
        {linePath ? <path className="accountBalanceLine" d={linePath} vectorEffect="non-scaling-stroke" /> : null}
      </svg>

      {isActive ? (
        <span className="accountBalanceCrosshair" style={{ left: `${activeX}%` }} aria-hidden="true" />
      ) : null}
      <span
        className="accountBalanceDot"
        style={{ left: `${activeX}%`, top: `${yFor(activePoint.cents)}%` }}
        aria-hidden="true"
      />
      {isActive ? (
        <div
          className="accountBalanceTooltip"
          style={{ left: `clamp(min(50%, 130px), ${tooltipLeft}%, max(50%, calc(100% - 130px)))` }}
          aria-hidden="true"
        >
          <span className="accountBalanceTooltipDate">{activePoint.label}</span>
          {activePoint.timestamp ? (
            <Timestamp value={activePoint.timestamp} className="accountBalanceTooltipDate">
              {activePoint.timestamp}
            </Timestamp>
          ) : null}
          <strong>{formatMoney(activePoint.cents, currency)}</strong>
          {activePoint.deltaCents != null && activePoint.deltaCents !== 0 ? (
            <em className={activePoint.deltaCents > 0 ? 'accountBalanceTooltipUp' : undefined}>
              {formatSignedMoney(activePoint.deltaCents, currency)}
            </em>
          ) : null}
        </div>
      ) : null}

      <div
        ref={trackRef}
        className="accountBalanceChartTrack"
        role="slider"
        tabIndex={0}
        aria-label={t('mobile.accountDetail.balanceChart')}
        aria-orientation="horizontal"
        aria-valuemin={0}
        aria-valuemax={pointCount - 1}
        aria-valuenow={active}
        aria-valuetext={valueText}
        onKeyDown={handleKeyDown}
        onFocus={() => setIsActive(true)}
        onBlur={endScrub}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerLeave={handlePointerLeave}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
      />
    </div>
  );
}

// buildChartSeries receives opening balance and running points, then returns chart points with labels and deltas.
function buildChartSeries(openingBalanceCents: number, points: BalancePoint[], openingLabel: string): ChartPoint[] {
  return [
    { cents: openingBalanceCents, label: openingLabel, deltaCents: null },
    ...points.map((point) => ({
      cents: point.balanceCents,
      label: formatPointDate(point.entry.occurredAt),
      timestamp: utcTimestamp(point.entry.occurredAt),
      deltaCents: point.deltaCents,
    })),
  ];
}

// formatPointDate receives an ISO timestamp and returns a compact UTC calendar date for chart labels.
function formatPointDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

// entryTitle receives an entry and categories, then returns the best transaction title.
function entryTitle(entry: Entry, categories: Category[], fallback: string): string {
  const category = categories.find((item) => item.id === entry.categoryId);
  const parent = categories.find((item) => item.id === category?.parentId);
  return entry.note || entry.merchant || [parent?.name, category?.name].filter(Boolean).join(' / ') || fallback;
}

// formatEntryTime receives an ISO timestamp and returns compact UTC transaction time.
function formatEntryTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return new Intl.DateTimeFormat('en-US', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
  }).format(date);
}

// formatSignedMoney receives a signed cent amount and returns user-facing money text.
function formatSignedMoney(cents: number, currency: string): string {
  const prefix = cents > 0 ? '+' : cents < 0 ? '-' : '';
  return `${prefix}${formatMoney(Math.abs(cents), currency)}`;
}
