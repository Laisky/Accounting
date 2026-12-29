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
			now := time.Date(2026, 7, 7, 12, 0, 0, 123456789, time.UTC)
			create := func(at time.Time) Entry {
				e, err := svc.CreateEntry(ctx, CreateEntryRequest{Actor: actor, BookID: book.ID, SubjectID: subjects[0].ID, Type: EntryTypeExpense, AccountID: account.ID, AmountCents: 1, TransactionCurrency: "USD", OccurredAt: at})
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
			want := []string{}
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
