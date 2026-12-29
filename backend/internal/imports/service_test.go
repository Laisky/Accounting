package imports

import (
	"context"
	"testing"

	"github.com/Laisky/errors/v2"
	"github.com/stretchr/testify/require"
)

// TestPreviewWacaiCSVParsesRowsAndDetectedValues verifies CSV preview parsing and diagnostics.
func TestPreviewWacaiCSVParsesRowsAndDetectedValues(t *testing.T) {
	service := NewService(NewMemoryStore())
	data := []byte("date,type,amount,currency,account,category,book,member,merchant,note,tags\n2026-07-01,expense,12.30,cny,Cash,Dining,Household,Alice,Market,Lunch,food|work\nnot-a-date,income,abc,,Bank,Salary,Household,Bob,,Bonus,\n")

	batch, err := service.PreviewWacaiCSV(context.Background(), PreviewRequest{
		Actor:       Actor{UserID: "user-owner"},
		Filename:    "wacai.csv",
		ContentType: "text/csv",
		Data:        data,
	})

	require.NoError(t, err)
	require.NotEmpty(t, batch.ID)
	require.Equal(t, "user-owner", batch.UserID)
	require.Equal(t, "wacai", batch.Source)
	require.Equal(t, BatchStatusPreview, batch.Status)
	require.Equal(t, "date", batch.DetectedSchema.Columns["occurredAt"])
	require.Len(t, batch.Rows, 2)
	require.Equal(t, "2026-07-01", batch.Rows[0].OccurredAt)
	require.Equal(t, "12.30", batch.Rows[0].Amount)
	require.Equal(t, "CNY", batch.Rows[0].Currency)
	require.Equal(t, []string{"food", "work"}, batch.Rows[0].Tags)
	require.Contains(t, batch.Rows[1].Warnings, "currency missing; defaulted to CNY")
	require.Contains(t, batch.Rows[1].Warnings, "occurredAt format needs review")
	require.Contains(t, batch.Rows[1].Errors, "amount is invalid")
	require.Equal(t, 2, batch.WarningCount)
	require.Equal(t, 1, batch.ErrorCount)
	require.Equal(t, []string{"Household"}, batch.Detected.Books)
	require.Equal(t, []string{"Cash", "Bank"}, batch.Detected.Accounts)
	require.Equal(t, []string{"Dining", "Salary"}, batch.Detected.Categories)
	require.Equal(t, []string{"CNY"}, batch.Detected.Currencies)
	require.True(t, batch.CreatedAt.Equal(batch.CreatedAt.UTC()))
}

// TestPreviewWacaiFileParsesRealXLSX verifies the Wacai workbook contract using synthetic export data.
func TestPreviewWacaiFileParsesRealXLSX(t *testing.T) {
	service := NewService(NewMemoryStore())
	data := syntheticWacaiXLSX(t)

	batch, err := service.PreviewWacaiFile(context.Background(), PreviewRequest{
		Actor:       Actor{UserID: "user-owner"},
		Filename:    "wacai.xlsx",
		ContentType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
		Data:        data,
	})

	require.NoError(t, err)
	require.Equal(t, "wacai-preview-v3", batch.ParserVersion)
	require.NotEmpty(t, batch.Detected.Books)
	require.NotEmpty(t, batch.Detected.Accounts)
	require.Contains(t, batch.Detected.Currencies, "CNY")
	require.Len(t, batch.Rows, legacyPreviewRows+301)
	require.Equal(t, 8, batch.Rows[0].RowNumber)
	require.NotEmpty(t, batch.Rows[0].SourceType)
	require.NotEmpty(t, batch.Rows[0].Account)
	require.NotEmpty(t, batch.Rows[0].Raw["日期时间"])
	require.Equal(t, "transfer", batch.Rows[0].Type)
	require.NotEmpty(t, batch.Rows[0].DestinationAccount)
	require.Empty(t, batch.Rows[0].Errors)
	require.Equal(t, "Fixture household", batch.Rows[0].Book)
	require.Equal(t, "Cash", batch.Rows[0].Account)
	require.Equal(t, "Savings", batch.Rows[0].DestinationAccount)
	require.Equal(t, "12.30", batch.Rows[0].Amount)
	require.Equal(t, 8+legacyPreviewRows+301-1, batch.Rows[len(batch.Rows)-1].RowNumber)
}

// TestPreviewWacaiCSVIsIdempotentByHash verifies repeated uploads return the stored batch.
func TestPreviewWacaiCSVIsIdempotentByHash(t *testing.T) {
	service := NewService(NewMemoryStore())
	request := PreviewRequest{
		Actor:    Actor{UserID: "user-owner"},
		Filename: "wacai.csv",
		Data:     []byte("date,type,amount\n2026-07-01,expense,12.30\n"),
	}

	first, err := service.PreviewWacaiCSV(context.Background(), request)
	require.NoError(t, err)
	second, err := service.PreviewWacaiCSV(context.Background(), request)
	require.NoError(t, err)

	require.Equal(t, first.ID, second.ID)
	require.Equal(t, first.SourceHash, second.SourceHash)
}

// TestBatchLoadsOnlyActorOwnedBatches verifies batch lookup enforces import ownership.
func TestBatchLoadsOnlyActorOwnedBatches(t *testing.T) {
	service := NewService(NewMemoryStore())
	created, err := service.PreviewWacaiCSV(context.Background(), PreviewRequest{
		Actor:    Actor{UserID: "user-owner"},
		Filename: "wacai.csv",
		Data:     []byte("date,type,amount\n2026-07-01,expense,12.30\n"),
	})
	require.NoError(t, err)

	loaded, err := service.Batch(context.Background(), BatchRequest{
		Actor:   Actor{UserID: "user-owner"},
		BatchID: created.ID,
	})
	require.NoError(t, err)
	require.Equal(t, created.ID, loaded.ID)

	_, err = service.Batch(context.Background(), BatchRequest{
		Actor:   Actor{UserID: "user-other"},
		BatchID: created.ID,
	})
	require.Error(t, err)
	require.True(t, errors.Is(err, ErrNotFound))
}

// TestFinalizeAppliedStoresCommitMetadata verifies applied import metadata is durable and
// state-checked: it can only follow a claim, and re-finalizing an applied batch conflicts.
func TestFinalizeAppliedStoresCommitMetadata(t *testing.T) {
	service := NewService(NewMemoryStore())
	created, err := service.PreviewWacaiCSV(context.Background(), PreviewRequest{
		Actor:    Actor{UserID: "user-owner"},
		Filename: "wacai.csv",
		Data:     []byte("date,type,amount\n2026-07-01,expense,12.30\n"),
	})
	require.NoError(t, err)

	// Finalizing before claiming conflicts (the batch is still preview, not applying).
	_, err = service.FinalizeApplied(context.Background(), MarkAppliedRequest{
		Actor: Actor{UserID: "user-owner"}, BatchID: created.ID, BookID: "book-household", EntryIDs: []string{"entry-1"},
	})
	require.ErrorIs(t, err, ErrConflict)

	claimed, err := service.ClaimForApply(context.Background(), BatchRequest{Actor: Actor{UserID: "user-owner"}, BatchID: created.ID, BookID: "book-household"})
	require.NoError(t, err)

	applied, err := service.FinalizeApplied(context.Background(), MarkAppliedRequest{
		Actor:    Actor{UserID: "user-owner"},
		BatchID:  created.ID,
		BookID:   "book-household",
		ClaimID:  claimed.ClaimID,
		EntryIDs: []string{" entry-1 ", "entry-1", "entry-2"},
		SkippedRows: []AppliedSkippedRow{
			{RowNumber: 3, Reason: "account is not mapped"},
		},
	})
	require.NoError(t, err)
	require.Equal(t, BatchStatusApplied, applied.Status)
	require.Equal(t, "book-household", applied.AppliedBookID)
	require.Equal(t, []string{"entry-1", "entry-2"}, applied.AppliedEntryIDs)
	require.Len(t, applied.AppliedSkippedRows, 1)
	require.NotNil(t, applied.AppliedAt)

	// Re-finalizing an already-applied batch conflicts (idempotent replay is the handler's job).
	_, err = service.FinalizeApplied(context.Background(), MarkAppliedRequest{
		Actor: Actor{UserID: "user-owner"}, BatchID: created.ID, BookID: "book-household", ClaimID: claimed.ClaimID, EntryIDs: []string{"entry-3"},
	})
	require.ErrorIs(t, err, ErrConflict)
}

// TestPreviewWacaiCSVRejectsInvalidInput verifies preview requests fail closed.
func TestPreviewWacaiCSVRejectsInvalidInput(t *testing.T) {
	service := NewService(NewMemoryStore())

	_, err := service.PreviewWacaiCSV(context.Background(), PreviewRequest{
		Actor:    Actor{UserID: "user-owner"},
		Filename: "wacai.xlsx",
		Data:     []byte("not csv"),
	})
	require.Error(t, err)
	require.True(t, errors.Is(err, ErrInvalidInput))

	_, err = service.PreviewWacaiCSV(context.Background(), PreviewRequest{
		Actor:    Actor{UserID: "user-owner"},
		Filename: "wacai.csv",
		Data:     []byte("date,type\n"),
	})
	require.Error(t, err)
	require.True(t, errors.Is(err, ErrInvalidInput))

	_, err = service.PreviewWacaiCSV(context.Background(), PreviewRequest{
		Actor:    Actor{UserID: "user-owner"},
		Filename: "wacai.csv",
		Data:     []byte("\"unterminated"),
	})
	require.Error(t, err)
	require.True(t, errors.Is(err, ErrInvalidInput))
}

// TestWacaiSubjectProjectionPreservesPersistedIdentity verifies the canonical
// preview attribution is only derived presentation, never a fingerprint rewrite.
func TestWacaiSubjectProjectionPreservesPersistedIdentity(t *testing.T) {
	ctx := context.Background()
	service := NewService(NewMemoryStore())
	actor := Actor{UserID: "synthetic"}
	source := []byte("date,type,amount,currency,account,category,book,收付款人,participants,note\n" +
		"2026-07-01,expense,1,USD,Cash,Groceries,Fixture,Synthetic payer,Family common,singleton\n" +
		"2026-07-02,expense,2,USD,Cash,Groceries,Fixture,Other payer,Person A|Person B,multi\n" +
		"2026-07-03,expense,3,USD,Cash,Groceries,Fixture,Third payer,,blank\n")
	batch, err := service.PreviewWacaiCSV(ctx, PreviewRequest{Actor: actor, Filename: "synthetic.csv", ContentType: "text/csv", Data: source})
	require.NoError(t, err)
	identities := WacaiRowIdentities(batch.Rows)
	require.Equal(t, "Synthetic payer", batch.Rows[0].Member) // immutable historic normalization
	require.Equal(t, []string{"Family common"}, batch.Detected.Members)
	ProjectWacaiMemberMetadata(&batch)
	require.Equal(t, "Family common", batch.Rows[0].Member)
	require.Equal(t, "Synthetic payer", batch.Rows[0].PayerPayee)
	require.Empty(t, batch.Rows[1].Member)
	require.Equal(t, []string{"Person A", "Person B"}, batch.Rows[1].Participants)
	require.Empty(t, batch.Rows[2].Member)
	persisted, err := service.Batch(ctx, BatchRequest{Actor: actor, BatchID: batch.ID})
	require.NoError(t, err)
	require.Equal(t, "Synthetic payer", persisted.Rows[0].Member)
	require.Equal(t, identities, WacaiRowIdentities(persisted.Rows))
	explicit := []byte("date,type,amount,currency,account,category,book,member,participants,note\n" +
		"2026-07-04,expense,4,USD,Cash,Groceries,Fixture,Explicit subject,Other person,explicit\n" +
		"2026-07-05,expense,5,USD,Cash,Groceries,Fixture,,Other person,explicit blank\n")
	second, err := service.PreviewWacaiCSV(ctx, PreviewRequest{Actor: actor, Filename: "explicit.csv", ContentType: "text/csv", Data: explicit})
	require.NoError(t, err)
	require.Equal(t, []string{"Explicit subject"}, second.Detected.Members)
	ProjectWacaiMemberMetadata(&second)
	require.Equal(t, "Explicit subject", second.Rows[0].Member)
	require.Empty(t, second.Rows[1].Member)
}

// TestWacaiHeaderOnlyExportsRequireValidSchema covers the legitimate zero-row
// source without accepting empty or malformed headers in CSV or XLSX.
func TestWacaiHeaderOnlyExportsRequireValidSchema(t *testing.T) {
	service := NewService(NewMemoryStore())
	ctx := context.Background()
	actor := Actor{UserID: "synthetic-empty"}
	testCases := []struct {
		name  string
		data  []byte
		valid bool
	}{
		{"empty.csv", []byte("date,type,amount,currency,account\n"), true},
		{"invalid.csv", []byte("date,account\n"), false},
		{"blank.csv", []byte("\n"), false},
		{"empty.xlsx", syntheticWacaiXLSXRecords(t, [][]string{{"date", "type", "amount", "currency", "account"}}), true},
		{"invalid.xlsx", syntheticWacaiXLSXRecords(t, [][]string{{"date", "account"}}), false},
		{"blank.xlsx", syntheticWacaiXLSXRecords(t, nil), false},
	}
	for _, tc := range testCases {
		t.Run(tc.name, func(t *testing.T) {
			batch, err := service.PreviewWacaiFile(ctx, PreviewRequest{Actor: actor, Filename: tc.name, Data: tc.data})
			if !tc.valid {
				require.ErrorIs(t, err, ErrInvalidInput)
				return
			}
			require.NoError(t, err)
			require.Empty(t, batch.Rows)
			require.Zero(t, batch.ErrorCount)
			require.Zero(t, batch.WarningCount)
			require.Equal(t, BatchStatusPreview, batch.Status)
			require.Empty(t, batch.DetectedSchema.Missing)
		})
	}
}
