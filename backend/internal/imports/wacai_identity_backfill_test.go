package imports

import (
	"context"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/Laisky/Accounting/backend/internal/storage"
	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
)

func TestWacaiLegacyIdentityBackfill(t *testing.T) {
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
			user, book := "wf-backfill-user-"+uuid.NewString(), "wf-backfill-book-"+uuid.NewString()
			seedImportUser(t, db, user)
			seedImportBook(t, db, book, user)
			defer func() {
				_, _ = db.SQLDB().ExecContext(ctx, storage.Rebind(db.Dialect(), `DELETE FROM import_batches WHERE user_id=?`), user)
				_, _ = db.SQLDB().ExecContext(ctx, storage.Rebind(db.Dialect(), `DELETE FROM books WHERE id=?`), book)
				_, _ = db.SQLDB().ExecContext(ctx, storage.Rebind(db.Dialect(), `DELETE FROM users WHERE id=?`), user)
			}()
			repo, err := NewSQLRepository(db)
			require.NoError(t, err)
			now := time.Now().UTC()
			rows := []PreviewRow{{RowNumber: 2, Type: "expense", OccurredAt: "2026-07-01", Amount: "12.30", Currency: "USD"}, {RowNumber: 3, Type: "expense", Amount: "20.00", Currency: "USD"}}
			legacy := Batch{ID: uuid.NewString(), UserID: user, Source: "wacai", SourceHash: uuid.NewString(), Status: BatchStatusApplied, AppliedBookID: book, AppliedEntryIDs: []string{"historically-deleted-entry"}, AppliedSkippedRows: []AppliedSkippedRow{{RowNumber: 3, Reason: "unmapped"}}, Rows: rows, CreatedAt: now, UpdatedAt: now}
			_, err = repo.SaveBatch(ctx, legacy)
			require.NoError(t, err)
			for i := 0; i < 2; i++ {
				_, err = NewSQLRepository(db)
				require.NoError(t, err)
			}
			func() {
				keys, err := db.SQLDB().QueryContext(ctx, storage.Rebind(db.Dialect(), `SELECT source_identity FROM import_entry_keys WHERE book_id=?`), book)
				require.NoError(t, err)
				defer func() { require.NoError(t, keys.Close()) }()
				require.True(t, keys.Next())
				var key string
				require.NoError(t, keys.Scan(&key))
				require.Equal(t, WacaiRowIdentities(rows)[2], key)
				require.False(t, keys.Next())
				require.NoError(t, keys.Err())
			}()
			var version int
			require.NoError(t, db.SQLDB().QueryRowContext(ctx, storage.Rebind(db.Dialect(), `SELECT identity_backfilled FROM import_batches WHERE id=?`), legacy.ID).Scan(&version))
			require.Equal(t, 1, version)
		})
	}
}
