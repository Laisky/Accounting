package ledger

import (
	"context"
	"fmt"
	"os"
	"testing"
	"time"

	"github.com/Laisky/Accounting/backend/internal/storage"
	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
)

func TestAccountCurrencyAndCategoryUsage(t *testing.T) {
	for _, dialect := range []string{"memory", "sqlite", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			ctx := context.Background()
			user, other := "currency-"+uuid.NewString(), "other-"+uuid.NewString()
			var store Store
			if dialect == "memory" {
				store = NewMemoryStore(SeedData{})
			} else {
				url := ""
				if dialect == "postgres" {
					url = os.Getenv("DATABASE_URL")
					if url == "" {
						t.Skip("DATABASE_URL not set")
					}
				}
				db, err := storage.Open(ctx, dialect, url, t.TempDir())
				require.NoError(t, err)
				t.Cleanup(func() { require.NoError(t, db.Close()) })
				require.NoError(t, db.Migrate(ctx))
				seedLedgerUsers(t, db, user, other)
				store, err = NewSQLRepository(db)
				require.NoError(t, err)
				t.Cleanup(func() {
					for _, q := range []string{"DELETE FROM books WHERE owner_user_id IN (?,?)", "DELETE FROM accounts WHERE user_id IN (?,?)", "DELETE FROM account_groups WHERE user_id IN (?,?)", "DELETE FROM users WHERE id IN (?,?)"} {
						_, err := db.SQLDB().ExecContext(ctx, storage.Rebind(db.Dialect(), q), user, other)
						require.NoError(t, err)
					}
				})
			}
			svc := NewServiceWithStore(store)
			actor := Actor{UserID: user}
			outsider := Actor{UserID: other}
			book, err := svc.CreateBook(ctx, CreateBookRequest{Actor: actor, Name: "Currency", ReportingCurrency: "USD"})
			require.NoError(t, err)
			second, err := svc.CreateBook(ctx, CreateBookRequest{Actor: actor, Name: "Other", ReportingCurrency: "USD"})
			require.NoError(t, err)
			group, err := svc.CreateAccountGroup(ctx, CreateAccountGroupRequest{Actor: actor, Name: "Cash"})
			require.NoError(t, err)
			a, err := svc.CreateAccount(ctx, CreateAccountRequest{Actor: actor, GroupID: group.ID, Name: "Cash", Type: AccountTypeCash, Currency: "USD", Currencies: []string{"CAD"}, OpeningBalance: 10000})
			require.NoError(t, err)
			require.Equal(t, []string{"CAD", "USD"}, a.Currencies)
			b, err := svc.CreateAccount(ctx, CreateAccountRequest{Actor: actor, GroupID: group.ID, Name: "Wallet", Type: AccountTypeCash, Currency: "CAD"})
			require.NoError(t, err)
			require.Equal(t, []string{"CAD"}, b.Currencies)
			_, err = svc.EnableAccountCurrencies(ctx, outsider, a.ID, []string{"USD", "CAD", "CNY"})
			require.ErrorIs(t, err, ErrAccessDenied)
			_, err = svc.EnableAccountCurrencies(ctx, actor, a.ID, []string{"USD"})
			require.ErrorIs(t, err, ErrInvalidInput)
			a, err = svc.EnableAccountCurrencies(ctx, actor, a.ID, []string{"USD", "CAD", "CNY"})
			require.NoError(t, err)
			require.Equal(t, []string{"CAD", "CNY", "USD"}, a.Currencies)
			now := time.Now().UTC()
			require.NoError(t, store.ReplaceExchangeRates(ctx, defaultExchangeRates(now)))
			subject, err := store.BookSubjects(ctx, book.ID)
			require.NoError(t, err)
			require.NotEmpty(t, subject)
			category, err := svc.CreateCategory(ctx, CreateCategoryRequest{Actor: actor, BookID: book.ID, Name: "Test category", Direction: CategoryDirectionExpense})
			require.NoError(t, err)
			request := CreateEntryRequest{Actor: actor, BookID: book.ID, SubjectID: subject[0].ID, Type: EntryTypeExpense, CategoryID: category.ID, AccountID: a.ID, AmountCents: 100, TransactionCurrency: "CAD", AccountCurrency: "CAD", OccurredAt: now}
			entry, err := svc.CreateEntry(ctx, request)
			require.NoError(t, err)
			require.Equal(t, "CAD", entry.AccountCurrency)
			requested := "JPY"
			_, err = svc.UpdateEntry(ctx, UpdateEntryRequest{Actor: actor, BookID: book.ID, EntryID: entry.ID, AccountCurrency: &requested})
			require.ErrorIs(t, err, ErrInvalidInput)
			invalid := request
			invalid.AccountCurrency = "JPY"
			_, err = svc.CreateEntry(ctx, invalid)
			require.ErrorIs(t, err, ErrInvalidInput)
			transfer := request
			transfer.Type = EntryTypeTransfer
			transfer.CategoryID = ""
			transfer.DestinationAccountID = b.ID
			transfer.TransferLegs = &TransferLegs{SourceAmountCents: 100, SourceCurrency: "CAD", DestinationAmountCents: 100, DestinationCurrency: "CAD", ReportingAmountCents: ReportingAmount(80), ReportingCurrency: "USD", FeeTreatment: FeeNone, ValuationStatus: ValuationKnown}
			_, err = svc.CreateEntry(ctx, transfer)
			require.NoError(t, err)
			transfer.DestinationAccountID = a.ID
			_, err = svc.CreateEntry(ctx, transfer)
			require.ErrorIs(t, err, ErrInvalidInput)
			transfer.TransferLegs = &TransferLegs{SourceAmountCents: 100, SourceCurrency: "CAD", DestinationAmountCents: 80, DestinationCurrency: "USD", ReportingAmountCents: ReportingAmount(80), ReportingCurrency: "USD", FeeTreatment: FeeNone, ValuationStatus: ValuationKnown}
			_, err = svc.CreateEntry(ctx, transfer)
			require.NoError(t, err)
			transfer.DestinationAccountID = b.ID
			_, err = svc.CreateEntry(ctx, transfer)
			require.ErrorIs(t, err, ErrInvalidInput)
			transfer.DestinationAccountID = a.ID
			transfer.TransferLegs.DestinationAmountCents = 90
			_, err = svc.CreateEntry(ctx, transfer)
			require.ErrorIs(t, err, ErrInvalidInput)
			balances, err := svc.AccountBalances(ctx, actor)
			require.NoError(t, err)
			require.ElementsMatch(t, []AccountBalance{
				{AccountID: a.ID, Currency: "USD", KnownBalanceCents: 10080},
				{AccountID: a.ID, Currency: "CAD", KnownBalanceCents: -300},
				{AccountID: a.ID, Currency: "CNY"},
				{AccountID: b.ID, Currency: "CAD", KnownBalanceCents: 100},
			}, balances)
			// Account settings edits must preserve all native balances, ownership and sharing.
			renamed := "  Renamed wallet  "
			kind := AccountTypeSavings
			newGroup, err := svc.CreateAccountGroup(ctx, CreateAccountGroupRequest{Actor: actor, Name: "Savings"})
			require.NoError(t, err)
			otherGroup, err := svc.CreateAccountGroup(ctx, CreateAccountGroupRequest{Actor: outsider, Name: "Other owner"})
			require.NoError(t, err)
			requestSettings := AccountSettingsRequest{Actor: outsider, AccountID: a.ID, Name: &renamed}
			_, err = svc.UpdateAccountSettings(ctx, requestSettings)
			require.ErrorIs(t, err, ErrAccessDenied)
			requestSettings.Actor = actor
			requestSettings.GroupID = &otherGroup.ID
			_, err = svc.UpdateAccountSettings(ctx, requestSettings)
			require.ErrorIs(t, err, ErrAccessDenied)
			requestSettings.GroupID = &newGroup.ID
			requestSettings.Type = &kind
			requestSettings.Currencies = []string{"USD", "CAD"}
			_, err = svc.UpdateAccountSettings(ctx, requestSettings)
			require.ErrorIs(t, err, ErrInvalidInput)
			unchanged, err := svc.accountByID(ctx, a.ID)
			require.NoError(t, err)
			require.Equal(t, a.Name, unchanged.Name)
			require.Equal(t, a.GroupID, unchanged.GroupID)
			requestSettings.Currencies = []string{"USD", "CAD", "CNY", "EUR"}
			patched, err := svc.UpdateAccountSettings(ctx, requestSettings)
			require.NoError(t, err)
			require.Equal(t, "Renamed wallet", patched.Name)
			require.Equal(t, kind, patched.Type)
			require.Equal(t, newGroup.ID, patched.GroupID)
			require.Equal(t, a.Currency, patched.Currency)
			require.Equal(t, a.OpeningBalance, patched.OpeningBalance)
			require.Equal(t, []string{book.ID}, unchanged.SharedBookIDs)
			require.Equal(t, unchanged.SharedBookIDs, patched.SharedBookIDs)
			require.Equal(t, []string{"CAD", "CNY", "EUR", "USD"}, patched.Currencies)
			afterEdit, err := svc.AccountBalances(ctx, actor)
			require.NoError(t, err)
			require.ElementsMatch(t, append(balances, AccountBalance{AccountID: a.ID, Currency: "EUR"}), afterEdit)
			// An exact category count is bounded and isolated to one book.
			for i := 0; i < 12; i++ {
				account, err := svc.CreateAccount(ctx, CreateAccountRequest{Actor: actor, GroupID: group.ID, Name: fmt.Sprint(i), Type: AccountTypeCash, Currency: "CAD"})
				require.NoError(t, err)
				for j := 0; j < i+1; j++ {
					r := request
					r.AccountID = account.ID
					_, err := svc.CreateEntry(ctx, r)
					require.NoError(t, err)
				}
			}
			result, err := svc.CategoryAccountUsage(ctx, actor, book.ID, category.ID)
			require.NoError(t, err)
			require.Len(t, result, 10)
			for i, r := range result {
				require.Equal(t, 12-i, r.Count)
			}
			_, err = svc.CategoryAccountUsage(ctx, outsider, book.ID, category.ID)
			require.ErrorIs(t, err, ErrAccessDenied)
			_, err = svc.CategoryAccountUsage(ctx, actor, second.ID, category.ID)
			require.ErrorIs(t, err, ErrNotFound)
		})
	}
}
