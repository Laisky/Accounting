package storage

import (
	"context"
	"os"
	"testing"

	"github.com/pressly/goose/v3"
	"github.com/stretchr/testify/require"
)

// TestMonetaryMigrationPreservesDependents verifies the SQLite parent rebuild preserves prior
// native transfer, subject relation, journal and postings, and re-enables FK enforcement.
func TestMonetaryMigrationPreservesDependents(t *testing.T) {
	testNativeMigration(t, "sqlite", "")
}
func TestNativeMigrationPostgres(t *testing.T) {
	url := os.Getenv("ACCOUNTING_NATIVE_MIGRATION_POSTGRES")
	if url == "" {
		t.Skip("dedicated disposable PostgreSQL database required")
	}
	testNativeMigration(t, "postgres", url)
}
func testNativeMigration(t *testing.T, dialect, url string) {
	ctx := context.Background()
	db, err := Open(ctx, dialect, url, t.TempDir())
	require.NoError(t, err)
	defer func() { require.NoError(t, db.Close()) }()
	func() {
		gooseMu.Lock()
		defer gooseMu.Unlock()
		goose.SetBaseFS(migrationFS)
		goose.SetLogger(goose.NopLogger())
		gooseDialect := dialect
		if dialect == "sqlite" {
			gooseDialect = "sqlite3"
		}
		require.NoError(t, goose.SetDialect(gooseDialect))
		require.NoError(t, goose.UpToContext(ctx, db.SQLDB(), "migrations/"+dialect, 7))
	}()
	now := "2026-07-01T00:00:00Z"
	requireExec(t, db, `INSERT INTO users(id,email,status,password_hash) VALUES(?,?,?,?)`, "owner", "owner@example.test", "active", "hash")
	requireExec(t, db, `INSERT INTO books(id,owner_user_id,name,reporting_currency) VALUES(?,?,?,?)`, "book", "owner", "Book", "USD")
	requireExec(t, db, `INSERT INTO book_members(book_id,user_id,role,display_name) VALUES(?,?,?,?)`, "book", "owner", "owner", "Owner")
	requireExec(t, db, `INSERT INTO account_groups(id,user_id,name) VALUES(?,?,?)`, "group", "owner", "Wallets")
	for _, id := range []string{"source", "dest"} {
		requireExec(t, db, `INSERT INTO accounts(id,user_id,group_id,name,type,currency) VALUES(?,?,?,?,?,?)`, id, "owner", "group", id, "cash", "USD")
	}
	requireExec(t, db, `INSERT INTO entries(id,book_id,creator_user_id,type,account_id,destination_account_id,amount_cents,transaction_currency,account_currency,book_reporting_currency,occurred_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`, "entry", "book", "owner", "transfer", "source", "dest", 100, "USD", "USD", "USD", now)
	requireExec(t, db, `INSERT INTO book_subjects(book_id,id,name,created_at,updated_at) VALUES(?,?,?,?,?)`, "book", "subject", "Subject", now, now)
	requireExec(t, db, `INSERT INTO entry_subjects(book_id,entry_id,subject_id) VALUES(?,?,?)`, "book", "entry", "subject")
	requireExec(t, db, `INSERT INTO entry_transfer_legs(entry_id,source_amount_cents,source_currency,destination_amount_cents,destination_currency,reporting_amount_cents,reporting_currency,fee_treatment) VALUES(?,?,?,?,?,?,?,?)`, "entry", 100, "USD", 100, "USD", 100, "USD", "none")
	requireExec(t, db, `INSERT INTO journal_entries(id,entry_id,book_id,occurred_at) VALUES(?,?,?,?)`, "journal", "entry", "book", now)
	for _, leg := range []struct{ id, account, direction string }{{"credit", "source", "credit"}, {"debit", "dest", "debit"}} {
		requireExec(t, db, `INSERT INTO postings(id,journal_id,entry_id,book_id,account_id,direction,amount_cents,currency,occurred_at,reporting_cents) VALUES(?,?,?,?,?,?,?,?,?,?)`, leg.id, "journal", "entry", "book", leg.account, leg.direction, 100, "USD", now, 100)
	}
	// Legacy write-time FX had persisted an invented USD principal. The migration must restore the
	// native CNY amount from the immutable entry without changing source metadata.
	requireExec(t, db, `INSERT INTO entries(id,book_id,creator_user_id,type,account_id,amount_cents,transaction_currency,account_currency,book_reporting_currency,exchange_rate,occurred_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`, "fx", "book", "owner", "expense", "source", 7200, "CNY", "USD", "USD", "CNY/USD=0.14", now)
	requireExec(t, db, `INSERT INTO entry_subjects(book_id,entry_id,subject_id) VALUES(?,?,?)`, "book", "fx", "subject")
	requireExec(t, db, `INSERT INTO journal_entries(id,entry_id,book_id,occurred_at) VALUES(?,?,?,?)`, "fxjournal", "fx", "book", now)
	for _, direction := range []string{"credit", "debit"} {
		requireExec(t, db, `INSERT INTO postings(id,journal_id,entry_id,book_id,account_id,direction,amount_cents,currency,occurred_at,reporting_cents) VALUES(?,?,?,?,?,?,?,?,?,?)`, "fx"+direction, "fxjournal", "fx", "book", "source", direction, 1008, "USD", now, 1008)
	}
	// Unknown reporting valuation was already legal in schema 00008; preserve its NULL
	// rather than making migration 00012 fail the new table's valuation constraint.
	func() {
		gooseMu.Lock()
		defer gooseMu.Unlock()
		goose.SetBaseFS(migrationFS)
		goose.SetLogger(goose.NopLogger())
		gooseDialect := dialect
		if dialect == "sqlite" {
			gooseDialect = "sqlite3"
		}
		require.NoError(t, goose.SetDialect(gooseDialect))
		require.NoError(t, goose.UpToContext(ctx, db.SQLDB(), "migrations/"+dialect, 11))
	}()
	requireExec(t, db, `UPDATE entry_transfer_legs SET reporting_amount_cents=NULL, valuation_status='unknown' WHERE entry_id='entry'`)
	requireExec(t, db, `UPDATE postings SET reporting_cents=0, valuation_status='unknown' WHERE entry_id='entry'`)
	require.NoError(t, db.Migrate(ctx))
	require.NoError(t, db.Migrate(ctx))
	var count int
	queries := map[string]int{
		"SELECT COUNT(*) FROM entries WHERE id='entry' AND amount_cents=100 AND NOT informational":                                                                    1,
		"SELECT COUNT(*) FROM entry_subjects WHERE entry_id='entry' AND subject_id='subject'":                                                                         1,
		"SELECT COUNT(*) FROM entry_transfer_legs WHERE entry_id='entry' AND reporting_amount_cents IS NULL AND valuation_status='unknown'":                           1,
		"SELECT COUNT(*) FROM journal_entries WHERE entry_id='entry'":                                                                                                 1,
		"SELECT COUNT(*) FROM postings WHERE entry_id='entry' AND amount_cents=100 AND valuation_status='unknown'":                                                    2,
		"SELECT COUNT(*) FROM entries WHERE id='fx' AND amount_cents=7200 AND transaction_currency='CNY' AND account_currency='USD' AND exchange_rate='CNY/USD=0.14'": 1,
		"SELECT COUNT(*) FROM postings WHERE entry_id='fx' AND amount_cents=7200 AND currency='CNY'":                                                                  2,
	}
	for query, expected := range queries {
		require.NoError(t, db.SQLDB().QueryRowContext(ctx, query).Scan(&count))
		require.Equal(t, expected, count)
	}
	if dialect == "sqlite" {
		require.NoError(t, db.SQLDB().QueryRowContext(ctx, "SELECT COUNT(*) FROM pragma_table_info('postings') WHERE name='reporting_cents'").Scan(&count))
		require.Zero(t, count)
		require.NoError(t, db.SQLDB().QueryRowContext(ctx, "SELECT COUNT(*) FROM pragma_foreign_key_check").Scan(&count))
		require.Zero(t, count)
		require.NoError(t, db.SQLDB().QueryRowContext(ctx, "PRAGMA foreign_keys").Scan(&count))
		require.Equal(t, 1, count)
	} else {
		require.NoError(t, db.SQLDB().QueryRowContext(ctx, "SELECT COUNT(*) FROM information_schema.columns WHERE table_name='postings' AND column_name='reporting_cents'").Scan(&count))
		require.Zero(t, count)
	}
	requireExec(t, db, `INSERT INTO entries(id,book_id,creator_user_id,type,account_id,destination_account_id,amount_cents,transaction_currency,account_currency,book_reporting_currency,occurred_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`, "newfx", "book", "owner", "transfer", "source", "dest", 12345, "HKD", "HKD", "USD", now)
	requireExec(t, db, `INSERT INTO entry_transfer_legs(entry_id,source_amount_cents,source_currency,destination_amount_cents,destination_currency,reporting_amount_cents,reporting_currency,fee_treatment,valuation_status) VALUES(?,?,?,?,?,?,?,?,?)`, "newfx", 12345, "HKD", 98765, "JPY", nil, "USD", "none", "unknown")
	require.NoError(t, db.SQLDB().QueryRowContext(ctx, `SELECT COUNT(*) FROM entry_transfer_legs WHERE entry_id='newfx' AND source_amount_cents=12345 AND destination_amount_cents=98765 AND reporting_amount_cents IS NULL`).Scan(&count))
	require.Equal(t, 1, count)
	_, err = db.SQLDB().ExecContext(ctx, `INSERT INTO entries(id,book_id,creator_user_id,type,amount_cents,transaction_currency,account_currency,book_reporting_currency,occurred_at) VALUES('bad','book','owner','expense',0,'USD','USD','USD',?)`, now)
	require.Error(t, err)
	_, err = db.SQLDB().ExecContext(ctx, `INSERT INTO entries(id,book_id,creator_user_id,type,amount_cents,transaction_currency,account_currency,book_reporting_currency,occurred_at,informational,raw_source) VALUES('bad','book','owner','expense',0,'USD','','USD',?,1,'')`, now)
	require.Error(t, err)
}
