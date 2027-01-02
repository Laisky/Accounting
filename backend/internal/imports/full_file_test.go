package imports

import (
	"context"
	"fmt"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

// TestFullCSVRowsPersist reproduces the historical silent cap through the
// preview service and storage rather than only inspecting a parser constant.
func TestFullCSVRowsPersist(t *testing.T) {
	const rows = 801
	var csv strings.Builder
	csv.WriteString("date,type,amount,currency,account,category,member,note\n")
	for i := 0; i < rows; i++ {
		fmt.Fprintf(&csv, "2026-07-01,expense,10.00,USD,Cash,Dining,Member%d,fixture-%d\n", i%3, i)
	}
	service := NewService(NewMemoryStore())
	ctx := context.Background()
	batch, err := service.PreviewWacaiFile(ctx, PreviewRequest{Actor: Actor{UserID: "fixture"}, Filename: "full.csv", Data: []byte(csv.String())})
	require.NoError(t, err)
	require.Len(t, batch.Rows, rows)
	stored, err := service.Batch(ctx, BatchRequest{Actor: Actor{UserID: "fixture"}, BatchID: batch.ID})
	require.NoError(t, err)
	require.Len(t, stored.Rows, rows)
	require.Equal(t, "fixture-800", stored.Rows[800].Note)
}

// TestCompletePreviewBoundsAndLegacyRestaging preserves exact source bytes,
// refreshes only unapplied legacy preview, and rejects oversized files outright.
func TestCompletePreviewBoundsAndLegacyRestaging(t *testing.T) {
	ctx := context.Background()
	csv := func(n int) []byte {
		var b strings.Builder
		b.WriteString("date,type,amount,currency,account,category,member,note\n")
		for i := 0; i < n; i++ {
			fmt.Fprintf(&b, "2026-07-01,expense,1.00,USD,Cash,Dining,Self,fixture-%d\n", i)
		}
		return []byte(b.String())
	}
	store := NewMemoryStore()
	service := NewService(store)
	data := csv(801)
	request := PreviewRequest{Actor: Actor{UserID: "fixture"}, Filename: "full.csv", Data: data}
	batch, err := service.PreviewWacaiFile(ctx, request)
	require.NoError(t, err)
	legacy := batch
	legacy.ParserVersion = legacyParserVersion
	legacy.Rows = legacy.Rows[:legacyPreviewRows]
	_, err = store.SaveBatch(ctx, legacy)
	require.NoError(t, err)
	restored, err := service.PreviewWacaiFile(ctx, request)
	require.NoError(t, err)
	require.Equal(t, batch.ID, restored.ID)
	require.Equal(t, batch.SourceHash, restored.SourceHash)
	require.Len(t, restored.Rows, 801)
	require.Equal(t, parserVersion, restored.ParserVersion)
	legacy.Status = BatchStatusApplied
	legacy.AppliedBookID = "fixture-book"
	legacy.AppliedEntryIDs = []string{"fixture-historical-entry"}
	_, err = store.SaveBatch(ctx, legacy)
	require.NoError(t, err)
	_, err = service.PreviewWacaiFile(ctx, request)
	require.ErrorIs(t, err, ErrLegacyTruncated)
	persisted, err := service.BatchForBook(ctx, BatchRequest{Actor: request.Actor, BatchID: legacy.ID, BookID: legacy.AppliedBookID})
	require.NoError(t, err)
	require.Equal(t, BatchStatusApplied, persisted.Status)
	require.Equal(t, legacy.AppliedEntryIDs, persisted.AppliedEntryIDs)
	request.Data = csv(maxImportRows + 1)
	_, err = service.PreviewWacaiFile(ctx, request)
	require.ErrorIs(t, err, ErrImportRowLimit)
	_, err = store.BatchByHash(ctx, request.Actor.UserID, sourceWacai, sourceHash(request.Data))
	require.ErrorIs(t, err, ErrNotFound)
}
