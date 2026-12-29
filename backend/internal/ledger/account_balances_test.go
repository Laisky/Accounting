package ledger

import (
	"context"
	"testing"
	"time"

	"github.com/Laisky/Accounting/backend/internal/storage"
	"github.com/stretchr/testify/require"
)

func TestAccountBalancesUsesRealFrozenLegsAndScopedMemberships(t *testing.T) {
	ctx := context.Background()
	db, err := storage.Open(ctx, "sqlite", "", t.TempDir())
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, db.Close()) })
	require.NoError(t, db.Migrate(ctx))
	repo, err := NewSQLRepository(db)
	require.NoError(t, err)
	seedLedgerUsers(t, db, "owner", "other")
	now := time.Date(2026, 7, 1, 12, 0, 0, 0, time.UTC)
	for _, b := range []Book{{ID: "first", OwnerUserID: "owner"}, {ID: "second", OwnerUserID: "owner"}, {ID: "unseen", OwnerUserID: "other"}} {
		b.Name = b.ID
		b.ReportingCurrency = "USD"
		b.CreatedAt = now
		b.UpdatedAt = now
		_, _, err = repo.CreateBook(ctx, b, BookMember{BookID: b.ID, UserID: b.OwnerUserID, Role: RoleOwner, DisplayName: b.OwnerUserID, CreatedAt: now, UpdatedAt: now}, nil)
		require.NoError(t, err)
	}
	group, err := repo.CreateAccountGroup(ctx, AccountGroup{ID: "grp_balance", UserID: "owner", Name: "Cash", CreatedAt: now, UpdatedAt: now})
	require.NoError(t, err)
	for _, a := range []Account{{ID: "wallet", Currency: "USD", OpeningBalance: 10000}, {ID: "euros", Currency: "EUR", OpeningBalance: 0}, {ID: "savings", Currency: "USD", OpeningBalance: 0}} {
		a.UserID = "owner"
		a.GroupID = group.ID
		a.Name = a.ID
		a.Type = AccountTypeCash
		a.CreatedAt = now
		a.UpdatedAt = now
		_, err = repo.CreateAccount(ctx, a)
		require.NoError(t, err)
	}
	require.NoError(t, repo.ReplaceExchangeRates(ctx, []ExchangeRate{{Currency: "USD", UnitsPerUSD: "1", Source: "test", UpdatedAt: now}, {Currency: "EUR", UnitsPerUSD: "0.8", Source: "test", UpdatedAt: now}}))
	create := func(book string, typ EntryType, account, dest, currency, acctcurrency string, amount int64) Entry {
		id, e := NewEntryID()
		require.NoError(t, e)
		entry, e := repo.CreateEntry(ctx, Entry{ID: id, BookID: book, CreatorUserID: "owner", Type: typ, AccountID: account, DestinationAccountID: dest, AmountCents: amount, TransactionCurrency: currency, AccountCurrency: acctcurrency, BookReportingCurrency: "USD", OccurredAt: now, CreatedAt: now, UpdatedAt: now})
		require.NoError(t, e)
		return entry
	}
	first := create("first", EntryTypeExpense, "wallet", "", "USD", "USD", 1000)
	create("second", EntryTypeExpense, "wallet", "", "EUR", "USD", 800) // 1000 USD cents at committed rate
	create("unseen", EntryTypeExpense, "wallet", "", "USD", "USD", 999)
	create("first", EntryTypeTransfer, "wallet", "savings", "USD", "USD", 500)
	create("first", EntryTypeTransfer, "wallet", "euros", "USD", "USD", 200) // legacy destination in wrong currency
	get := func() map[string]AccountBalance {
		got, e := repo.AccountBalances(ctx, "owner")
		require.NoError(t, e)
		out := map[string]AccountBalance{}
		for _, item := range got {
			out[item.AccountID] = item
		}
		return out
	}
	before := get()
	require.Equal(t, AccountBalance{AccountID: "wallet", Currency: "USD", KnownBalanceCents: 7300}, before["wallet"])
	require.Equal(t, AccountBalance{AccountID: "savings", Currency: "USD", KnownBalanceCents: 500}, before["savings"])
	require.Equal(t, AccountBalance{AccountID: "euros", Currency: "EUR", UnresolvedLegs: 1}, before["euros"])
	require.NoError(t, repo.ReplaceExchangeRates(ctx, []ExchangeRate{{Currency: "USD", UnitsPerUSD: "1", Source: "test", UpdatedAt: now}, {Currency: "EUR", UnitsPerUSD: "0.5", Source: "test", UpdatedAt: now}}))
	require.Equal(t, before, get())
	other, e := repo.AccountBalances(ctx, "other")
	require.NoError(t, e)
	require.Empty(t, other)
	require.NoError(t, repo.DeleteEntry(ctx, "first", first.ID))
	require.Equal(t, int64(8300), get()["wallet"].KnownBalanceCents)
	id, err := NewEntryID()
	require.NoError(t, err)
	_, err = repo.CreateEntry(ctx, Entry{ID: id, BookID: "first", CreatorUserID: "owner", Type: EntryTypeTransfer, AccountID: "wallet", DestinationAccountID: "euros", AmountCents: 1000, TransactionCurrency: "USD", AccountCurrency: "USD", BookReportingCurrency: "USD", OccurredAt: now, CreatedAt: now, UpdatedAt: now, TransferLegs: &TransferLegs{SourceAmountCents: 1000, SourceCurrency: "USD", DestinationAmountCents: 800, DestinationCurrency: "EUR", ReportingAmountCents: ReportingAmount(1000), ValuationStatus: ValuationKnown, ReportingCurrency: "USD", FeeTreatment: "none"}})
	require.NoError(t, err)
	require.Equal(t, int64(7300), get()["wallet"].KnownBalanceCents)
	require.Equal(t, AccountBalance{AccountID: "euros", Currency: "EUR", KnownBalanceCents: 800, UnresolvedLegs: 1}, get()["euros"])
	// An additional corrupted posting in a different currency must not be hidden
	// by filtering the journal join on the expected currency.
	_, err = db.SQLDB().ExecContext(ctx, `INSERT INTO postings(id,journal_id,entry_id,book_id,account_id,direction,amount_cents,currency,reporting_cents,occurred_at,valuation_status)
  SELECT 'duplicate-corrupt-posting',journal_id,entry_id,book_id,account_id,direction,amount_cents,'CAD',reporting_cents,occurred_at,valuation_status
  FROM postings WHERE entry_id=? AND account_id='euros' AND direction='debit'`, id)
	require.NoError(t, err)
	require.Equal(t, AccountBalance{AccountID: "euros", Currency: "EUR", UnresolvedLegs: 2}, get()["euros"])
}

func TestMemoryAccountBalancesUsesDistinctNativeTransferPrincipal(t *testing.T) {
	store := NewMemoryStore(SeedData{
		Books:    []Book{{ID: "book", OwnerUserID: "owner", ReportingCurrency: "USD"}},
		Members:  []BookMember{{BookID: "book", UserID: "owner", Role: RoleOwner}},
		Accounts: []Account{{ID: "source", UserID: "owner", Currency: "CNY", OpeningBalance: 10000}, {ID: "destination", UserID: "owner", Currency: "USD"}},
		Entries:  []Entry{{ID: "transfer", BookID: "book", CreatorUserID: "owner", Type: EntryTypeTransfer, AccountID: "source", DestinationAccountID: "destination", AmountCents: 7200, TransactionCurrency: "CNY", AccountCurrency: "CNY", BookReportingCurrency: "USD", TransferLegs: &TransferLegs{SourceAmountCents: 7200, SourceCurrency: "CNY", DestinationAmountCents: 1000, DestinationCurrency: "USD", ReportingAmountCents: ReportingAmount(1000), ValuationStatus: ValuationKnown, ReportingCurrency: "USD", FeeTreatment: "none"}}},
	})
	balances, err := store.AccountBalances(context.Background(), "owner")
	require.NoError(t, err)
	require.ElementsMatch(t, []AccountBalance{{AccountID: "source", Currency: "CNY", KnownBalanceCents: 2800}, {AccountID: "destination", Currency: "USD", KnownBalanceCents: 1000}}, balances)
}
