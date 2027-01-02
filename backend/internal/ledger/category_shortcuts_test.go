package ledger

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/Laisky/Accounting/backend/internal/storage"
	"github.com/stretchr/testify/require"
)

func TestCategoryShortcutsMemoryAndSQLite(t *testing.T) {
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
			book, err := svc.CreateBook(ctx, CreateBookRequest{Actor: actor, Name: "Rank", ReportingCurrency: "USD"})
			require.NoError(t, err)
			other, err := svc.CreateBook(ctx, CreateBookRequest{Actor: actor, Name: "Other", ReportingCurrency: "USD"})
			require.NoError(t, err)
			group, err := svc.CreateAccountGroup(ctx, CreateAccountGroupRequest{Actor: actor, Name: "Cash"})
			require.NoError(t, err)
			account, err := svc.CreateAccount(ctx, CreateAccountRequest{Actor: actor, GroupID: group.ID, Name: "Cash", Type: AccountTypeCash, Currency: "USD", SharedBookIDs: []string{book.ID, other.ID}})
			require.NoError(t, err)
			subjects, err := store.BookSubjects(ctx, book.ID)
			require.NoError(t, err)
			makeCat := func(b, name string, d CategoryDirection, sort int, parent string) Category {
				c, e := svc.CreateCategory(ctx, CreateCategoryRequest{Actor: actor, BookID: b, Name: name, Direction: d, SortOrder: sort, ParentID: parent})
				require.NoError(t, e)
				return c
			}
			cats := make([]Category, 35)
			for i := range cats {
				cats[i] = makeCat(book.ID, fmt.Sprintf("Rank %02d", i), CategoryDirectionExpense, i, "")
			}
			income := makeCat(book.ID, "Income", CategoryDirectionIncome, 0, "")
			parent := makeCat(book.ID, "Parent", CategoryDirectionExpense, 0, "")
			_ = makeCat(book.ID, "Child", CategoryDirectionExpense, 0, parent.ID)
			outside := makeCat(other.ID, "Other", CategoryDirectionExpense, 0, "")
			now := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
			add := func(b, subject string, c Category, n int) {
				for i := range n {
					typ := EntryTypeExpense
					if c.Direction == CategoryDirectionIncome {
						typ = EntryTypeIncome
					}
					_, e := svc.CreateEntry(ctx, CreateEntryRequest{Actor: actor, BookID: b, SubjectID: subject, Type: typ, AccountID: account.ID, CategoryID: c.ID, AmountCents: 100, TransactionCurrency: "USD", OccurredAt: now.Add(time.Duration(i) * time.Hour)})
					require.NoError(t, e)
				}
			}
			add(book.ID, subjects[0].ID, cats[34], 25)
			add(book.ID, subjects[0].ID, cats[33], 4)
			add(book.ID, subjects[0].ID, cats[32], 4)
			add(book.ID, subjects[0].ID, income, 50)
			otherSubjects, e := store.BookSubjects(ctx, other.ID)
			require.NoError(t, e)
			add(other.ID, otherSubjects[0].ID, outside, 30)
			result, e := svc.ListCategoryShortcuts(ctx, actor, book.ID, CategoryDirectionExpense)
			require.NoError(t, e)
			require.Len(t, result, 30)
			require.Equal(t, []CategoryShortcut{{CategoryID: cats[34].ID, Count: 25}, {CategoryID: cats[32].ID, Count: 4}, {CategoryID: cats[33].ID, Count: 4}}, result[:3])
			require.Zero(t, result[3].Count)
			for _, item := range result {
				require.NotContains(t, []string{income.ID, parent.ID, outside.ID}, item.CategoryID)
			}
			in, e := svc.ListCategoryShortcuts(ctx, actor, book.ID, CategoryDirectionIncome)
			require.NoError(t, e)
			require.Equal(t, CategoryShortcut{CategoryID: income.ID, Count: 50}, in[0])
			_, e = svc.ListCategoryShortcuts(ctx, Actor{UserID: "outsider"}, book.ID, CategoryDirectionExpense)
			require.ErrorIs(t, e, ErrAccessDenied)
			_, e = svc.ListCategoryShortcuts(ctx, actor, book.ID, "bad")
			require.ErrorIs(t, e, ErrInvalidInput)
			outsideRank, e := svc.ListCategoryShortcuts(ctx, actor, other.ID, CategoryDirectionExpense)
			require.NoError(t, e)
			require.Equal(t, CategoryShortcut{CategoryID: outside.ID, Count: 30}, outsideRank[0])
		})
	}
}
