package ledger

import (
	"context"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/Laisky/Accounting/backend/internal/storage"
	"github.com/stretchr/testify/require"
)

func TestEntryFeedMemoryAndSQLite(t *testing.T) {
	for _, dialect := range []string{"memory", "sqlite"} {
		t.Run(dialect, func(t *testing.T) {
			ctx := context.Background()
			var store Store
			if dialect == "memory" {
				store = NewMemoryStore(SeedData{})
			} else {
				db, err := storage.Open(ctx, "sqlite", "", t.TempDir())
				require.NoError(t, err)
				t.Cleanup(func() { require.NoError(t, db.Close()) })
				require.NoError(t, db.Migrate(ctx))
				seedLedgerUsers(t, db, "owner")
				store, err = NewSQLRepository(db)
				require.NoError(t, err)
			}
			svc := NewServiceWithStore(store)
			actor := Actor{UserID: "owner"}
			book, err := svc.CreateBook(ctx, CreateBookRequest{Actor: actor, Name: "Feed", ReportingCurrency: "USD"})
			require.NoError(t, err)
			group, err := svc.CreateAccountGroup(ctx, CreateAccountGroupRequest{Actor: actor, Name: "Cash"})
			require.NoError(t, err)
			account, err := svc.CreateAccount(ctx, CreateAccountRequest{Actor: actor, GroupID: group.ID, Name: "Cash", Type: AccountTypeCash, Currency: "USD", SharedBookIDs: []string{book.ID}})
			require.NoError(t, err)
			subjects, err := store.BookSubjects(ctx, book.ID)
			require.NoError(t, err)
			require.NotEmpty(t, subjects)
			categories, err := store.Categories(ctx, book.ID)
			require.NoError(t, err)
			var leaf Category
			for _, category := range categories {
				if category.ParentID != "" && category.Direction == "expense" {
					leaf = category
					break
				}
			}
			require.NotEmpty(t, leaf.ID)
			now := time.Date(2026, 7, 7, 12, 0, 0, 123456789, time.UTC)
			create := func(at time.Time) Entry {
				e, err := svc.CreateEntry(ctx, CreateEntryRequest{Actor: actor, BookID: book.ID, SubjectID: subjects[0].ID, Type: EntryTypeExpense, AccountID: account.ID, AmountCents: 1, TransactionCurrency: "USD", OccurredAt: at, Note: "稀有% literal fixture", Merchant: "Cafe", Tags: []string{"trip"}, CategoryID: leaf.ID})
				require.NoError(t, err)
				return e
			}
			expected := make([]Entry, 0, 65)
			for i := range 65 {
				expected = append(expected, create(now.Add(time.Duration(i/4)*time.Second)))
			}
			slices.SortFunc(expected, func(a, b Entry) int {
				if cmp := b.OccurredAt.Compare(a.OccurredAt); cmp != 0 {
					return cmp
				}
				return strings.Compare(b.ID, a.ID)
			})
			// Search matches literal punctuation, native text, account name and pages newest-first.
			for _, query := range []string{"稀有%", "literal", "CASH", "0.01"} {
				result, err := svc.ListEntries(ctx, ListEntriesRequest{Actor: actor, BookID: book.ID, Query: query, AccountID: account.ID, PageSize: 5})
				require.NoError(t, err)
				require.Equal(t, 65, result.Total)
				require.Len(t, result.Entries, 5)
				require.Equal(t, expected[0].ID, result.Entries[0].ID)
			}
			for _, query := range []string{"%", "_", "no match"} {
				result, err := svc.ListEntries(ctx, ListEntriesRequest{Actor: actor, BookID: book.ID, Query: query, AccountID: "different-account", PageSize: 5})
				require.NoError(t, err)
				require.Empty(t, result.Entries)
				require.Zero(t, result.Total)
			}
			result, err := svc.ListEntries(ctx, ListEntriesRequest{Actor: actor, BookID: book.ID, Query: "_"})
			require.NoError(t, err)
			require.Zero(t, result.Total)
			_, err = svc.ListEntries(ctx, ListEntriesRequest{Actor: Actor{UserID: "outsider"}, BookID: book.ID, Query: "literal"})
			require.ErrorIs(t, err, ErrAccessDenied)
			// Stable related-entity filters have exact semantics, including tag and merchant,
			// and cannot be broadened by lookalike text or an unknown ID.
			for _, request := range []ListEntriesRequest{
				{CategoryID: leaf.ID}, {CategoryID: leaf.ParentID}, {SubjectID: subjects[0].ID}, {Merchant: "Cafe"}, {Tag: "trip"},
			} {
				request.Actor, request.BookID, request.PageSize = actor, book.ID, 5
				result, err := svc.ListEntries(ctx, request)
				require.NoError(t, err)
				require.Equal(t, 65, result.Total)
				require.Len(t, result.Entries, 5)
			}
			for _, request := range []ListEntriesRequest{{CategoryID: "wrong"}, {SubjectID: "wrong"}, {Merchant: "Caf"}, {Tag: "tri"}} {
				request.Actor, request.BookID = actor, book.ID
				result, err := svc.ListEntries(ctx, request)
				require.NoError(t, err)
				require.Zero(t, result.Total)
			}
			// A report period is half-open, complete and keeps equal timestamps stable.
			from := now.Add(2 * time.Second)
			before := now.Add(5 * time.Second)
			wantPeriod := []string{}
			for i := len(expected) - 1; i >= 0; i-- {
				entry := expected[i]
				if !entry.OccurredAt.Before(from) && entry.OccurredAt.Before(before) {
					wantPeriod = append(wantPeriod, entry.ID)
				}
			}
			period := ListEntriesRequest{Actor: actor, BookID: book.ID, PageSize: 5, OccurredFrom: from, OccurredBefore: before}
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
			period.Page = int(^uint(0) >> 1)
			empty, err := svc.ListEntries(ctx, period)
			require.NoError(t, err)
			require.Empty(t, empty.Entries)
			period.Page = 1
			period.OccurredFrom = before
			_, err = svc.ListEntries(ctx, period)
			require.ErrorIs(t, err, ErrInvalidInput)
			// Insert newer records during traversal: they must not shift the cursor or duplicate old rows.
			cursor := ""
			var got []string
			for i := 0; i < 4; i++ {
				page, err := svc.ListEntryFeed(ctx, actor, book.ID, cursor, 20)
				require.NoError(t, err)
				for _, e := range page.Entries {
					got = append(got, e.ID)
				}
				if i == 0 {
					require.Len(t, page.Entries, 20)
					require.NotEmpty(t, page.NextCursor)
					_ = create(now.Add(time.Hour))
					require.NoError(t, store.DeleteEntry(ctx, book.ID, page.Entries[len(page.Entries)-1].ID))
				}
				cursor = page.NextCursor
				if cursor == "" {
					require.Equal(t, 3, i)
					break
				}
			}
			want := make([]string, 0, len(expected))
			for _, e := range expected {
				want = append(want, e.ID)
			}
			require.Equal(t, want, got)
			require.Empty(t, cursor)
			_, err = svc.ListEntryFeed(ctx, Actor{UserID: "outsider"}, book.ID, "invalid", 20)
			require.ErrorIs(t, err, ErrAccessDenied)
			_, err = svc.ListEntryFeed(ctx, actor, book.ID, "bad!", 20)
			require.ErrorIs(t, err, ErrInvalidInput)
			_, err = svc.ListEntryFeed(ctx, actor, book.ID, "", 101)
			require.ErrorIs(t, err, ErrInvalidInput)
		})
	}
}
