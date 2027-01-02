package ledger

import (
	"context"
	"database/sql"
	"slices"
	"strings"
	"time"

	"github.com/Laisky/Accounting/backend/internal/storage"
	"github.com/Laisky/errors/v2"
)

const accountHistoryMonths = 24
const accountHistoryRows = 50
const accountHistoryChart = 240

type AccountHistoryRequest struct {
	Actor                              Actor
	BookID, AccountID, Currency, Month string
	MonthPage, RowPage                 int
}
type AccountHistoryPoint struct {
	OccurredAt   time.Time `json:"occurredAt"`
	DeltaCents   *int64    `json:"deltaCents"`
	BalanceCents int64     `json:"balanceCents"`
}
type AccountHistoryRow struct {
	Entry        Entry  `json:"entry"`
	DeltaCents   *int64 `json:"deltaCents"`
	BalanceCents int64  `json:"balanceCents"`
}
type AccountHistoryMonth struct {
	ID                 string `json:"id"`
	IncomeCents        int64  `json:"incomeCents"`
	ExpenseCents       int64  `json:"expenseCents"`
	EndingBalanceCents int64  `json:"endingBalanceCents"`
	Count              int    `json:"count"`
}
type AccountHistory struct {
	IncomeCents  int64                 `json:"incomeCents"`
	ExpenseCents int64                 `json:"expenseCents"`
	UnknownCount int                   `json:"unknownCount"`
	Chart        []AccountHistoryPoint `json:"chart"`
	ChartCount   int                   `json:"chartCount"`
	Months       []AccountHistoryMonth `json:"months"`
	MonthCount   int                   `json:"monthCount"`
	MonthPage    int                   `json:"monthPage"`
	Month        string                `json:"month"`
	Rows         []AccountHistoryRow   `json:"rows"`
	RowCount     int                   `json:"rowCount"`
	RowPage      int                   `json:"rowPage"`
}

func newAccountHistory(r AccountHistoryRequest) AccountHistory {
	return AccountHistory{Chart: []AccountHistoryPoint{}, Months: []AccountHistoryMonth{}, Rows: []AccountHistoryRow{}, MonthPage: r.MonthPage, RowPage: r.RowPage, Month: r.Month}
}

// AccountHistory returns bounded native-currency projections and a page of transaction details.
// Only the selected book and owner-owned account are visible.
func (s *Service) AccountHistory(ctx context.Context, r AccountHistoryRequest) (AccountHistory, error) {
	if r.Actor.UserID == "" || r.BookID == "" || r.AccountID == "" || r.MonthPage < 1 || r.RowPage < 1 || r.MonthPage > 10000 || r.RowPage > 10000 {
		return AccountHistory{}, errors.Wrap(ErrInvalidInput, "invalid account history request")
	}
	if _, err := s.store.Member(ctx, r.BookID, r.Actor.UserID); err != nil {
		return AccountHistory{}, errors.Wrap(ErrAccessDenied, "authorize account history")
	}
	account, err := s.accountByID(ctx, r.AccountID)
	if err != nil {
		return AccountHistory{}, err
	}
	if account.UserID != r.Actor.UserID {
		return AccountHistory{}, errors.Wrap(ErrAccessDenied, "account history requires account ownership")
	}
	if !accountAllowsCurrency(account, r.Currency) {
		return AccountHistory{}, errors.Wrap(ErrInvalidInput, "currency not enabled for account")
	}
	if r.Month != "" {
		if _, err = time.Parse("2006-01", r.Month); err != nil {
			return AccountHistory{}, errors.Wrap(ErrInvalidInput, "invalid month")
		}
	}
	return s.store.AccountHistory(ctx, r, account)
}

// accountMovementCTE computes the same native movement semantics as the historical
// record UI. Only small projected columns are scanned by the database; raw entries
// are retrieved exclusively for the at-most-50 visible rows.
func accountMovementCTE(dialect string) string {
	month := "strftime('%Y-%m', e.occurred_at)"
	if dialect == storage.DialectPostgres {
		month = "to_char(e.occurred_at AT TIME ZONE 'UTC','YYYY-MM')"
	}
	return `WITH params AS (SELECT CAST(? AS TEXT) account_id,CAST(? AS TEXT) currency,CAST(? AS TEXT) default_currency),
 base AS (
 SELECT e.id,e.occurred_at,` + month + ` AS month,e.informational,e.type,e.amount_cents,e.transaction_currency,
 COALESCE(NULLIF(e.account_currency,''),p.default_currency) source_currency,
 COALESCE(NULLIF(e.account_currency,''),NULLIF(e.transaction_currency,''),p.default_currency) info_currency,
 CASE WHEN EXISTS(SELECT 1 FROM account_currencies ac WHERE ac.account_id=p.account_id AND ac.currency=e.transaction_currency)
 OR e.transaction_currency=p.default_currency THEN e.transaction_currency ELSE p.default_currency END legacy_destination_currency,
 e.account_id=p.account_id AS source_match,COALESCE(e.destination_account_id=p.account_id AND e.type='transfer',false) AS destination_match,
 l.source_amount_cents,l.source_currency AS explicit_source_currency,l.destination_amount_cents,l.destination_currency AS explicit_destination_currency,
 p.currency,p.default_currency
 FROM entries e CROSS JOIN params p LEFT JOIN entry_transfer_legs l ON l.entry_id=e.id
 WHERE e.book_id=? AND (e.account_id=p.account_id OR (e.destination_account_id=p.account_id AND e.type='transfer'))
 ), touched AS (
 SELECT *, CASE
 WHEN informational THEN info_currency=currency
 WHEN source_amount_cents IS NOT NULL THEN (source_match AND explicit_source_currency=currency) OR (destination_match AND explicit_destination_currency=currency)
 WHEN source_match AND destination_match THEN default_currency=currency
 WHEN destination_match THEN legacy_destination_currency=currency
 ELSE source_currency=currency END AS relevant
 FROM base
 ), movements AS (
 SELECT id,occurred_at,month,informational,CASE
 WHEN informational THEN 0
 WHEN source_amount_cents IS NOT NULL THEN
 (CASE WHEN source_match AND explicit_source_currency=currency THEN -source_amount_cents ELSE 0 END)+
 (CASE WHEN destination_match AND explicit_destination_currency=currency THEN destination_amount_cents ELSE 0 END)
 WHEN source_match AND destination_match THEN NULL
 WHEN destination_match THEN CASE WHEN transaction_currency=currency THEN ABS(amount_cents) ELSE NULL END
 WHEN transaction_currency<>source_currency THEN NULL
 WHEN type IN ('income','refund','reimbursement','borrow','repayment') THEN ABS(amount_cents)
 ELSE -ABS(amount_cents) END AS delta FROM touched WHERE relevant
 ), running AS (
 SELECT *,SUM(COALESCE(delta,0)) OVER (ORDER BY occurred_at,id ROWS UNBOUNDED PRECEDING) AS balance FROM movements
 ) `
}

func (s *SQLRepository) AccountHistory(ctx context.Context, r AccountHistoryRequest, account Account) (AccountHistory, error) {
	result := newAccountHistory(r)
	options := &sql.TxOptions{ReadOnly: true}
	if s.dialect == storage.DialectPostgres {
		options.Isolation = sql.LevelRepeatableRead
	}
	tx, err := s.db.SQLDB().BeginTx(ctx, options)
	if err != nil {
		return result, errors.Wrap(err, "begin history snapshot")
	}
	defer func() { _ = tx.Rollback() }()
	prefix := accountMovementCTE(s.dialect)
	args := []any{account.ID, r.Currency, account.Currency, r.BookID}
	q := func(sql string) string { return storage.Rebind(s.dialect, prefix+sql) }
	if r.Month == "" {
		if err = tx.QueryRowContext(ctx, q(`SELECT COALESCE(SUM(CASE WHEN delta>0 THEN delta ELSE 0 END),0),COALESCE(SUM(CASE WHEN delta<0 THEN -delta ELSE 0 END),0),COUNT(CASE WHEN delta IS NULL THEN 1 END),COUNT(DISTINCT month),COUNT(CASE WHEN NOT informational THEN 1 END) FROM movements`), args...).Scan(&result.IncomeCents, &result.ExpenseCents, &result.UnknownCount, &result.MonthCount, &result.ChartCount); err != nil {
			return result, errors.Wrap(err, "account history totals")
		}
		monthRows, err := tx.QueryContext(ctx, q(`SELECT month,COALESCE(SUM(CASE WHEN delta>0 THEN delta ELSE 0 END),0),COALESCE(SUM(CASE WHEN delta<0 THEN -delta ELSE 0 END),0),MAX(CASE WHEN last_in_month=1 THEN balance END),COUNT(*)
 FROM (SELECT *,ROW_NUMBER() OVER (PARTITION BY month ORDER BY occurred_at DESC,id DESC) AS last_in_month FROM running) a
 GROUP BY month ORDER BY month DESC LIMIT ? OFFSET ?`), append(slices.Clone(args), accountHistoryMonths, (r.MonthPage-1)*accountHistoryMonths)...)
		if err != nil {
			return result, errors.Wrap(err, "account history months")
		}
		defer func() { _ = monthRows.Close() }() // Explicitly closed before the next query; guard every early return.
		for monthRows.Next() {
			var m AccountHistoryMonth
			if err = monthRows.Scan(&m.ID, &m.IncomeCents, &m.ExpenseCents, &m.EndingBalanceCents, &m.Count); err != nil {
				return result, errors.Wrap(err, "scan month")
			}
			result.Months = append(result.Months, m)
		}
		err = monthRows.Err()
		_ = monthRows.Close()
		if err != nil {
			return result, errors.Wrap(err, "iterate months")
		}
		if result.Month == "" && len(result.Months) > 0 {
			result.Month = result.Months[0].ID
		}
		chartRows, err := tx.QueryContext(ctx, q(`SELECT occurred_at,delta,balance FROM (
 SELECT *, ROW_NUMBER() OVER(PARTITION BY bucket ORDER BY balance ASC,rn ASC) low_rank,
 ROW_NUMBER() OVER(PARTITION BY bucket ORDER BY balance DESC,rn ASC) high_rank,
 ROW_NUMBER() OVER(PARTITION BY bucket ORDER BY rn DESC) end_rank
 FROM (SELECT *, ((rn-1)*79)/n AS bucket FROM (SELECT *,ROW_NUMBER() OVER (ORDER BY occurred_at,id) AS rn,COUNT(*) OVER () AS n FROM running WHERE NOT informational) ranked) bucketed
 ) c WHERE n<=240 OR rn=1 OR rn=n OR low_rank=1 OR high_rank=1 OR end_rank=1 ORDER BY occurred_at,id`), args...)
		if err != nil {
			return result, errors.Wrap(err, "account history chart")
		}
		defer func() { _ = chartRows.Close() }() // Explicitly closed before the next query; guard every early return.
		for chartRows.Next() {
			var p AccountHistoryPoint
			var d sql.NullInt64
			if err = chartRows.Scan((*sqlTime)(&p.OccurredAt), &d, &p.BalanceCents); err != nil {
				return result, errors.Wrap(err, "scan chart")
			}
			if d.Valid {
				p.DeltaCents = &d.Int64
			}
			result.Chart = append(result.Chart, p)
		}
		err = chartRows.Err()
		_ = chartRows.Close()
		if err != nil {
			return result, errors.Wrap(err, "iterate chart")
		}
	}

	if result.Month != "" {
		monthArgs := append(slices.Clone(args), result.Month)
		if err = tx.QueryRowContext(ctx, q(`SELECT COUNT(*) FROM movements WHERE month=?`), monthArgs...).Scan(&result.RowCount); err != nil {
			return result, errors.Wrap(err, "account history row count")
		}
		pageRows, err := tx.QueryContext(ctx, q(`SELECT id,delta,balance FROM running WHERE month=? ORDER BY occurred_at DESC,id DESC LIMIT ? OFFSET ?`), append(monthArgs, accountHistoryRows, (r.RowPage-1)*accountHistoryRows)...)
		if err != nil {
			return result, errors.Wrap(err, "account history row page")
		}
		defer func() { _ = pageRows.Close() }() // Explicitly closed before the next query; guard every early return.
		ids := []string{}
		index := map[string]AccountHistoryRow{}
		for pageRows.Next() {
			var id string
			var row AccountHistoryRow
			var delta sql.NullInt64
			if err = pageRows.Scan(&id, &delta, &row.BalanceCents); err != nil {
				return result, errors.Wrap(err, "scan row projection")
			}
			if delta.Valid {
				row.DeltaCents = &delta.Int64
			}
			ids = append(ids, id)
			index[id] = row
		}
		err = pageRows.Err()
		_ = pageRows.Close()
		if err != nil {
			return result, errors.Wrap(err, "iterate rows")
		}
		if len(ids) > 0 {
			placeholders := strings.TrimSuffix(strings.Repeat("?,", len(ids)), ",")
			entryArgs := []any{r.BookID}
			for _, id := range ids {
				entryArgs = append(entryArgs, id)
			}
			raw, err := tx.QueryContext(ctx, storage.Rebind(s.dialect, entryListSelect+" AND e.id IN ("+placeholders+")"), entryArgs...) //nolint:gosec // bound IDs and fixed placeholders
			if err != nil {
				return result, errors.Wrap(err, "fetch bounded history details")
			}
			entries, err := s.scanEntries(raw)
			if err != nil {
				return result, err
			}
			for _, entry := range entries {
				row := index[entry.ID]
				row.Entry = entry
				index[entry.ID] = row
			}
			for _, id := range ids {
				result.Rows = append(result.Rows, index[id])
			}
		}
	}
	if err = tx.Commit(); err != nil {
		return result, errors.Wrap(err, "commit history snapshot")
	}
	return result, nil
}

// MemoryStore computes the same bounded projection over its already resident
// entries. It does not copy full transaction records or expose unpaged rows.
func (s *MemoryStore) AccountHistory(_ context.Context, r AccountHistoryRequest, account Account) (AccountHistory, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	result := newAccountHistory(r)
	type item struct {
		index   int
		delta   *int64
		balance int64
	}
	movements := []item{}
	for i, entry := range s.entries {
		if entry.BookID != r.BookID {
			continue
		}
		delta, touched := accountHistoryMovement(account, r.Currency, entry)
		if touched {
			movements = append(movements, item{index: i, delta: delta})
		}
	}
	slices.SortFunc(movements, func(a, b item) int {
		left, right := s.entries[a.index], s.entries[b.index]
		if cmp := left.OccurredAt.Compare(right.OccurredAt); cmp != 0 {
			return cmp
		}
		return strings.Compare(left.ID, right.ID)
	})
	months := map[string]AccountHistoryMonth{}
	postingPoints := []AccountHistoryPoint{}
	var running int64
	for i := range movements {
		m := &movements[i]
		e := s.entries[m.index]
		month := e.OccurredAt.UTC().Format("2006-01")
		summary := months[month]
		summary.ID = month
		summary.Count++
		if m.delta == nil {
			result.UnknownCount++
		} else {
			running += *m.delta
			if *m.delta > 0 {
				result.IncomeCents += *m.delta
				summary.IncomeCents += *m.delta
			} else {
				result.ExpenseCents -= *m.delta
				summary.ExpenseCents -= *m.delta
			}
		}
		m.balance = running
		summary.EndingBalanceCents = running
		months[month] = summary
		if !e.Informational {
			postingPoints = append(postingPoints, AccountHistoryPoint{OccurredAt: e.OccurredAt, DeltaCents: m.delta, BalanceCents: running})
		}
	}
	ids := make([]string, 0, len(months))
	for id := range months {
		ids = append(ids, id)
	}
	slices.Sort(ids)
	slices.Reverse(ids)
	result.MonthCount = len(ids)
	offset := (r.MonthPage - 1) * accountHistoryMonths
	if offset < len(ids) {
		for _, id := range ids[offset:min(offset+accountHistoryMonths, len(ids))] {
			result.Months = append(result.Months, months[id])
		}
	}
	if result.Month == "" && len(result.Months) > 0 {
		result.Month = result.Months[0].ID
	}
	if result.Month != "" {
		result.RowCount = months[result.Month].Count
	}
	offset = (r.RowPage - 1) * accountHistoryRows
	for i, n := len(movements)-1, 0; i >= 0; i-- {
		m := movements[i]
		e := s.entries[m.index]
		if e.OccurredAt.UTC().Format("2006-01") != result.Month {
			continue
		}
		if n >= offset && len(result.Rows) < accountHistoryRows {
			result.Rows = append(result.Rows, AccountHistoryRow{Entry: cloneEntry(e), DeltaCents: m.delta, BalanceCents: m.balance})
		}
		n++
		if len(result.Rows) == accountHistoryRows {
			break
		}
	}
	n := len(postingPoints)
	result.ChartCount = n
	if n <= accountHistoryChart {
		result.Chart = postingPoints
	} else {
		type extrema struct{ low, high, last int }
		buckets := map[int]extrema{}
		for i, p := range postingPoints {
			b := i * 79 / n
			x, ok := buckets[b]
			if !ok {
				x = extrema{low: i, high: i, last: i}
			}
			if p.BalanceCents < postingPoints[x.low].BalanceCents {
				x.low = i
			}
			if p.BalanceCents > postingPoints[x.high].BalanceCents {
				x.high = i
			}
			x.last = i
			buckets[b] = x
		}
		selected := map[int]bool{0: true, n - 1: true}
		for _, bucket := range buckets {
			selected[bucket.low] = true
			selected[bucket.high] = true
			selected[bucket.last] = true
		}
		for i, p := range postingPoints {
			if selected[i] {
				result.Chart = append(result.Chart, p)
			}
		}
	}

	if r.Month != "" {
		result.Chart = []AccountHistoryPoint{}
		result.Months = []AccountHistoryMonth{}
		result.MonthCount = 0
		result.ChartCount = 0
		result.IncomeCents = 0
		result.ExpenseCents = 0
		result.UnknownCount = 0
	}
	return result, nil
}

// accountHistoryMovement mirrors the currency-exact historical UI semantics used
// by the SQL projection, including unknown legacy conversions and explicit legs.
func accountHistoryMovement(account Account, currency string, e Entry) (*int64, bool) {
	source := e.AccountID == account.ID
	dest := e.Type == EntryTypeTransfer && e.DestinationAccountID == account.ID
	if !source && !dest {
		return nil, false
	}
	value := int64(0)
	if e.Informational {
		native := e.AccountCurrency
		if native == "" {
			native = e.TransactionCurrency
		}
		if native == "" {
			native = account.Currency
		}
		return &value, currency == native
	}
	if legs := e.TransferLegs; legs != nil {
		touched := false
		if source && legs.SourceCurrency == currency {
			touched = true
			value -= legs.SourceAmountCents
		}
		if dest && legs.DestinationCurrency == currency {
			touched = true
			value += legs.DestinationAmountCents
		}
		return &value, touched
	}
	if source && dest {
		return nil, currency == account.Currency
	}
	if dest {
		native := account.Currency
		if accountAllowsCurrency(account, e.TransactionCurrency) {
			native = e.TransactionCurrency
		}
		if currency != native {
			return nil, false
		}
		if e.TransactionCurrency != currency {
			return nil, true
		}
		value = e.AmountCents
		if value < 0 {
			value = -value
		}
		return &value, true
	}
	native := e.AccountCurrency
	if native == "" {
		native = account.Currency
	}
	if native != currency {
		return nil, false
	}
	if e.TransactionCurrency != native {
		return nil, true
	}
	value = e.AmountCents
	if value < 0 {
		value = -value
	}
	switch e.Type {
	case EntryTypeIncome, EntryTypeRefund, EntryTypeReimbursement, EntryTypeBorrow, EntryTypeRepayment:
	default:
		value = -value
	}
	return &value, true
}
