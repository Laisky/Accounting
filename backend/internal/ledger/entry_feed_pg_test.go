package ledger_test

import (
	"context"
	"os"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/Laisky/Accounting/backend/internal/ledger"
	"github.com/Laisky/Accounting/backend/internal/storage"
	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
)

func TestEntryFeedPostgres(t *testing.T) {
	url := strings.TrimSpace(os.Getenv("DATABASE_URL"))
	if url == "" {
		t.Skip("DATABASE_URL not set")
	}
	ctx := context.Background()
	db, err := storage.Open(ctx, "postgres", url, "")
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, db.Close()) })
	require.NoError(t, db.Migrate(ctx))
	repo, err := ledger.NewSQLRepository(db)
	require.NoError(t, err)
	svc := ledger.NewServiceWithStore(repo)
	user := "feed-" + uuid.NewString()
	_, err = db.SQLDB().ExecContext(ctx, storage.Rebind(db.Dialect(), `INSERT INTO users(id,email,status,password_hash) VALUES(?,?,?,?)`), user, user+"@example.test", "active", "hash")
	require.NoError(t, err)
	actor := ledger.Actor{UserID: user}
	book, err := svc.CreateBook(ctx, ledger.CreateBookRequest{Actor: actor, Name: "Feed", ReportingCurrency: "USD"})
	require.NoError(t, err)
	group, err := svc.CreateAccountGroup(ctx, ledger.CreateAccountGroupRequest{Actor: actor, Name: "Feed"})
	require.NoError(t, err)
	account, err := svc.CreateAccount(ctx, ledger.CreateAccountRequest{Actor: actor, GroupID: group.ID, Name: "Cash", Type: ledger.AccountTypeCash, Currency: "USD", SharedBookIDs: []string{book.ID}})
	require.NoError(t, err)
	t.Cleanup(func() {
		for _, q := range []struct{ sql, v string }{{"DELETE FROM books WHERE id=?", book.ID}, {"DELETE FROM accounts WHERE id=?", account.ID}, {"DELETE FROM account_groups WHERE id=?", group.ID}, {"DELETE FROM users WHERE id=?", user}} {
			_, e := db.SQLDB().ExecContext(context.Background(), storage.Rebind(db.Dialect(), q.sql), q.v)
			require.NoError(t, e)
		}
	})
	subjects, err := repo.BookSubjects(ctx, book.ID)
	require.NoError(t, err)
	require.NotEmpty(t, subjects)
	now := time.Date(2026, 7, 7, 12, 0, 0, 123456000, time.UTC)
	expected := make([]ledger.Entry, 0, 65)
	for i := range 65 {
		e, err := svc.CreateEntry(ctx, ledger.CreateEntryRequest{Actor: actor, BookID: book.ID, SubjectID: subjects[0].ID, Type: ledger.EntryTypeExpense, AccountID: account.ID, AmountCents: 1, TransactionCurrency: "USD", OccurredAt: now.Add(time.Duration(i/4) * time.Second)})
		require.NoError(t, err)
		expected = append(expected, e)
	}
	slices.SortFunc(expected, func(a, b ledger.Entry) int {
		if cmp := b.OccurredAt.Compare(a.OccurredAt); cmp != 0 {
			return cmp
		}
		return strings.Compare(b.ID, a.ID)
	})
	want := make([]string, 0, len(expected))
	for _, e := range expected {
		want = append(want, e.ID)
	}
	got := []string{}
	cursor := ""
	for i := range 4 {
		result, e := svc.ListEntryFeed(ctx, actor, book.ID, cursor, 20)
		require.NoError(t, e)
		for _, entry := range result.Entries {
			got = append(got, entry.ID)
		}
		cursor = result.NextCursor
		if cursor == "" {
			require.Equal(t, 3, i)
			break
		}
	}
	require.Equal(t, want, got)
	require.Empty(t, cursor)
	period := ledger.ListEntriesRequest{Actor: actor, BookID: book.ID, PageSize: 5, OccurredFrom: now.Add(2 * time.Second), OccurredBefore: now.Add(5 * time.Second)}
	wantPeriod := []string{}
	for i := len(expected) - 1; i >= 0; i-- {
		entry := expected[i]
		if !entry.OccurredAt.Before(period.OccurredFrom) && entry.OccurredAt.Before(period.OccurredBefore) {
			wantPeriod = append(wantPeriod, entry.ID)
		}
	}
	gotPeriod := []string{}
	for i := 1; i <= 4; i++ {
		period.Page = i
		result, err := svc.ListEntries(ctx, period)
		require.NoError(t, err)
		require.Equal(t, len(wantPeriod), result.Total)
		for _, entry := range result.Entries {
			gotPeriod = append(gotPeriod, entry.ID)
		}
	}
	require.Equal(t, wantPeriod, gotPeriod)
}
