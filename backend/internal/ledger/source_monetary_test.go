package ledger_test

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/Laisky/Accounting/backend/internal/ledger"
	"github.com/Laisky/Accounting/backend/internal/storage"
)

// TestSourceFaithfulMonetary verifies exact native movement, source-only zero history, and net refund spending.
func TestSourceFaithfulMonetary(t *testing.T) {
	t.Run("memory", func(t *testing.T) {
		exerciseMonetary(t, ledger.NewMemoryStore(ledger.SeedData{}), nil, "owner")
	})
	t.Run("sqlite", func(t *testing.T) {
		ctx := context.Background()
		db, err := storage.Open(ctx, "sqlite", "", t.TempDir())
		require.NoError(t, err)
		defer func() { require.NoError(t, db.Close()) }()
		require.NoError(t, db.Migrate(ctx))
		repo, err := ledger.NewSQLRepository(db)
		require.NoError(t, err)
		seedSubjectUsers(t, db, "owner")
		exerciseMonetary(t, repo, db, "owner")
	})
	t.Run("postgres", func(t *testing.T) {
		databaseURL := os.Getenv("DATABASE_URL")
		if databaseURL == "" {
			t.Skip("DATABASE_URL not set")
		}
		ctx := context.Background()
		db, err := storage.Open(ctx, "postgres", databaseURL, "")
		require.NoError(t, err)
		defer func() { require.NoError(t, db.Close()) }()
		require.NoError(t, db.Migrate(ctx))
		repo, err := ledger.NewSQLRepository(db)
		require.NoError(t, err)
		userID := "owner-" + uuid.NewString()
		seedSubjectUsers(t, db, userID)
		exerciseMonetary(t, repo, db, userID)
	})
}

func exerciseMonetary(t *testing.T, repo ledger.Store, db *storage.DB, ownerID string) {
	t.Helper()
	ctx := context.Background()
	svc := ledger.NewServiceWithStore(repo)
	actor := ledger.Actor{UserID: ownerID}
	book, err := svc.CreateBook(ctx, ledger.CreateBookRequest{Actor: actor, Name: "Source faithful", ReportingCurrency: "USD"})
	require.NoError(t, err)
	now := time.Now().UTC()
	group, err := repo.CreateAccountGroup(ctx, ledger.AccountGroup{ID: uuid.NewString(), UserID: ownerID, Name: "Wallets", CreatedAt: now, UpdatedAt: now})
	require.NoError(t, err)
	accounts := map[string]ledger.Account{}
	for _, spec := range []struct{ name, currency string }{{"source", "USD"}, {"destination", "USD"}, {"canadian", "CAD"}} {
		account, err := repo.CreateAccount(ctx, ledger.Account{ID: uuid.NewString(), UserID: ownerID, GroupID: group.ID, Name: spec.name, Currency: spec.currency, Type: ledger.AccountTypeCash, CreatedAt: now, UpdatedAt: now})
		require.NoError(t, err)
		accounts[spec.name] = account
	}
	categories, err := repo.Categories(ctx, book.ID)
	require.NoError(t, err)
	var expense, income string
	for _, category := range categories {
		if category.Direction == ledger.CategoryDirectionExpense {
			expense = category.ID
		}
		if category.Direction == ledger.CategoryDirectionIncome {
			income = category.ID
		}
	}
	require.NotEmpty(t, expense)
	require.NotEmpty(t, income)
	base := ledger.CreateEntryRequest{Actor: actor, BookID: book.ID, SubjectID: "creator:" + ownerID, Type: ledger.EntryTypeTransfer, AccountID: accounts["source"].ID, OccurredAt: now, TransactionCurrency: "USD", ImportRawSource: "{\"source\":\"synthetic\"}"}
	same := base
	same.ImportIdentity = "same"
	same.AmountCents = 1000
	same.DestinationAccountID = accounts["destination"].ID
	same.TransferLegs = &ledger.TransferLegs{SourceAmountCents: 1000, SourceCurrency: "USD", DestinationAmountCents: 990, DestinationCurrency: "USD", ReportingCurrency: "USD", ValuationStatus: ledger.ValuationUnknown, FeeTreatment: ledger.FeeUnclassified}
	manual := same
	manual.ImportIdentity = ""
	manual.ImportRawSource = ""
	_, err = svc.CreateEntry(ctx, manual)
	require.ErrorIs(t, err, ledger.ErrInvalidInput)
	bad := same
	bad.TransferLegs = &ledger.TransferLegs{SourceAmountCents: 1000, SourceCurrency: "USD", DestinationAmountCents: 990, DestinationCurrency: "USD", ReportingAmountCents: ledger.ReportingAmount(1000), ReportingCurrency: "USD", ValuationStatus: ledger.ValuationUnknown, FeeTreatment: ledger.FeeUnclassified}
	_, err = svc.CreateEntry(ctx, bad)
	require.ErrorIs(t, err, ledger.ErrInvalidInput)
	first, err := svc.CreateEntry(ctx, same)
	require.NoError(t, err)
	require.Equal(t, same.TransferLegs, first.TransferLegs)
	require.Nil(t, first.TransferLegs.ReportingAmountCents)
	require.Equal(t, int64(990), first.TransferLegs.DestinationAmountCents)

	cross := base
	cross.ImportIdentity = "cross"
	cross.AmountCents = 2000
	cross.DestinationAccountID = accounts["canadian"].ID
	cross.TransferLegs = &ledger.TransferLegs{SourceAmountCents: 2000, SourceCurrency: "USD", DestinationAmountCents: 2700, DestinationCurrency: "CAD", ReportingCurrency: "USD", ValuationStatus: ledger.ValuationUnknown, FeeTreatment: ledger.FeeUnclassified}
	zero := base
	zero.ImportIdentity = "zero-transfer"
	zero.Informational = true
	zero.AccountID = ""
	zero.DestinationAccountID = ""
	zero.AmountCents = 0
	zeroExpense := base
	zeroExpense.ImportIdentity = "zero-expense"
	zeroExpense.Type = ledger.EntryTypeExpense
	zeroExpense.CategoryID = expense
	zeroExpense.Informational = true
	zeroExpense.AmountCents = 0
	manualZero := zeroExpense
	manualZero.ImportIdentity = ""
	manualZero.ImportRawSource = ""
	_, err = svc.CreateEntry(ctx, manualZero)
	require.ErrorIs(t, err, ledger.ErrInvalidInput)
	incompatibleZero := zeroExpense
	incompatibleZero.AmountCents = 1
	_, err = svc.CreateEntry(ctx, incompatibleZero)
	require.ErrorIs(t, err, ledger.ErrInvalidInput)
	rows, err := svc.CreateImportedEntries(ctx, []ledger.CreateEntryRequest{cross, zero, zeroExpense})
	require.NoError(t, err)
	require.Len(t, rows, 3)
	for _, row := range rows {
		require.False(t, row.Duplicate)
	}
	require.Equal(t, cross.TransferLegs, rows[0].Entry.TransferLegs)
	require.True(t, rows[1].Entry.Informational)
	require.Empty(t, rows[1].Entry.AccountID)
	require.Empty(t, rows[1].Entry.AccountCurrency)
	require.Equal(t, int64(0), rows[2].Entry.AmountCents)
	repeated, err := svc.CreateImportedEntries(ctx, []ledger.CreateEntryRequest{cross, zero, zeroExpense})
	require.NoError(t, err)
	require.Len(t, repeated, 3)
	for _, row := range repeated {
		require.True(t, row.Duplicate)
	}

	movement := base
	movement.ImportIdentity = ""
	movement.ImportRawSource = ""
	movement.Type = ledger.EntryTypeExpense
	movement.AmountCents = 500
	movement.CategoryID = expense
	_, err = svc.CreateEntry(ctx, movement)
	require.NoError(t, err)
	refund := movement
	refund.Type = ledger.EntryTypeRefund
	refund.AmountCents = 200
	refund.ImportIdentity = "refund"
	refund.ImportRawSource = "negative synthetic source expense"
	_, err = svc.CreateEntry(ctx, refund)
	require.NoError(t, err)
	wrongCategory := refund
	wrongCategory.ImportIdentity = "wrong-category"
	wrongCategory.CategoryID = income
	_, err = svc.CreateEntry(ctx, wrongCategory)
	require.ErrorIs(t, err, ledger.ErrInvalidInput)

	note := "metadata edit"
	edited, err := svc.UpdateEntry(ctx, ledger.UpdateEntryRequest{Actor: actor, BookID: book.ID, EntryID: first.ID, Note: &note})
	require.NoError(t, err)
	require.Equal(t, first.TransferLegs, edited.TransferLegs)
	require.Equal(t, first.RawSource, edited.RawSource)
	editedZero, err := svc.UpdateEntry(ctx, ledger.UpdateEntryRequest{Actor: actor, BookID: book.ID, EntryID: rows[1].Entry.ID, Note: &note})
	require.NoError(t, err)
	require.True(t, editedZero.Informational)
	require.Equal(t, int64(0), editedZero.AmountCents)
	amount := int64(1)
	_, err = svc.UpdateEntry(ctx, ledger.UpdateEntryRequest{Actor: actor, BookID: book.ID, EntryID: editedZero.ID, AmountCents: &amount})
	require.ErrorIs(t, err, ledger.ErrInvalidInput)
	_, err = svc.UpdateEntry(ctx, ledger.UpdateEntryRequest{Actor: actor, BookID: book.ID, EntryID: first.ID, AmountCents: &amount})
	require.ErrorIs(t, err, ledger.ErrInvalidInput)

	list, err := svc.ListEntries(ctx, ledger.ListEntriesRequest{Actor: actor, BookID: book.ID})
	require.NoError(t, err)
	require.Equal(t, 6, list.Total)
	summary, err := svc.BookSummary(ctx, ledger.SummaryRequest{Actor: actor, BookID: book.ID})
	require.NoError(t, err)
	require.Equal(t, 6, summary.EntryCount)
	require.Equal(t, 2, summary.InformationalCount)
	require.Equal(t, 2, summary.UnknownValuationCount)
	require.Equal(t, 2, summary.TransferCount)
	require.Equal(t, int64(0), summary.IncomeCents)
	require.Equal(t, int64(500), summary.ExpenseCents)
	require.Equal(t, int64(200), summary.RefundCents)
	require.Equal(t, int64(300), summary.NetExpenseCents)
	require.Equal(t, int64(-300), summary.BalanceCents)
	balances, err := svc.AccountBalances(ctx, actor)
	require.NoError(t, err)
	known := map[string]int64{}
	for _, balance := range balances {
		require.Zero(t, balance.UnresolvedLegs)
		known[balance.AccountID] = balance.KnownBalanceCents
	}
	require.Equal(t, int64(-3300), known[accounts["source"].ID])
	require.Equal(t, int64(990), known[accounts["destination"].ID])
	require.Equal(t, int64(2700), known[accounts["canadian"].ID])
	if db == nil {
		return
	}
	var count int
	query := func(q string, args ...any) {
		t.Helper()
		require.NoError(t, db.SQLDB().QueryRowContext(ctx, storage.Rebind(db.Dialect(), q), args...).Scan(&count))
	}
	query("SELECT COUNT(*) FROM journal_entries WHERE book_id=?", book.ID)
	require.Equal(t, 4, count)
	query("SELECT COUNT(*) FROM postings WHERE book_id=?", book.ID)
	require.Equal(t, 8, count)
	query("SELECT COUNT(*) FROM postings WHERE book_id=? AND valuation_status='unknown' AND reporting_cents=0", book.ID)
	require.Equal(t, 4, count)
	query("SELECT COUNT(*) FROM entry_transfer_legs WHERE entry_id=? AND reporting_amount_cents IS NULL AND valuation_status='unknown'", first.ID)
	require.Equal(t, 1, count)
	query("SELECT COUNT(*) FROM postings WHERE entry_id=?", editedZero.ID)
	require.Zero(t, count)
	mismatches, err := svc.ReconcileBook(ctx, book.ID)
	require.NoError(t, err)
	require.Zero(t, mismatches)
	_, err = db.SQLDB().ExecContext(ctx, storage.Rebind(db.Dialect(), "UPDATE postings SET valuation_status='known' WHERE entry_id=? AND direction='credit'"), first.ID)
	require.NoError(t, err)
	mismatches, err = svc.ReconcileBook(ctx, book.ID)
	require.NoError(t, err)
	require.Equal(t, 1, mismatches)
}
