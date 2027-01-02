package ledger

import (
	"context"
	"database/sql"
	"encoding/json"
	"math/big"
	"slices"
	"strings"
	"time"

	"github.com/Laisky/Accounting/backend/internal/storage"
	"github.com/Laisky/errors/v2"
)

// ReportRequest identifies an authenticated report period, dimension, and ranked group page.
type ReportRequest struct {
	Actor                                  Actor
	BookID, Dimension, Currency, SubjectID string
	From, Before                           time.Time
	Page                                   int
}

// ReportItem is an aggregated dimension group, never an individual transaction.
type ReportItem struct {
	ID          string `json:"id"`
	AmountCents int64  `json:"amountCents"`
	Count       int    `json:"count"`
}

// ReportSection contains a bounded ranked page, first eight chart groups, and complete totals.
type ReportSection struct {
	Flow                 string       `json:"flow"`
	Items                []ReportItem `json:"items"`
	Top                  []ReportItem `json:"top"`
	TotalCents           int64        `json:"totalCents"`
	Denominator          int64        `json:"denominator"`
	Count                int          `json:"count"`
	GroupCount           int          `json:"groupCount"`
	ConversionIssueCount int          `json:"conversionIssueCount"`
}

// ReportBucket aggregates a UTC day or month of report cash flow.
type ReportBucket struct {
	ID           string `json:"id"`
	IncomeCents  int64  `json:"incomeCents"`
	ExpenseCents int64  `json:"expenseCents"`
	Count        int    `json:"count"`
}

// ReportResult returns only aggregate data for the requested period and dimension.
type ReportResult struct {
	Sections              []ReportSection `json:"sections"`
	Buckets               []ReportBucket  `json:"buckets"`
	HistoryCount          int             `json:"historyCount"`
	InformationalCount    int             `json:"informationalCount"`
	UnknownValuationCount int             `json:"unknownValuationCount"`
	Page                  int             `json:"page"`
	PageSize              int             `json:"pageSize"`
}

const reportPageSize = 100

type reportProjection struct {
	Flow                                 EntryType
	Cents                                int64
	Source, Reporting, Rate, Bucket, Key string
	Informational                        bool
	Unknown                              bool
	Count                                int
}
type reportCacheKey struct {
	Request  ReportRequest
	Revision uint64
}
type reportCacheValue struct {
	Value   ReportResult
	Expires time.Time
}
type reportCache interface {
	Get(reportCacheKey) (reportCacheValue, bool)
	Set(reportCacheKey, reportCacheValue)
}
type reportScanner interface {
	scanReport(context.Context, ReportRequest, func(reportProjection) error) error
}

// Report receives a user-authorized period and returns bounded report groups and trend totals.
func (s *Service) Report(ctx context.Context, req ReportRequest) (ReportResult, error) {
	if req.Actor.UserID == "" || req.BookID == "" || !req.From.Before(req.Before) || req.Before.Sub(req.From) > 366*24*time.Hour || req.Page < 1 || req.Page > 100000 ||
		!slices.Contains([]string{"trend", "category", "subcategory", "subject", "account", "merchant", "tag"}, req.Dimension) || !isSupportedCurrency(req.Currency) {
		return ReportResult{}, errors.Wrap(ErrInvalidInput, "invalid report filters")
	}
	if _, err := s.store.Member(ctx, req.BookID, req.Actor.UserID); err != nil {
		return ReportResult{}, errors.Wrap(ErrAccessDenied, "authorize report")
	}
	if req.SubjectID != "" {
		if _, err := s.store.BookSubject(ctx, req.BookID, req.SubjectID); err != nil {
			return ReportResult{}, errors.Wrap(ErrInvalidInput, "unknown report subject")
		}
	}
	req.Currency = strings.ToUpper(strings.TrimSpace(req.Currency))
	req.From = req.From.UTC()
	req.Before = req.Before.UTC()
	key := reportCacheKey{Request: req, Revision: s.reportRevision.Load()}
	if value, ok := s.reportCache.Get(key); ok && time.Now().Before(value.Expires) {
		return value.Value, nil
	}
	encoded, _ := json.Marshal(key)
	ready := s.reportFlight.DoChan(string(encoded), func() (any, error) {
		if value, ok := s.reportCache.Get(key); ok && time.Now().Before(value.Expires) {
			return value.Value, nil
		}
		value, err := s.calculateReport(ctx, req)
		if err == nil && s.reportRevision.Load() == key.Revision {
			s.reportCache.Set(key, reportCacheValue{Value: value, Expires: time.Now().Add(s.reportTTL)})
		}
		return value, err
	})
	select {
	case <-ctx.Done():
		return ReportResult{}, errors.Wrap(ctx.Err(), "report canceled")
	case value := <-ready:
		if value.Err != nil {
			return ReportResult{}, errors.Wrap(value.Err, "build report")
		}
		result, ok := value.Val.(ReportResult)
		if !ok {
			return ReportResult{}, errors.Wrap(ErrInvalidInput, "invalid cached report")
		}
		return result, nil
	}
}

func (s *Service) calculateReport(ctx context.Context, req ReportRequest) (ReportResult, error) {
	result := ReportResult{Sections: []ReportSection{}, Buckets: []ReportBucket{}, Page: req.Page, PageSize: reportPageSize}
	rates, err := s.ExchangeRates(ctx)
	if err != nil {
		return ReportResult{}, errors.Wrap(err, "report FX rates")
	}
	rateIndex := map[string]*big.Rat{}
	for _, r := range rates {
		if r.Source == "bootstrap" {
			continue
		}
		v, ok := new(big.Rat).SetString(r.UnitsPerUSD)
		if ok && v.Sign() > 0 {
			rateIndex[r.Currency] = v
		}
	}
	cats := map[string]Category{}
	owned := map[string]bool{}
	if req.Dimension == "category" || req.Dimension == "subcategory" {
		rows, err := s.store.Categories(ctx, req.BookID)
		if err != nil {
			return ReportResult{}, errors.Wrap(err, "report categories")
		}
		for _, c := range rows {
			cats[c.ID] = c
		}
	}
	if req.Dimension == "account" {
		rows, err := s.store.Accounts(ctx)
		if err != nil {
			return ReportResult{}, errors.Wrap(err, "report accounts")
		}
		for _, a := range rows {
			if a.UserID == req.Actor.UserID {
				owned[a.ID] = true
			}
		}
	}
	maps := map[string]map[string]*ReportItem{}
	info := map[string]*ReportSection{}
	for _, flow := range []string{"all", "income", "expense", "balance"} {
		maps[flow] = map[string]*ReportItem{}
		info[flow] = &ReportSection{Flow: flow}
	}
	buckets := map[string]*ReportBucket{}
	add := func(p reportProjection) error {
		result.HistoryCount += p.Count
		if p.Informational {
			result.InformationalCount += p.Count
		}
		if p.Unknown {
			result.UnknownValuationCount += p.Count
		}
		if p.Informational {
			return nil
		}
		flow := ""
		switch p.Flow {
		case EntryTypeIncome:
			flow = "income"
		case EntryTypeExpense, EntryTypeRefund:
			flow = "expense"
		default:
			return nil
		}
		for _, f := range []string{"all", flow, "balance"} {
			info[f].Count += p.Count
		}
		converted, ok := reportConvert(p, req.Currency, rateIndex)
		if !ok {
			for _, f := range []string{"all", flow, "balance"} {
				info[f].ConversionIssueCount += p.Count
			}
			return nil
		}
		if p.Flow == EntryTypeRefund {
			converted = -converted
		}
		amount := converted
		b := buckets[p.Bucket]
		if b == nil {
			b = &ReportBucket{ID: p.Bucket}
			buckets[p.Bucket] = b
		}
		if flow == "income" {
			b.IncomeCents += amount
		} else {
			b.ExpenseCents += amount
		}
		b.Count += p.Count
		keys := []string{p.Key}
		switch req.Dimension {
		case "trend":
			return nil
		case "category", "subcategory":
			c, ok := cats[p.Key]
			if !ok {
				keys[0] = "uncategorized"
			} else if req.Dimension == "category" {
				original := c
				seen := map[string]bool{}
				for c.ParentID != "" {
					parent, valid := cats[c.ParentID]
					if seen[c.ID] || !valid || parent.BookID != original.BookID || parent.Direction != original.Direction {
						c = original
						break
					}
					seen[c.ID] = true
					c = parent
				}
				keys[0] = c.ID
			}
		case "account":
			if !owned[p.Key] {
				keys[0] = "unassigned-account"
			}
		case "merchant":
			if p.Key == "" {
				keys[0] = "no-merchant"
			}
		case "tag":
			if err := json.Unmarshal([]byte(p.Key), &keys); err != nil && p.Key != "" {
				return errors.Wrap(err, "decode grouped report tags")
			}
			if len(keys) == 0 || p.Key == "" {
				keys = []string{"no-tag"}
			}
		}
		for _, f := range []string{"all", flow, "balance"} {
			delta := amount
			if f == "balance" && flow == "expense" {
				delta = -amount
			}
			for _, key := range keys {
				item := maps[f][key]
				if item == nil {
					if len(maps[f]) >= 100000 {
						return errors.Wrap(ErrInvalidInput, "too many report groups; narrow period")
					}
					item = &ReportItem{ID: key}
					maps[f][key] = item
				}
				item.Count += p.Count
				item.AmountCents += delta
			}
		}
		return nil
	}
	scanner, ok := s.store.(reportScanner)
	if !ok {
		return ReportResult{}, errors.Wrap(ErrInvalidInput, "report store unsupported")
	}
	if err := scanner.scanReport(ctx, req, add); err != nil {
		return ReportResult{}, errors.Wrap(err, "aggregate report")
	}
	for _, flow := range []string{"all", "income", "expense", "balance"} {
		section := info[flow]
		items := make([]ReportItem, 0, len(maps[flow]))
		for _, item := range maps[flow] {
			items = append(items, *item)
			section.TotalCents += item.AmountCents
			section.Denominator += absReport(item.AmountCents)
		}
		slices.SortFunc(items, func(a, b ReportItem) int {
			if absReport(a.AmountCents) > absReport(b.AmountCents) {
				return -1
			}
			if absReport(a.AmountCents) < absReport(b.AmountCents) {
				return 1
			}
			return strings.Compare(a.ID, b.ID)
		})
		section.GroupCount = len(items)
		section.Top = append([]ReportItem{}, items[:min(8, len(items))]...)
		start := min((req.Page-1)*reportPageSize, len(items))
		section.Items = append([]ReportItem{}, items[start:min(start+reportPageSize, len(items))]...)
		result.Sections = append(result.Sections, *section)
	}
	for _, b := range buckets {
		result.Buckets = append(result.Buckets, *b)
	}
	slices.SortFunc(result.Buckets, func(a, b ReportBucket) int { return strings.Compare(a.ID, b.ID) })
	return result, nil
}
func absReport(v int64) int64 {
	if v < 0 {
		return -v
	}
	return v
}
func reportConvert(p reportProjection, target string, rates map[string]*big.Rat) (int64, bool) {
	source := strings.ToUpper(strings.TrimSpace(p.Source))
	if source == target || p.Cents == 0 {
		return p.Cents, true
	}
	a, b := rates[source], rates[target]
	if a == nil || b == nil || a.Sign() <= 0 || b.Sign() <= 0 {
		return 0, false
	}
	value := new(big.Rat).Mul(new(big.Rat).SetInt64(p.Cents), new(big.Rat).Quo(b, a))
	if value.Sign() < 0 || value.Cmp(new(big.Rat).SetInt64(9223372036854775807)) >= 0 {
		return 0, false
	}
	return roundRatToInt64(value), true
}
func reportBucketLayout(req ReportRequest) string {
	if req.Before.Sub(req.From) > 32*24*time.Hour {
		return "2006-01"
	}
	return "2006-01-02"
}

func (s *MemoryStore) scanReport(ctx context.Context, r ReportRequest, visit func(reportProjection) error) error {
	s.mu.RLock()
	defer s.mu.RUnlock()
	groups := map[reportProjection]reportProjection{}
	for _, e := range s.entries {
		if err := ctx.Err(); err != nil {
			return errors.Wrap(err, "report canceled")
		}
		if e.BookID != r.BookID || e.OccurredAt.Before(r.From) || !e.OccurredAt.Before(r.Before) || (r.SubjectID != "" && e.SubjectID != r.SubjectID) {
			continue
		}
		p := reportProjection{Flow: e.Type, Cents: e.AmountCents, Source: e.TransactionCurrency, Bucket: e.OccurredAt.UTC().Format(reportBucketLayout(r)), Informational: e.Informational, Unknown: e.TransferLegs != nil && e.TransferLegs.ValuationStatus == ValuationUnknown && (e.RawSource != "" || sourceOnlyTransfer(e.TransferLegs)), Count: 1}
		switch r.Dimension {
		case "category", "subcategory":
			p.Key = e.CategoryID
		case "account":
			p.Key = e.AccountID
		case "subject":
			p.Key = e.SubjectID
		case "merchant":
			p.Key = e.Merchant
		case "tag":
			v, err := json.Marshal(e.Tags)
			if err != nil {
				return errors.Wrap(err, "encode report tags")
			}
			p.Key = string(v)
		}
		key := p
		key.Cents, key.Count = 0, 0
		previous := groups[key]
		p.Cents += previous.Cents
		p.Count += previous.Count
		groups[key] = p
	}
	for _, p := range groups {
		if err := visit(p); err != nil {
			return errors.Wrap(err, "aggregate report projection")
		}
	}
	return nil
}
func (s *SQLRepository) scanReport(ctx context.Context, r ReportRequest, visit func(reportProjection) error) error {
	// The SQL engine groups native currency totals and dimension/time keys before
	// transferring the minimal projection. Transaction identifiers, notes and raw source are never selected.
	key := "''"
	switch r.Dimension {
	case "category", "subcategory":
		key = "COALESCE(e.category_id,'')"
	case "account":
		key = "COALESCE(e.account_id,'')"
	case "subject":
		key = "COALESCE(es.subject_id,'')"
	case "merchant":
		key = "e.merchant"
	case "tag":
		key = "e.tags"
	}
	bucket := "substr(CAST(e.occurred_at AS TEXT),1,10)"
	if reportBucketLayout(r) == "2006-01" {
		bucket = "substr(CAST(e.occurred_at AS TEXT),1,7)"
	}
	if s.dialect == storage.DialectPostgres {
		bucket = "to_char(e.occurred_at AT TIME ZONE 'UTC','YYYY-MM-DD')"
		if reportBucketLayout(r) == "2006-01" {
			bucket = "to_char(e.occurred_at AT TIME ZONE 'UTC','YYYY-MM')"
		}
	}
	query := "SELECT e.type,SUM(e.amount_cents),e.transaction_currency,'',''," + bucket + "," + key + ",e.informational,CASE WHEN l.valuation_status='unknown' AND COALESCE(e.raw_source,'')='' AND l.fee_treatment='none' THEN '' ELSE COALESCE(l.valuation_status,'') END,COUNT(*) FROM entries e LEFT JOIN entry_transfer_legs l ON l.entry_id=e.id LEFT JOIN entry_subjects es ON es.entry_id=e.id AND es.book_id=e.book_id WHERE e.book_id=? AND e.occurred_at>=? AND e.occurred_at<?"
	args := []any{r.BookID, r.From.UTC(), r.Before.UTC()}
	if r.SubjectID != "" {
		query += " AND es.subject_id=?"
		args = append(args, r.SubjectID)
	}
	query += " GROUP BY 1,3,6,7,8,9"
	rows, err := s.db.SQLDB().QueryContext(ctx, storage.Rebind(s.dialect, query), args...) //nolint:gosec // fixed select expressions and bound parameters
	if err != nil {
		return errors.Wrap(err, "query grouped report")
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var p reportProjection
		var key sql.NullString
		var status string
		if err := rows.Scan(&p.Flow, &p.Cents, &p.Source, &p.Reporting, &p.Rate, &p.Bucket, &key, (*sqlBool)(&p.Informational), &status, &p.Count); err != nil {
			return errors.Wrap(err, "scan report projection")
		}
		p.Key = key.String
		p.Unknown = status == ValuationUnknown
		if err := visit(p); err != nil {
			return errors.Wrap(err, "aggregate grouped projection")
		}
	}
	return errors.WithStack(rows.Err())
}
