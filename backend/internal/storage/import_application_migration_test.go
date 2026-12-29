package storage

import (
	"context"
	"testing"

	"github.com/pressly/goose/v3"
	"github.com/stretchr/testify/require"
)

// TestImportApplicationMigrationPreservesLegacyReceipt checks the installed SQLite upgrade
// retains the original receipt and legacy identity-backfill marker and scopes its copy to one book.
func TestImportApplicationMigrationPreservesLegacyReceipt(t *testing.T) {
	ctx := context.Background()
	db, err := Open(ctx, "sqlite", "", t.TempDir())
	require.NoError(t, err)
	defer func() { require.NoError(t, db.Close()) }()
	func() {
		gooseMu.Lock()
		defer gooseMu.Unlock()
		goose.SetBaseFS(migrationFS)
		goose.SetLogger(goose.NopLogger())
		require.NoError(t, goose.SetDialect("sqlite3"))
		require.NoError(t, goose.UpToContext(ctx, db.SQLDB(), "migrations/sqlite", 8))
	}()
	requireExec(t, db, `INSERT INTO users(id,email,status,password_hash) VALUES('owner','owner@example.test','active','hash')`)
	for _, book := range []string{"a", "b"} {
		requireExec(t, db, `INSERT INTO books(id,owner_user_id,name,reporting_currency) VALUES(?,'owner',?,'USD')`, book, book)
	}
	at := "2026-07-01T00:00:00Z"
	requireExec(t, db, `INSERT INTO import_batches(id,user_id,source,source_hash,status,applied_book_id,applied_entry_ids,applied_skipped_rows,applied_at,identity_backfilled) VALUES('batch','owner','wacai','hash','applied','a','["historical"]','[{"rowNumber":3,"reason":"old"}]',?,1)`, at)
	require.NoError(t, db.Migrate(ctx))
	require.NoError(t, db.Migrate(ctx))
	var count int
	require.NoError(t, db.SQLDB().QueryRowContext(ctx, `SELECT COUNT(*) FROM import_batches WHERE id='batch' AND applied_book_id='a' AND status='applied' AND identity_backfilled=1 AND applied_entry_ids='["historical"]'`).Scan(&count))
	require.Equal(t, 1, count)
	require.NoError(t, db.SQLDB().QueryRowContext(ctx, `SELECT COUNT(*) FROM import_applications WHERE batch_id='batch' AND book_id='a' AND status='applied' AND applied_entry_ids='["historical"]' AND applied_skipped_rows='[{"rowNumber":3,"reason":"old"}]'`).Scan(&count))
	require.Equal(t, 1, count)
	require.NoError(t, db.SQLDB().QueryRowContext(ctx, `SELECT COUNT(*) FROM import_applications WHERE batch_id='batch' AND book_id='b'`).Scan(&count))
	require.Zero(t, count)
	_, err = db.SQLDB().ExecContext(ctx, `INSERT INTO import_applications(batch_id,book_id,status,updated_at) VALUES('batch','b','applying',?)`, at)
	require.Error(t, err)
	_, err = db.SQLDB().ExecContext(ctx, `INSERT INTO import_applications(batch_id,book_id,status,claim_id,updated_at) VALUES('batch','absent','applying','claim',?)`, at)
	require.Error(t, err)
}
