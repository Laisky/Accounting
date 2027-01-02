package ledger_test

import (
	"context"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Laisky/Accounting/backend/internal/ledger"
	"github.com/Laisky/Accounting/backend/internal/storage"
	"github.com/Laisky/errors/v2"
	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
)

// Exercise actual SQL unique source claims with concurrent writers and ensure
// posting errors cannot strand claims, and user deletion never reimports.
func TestSQLRepositoryImportIdentityAtomic(t *testing.T) {
	for _, dialect := range []string{"sqlite", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			dsn := ""
			if dialect == "postgres" {
				dsn = strings.TrimSpace(os.Getenv("DATABASE_URL"))
				if dsn == "" {
					t.Skip("DATABASE_URL not set")
				}
			}
			ctx := context.Background()
			db, err := storage.Open(ctx, dialect, dsn, t.TempDir())
			require.NoError(t, err)
			defer func() { require.NoError(t, db.Close()) }()
			require.NoError(t, db.Migrate(ctx))
			repo, err := ledger.NewSQLRepository(db)
			require.NoError(t, err)
			suffix := uuid.NewString()
			userID, bookID, groupID, accountID, categoryID := "wf-user-"+suffix, "wf-book-"+suffix, "wf-group-"+suffix, "wf-account-"+suffix, "wf-category-"+suffix
			now := time.Now().UTC()
			_, err = db.SQLDB().ExecContext(ctx, storage.Rebind(db.Dialect(), `INSERT INTO users (id,email,status,password_hash) VALUES (?,?,?,?)`), userID, userID+"@example.test", "active", "synthetic")
			require.NoError(t, err)
			defer func() {
				_, _ = db.SQLDB().ExecContext(ctx, storage.Rebind(db.Dialect(), `DELETE FROM books WHERE id=?`), bookID)
				_, _ = db.SQLDB().ExecContext(ctx, storage.Rebind(db.Dialect(), `DELETE FROM accounts WHERE id=?`), accountID)
				_, _ = db.SQLDB().ExecContext(ctx, storage.Rebind(db.Dialect(), `DELETE FROM account_groups WHERE id=?`), groupID)
				_, _ = db.SQLDB().ExecContext(ctx, storage.Rebind(db.Dialect(), `DELETE FROM users WHERE id=?`), userID)
			}()
			_, _, err = repo.CreateBook(ctx, ledger.Book{ID: bookID, OwnerUserID: userID, Name: "fixture", ReportingCurrency: "USD", CreatedAt: now, UpdatedAt: now},
				ledger.BookMember{BookID: bookID, UserID: userID, Role: ledger.RoleOwner, DisplayName: "Owner", CreatedAt: now, UpdatedAt: now},
				[]ledger.Category{{ID: categoryID, BookID: bookID, Name: "Food", Direction: ledger.CategoryDirectionExpense, CreatedAt: now, UpdatedAt: now}})
			require.NoError(t, err)
			_, err = repo.CreateAccountGroup(ctx, ledger.AccountGroup{ID: groupID, UserID: userID, Name: "Cash", CreatedAt: now, UpdatedAt: now})
			require.NoError(t, err)
			_, err = repo.CreateAccount(ctx, ledger.Account{ID: accountID, UserID: userID, GroupID: groupID, Name: "Cash", Type: ledger.AccountTypeCash, Currency: "USD", SharedBookIDs: []string{bookID}, CreatedAt: now, UpdatedAt: now})
			require.NoError(t, err)
			entry := func() ledger.Entry {
				return ledger.Entry{ID: uuid.NewString(), BookID: bookID, CreatorUserID: userID, Type: ledger.EntryTypeExpense, AccountID: accountID, CategoryID: categoryID, AmountCents: 1230, TransactionCurrency: "USD", AccountCurrency: "USD", BookReportingCurrency: "USD", OccurredAt: now, CreatedAt: now, UpdatedAt: now}
			}
			const workers = 16
			type result struct {
				entry ledger.Entry
				err   error
			}
			results := make(chan result, workers)
			var wg sync.WaitGroup
			for i := 0; i < workers; i++ {
				wg.Add(1)
				go func() {
					defer wg.Done()
					e, err := repo.CreateImportedEntry(ctx, entry(), "wacai:v1:id:fixture-1")
					results <- result{e, err}
				}()
			}
			wg.Wait()
			close(results)
			var one ledger.Entry
			successes, duplicates := 0, 0
			for r := range results {
				if r.err == nil {
					successes++
					one = r.entry
				} else {
					require.True(t, errors.Is(r.err, ledger.ErrImportDuplicate), r.err)
					duplicates++
				}
			}
			require.Equal(t, 1, successes)
			require.Equal(t, workers-1, duplicates)
			existing, err := repo.ExistingImportKeys(ctx, bookID, []string{"wacai:v1:id:fixture-1", "missing"})
			require.NoError(t, err)
			require.Equal(t, map[string]bool{"wacai:v1:id:fixture-1": true}, existing)
			one.Note = "manually edited"
			_, err = repo.UpdateEntry(ctx, one)
			require.NoError(t, err)
			_, err = repo.CreateImportedEntry(ctx, entry(), "wacai:v1:id:fixture-1")
			require.ErrorIs(t, err, ledger.ErrImportDuplicate)
			edited, err := repo.Entry(ctx, bookID, one.ID)
			require.NoError(t, err)
			require.Equal(t, one.Note, edited.Note)
			require.NoError(t, repo.DeleteEntry(ctx, bookID, one.ID))
			_, err = repo.CreateImportedEntry(ctx, entry(), "wacai:v1:id:fixture-1")
			require.ErrorIs(t, err, ledger.ErrImportDuplicate)
			bad := entry()
			bad.AccountID = "missing-account"
			_, err = repo.CreateImportedEntry(ctx, bad, "wacai:v1:id:fixture-2")
			require.Error(t, err)
			_, err = repo.CreateImportedEntry(ctx, entry(), "wacai:v1:id:fixture-2")
			require.NoError(t, err)
			entries, err := repo.Entries(ctx, bookID)
			require.NoError(t, err)
			require.Len(t, entries, 1)
			rows := []ledger.ImportEntry{
				{Entry: entry(), Identity: "wacai:v1:id:fixture-2"},
				{Entry: entry(), Identity: "wacai:v1:id:batch-a"},
				{Entry: entry(), Identity: "wacai:v1:id:batch-a"},
				{Entry: entry(), Identity: "wacai:v1:id:batch-b"},
			}
			batch, err := repo.CreateImportedEntries(ctx, rows)
			require.NoError(t, err)
			require.Len(t, batch, 4)
			require.True(t, batch[0].Duplicate)
			require.False(t, batch[1].Duplicate)
			require.True(t, batch[2].Duplicate)
			require.False(t, batch[3].Duplicate)
			badRows := []ledger.ImportEntry{{Entry: entry(), Identity: "wacai:v1:id:rollback-1"}, {Entry: bad, Identity: "wacai:v1:id:rollback-2"}}
			_, err = repo.CreateImportedEntries(ctx, badRows)
			require.Error(t, err)
			existing, err = repo.ExistingImportKeys(ctx, bookID, []string{badRows[0].Identity, badRows[1].Identity})
			require.NoError(t, err)
			require.Empty(t, existing)
			entries, err = repo.Entries(ctx, bookID)
			require.NoError(t, err)
			require.Len(t, entries, 3)

			const mappingKey = "account:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
			svc := ledger.NewServiceWithStore(repo)
			actor := ledger.Actor{UserID: userID}
			require.NoError(t, svc.SaveImportAccountMappings(ctx, actor, bookID, map[string]string{mappingKey: accountID}))
			restarted, err := ledger.NewSQLRepository(db)
			require.NoError(t, err)
			recovered, err := ledger.NewServiceWithStore(restarted).ImportAccountMappings(ctx, actor, bookID)
			require.NoError(t, err)
			require.Equal(t, map[string]string{mappingKey: accountID}, recovered)
			_, err = ledger.NewServiceWithStore(restarted).ImportAccountMappings(ctx, ledger.Actor{UserID: "other-user"}, bookID)
			require.ErrorIs(t, err, ledger.ErrAccessDenied)

			destination, err := repo.CreateAccount(ctx, ledger.Account{ID: "wf-destination-" + suffix, UserID: userID, GroupID: groupID, Name: "Fixture CNY", Type: ledger.AccountTypeCash, Currency: "CNY", SharedBookIDs: []string{bookID}, CreatedAt: now, UpdatedAt: now})
			require.NoError(t, err)
			defer func() {
				_, _ = db.SQLDB().ExecContext(ctx, storage.Rebind(db.Dialect(), "DELETE FROM accounts WHERE id=?"), destination.ID)
			}()
			transfer := entry()
			transfer.Type = ledger.EntryTypeTransfer
			transfer.CategoryID = ""
			transfer.DestinationAccountID = destination.ID
			transfer.AmountCents = 1000
			transfer.TransferLegs = &ledger.TransferLegs{SourceAmountCents: 1000, SourceCurrency: "USD", DestinationAmountCents: 7200, DestinationCurrency: "CNY", ReportingAmountCents: ledger.ReportingAmount(1000), ValuationStatus: ledger.ValuationKnown, ReportingCurrency: "USD", FeeTreatment: "none"}
			explicit, err := repo.CreateImportedEntries(ctx, []ledger.ImportEntry{{Entry: transfer, Identity: "wacai:v1:id:explicit-transfer"}})
			require.NoError(t, err)
			require.Len(t, explicit, 1)
			require.False(t, explicit[0].Duplicate)
			loaded, err := repo.Entry(ctx, bookID, transfer.ID)
			require.NoError(t, err)
			require.Equal(t, *transfer.TransferLegs, *loaded.TransferLegs)
			var source, dest int64
			require.NoError(t, db.SQLDB().QueryRowContext(ctx, storage.Rebind(db.Dialect(), "SELECT source_amount_cents,destination_amount_cents FROM entry_transfer_legs WHERE entry_id=?"), transfer.ID).Scan(&source, &dest))
			require.Equal(t, int64(1000), source)
			require.Equal(t, int64(7200), dest)

			mismatch, err := repo.ReconcileBook(ctx, bookID)
			require.NoError(t, err)
			require.Zero(t, mismatch)
			const prefix = "wacai:v1:row:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
			_, err = repo.CreateImportedEntry(ctx, entry(), prefix+":2")
			require.NoError(t, err)
			families, err := svc.ExistingImportIdentityPrefixes(ctx, actor, bookID, []string{prefix})
			require.NoError(t, err)
			require.Equal(t, map[string]bool{prefix: true}, families)
		})
	}
}
