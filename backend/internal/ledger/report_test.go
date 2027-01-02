package ledger

import (
	"context"
	"fmt"
	"math/big"
	"os"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/Laisky/Accounting/backend/internal/storage"
	utils "github.com/Laisky/go-utils/v6"
	"github.com/stretchr/testify/require"
)

func TestReportAggregateSQLiteAndMemory(t *testing.T) {
	for _, dialect := range []string{"memory", "sqlite", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			ctx := context.Background()
			var store Store
			if dialect == "memory" {
				store = NewMemoryStore(SeedData{})
			} else {
				url := ""
				if dialect == "postgres" {
					url = os.Getenv("ACCOUNTING_REPORT_TEST_PG_URL")
					if url == "" {
						t.Skip("isolated PostgreSQL URL not configured")
					}
				}
				db, err := storage.Open(ctx, dialect, url, t.TempDir())
				require.NoError(t, err)
				defer func() { require.NoError(t, db.Close()) }()
				require.NoError(t, db.Migrate(ctx))
				seedLedgerUsers(t, db, "owner")
				store, err = NewSQLRepository(db)
				require.NoError(t, err)
			}
			svc := NewServiceWithStore(store)
			actor := Actor{UserID: "owner"}
			b, err := svc.CreateBook(ctx, CreateBookRequest{Actor: actor, Name: "Report", ReportingCurrency: "USD"})
			require.NoError(t, err)
			g, err := svc.CreateAccountGroup(ctx, CreateAccountGroupRequest{Actor: actor, Name: "Cash"})
			require.NoError(t, err)
			a, err := svc.CreateAccount(ctx, CreateAccountRequest{Actor: actor, GroupID: g.ID, Name: "Cash", Type: AccountTypeCash, Currency: "USD"})
			require.NoError(t, err)
			subjects, err := store.BookSubjects(ctx, b.ID)
			require.NoError(t, err)
			require.NotEmpty(t, subjects)
			at := time.Date(2026, 7, 1, 12, 0, 0, 0, time.UTC)
			for i := range 105 {
				_, err := svc.CreateEntry(ctx, CreateEntryRequest{Actor: actor, BookID: b.ID, SubjectID: subjects[0].ID, Type: EntryTypeExpense, AccountID: a.ID, AmountCents: 100, TransactionCurrency: "USD", OccurredAt: at, Merchant: fmt.Sprintf("Shop %03d", i), Tags: []string{"one", "two"}})
				require.NoError(t, err)
			}
			_, err = svc.CreateEntry(ctx, CreateEntryRequest{Actor: actor, BookID: b.ID, SubjectID: subjects[0].ID, Type: EntryTypeIncome, AccountID: a.ID, AmountCents: 500, TransactionCurrency: "USD", OccurredAt: at, Merchant: "Salary"})
			require.NoError(t, err)
			req := ReportRequest{Actor: actor, BookID: b.ID, From: at.Add(-time.Hour), Before: at.Add(time.Hour), Dimension: "merchant", Currency: "USD", Page: 1}
			res, err := svc.Report(ctx, req)
			require.NoError(t, err)
			require.Equal(t, 106, res.HistoryCount)
			require.Len(t, res.Buckets, 1)
			require.Equal(t, "2026-07-01", res.Buckets[0].ID)
			require.Equal(t, int64(10500), res.Buckets[0].ExpenseCents)
			require.Equal(t, int64(500), res.Buckets[0].IncomeCents)
			require.Len(t, res.Sections[0].Items, 100)
			require.Equal(t, 106, res.Sections[0].GroupCount)
			require.Equal(t, int64(11000), res.Sections[0].TotalCents)
			require.Equal(t, int64(-10000), res.Sections[3].TotalCents)
			req.Page = 2
			res, err = svc.Report(ctx, req)
			require.NoError(t, err)
			require.Len(t, res.Sections[0].Items, 6)
			require.Len(t, res.Sections[0].Top, 8)
			req.Page = 1
			req.Dimension = "tag"
			res, err = svc.Report(ctx, req)
			require.NoError(t, err)
			require.Equal(t, int64(21500), res.Sections[0].TotalCents)
			_, err = svc.CreateEntry(ctx, CreateEntryRequest{Actor: actor, BookID: b.ID, SubjectID: subjects[0].ID, Type: EntryTypeExpense, AccountID: a.ID, AmountCents: 100, TransactionCurrency: "USD", OccurredAt: at})
			require.NoError(t, err)
			res, err = svc.Report(ctx, req)
			require.NoError(t, err)
			require.Equal(t, int64(21600), res.Sections[0].TotalCents)
			// Group two identical original amounts before conversion (1 USD cent each).
			// Spot rate 1.444997 yields 3 CAD cents, not 2 from per-entry rounding.
			require.NoError(t, store.ReplaceExchangeRates(ctx, []ExchangeRate{
				{Currency: "USD", UnitsPerUSD: "1", Source: "fixture", UpdatedAt: time.Now().UTC()},
				{Currency: "CAD", UnitsPerUSD: "1.444997", Source: "fixture", UpdatedAt: time.Now().UTC()},
			}))
			for range 2 {
				_, err := svc.CreateEntry(ctx, CreateEntryRequest{Actor: actor, BookID: b.ID, SubjectID: subjects[0].ID, Type: EntryTypeIncome, AccountID: a.ID, AmountCents: 1, TransactionCurrency: "USD", OccurredAt: at, Merchant: "Native cents"})
				require.NoError(t, err)
			}
			req.Currency, req.Dimension = "CAD", "merchant"
			res, err = svc.Report(ctx, req)
			require.NoError(t, err)
			var tiny int64
			for _, item := range res.Sections[1].Items {
				if item.ID == "Native cents" {
					tiny = item.AmountCents
				}
			}
			require.Equal(t, int64(3), tiny)
			req.Currency = "JPY"
			res, err = svc.Report(ctx, req)
			require.NoError(t, err)
			require.Greater(t, res.Sections[0].ConversionIssueCount, 0)
			req.Actor.UserID = "stranger"
			_, err = svc.Report(ctx, req)
			require.ErrorIs(t, err, ErrAccessDenied)
		})
	}
}

type countingReportStore struct {
	*MemoryStore
	scans atomic.Int64
}

func (s *countingReportStore) scanReport(ctx context.Context, r ReportRequest, visit func(reportProjection) error) error {
	s.scans.Add(1)
	return s.MemoryStore.scanReport(ctx, r, visit)
}

func TestReportTwelveThousandAndCache(t *testing.T) {
	data := DemoSeedData()
	base := data.Entries[0]
	base.OccurredAt = time.Date(2026, 7, 2, 0, 0, 0, 0, time.UTC)
	base.Type = EntryTypeExpense
	base.AmountCents = 199
	base.TransactionCurrency = "USD"
	base.Informational = false
	data.Entries = nil
	for i := range 12000 {
		row := base
		row.ID = fmt.Sprintf("synthetic-%d", i)
		row.Merchant = fmt.Sprintf("Shop %d", i%120)
		data.Entries = append(data.Entries, row)
	}
	store := &countingReportStore{MemoryStore: NewMemoryStore(data)}
	svc := NewServiceWithStore(store)
	require.Equal(t, 5*time.Minute, svc.reportTTL)
	svc.reportCache = utils.NewLruCache[reportCacheKey, reportCacheValue](8, 0)
	svc.reportTTL = 40 * time.Millisecond
	req := ReportRequest{Actor: Actor{UserID: defaultUserID}, BookID: defaultBookID, From: base.OccurredAt.Add(-time.Hour), Before: base.OccurredAt.Add(time.Hour), Dimension: "merchant", Currency: "USD", Page: 1}
	first, err := svc.Report(context.Background(), req)
	require.NoError(t, err)
	require.Equal(t, 12000, first.HistoryCount)
	require.Equal(t, int64(12000*199), first.Sections[0].TotalCents)
	require.Len(t, first.Sections[0].Items, 100)
	_, err = svc.Report(context.Background(), req)
	require.NoError(t, err)
	require.Equal(t, int64(1), store.scans.Load())
	stranger := req
	stranger.Actor.UserID = "stranger"
	_, err = svc.Report(context.Background(), stranger)
	require.ErrorIs(t, err, ErrAccessDenied)
	require.Equal(t, int64(1), store.scans.Load())
	time.Sleep(550 * time.Millisecond)
	_, err = svc.Report(context.Background(), req)
	require.NoError(t, err)
	require.Equal(t, int64(2), store.scans.Load())
	svc.reportRevision.Add(1)
	_, err = svc.Report(context.Background(), req)
	require.NoError(t, err)
	require.Equal(t, int64(3), store.scans.Load())
	svc.reportRevision.Add(1)
	var wg sync.WaitGroup
	errs := make(chan error, 12)
	start := make(chan struct{})
	for range 12 {
		wg.Go(func() { <-start; _, err := svc.Report(context.Background(), req); errs <- err })
	}
	close(start)
	wg.Wait()
	close(errs)
	for err := range errs {
		require.NoError(t, err)
	}
	require.Equal(t, int64(4), store.scans.Load())
}

func TestReportFXUsesOriginalCurrencyAndExactSpotRates(t *testing.T) {
	rates := map[string]*big.Rat{"USD": big.NewRat(1, 1), "CAD": big.NewRat(5, 4), "CNY": big.NewRat(71, 10)}
	cases := []struct {
		p      reportProjection
		target string
		want   int64
		ok     bool
	}{
		{reportProjection{Cents: 101, Source: "CAD", Rate: "CAD/USD=0.5"}, "USD", 81, true},
		{reportProjection{Cents: 101, Source: "CAD", Rate: "USD/CAD=2"}, "USD", 81, true},
		{reportProjection{Cents: 101, Source: "CAD", Rate: "EUR/CNY=6"}, "USD", 81, true},
		{reportProjection{Cents: 100, Source: "CAD"}, "USD", 80, true},
		{reportProjection{Cents: 101, Source: "JPY"}, "USD", 0, false},
		{reportProjection{Cents: 1, Source: "CAD", Rate: "CAD/USD=0.49999999999999994"}, "USD", 1, true},
	}
	for _, tc := range cases {
		got, ok := reportConvert(tc.p, tc.target, rates)
		require.Equal(t, tc.ok, ok)
		require.Equal(t, tc.want, got)
	}
}
