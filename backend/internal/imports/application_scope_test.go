package imports

import (
	"context"
	"encoding/json"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/Laisky/Accounting/backend/internal/storage"
)

// TestBookScopedApplicationLifecycle verifies immutable uploading, independent destination receipts,
// ownership, compensation and opaque claim-generation CAS across all persistence implementations.
func TestBookScopedApplicationLifecycle(t *testing.T) {
	t.Run("memory", func(t *testing.T) { exerciseBookScopedApplications(t, NewMemoryStore(), "owner", "book-a", "book-b") })
	for _, dialect := range []string{"sqlite", "postgres"} {
		t.Run(dialect, func(t *testing.T) {
			dsn := ""
			if dialect == "postgres" {
				dsn = os.Getenv("DATABASE_URL")
				if dsn == "" {
					t.Skip("DATABASE_URL not set")
				}
			}
			ctx := context.Background()
			db, err := storage.Open(ctx, dialect, dsn, t.TempDir())
			require.NoError(t, err)
			defer func() { require.NoError(t, db.Close()) }()
			require.NoError(t, db.Migrate(ctx))
			repo, err := NewSQLRepository(db)
			require.NoError(t, err)
			owner, a, b := "owner-"+uuid.NewString(), "a-"+uuid.NewString(), "b-"+uuid.NewString()
			seedImportUser(t, db, owner)
			seedImportBook(t, db, a, owner)
			seedImportBook(t, db, b, owner)
			defer func() {
				for _, book := range []string{a, b} {
					_, _ = db.SQLDB().ExecContext(ctx, storage.Rebind(db.Dialect(), `DELETE FROM books WHERE id=?`), book)
				}
				_, _ = db.SQLDB().ExecContext(ctx, storage.Rebind(db.Dialect(), `DELETE FROM users WHERE id=?`), owner)
			}()
			exerciseBookScopedApplications(t, repo, owner, a, b)
		})
	}
}

func exerciseBookScopedApplications(t *testing.T, store Store, owner, a, b string) {
	t.Helper()
	ctx := context.Background()
	svc := NewService(store)
	actor := Actor{UserID: owner}
	for _, order := range [][2]string{{a, b}, {b, a}} {
		t.Run(order[0], func(t *testing.T) {
			upload := PreviewRequest{Actor: actor, Filename: "same.csv", Data: []byte("date,type,amount,currency,account,member,note\n2026-07-01,expense,12.00,USD,Cash,Member," + order[0] + "\n")}
			preview, err := svc.PreviewWacaiFile(ctx, upload)
			require.NoError(t, err)
			// Capture the persisted artifact before application writes; PostgreSQL
			// stores timestamps at microsecond precision, unlike Go's fresh clock.
			persistedPreview, err := svc.Batch(ctx, BatchRequest{Actor: actor, BatchID: preview.ID})
			require.NoError(t, err)
			require.Equal(t, preview.ID, persistedPreview.ID)
			require.Equal(t, preview.Rows, persistedPreview.Rows)
			require.Equal(t, preview.SourceHash, persistedPreview.SourceHash)
			first := BatchRequest{Actor: actor, BatchID: preview.ID, BookID: order[0]}
			second := BatchRequest{Actor: actor, BatchID: preview.ID, BookID: order[1]}
			var claims [2]Batch
			var failures [2]error
			var wg sync.WaitGroup
			requests := [2]BatchRequest{first, second}
			for i := range requests {
				wg.Add(1)
				go func() { defer wg.Done(); claims[i], failures[i] = svc.ClaimForApply(ctx, requests[i]) }()
			}
			wg.Wait()
			require.NoError(t, failures[0])
			require.NoError(t, failures[1])
			require.NotEmpty(t, claims[0].ClaimID)
			require.NotEmpty(t, claims[1].ClaimID)
			require.NotEqual(t, claims[0].ClaimID, claims[1].ClaimID)
			encoded, err := json.Marshal(claims[0])
			require.NoError(t, err)
			require.NotContains(t, string(encoded), claims[0].ClaimID)
			_, err = svc.ClaimForApply(ctx, first)
			require.ErrorIs(t, err, ErrConflict)
			firstState, err := svc.BatchForBook(ctx, first)
			require.NoError(t, err)
			require.Equal(t, BatchStatusApplying, firstState.Status)
			require.Empty(t, firstState.ClaimID)
			artifact, err := svc.Batch(ctx, BatchRequest{Actor: actor, BatchID: preview.ID})
			require.NoError(t, err)
			require.Equal(t, persistedPreview, artifact)

			foreign := BatchRequest{Actor: Actor{UserID: "other-uploader"}, BatchID: preview.ID, BookID: first.BookID, ClaimID: claims[0].ClaimID}
			_, err = svc.BatchForBook(ctx, foreign)
			require.ErrorIs(t, err, ErrNotFound)
			_, err = svc.ClaimForApply(ctx, foreign)
			require.ErrorIs(t, err, ErrNotFound)
			require.ErrorIs(t, svc.RevertToPreview(ctx, foreign), ErrNotFound)
			_, err = svc.FinalizeApplied(ctx, MarkAppliedRequest{Actor: foreign.Actor, BatchID: preview.ID, BookID: first.BookID, ClaimID: claims[0].ClaimID, EntryIDs: []string{"foreign"}})
			require.ErrorIs(t, err, ErrNotFound)

			// A token from another book cannot release/finalize this destination.
			first.ClaimID = claims[1].ClaimID
			require.ErrorIs(t, svc.RevertToPreview(ctx, first), ErrConflict)
			_, err = svc.FinalizeApplied(ctx, MarkAppliedRequest{Actor: actor, BatchID: preview.ID, BookID: first.BookID, ClaimID: claims[1].ClaimID, EntryIDs: []string{"wrong-ledger"}})
			require.ErrorIs(t, err, ErrConflict)
			// Release first, then prove a stale older generation can no longer alter a new claim.
			first.ClaimID = claims[0].ClaimID
			require.NoError(t, svc.RevertToPreview(ctx, first))
			reclaimed, err := svc.ClaimForApply(ctx, first)
			require.NoError(t, err)
			require.NotEqual(t, claims[0].ClaimID, reclaimed.ClaimID)
			require.ErrorIs(t, svc.RevertToPreview(ctx, first), ErrConflict)
			_, err = svc.FinalizeApplied(ctx, MarkAppliedRequest{Actor: actor, BatchID: preview.ID, BookID: first.BookID, ClaimID: claims[0].ClaimID, EntryIDs: []string{"stale"}})
			require.ErrorIs(t, err, ErrConflict)

			firstResult, err := svc.FinalizeApplied(ctx, MarkAppliedRequest{Actor: actor, BatchID: preview.ID, BookID: first.BookID, ClaimID: reclaimed.ClaimID, EntryIDs: []string{"first-entry"}, SkippedRows: []AppliedSkippedRow{{RowNumber: 3, Reason: "first-skip"}}})
			require.NoError(t, err)
			require.Equal(t, BatchStatusApplied, firstResult.Status)
			require.Empty(t, firstResult.ClaimID)
			// The second claim remained active during the first's failure and retry.
			secondState, err := svc.BatchForBook(ctx, second)
			require.NoError(t, err)
			require.Equal(t, BatchStatusApplying, secondState.Status)
			secondResult, err := svc.FinalizeApplied(ctx, MarkAppliedRequest{Actor: actor, BatchID: preview.ID, BookID: second.BookID, ClaimID: claims[1].ClaimID, EntryIDs: []string{"second-entry"}, SkippedRows: []AppliedSkippedRow{{RowNumber: 4, Reason: "second-skip"}}})
			require.NoError(t, err)
			require.Equal(t, BatchStatusApplied, secondResult.Status)
			for i, expected := range []Batch{firstResult, secondResult} {
				receipt, err := svc.BatchForBook(ctx, requests[i])
				require.NoError(t, err)
				// Receipt generation and reload differ only by PostgreSQL
				// timestamp precision; verify all metadata exactly and times
				// within one persisted microsecond.
				require.WithinDuration(t, expected.CreatedAt, receipt.CreatedAt, time.Microsecond)
				require.WithinDuration(t, expected.UpdatedAt, receipt.UpdatedAt, time.Microsecond)
				require.NotNil(t, expected.AppliedAt)
				require.NotNil(t, receipt.AppliedAt)
				require.WithinDuration(t, *expected.AppliedAt, *receipt.AppliedAt, time.Microsecond)
				expected.CreatedAt, expected.UpdatedAt, expected.AppliedAt = receipt.CreatedAt, receipt.UpdatedAt, receipt.AppliedAt
				require.Equal(t, expected, receipt)
				_, err = svc.ClaimForApply(ctx, requests[i])
				require.ErrorIs(t, err, ErrConflict)
			}
			require.Equal(t, []string{"first-entry"}, firstResult.AppliedEntryIDs)
			require.Equal(t, []string{"second-entry"}, secondResult.AppliedEntryIDs)
			require.Equal(t, "first-skip", firstResult.AppliedSkippedRows[0].Reason)
			require.Equal(t, "second-skip", secondResult.AppliedSkippedRows[0].Reason)

			// Same bytes are the same untouched preview even after two applications.
			again, err := svc.PreviewWacaiFile(ctx, upload)
			require.NoError(t, err)
			require.Equal(t, persistedPreview, again)
			artifact, err = svc.Batch(ctx, BatchRequest{Actor: actor, BatchID: preview.ID})
			require.NoError(t, err)
			require.Equal(t, persistedPreview, artifact)
		})
	}
}
