package ledger

import (
	"context"
	"testing"
	"time"

	"github.com/Laisky/Accounting/backend/internal/storage"
	"github.com/stretchr/testify/require"
)

func TestSearchLargeSQLite(t *testing.T) {
	ctx := context.Background()
	db, err := storage.Open(ctx, "sqlite", "", t.TempDir())
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, db.Close()) })
	require.NoError(t, db.Migrate(ctx))
	seedLedgerUsers(t, db, "owner")
	store, err := NewSQLRepository(db)
	require.NoError(t, err)
	svc := NewServiceWithStore(store)
	actor := Actor{UserID: "owner"}
	book, err := svc.CreateBook(ctx, CreateBookRequest{Actor: actor, Name: "Synthetic search", ReportingCurrency: "USD"})
	require.NoError(t, err)
	group, err := svc.CreateAccountGroup(ctx, CreateAccountGroupRequest{Actor: actor, Name: "Synthetic"})
	require.NoError(t, err)
	account, err := svc.CreateAccount(ctx, CreateAccountRequest{Actor: actor, GroupID: group.ID, Name: "Wallet only", Type: AccountTypeCash, Currency: "USD", SharedBookIDs: []string{book.ID}})
	require.NoError(t, err)
	_, err = db.SQLDB().ExecContext(ctx, `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<12000)
	INSERT INTO entries (id,book_id,creator_user_id,type,account_id,amount_cents,transaction_currency,account_currency,book_reporting_currency,occurred_at,note)
	SELECT 'synthetic-' || i, ?, ?, 'expense', ?, 12345,'USD','USD','USD','2026-01-01T00:00:00Z',
	CASE WHEN i=1 THEN '稀有 needle' ELSE 'fixture' END FROM n`, book.ID, actor.UserID, account.ID)
	require.NoError(t, err)
	subjects, err := store.BookSubjects(ctx, book.ID)
	require.NoError(t, err)
	require.NotEmpty(t, subjects)
	_, err = db.SQLDB().ExecContext(ctx, "INSERT INTO entry_subjects(book_id,entry_id,subject_id) SELECT book_id,id,? FROM entries WHERE book_id=?", subjects[0].ID, book.ID)
	require.NoError(t, err)
	for _, query := range []string{"稀有", "fixture", "wallet"} {
		start := time.Now()
		list, err := svc.ListEntries(ctx, ListEntriesRequest{Actor: actor, BookID: book.ID, Query: query, AccountID: account.ID, PageSize: 50})
		require.NoError(t, err)
		want := 11999
		if query == "稀有" {
			want = 1
		}
		if query == "wallet" {
			want = 12000
		}
		require.Equal(t, want, list.Total)
		require.Len(t, list.Entries, min(want, 50))
		t.Logf("12,000 row SQL search %s: %s; %d total, %d returned", query, time.Since(start), list.Total, len(list.Entries))
	}
}
