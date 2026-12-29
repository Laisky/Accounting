package imports

import (
	"context"
	"sync"
	"time"

	"github.com/Laisky/errors/v2"
	"github.com/google/uuid"
)

// Store defines import preview persistence operations required by the service layer.
type Store interface {
	ReplaceLegacyPreview(ctx context.Context, batch Batch) (Batch, error)
	SaveBatchIfAbsent(ctx context.Context, batch Batch) (Batch, bool, error)
	Batch(ctx context.Context, userID, batchID string) (Batch, error)
	BatchForBook(ctx context.Context, userID, batchID, bookID string) (Batch, error)
	BatchByHash(ctx context.Context, userID, source, sourceHash string) (Batch, error)
	ClaimForApply(ctx context.Context, userID, batchID, bookID string) (Batch, error)
	FinalizeApplied(ctx context.Context, request MarkAppliedRequest) (Batch, error)
	RevertToPreview(ctx context.Context, userID, batchID, bookID, claimID string) error
}

// MemoryStore keeps import batches in process for the initial preview implementation.
type MemoryStore struct {
	mu           sync.RWMutex
	batches      map[string]Batch
	byHash       map[string]string
	applications map[string]map[string]applicationState
}

// NewMemoryStore returns an empty in-memory import Store implementation.
func NewMemoryStore() *MemoryStore {
	return &MemoryStore{
		batches:      map[string]Batch{},
		byHash:       map[string]string{},
		applications: map[string]map[string]applicationState{},
	}
}

// SaveBatch receives an import batch and stores it by id and source hash.
func (s *MemoryStore) SaveBatch(_ context.Context, batch Batch) (Batch, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if len(s.applications[batch.ID]) > 0 {
		return Batch{}, errors.Wrap(ErrConflict, "cannot replace a used preview artifact")
	}
	if current, ok := s.batches[batch.ID]; ok && current.UserID != batch.UserID {
		return Batch{}, errors.Wrap(ErrNotFound, "import batch not found")
	}
	batch = cloneBatch(batch)
	batch.ClaimID = ""
	s.batches[batch.ID] = batch
	if batch.Status == BatchStatusApplied && batch.AppliedBookID != "" {
		s.setApplication(batch.ID, batch.AppliedBookID, legacyApplication(batch))
	}
	s.byHash[batchHashKey(batch.UserID, batch.Source, batch.SourceHash)] = batch.ID

	return cloneBatch(batch), nil
}

// SaveBatchIfAbsent atomically stores a batch only when no batch already exists
// for the same owner/source/hash, returning the existing batch otherwise. This
// closes the check-then-save race where two concurrent identical uploads would
// each create a batch and orphan one under the hash index.
func (s *MemoryStore) SaveBatchIfAbsent(_ context.Context, batch Batch) (Batch, bool, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	key := batchHashKey(batch.UserID, batch.Source, batch.SourceHash)
	if existingID, ok := s.byHash[key]; ok {
		return cloneBatch(s.batches[existingID]), false, nil
	}
	batch = artifactView(cloneBatch(batch))
	s.batches[batch.ID] = batch
	s.byHash[key] = batch.ID

	return cloneBatch(batch), true, nil
}

// ReplaceLegacyPreview atomically updates only the old un-applied v2 preview.
func (s *MemoryStore) ReplaceLegacyPreview(_ context.Context, batch Batch) (Batch, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	current, ok := s.batches[batch.ID]
	if !ok || current.UserID != batch.UserID {
		return Batch{}, ErrNotFound
	}
	if current.Status != BatchStatusPreview || current.ParserVersion != legacyParserVersion || len(s.applications[batch.ID]) > 0 {
		return Batch{}, ErrConflict
	}
	s.batches[batch.ID] = cloneBatch(batch)
	return cloneBatch(batch), nil
}

// Batch receives owner and batch id values and returns the matching batch.
func (s *MemoryStore) Batch(_ context.Context, userID string, batchID string) (Batch, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	batch, ok := s.batches[batchID]
	if !ok || batch.UserID != userID {
		return Batch{}, errors.Wrap(ErrNotFound, "import batch not found")
	}

	return cloneBatch(batch), nil
}

// BatchByHash receives owner, source, and hash values and returns the matching batch.
func (s *MemoryStore) BatchByHash(_ context.Context, userID string, source string, sourceHash string) (Batch, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	id, ok := s.byHash[batchHashKey(userID, source, sourceHash)]
	if !ok {
		return Batch{}, errors.Wrap(ErrNotFound, "import batch not found")
	}

	return cloneBatch(s.batches[id]), nil
}

type applicationState struct {
	Status      BatchStatus
	ClaimID     string
	EntryIDs    []string
	SkippedRows []AppliedSkippedRow
	AppliedAt   *time.Time
	UpdatedAt   time.Time
}

func legacyApplication(batch Batch) applicationState {
	return applicationState{Status: BatchStatusApplied, EntryIDs: append([]string(nil), batch.AppliedEntryIDs...), SkippedRows: cloneAppliedSkippedRows(batch.AppliedSkippedRows), AppliedAt: batch.AppliedAt, UpdatedAt: batch.UpdatedAt}
}

// artifactView removes deprecated batch-global application metadata from the public preview.
func artifactView(batch Batch) Batch {
	batch.Status = BatchStatusPreview
	batch.ClaimID = ""
	batch.AppliedBookID = ""
	batch.AppliedEntryIDs = nil
	batch.AppliedSkippedRows = nil
	batch.AppliedAt = nil
	return batch
}

func applicationView(batch Batch, bookID string, state applicationState, includeClaim bool) Batch {
	batch = artifactView(batch)
	if state.Status == "" {
		return batch
	}
	batch.Status = state.Status
	batch.UpdatedAt = state.UpdatedAt
	if includeClaim {
		batch.ClaimID = state.ClaimID
	}
	if state.Status == BatchStatusApplied {
		batch.AppliedBookID = bookID
		batch.AppliedEntryIDs = append([]string(nil), state.EntryIDs...)
		batch.AppliedSkippedRows = cloneAppliedSkippedRows(state.SkippedRows)
		if state.AppliedAt != nil {
			at := state.AppliedAt.UTC()
			batch.AppliedAt = &at
		}
	}
	return batch
}

func (s *MemoryStore) setApplication(batchID, bookID string, state applicationState) {
	if s.applications[batchID] == nil {
		s.applications[batchID] = map[string]applicationState{}
	}
	s.applications[batchID][bookID] = state
}

// BatchForBook returns the uploader's immutable preview with the specified destination's state.
func (s *MemoryStore) BatchForBook(_ context.Context, userID, batchID, bookID string) (Batch, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	batch, ok := s.batches[batchID]
	if !ok || batch.UserID != userID {
		return Batch{}, errors.Wrap(ErrNotFound, "import batch not found")
	}
	return applicationView(cloneBatch(batch), bookID, s.applications[batchID][bookID], false), nil
}

// ClaimForApply creates one exclusive per-destination claim and returns its private claim generation.
func (s *MemoryStore) ClaimForApply(_ context.Context, userID, batchID, bookID string) (Batch, error) {
	if bookID == "" {
		return Batch{}, errors.Wrap(ErrInvalidInput, "destination book id is required")
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	batch, ok := s.batches[batchID]
	if !ok || batch.UserID != userID {
		return Batch{}, errors.Wrap(ErrNotFound, "import batch not found")
	}
	if state, ok := s.applications[batchID][bookID]; ok {
		return Batch{}, errors.Wrapf(ErrConflict, "import application is %s", state.Status)
	}
	now := time.Now().UTC()
	state := applicationState{Status: BatchStatusApplying, ClaimID: uuid.NewString(), UpdatedAt: now}
	s.setApplication(batchID, bookID, state)
	return applicationView(cloneBatch(batch), bookID, state, true), nil
}

// FinalizeApplied transitions the exact claimed application to applied and records destination metadata.
func (s *MemoryStore) FinalizeApplied(_ context.Context, request MarkAppliedRequest) (Batch, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	batch, ok := s.batches[request.BatchID]
	if !ok || batch.UserID != request.Actor.UserID {
		return Batch{}, errors.Wrap(ErrNotFound, "import batch not found")
	}
	state := s.applications[request.BatchID][request.BookID]
	if state.Status != BatchStatusApplying || request.ClaimID == "" || state.ClaimID != request.ClaimID {
		return Batch{}, errors.Wrap(ErrConflict, "import application claim does not match")
	}
	now := time.Now().UTC()
	state = applicationState{Status: BatchStatusApplied, EntryIDs: append([]string(nil), request.EntryIDs...), SkippedRows: cloneAppliedSkippedRows(request.SkippedRows), AppliedAt: &now, UpdatedAt: now}
	s.setApplication(request.BatchID, request.BookID, state)
	return applicationView(cloneBatch(batch), request.BookID, state, false), nil
}

// RevertToPreview compensates only the matching in-flight claim; an old claimant cannot release a newer one.
func (s *MemoryStore) RevertToPreview(_ context.Context, userID, batchID, bookID, claimID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	batch, ok := s.batches[batchID]
	if !ok || batch.UserID != userID {
		return errors.Wrap(ErrNotFound, "import batch not found")
	}
	state := s.applications[batchID][bookID]
	if state.Status != BatchStatusApplying {
		return nil
	}
	if claimID == "" || state.ClaimID != claimID {
		return errors.Wrap(ErrConflict, "import application claim does not match")
	}
	delete(s.applications[batchID], bookID)
	return nil
}

// batchHashKey receives batch identity fields and returns a stable lookup key.
func batchHashKey(userID string, source string, sourceHash string) string {
	return userID + "\x00" + source + "\x00" + sourceHash
}

// cloneBatch receives an import batch and returns a detached copy.
func cloneBatch(batch Batch) Batch {
	batch.Rows = cloneRows(batch.Rows)
	batch.DetectedSchema.Columns = cloneStringMap(batch.DetectedSchema.Columns)
	batch.DetectedSchema.Missing = append([]string(nil), batch.DetectedSchema.Missing...)
	batch.Detected = cloneDetectedValues(batch.Detected)
	batch.AppliedEntryIDs = append([]string(nil), batch.AppliedEntryIDs...)
	batch.AppliedSkippedRows = cloneAppliedSkippedRows(batch.AppliedSkippedRows)
	if batch.AppliedAt != nil {
		appliedAt := batch.AppliedAt.UTC()
		batch.AppliedAt = &appliedAt
	}
	return batch
}

// cloneRows receives preview rows and returns detached copies.
func cloneRows(rows []PreviewRow) []PreviewRow {
	cloned := make([]PreviewRow, 0, len(rows))
	for _, row := range rows {
		row.Raw = cloneStringMap(row.Raw)
		row.Participants = append([]string(nil), row.Participants...)
		row.Tags = append([]string(nil), row.Tags...)
		row.Warnings = append([]string(nil), row.Warnings...)
		row.Errors = append([]string(nil), row.Errors...)
		cloned = append(cloned, row)
	}

	return cloned
}

// cloneStringMap receives a string map and returns a detached copy.
func cloneStringMap(values map[string]string) map[string]string {
	if values == nil {
		return nil
	}
	cloned := make(map[string]string, len(values))
	for key, value := range values {
		cloned[key] = value
	}

	return cloned
}

// cloneDetectedValues receives detected values and returns detached slices.
func cloneDetectedValues(values DetectedValues) DetectedValues {
	values.Books = append([]string(nil), values.Books...)
	values.Accounts = append([]string(nil), values.Accounts...)
	values.Categories = append([]string(nil), values.Categories...)
	values.Currencies = append([]string(nil), values.Currencies...)
	values.Members = append([]string(nil), values.Members...)
	values.Merchants = append([]string(nil), values.Merchants...)
	values.Tags = append([]string(nil), values.Tags...)
	return values
}

// cloneAppliedSkippedRows receives skipped row metadata and returns detached copies.
func cloneAppliedSkippedRows(rows []AppliedSkippedRow) []AppliedSkippedRow {
	return append([]AppliedSkippedRow(nil), rows...)
}
