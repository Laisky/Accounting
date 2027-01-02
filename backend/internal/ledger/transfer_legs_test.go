package ledger

import (
	"context"
	"testing"
	"time"

	"github.com/Laisky/Accounting/backend/internal/storage"
	"github.com/stretchr/testify/require"
)

func TestExplicitCrossCurrencyTransferPreservesNativeLegs(t *testing.T) {
	entry := Entry{ID: "transfer", BookID: "book", Type: EntryTypeTransfer, AccountID: "wallet-cny", DestinationAccountID: "wallet-usd", AmountCents: 7200, TransactionCurrency: "CNY", AccountCurrency: "CNY", BookReportingCurrency: "USD", OccurredAt: time.Now().UTC()}
	entry.TransferLegs = &TransferLegs{SourceAmountCents: 7200, SourceCurrency: "CNY", DestinationAmountCents: 1000, DestinationCurrency: "USD", ReportingAmountCents: ReportingAmount(1000), ValuationStatus: ValuationKnown, ReportingCurrency: "USD", FeeTreatment: "none"}
	actual, err := buildPostings(entry, ratesForTest(map[string]string{"CNY": "7.2", "USD": "1"}))
	require.NoError(t, err)
	require.Equal(t, int64(7200), actual[0].AmountCents)
	require.Equal(t, "CNY", actual[0].Currency)
	require.Equal(t, int64(1000), actual[1].AmountCents)
	require.Equal(t, "USD", actual[1].Currency)
}

func TestExplicitTransferRoundTripFrozenAfterRateRefreshAndMetadataEdit(t *testing.T) {
	ctx := context.Background()
	db, err := storage.Open(ctx, "sqlite", "", t.TempDir())
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, db.Close()) })
	require.NoError(t, db.Migrate(ctx))
	repo, err := NewSQLRepository(db)
	require.NoError(t, err)
	seedLedgerUsers(t, db, "owner")
	now := time.Date(2026, 7, 1, 12, 0, 0, 0, time.UTC)
	book := Book{ID: "transfer-book", OwnerUserID: "owner", Name: "Transfer", ReportingCurrency: "USD", CreatedAt: now, UpdatedAt: now}
	_, _, err = repo.CreateBook(ctx, book, BookMember{BookID: book.ID, UserID: "owner", Role: RoleOwner, DisplayName: "Owner", CreatedAt: now, UpdatedAt: now}, nil)
	require.NoError(t, err)
	group, err := repo.CreateAccountGroup(ctx, AccountGroup{ID: "transfer-group", UserID: "owner", Name: "Wallets", CreatedAt: now, UpdatedAt: now})
	require.NoError(t, err)
	for _, a := range []Account{{ID: "source", Currency: "CNY"}, {ID: "destination", Currency: "USD"}} {
		a.UserID = "owner"
		a.Name = a.ID
		a.GroupID = group.ID
		a.Type = AccountTypeCash
		a.CreatedAt = now
		a.UpdatedAt = now
		_, err = repo.CreateAccount(ctx, a)
		require.NoError(t, err)
	}
	service := NewServiceWithStore(repo)
	legs := &TransferLegs{SourceAmountCents: 7200, SourceCurrency: "CNY", DestinationAmountCents: 1000, DestinationCurrency: "USD", ReportingAmountCents: ReportingAmount(1000), ValuationStatus: ValuationKnown, ReportingCurrency: "USD", FeeTreatment: "none"}
	request := CreateEntryRequest{Actor: Actor{UserID: "owner"}, BookID: book.ID, SubjectID: "creator:owner", Type: EntryTypeTransfer, AccountID: "source", DestinationAccountID: "destination", AmountCents: 7200, TransactionCurrency: "CNY", OccurredAt: now, TransferLegs: legs}
	created, err := service.CreateEntry(ctx, request)
	require.NoError(t, err)
	read, err := repo.Entry(ctx, book.ID, created.ID)
	require.NoError(t, err)
	require.Equal(t, legs, read.TransferLegs)
	list, err := repo.Entries(ctx, book.ID)
	require.NoError(t, err)
	require.Len(t, list, 1)
	require.Equal(t, legs, list[0].TransferLegs)
	check := func() {
		var amount int64
		var currency string
		require.NoError(t, db.SQLDB().QueryRowContext(ctx, `SELECT amount_cents,currency FROM postings WHERE entry_id=? AND direction='debit'`, created.ID).Scan(&amount, &currency))
		require.Equal(t, int64(1000), amount)
		require.Equal(t, "USD", currency)
		require.NoError(t, db.SQLDB().QueryRowContext(ctx, `SELECT amount_cents,currency FROM postings WHERE entry_id=? AND direction='credit'`, created.ID).Scan(&amount, &currency))
		require.Equal(t, int64(7200), amount)
		require.Equal(t, "CNY", currency)
	}
	check()
	require.NoError(t, repo.ReplaceExchangeRates(ctx, []ExchangeRate{{Currency: "USD", UnitsPerUSD: "1", Source: "test", UpdatedAt: now}, {Currency: "CNY", UnitsPerUSD: "4", Source: "test", UpdatedAt: now}}))
	note := "metadata only"
	updated, err := service.UpdateEntry(ctx, UpdateEntryRequest{Actor: request.Actor, BookID: book.ID, EntryID: created.ID, Note: &note})
	require.NoError(t, err)
	require.Equal(t, legs, updated.TransferLegs)
	check()
	bad := int64(7100)
	_, err = service.UpdateEntry(ctx, UpdateEntryRequest{Actor: request.Actor, BookID: book.ID, EntryID: created.ID, AmountCents: &bad})
	require.ErrorIs(t, err, ErrInvalidInput)
	check()
	wrong := *legs
	wrong.DestinationCurrency = "CAD"
	request.TransferLegs = &wrong
	_, err = service.CreateEntry(ctx, request)
	require.ErrorIs(t, err, ErrInvalidInput)
	wrong = *legs
	wrong.FeeTreatment = "unknown"
	request.TransferLegs = &wrong
	_, err = service.CreateEntry(ctx, request)
	require.ErrorIs(t, err, ErrInvalidInput)
	wrong = *legs
	wrong.ReportingAmountCents = ReportingAmount(1100)
	request.TransferLegs = &wrong
	_, err = service.CreateEntry(ctx, request)
	require.ErrorIs(t, err, ErrInvalidInput)
	list, err = repo.Entries(ctx, book.ID)
	require.NoError(t, err)
	require.Len(t, list, 1)
	require.NoError(t, repo.DeleteEntry(ctx, book.ID, created.ID))
	var count int
	require.NoError(t, db.SQLDB().QueryRowContext(ctx, `SELECT COUNT(*) FROM entry_transfer_legs WHERE entry_id=?`, created.ID).Scan(&count))
	require.Zero(t, count)
	request.TransferLegs.ReportingAmountCents = nil
	request.TransferLegs.ValuationStatus = ValuationUnknown
	native, err := service.CreateEntry(ctx, request)
	require.NoError(t, err)
	require.Nil(t, native.TransferLegs.ReportingAmountCents)
	require.Equal(t, int64(7200), native.TransferLegs.SourceAmountCents)
	require.Equal(t, int64(1000), native.TransferLegs.DestinationAmountCents)
}

// Regression: SQLite has exactly one connection; reading shares while account rows
// remain open used to block until the caller's deadline.
func TestSQLAccountListDoesNotDeadlockSingleConnection(t *testing.T) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	db, err := storage.Open(ctx, "sqlite", "", t.TempDir())
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, db.Close()) })
	require.NoError(t, db.Migrate(ctx))
	repo, err := NewSQLRepository(db)
	require.NoError(t, err)
	seedLedgerUsers(t, db, "owner")
	now := time.Now().UTC()
	for _, id := range []string{"b1", "b2"} {
		_, _, err = repo.CreateBook(ctx, Book{ID: id, OwnerUserID: "owner", Name: id, ReportingCurrency: "USD", CreatedAt: now, UpdatedAt: now}, BookMember{BookID: id, UserID: "owner", Role: RoleOwner, DisplayName: "Owner", CreatedAt: now, UpdatedAt: now}, nil)
		require.NoError(t, err)
	}
	group, err := repo.CreateAccountGroup(ctx, AccountGroup{ID: "g", UserID: "owner", Name: "Group", CreatedAt: now, UpdatedAt: now})
	require.NoError(t, err)
	for _, a := range []Account{{ID: "a1", SharedBookIDs: []string{"b2", "b1"}}, {ID: "a2"}} {
		a.UserID = "owner"
		a.GroupID = group.ID
		a.Name = a.ID
		a.Currency = "USD"
		a.Type = AccountTypeCash
		a.CreatedAt = now
		a.UpdatedAt = now
		_, err = repo.CreateAccount(ctx, a)
		require.NoError(t, err)
	}
	accounts, err := repo.Accounts(ctx)
	require.NoError(t, err)
	require.Len(t, accounts, 2)
	require.Equal(t, "a1", accounts[0].ID)
	require.Equal(t, []string{"b1", "b2"}, accounts[0].SharedBookIDs)
	require.Equal(t, "a2", accounts[1].ID)
	require.Empty(t, accounts[1].SharedBookIDs)
}
