package storage

import (
	"context"
	"testing"

	"github.com/pressly/goose/v3"
	"github.com/stretchr/testify/require"
)

// TestSubjectMigrationBackfillsHistoricalAttribution tests the installed schema upgrade using
// synthetic entries, including an authenticated creator who is no longer a book member.
func TestSubjectMigrationBackfillsHistoricalAttribution(t *testing.T) {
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
		require.NoError(t, goose.UpToContext(ctx, db.SQLDB(), "migrations/sqlite", 6))
	}()
	for _, id := range []string{"owner", "former"} {
		requireExec(t, db, `INSERT INTO users(id,email,status,password_hash) VALUES(?,?,?,?)`, id, id+"@example.test", "active", "hash")
	}
	requireExec(t, db, `INSERT INTO books(id,owner_user_id,name,reporting_currency) VALUES(?,?,?,?)`, "book", "owner", "Book", "USD")
	requireExec(t, db, `INSERT INTO book_members(book_id,user_id,role,display_name) VALUES(?,?,?,?)`, "book", "owner", "owner", "Owner")
	for bookID, label := range map[string]string{"raw-id": "owner", "raw-email": "owner@example.test", "blank-name": ""} {
		requireExec(t, db, `INSERT INTO books(id,owner_user_id,name,reporting_currency) VALUES(?,?,?,?)`, bookID, "owner", bookID, "USD")
		requireExec(t, db, `INSERT INTO book_members(book_id,user_id,role,display_name) VALUES(?,?,?,?)`, bookID, "owner", "owner", label)
	}
	for _, id := range []string{"owner", "former"} {
		requireExec(t, db, `INSERT INTO entries(id,book_id,creator_user_id,type,amount_cents,transaction_currency,account_currency,book_reporting_currency,occurred_at) VALUES(?,?,?,?,?,?,?,?,?)`, "entry-"+id, "book", id, "expense", 123, "USD", "USD", "USD", "2026-07-01T00:00:00Z")
	}
	require.NoError(t, db.Migrate(ctx))
	require.NoError(t, db.Migrate(ctx))
	for bookID, expected := range map[string]string{"book": "Owner", "raw-id": "Me", "raw-email": "Me", "blank-name": "Me"} {
		var name string
		require.NoError(t, db.SQLDB().QueryRowContext(ctx, `SELECT name FROM book_subjects WHERE book_id=? AND id='creator:owner'`, bookID).Scan(&name))
		require.Equal(t, expected, name)
	}
	var formerName string
	require.NoError(t, db.SQLDB().QueryRowContext(ctx, `SELECT name FROM book_subjects WHERE book_id='book' AND id='creator:former'`).Scan(&formerName))
	require.Equal(t, "Member", formerName)
	var count int
	require.NoError(t, db.SQLDB().QueryRowContext(ctx, `SELECT COUNT(*) FROM entries e JOIN entry_subjects es ON es.book_id=e.book_id AND es.entry_id=e.id JOIN book_subjects s ON s.book_id=es.book_id AND s.id=es.subject_id WHERE es.subject_id='creator:'||e.creator_user_id AND e.amount_cents=123`).Scan(&count))
	require.Equal(t, 2, count)
	require.NoError(t, db.SQLDB().QueryRowContext(ctx, `SELECT COUNT(*) FROM book_subject_links WHERE book_id='book' AND member_user_id='owner'`).Scan(&count))
	require.Equal(t, 1, count)
	require.NoError(t, db.SQLDB().QueryRowContext(ctx, `SELECT COUNT(*) FROM book_subject_links WHERE book_id='book' AND member_user_id='former'`).Scan(&count))
	require.Zero(t, count)
	_, err = db.SQLDB().ExecContext(ctx, `INSERT INTO book_subject_links(book_id,subject_id,member_user_id) VALUES('book','creator:former','former')`)
	require.Error(t, err)
}
