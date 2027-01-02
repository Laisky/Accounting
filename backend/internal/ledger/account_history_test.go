package ledger

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/Laisky/Accounting/backend/internal/storage"
	"github.com/stretchr/testify/require"
)

func TestAccountHistoryLargeSQLite(t *testing.T) { testAccountHistoryLarge(t, "sqlite", "") }
func TestAccountHistoryLargePostgres(t *testing.T) {
	url := os.Getenv("ACCOUNT_HISTORY_TEST_POSTGRES")
	if url == "" {
		t.Skip("ACCOUNT_HISTORY_TEST_POSTGRES not set (dedicated disposable database only)")
	}
	testAccountHistoryLarge(t, "postgres", url)
}
func testAccountHistoryLarge(t *testing.T, dialect, url string) {
	ctx := context.Background()
	db, err := storage.Open(ctx, dialect, url, t.TempDir())
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, db.Close()) })
	require.NoError(t, db.Migrate(ctx))
	seedLedgerUsers(t, db, "owner", "outsider")
	store, err := NewSQLRepository(db)
	require.NoError(t, err)
	svc := NewServiceWithStore(store)
	actor := Actor{UserID: "owner"}
	book, err := svc.CreateBook(ctx, CreateBookRequest{Actor: actor, Name: "Synthetic account history", ReportingCurrency: "USD"})
	require.NoError(t, err)
	group, err := svc.CreateAccountGroup(ctx, CreateAccountGroupRequest{Actor: actor, Name: "Synthetic"})
	require.NoError(t, err)
	account, err := svc.CreateAccount(ctx, CreateAccountRequest{Actor: actor, GroupID: group.ID, Name: "Wallet", Type: AccountTypeCash, Currency: "USD", SharedBookIDs: []string{book.ID}})
	require.NoError(t, err)
	dateLiteral := "'2026-01-01T00:00:00Z'"
	if dialect == "postgres" {
		dateLiteral = "CAST('2026-01-01T00:00:00Z' AS TIMESTAMPTZ)"
	}
	_, err = db.SQLDB().ExecContext(ctx, storage.Rebind(dialect, `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<12000)
 INSERT INTO entries(id,book_id,creator_user_id,type,account_id,amount_cents,transaction_currency,account_currency,book_reporting_currency,occurred_at,note)
 SELECT 'synthetic-'||i, ?, ?, CASE WHEN i%2=0 THEN 'income' ELSE 'expense' END, ?, 100,'USD','USD','USD',`+dateLiteral+`,'fixture' FROM n`), book.ID, actor.UserID, account.ID)
	require.NoError(t, err)
	subjects, err := store.BookSubjects(ctx, book.ID)
	require.NoError(t, err)
	_, err = db.SQLDB().ExecContext(ctx, storage.Rebind(dialect, "INSERT INTO entry_subjects(book_id,entry_id,subject_id) SELECT book_id,id,? FROM entries WHERE book_id=?"), subjects[0].ID, book.ID)
	require.NoError(t, err)
	request := AccountHistoryRequest{Actor: actor, BookID: book.ID, AccountID: account.ID, Currency: "USD", MonthPage: 1, RowPage: 1}
	start := time.Now()
	history, err := svc.AccountHistory(ctx, request)
	require.NoError(t, err)
	require.EqualValues(t, 600000, history.IncomeCents)
	require.EqualValues(t, 600000, history.ExpenseCents)
	require.Zero(t, history.UnknownCount)
	require.Equal(t, 1, history.MonthCount)
	require.Equal(t, 12000, history.RowCount)
	require.Len(t, history.Rows, 50)
	require.LessOrEqual(t, len(history.Chart), 240)
	require.Zero(t, history.Chart[len(history.Chart)-1].BalanceCents)
	require.Equal(t, "2026-01", history.Month)
	require.Zero(t, history.Months[0].EndingBalanceCents)
	t.Logf("12k account history %s: chart %d, month %d, rows %d of %d", time.Since(start), len(history.Chart), len(history.Months), len(history.Rows), history.RowCount)
	request.Month = history.Month
	request.RowPage = 2
	page, err := svc.AccountHistory(ctx, request)
	require.NoError(t, err)
	require.Len(t, page.Rows, 50)
	first := map[string]bool{}
	for _, row := range history.Rows {
		first[row.Entry.ID] = true
	}
	for _, row := range page.Rows {
		require.False(t, first[row.Entry.ID])
	}
	summary, err := svc.BookSummary(ctx, SummaryRequest{Actor: actor, BookID: book.ID, StartDate: time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC), EndDate: time.Date(2026, 1, 31, 0, 0, 0, 0, time.UTC)})
	require.NoError(t, err)
	require.Equal(t, 12000, summary.EntryCount)
	require.EqualValues(t, 600000, summary.IncomeCents)
	require.EqualValues(t, 600000, summary.ExpenseCents)
	request.Actor = Actor{UserID: "outsider"}
	_, err = svc.AccountHistory(ctx, request)
	require.ErrorIs(t, err, ErrAccessDenied)
}
