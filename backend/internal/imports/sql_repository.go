package imports

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"
	"time"

	"github.com/Laisky/errors/v2"
	"github.com/google/uuid"

	"github.com/Laisky/Accounting/backend/internal/storage"
)

// importBatchColumns lists the import_batches columns in a fixed order shared by reads and writes.
const importBatchColumns = `id, user_id, source, filename, content_type, source_hash, parser_version, ` +
	`status, detected_schema, detected, error_count, warning_count, applied_book_id, ` +
	`applied_entry_ids, applied_skipped_rows, applied_at, created_at, updated_at`

// SQLRepository persists import preview batches in the relational core schema.
type SQLRepository struct {
	db      *storage.DB
	dialect string
}

// NewSQLRepository receives a migrated storage database and returns a relational import Store.
func NewSQLRepository(db *storage.DB) (*SQLRepository, error) {
	if db == nil || db.SQLDB() == nil {
		return nil, errors.WithStack(errors.New("storage database is nil"))
	}
	repo := &SQLRepository{db: db, dialect: db.Dialect()}
	if err := repo.backfillWacaiIdentities(context.Background()); err != nil {
		return nil, errors.Wrap(err, "backfill Wacai source identities")
	}
	return repo, nil
}

// SaveBatch receives an import batch and upserts it along with its preview rows in one transaction.
func (s *SQLRepository) SaveBatch(ctx context.Context, batch Batch) (Batch, error) {
	batch = cloneBatch(batch)
	batch.ClaimID = ""
	values, err := batchRowValues(batch)
	if err != nil {
		return Batch{}, err
	}
	if err := s.db.WithTx(ctx, func(tx storage.DBTX) error {
		// SaveBatch is retained for legacy fixture restoration; never replace a used artifact.
		var owner string
		loadErr := tx.QueryRowContext(ctx, storage.Rebind(s.dialect, `SELECT user_id FROM import_batches WHERE id=?`), batch.ID).Scan(&owner)
		if loadErr == nil {
			if owner != batch.UserID {
				return errors.Wrap(ErrNotFound, "import batch not found")
			}
			if err := s.lockBatch(ctx, tx, batch.UserID, batch.ID); err != nil {
				return errors.Wrap(err, "lock preview replacement")
			}
			var used bool
			if err := tx.QueryRowContext(ctx, storage.Rebind(s.dialect, `SELECT EXISTS(SELECT 1 FROM import_applications WHERE batch_id=?)`), batch.ID).Scan(&used); err != nil {
				return errors.Wrap(err, "check preview use")
			}
			if used {
				return errors.Wrap(ErrConflict, "cannot replace a used preview artifact")
			}
		} else if !errors.Is(loadErr, sql.ErrNoRows) {
			return errors.Wrap(loadErr, "read preview owner")
		}
		if err := s.upsertBatchRow(ctx, tx, values); err != nil {
			return err
		}
		if err := s.replaceRows(ctx, tx, batch); err != nil {
			return errors.Wrap(err, "replace preview rows")
		}
		if batch.Status == BatchStatusApplied && batch.AppliedBookID != "" {
			if _, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `INSERT INTO import_applications(batch_id,book_id,status,applied_entry_ids,applied_skipped_rows,applied_at,updated_at)
			SELECT id,applied_book_id,'applied',applied_entry_ids,applied_skipped_rows,applied_at,updated_at FROM import_batches WHERE id=?`), batch.ID); err != nil {
				return errors.Wrap(err, "record restored legacy application")
			}
		}
		return nil
	}); err != nil {
		return Batch{}, err
	}
	return cloneBatch(batch), nil
}

// ReplaceLegacyPreview updates rows and metadata with a preview-only parser-version CAS.
func (s *SQLRepository) ReplaceLegacyPreview(ctx context.Context, batch Batch) (Batch, error) {
	schema, err := json.Marshal(batch.DetectedSchema)
	if err != nil {
		return Batch{}, errors.Wrap(err, "encode detected schema")
	}
	detected, err := json.Marshal(batch.Detected)
	if err != nil {
		return Batch{}, errors.Wrap(err, "encode detected values")
	}
	if err := s.db.WithTx(ctx, func(tx storage.DBTX) error {
		if err := s.lockBatch(ctx, tx, batch.UserID, batch.ID); err != nil {
			return errors.Wrap(err, "lock legacy preview")
		}
		result, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `UPDATE import_batches SET parser_version=?,detected_schema=?,detected=?,warning_count=?,error_count=?,updated_at=? WHERE id=? AND user_id=? AND source_hash=? AND status='preview' AND parser_version=? AND NOT EXISTS(SELECT 1 FROM import_applications WHERE batch_id=import_batches.id)`), batch.ParserVersion, string(schema), string(detected), batch.WarningCount, batch.ErrorCount, batch.UpdatedAt, batch.ID, batch.UserID, batch.SourceHash, legacyParserVersion)
		if err != nil {
			return errors.Wrap(err, "replace legacy preview")
		}
		n, err := result.RowsAffected()
		if err != nil {
			return errors.Wrap(err, "read replaced preview count")
		}
		if n != 1 {
			return ErrConflict
		}
		return s.replaceRows(ctx, tx, batch)
	}); err != nil {
		return Batch{}, err
	}
	return cloneBatch(batch), nil
}

// SaveBatchIfAbsent atomically stores a batch only when no batch already exists for the same
// owner/source/hash, returning the existing batch otherwise. It relies on the
// UNIQUE(user_id, source_hash) constraint to close the check-then-save race.
func (s *SQLRepository) SaveBatchIfAbsent(ctx context.Context, batch Batch) (Batch, bool, error) {
	existing, err := s.batchByHash(ctx, batch.UserID, batch.Source, batch.SourceHash)
	if err == nil {
		return cloneBatch(existing), false, nil
	}
	if !errors.Is(err, ErrNotFound) {
		return Batch{}, false, errors.Wrap(err, "load import batch by hash")
	}

	batch = artifactView(cloneBatch(batch))
	values, err := batchRowValues(batch)
	if err != nil {
		return Batch{}, false, err
	}
	insertErr := s.db.WithTx(ctx, func(tx storage.DBTX) error {
		if err := s.insertBatchRow(ctx, tx, values); err != nil {
			return err
		}
		return s.insertRows(ctx, tx, batch)
	})
	if insertErr != nil {
		if existing, lookupErr := s.batchByHash(ctx, batch.UserID, batch.Source, batch.SourceHash); lookupErr == nil {
			return cloneBatch(existing), false, nil
		}
		return Batch{}, false, errors.Wrap(insertErr, "insert import batch")
	}
	return cloneBatch(batch), true, nil
}

// Batch receives owner and batch id values and returns the stored preview, including legacy global state for migration.
func (s *SQLRepository) Batch(ctx context.Context, userID, batchID string) (Batch, error) {
	return s.loadBatch(ctx, s.db.SQLDB(), userID, batchID)
}

func (s *SQLRepository) loadBatch(ctx context.Context, runner storage.DBTX, userID, batchID string) (Batch, error) {
	query := storage.Rebind(s.dialect, `SELECT `+importBatchColumns+` FROM import_batches WHERE id=? AND user_id=?`)
	batch, err := s.scanBatchRow(runner.QueryRowContext(ctx, query, batchID, userID)) //nolint:gosec // compile-time column list, bound parameters
	if errors.Is(err, sql.ErrNoRows) {
		return Batch{}, errors.Wrap(ErrNotFound, "import batch not found")
	}
	if err != nil {
		return Batch{}, errors.Wrap(err, "load import batch")
	}
	rows, err := s.loadRowsWith(ctx, runner, batch.ID)
	if err != nil {
		return Batch{}, errors.Wrap(err, "load preview rows")
	}
	batch.Rows = rows
	return cloneBatch(batch), nil
}

// BatchForBook loads the uploader's source preview and only the selected book's application metadata.
func (s *SQLRepository) BatchForBook(ctx context.Context, userID, batchID, bookID string) (Batch, error) {
	var result Batch
	err := s.db.WithTx(ctx, func(tx storage.DBTX) error {
		batch, err := s.loadBatch(ctx, tx, userID, batchID)
		if err != nil {
			return errors.Wrap(err, "load application preview")
		}
		state, err := s.application(ctx, tx, batchID, bookID)
		if err != nil {
			return errors.Wrap(err, "load application state")
		}
		result = applicationView(batch, bookID, state, false)
		return nil
	})
	if err != nil {
		return Batch{}, errors.Wrap(err, "load book application")
	}
	return result, nil
}

// BatchByHash receives owner, source, and hash values and returns the matching batch with its rows.
func (s *SQLRepository) BatchByHash(ctx context.Context, userID string, source string, sourceHash string) (Batch, error) {
	batch, err := s.batchByHash(ctx, userID, source, sourceHash)
	if err != nil {
		return Batch{}, err
	}
	return cloneBatch(batch), nil
}

// batchByHash loads a batch and its rows keyed on owner/source/hash, returning ErrNotFound when absent.
func (s *SQLRepository) batchByHash(ctx context.Context, userID string, source string, sourceHash string) (Batch, error) {
	query := storage.Rebind(s.dialect, `SELECT `+importBatchColumns+` FROM import_batches WHERE user_id = ? AND source = ? AND source_hash = ?`)
	row := s.db.SQLDB().QueryRowContext(ctx, query, userID, source, sourceHash) //nolint:gosec // column list is a compile-time constant; every value is parameterized
	batch, err := s.scanBatchRow(row)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return Batch{}, errors.Wrap(ErrNotFound, "import batch not found")
		}
		return Batch{}, errors.Wrap(err, "load import batch by hash")
	}
	rows, err := s.loadRows(ctx, batch.ID)
	if err != nil {
		return Batch{}, err
	}
	batch.Rows = rows
	return batch, nil
}

// lockBatch takes a short parent-row lock shared with the legacy preview replacement transaction.
// The write changes no artifact value; it serializes only the claim/repair decision, not posting work.
func (s *SQLRepository) lockBatch(ctx context.Context, tx storage.DBTX, userID, batchID string) error {
	res, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `UPDATE import_batches SET updated_at=updated_at WHERE id=? AND user_id=?`), batchID, userID)
	if err != nil {
		return errors.Wrap(err, "lock import artifact")
	}
	count, err := res.RowsAffected()
	if err != nil {
		return errors.Wrap(err, "read artifact lock result")
	}
	if count != 1 {
		return errors.Wrap(ErrNotFound, "import batch not found")
	}
	return nil
}

func (s *SQLRepository) application(ctx context.Context, tx storage.DBTX, batchID, bookID string) (applicationState, error) {
	var state applicationState
	var ids, skips jsonRaw
	var at importNullableTime
	err := tx.QueryRowContext(ctx, storage.Rebind(s.dialect, `SELECT status,claim_id,applied_entry_ids,applied_skipped_rows,applied_at,updated_at FROM import_applications WHERE batch_id=? AND book_id=?`), batchID, bookID).Scan(&state.Status, &state.ClaimID, &ids, &skips, &at, (*importSQLTime)(&state.UpdatedAt))
	if errors.Is(err, sql.ErrNoRows) {
		return applicationState{}, nil
	}
	if err != nil {
		return applicationState{}, errors.Wrap(err, "read import application")
	}
	if err := json.Unmarshal(ids, &state.EntryIDs); err != nil {
		return applicationState{}, errors.Wrap(err, "decode application entry ids")
	}
	if err := json.Unmarshal(skips, &state.SkippedRows); err != nil {
		return applicationState{}, errors.Wrap(err, "decode application skipped rows")
	}
	if at.Valid {
		state.AppliedAt = &at.Time
	}
	return state, nil
}

// ClaimForApply atomically creates one exclusive application for the selected destination.
func (s *SQLRepository) ClaimForApply(ctx context.Context, userID, batchID, bookID string) (Batch, error) {
	var result Batch
	err := s.db.WithTx(ctx, func(tx storage.DBTX) error {
		if err := s.lockBatch(ctx, tx, userID, batchID); err != nil {
			return errors.Wrap(err, "claim import artifact")
		}
		var bookExists bool
		if err := tx.QueryRowContext(ctx, storage.Rebind(s.dialect, `SELECT EXISTS(SELECT 1 FROM books WHERE id=?)`), bookID).Scan(&bookExists); err != nil {
			return errors.Wrap(err, "check application book")
		}
		if !bookExists {
			return errors.Wrap(ErrNotFound, "destination book not found")
		}
		state := applicationState{Status: BatchStatusApplying, ClaimID: uuid.NewString(), UpdatedAt: time.Now().UTC()}
		res, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `INSERT INTO import_applications(batch_id,book_id,status,claim_id,updated_at)
		VALUES (?,?,'applying',?,?) ON CONFLICT(batch_id,book_id) DO NOTHING`), batchID, bookID, state.ClaimID, state.UpdatedAt)
		if err != nil {
			return errors.Wrap(err, "claim book application")
		}
		count, err := res.RowsAffected()
		if err != nil {
			return errors.Wrap(err, "read application claim result")
		}
		if count != 1 {
			return errors.Wrap(ErrConflict, "book application already claimed or applied")
		}
		batch, err := s.loadBatch(ctx, tx, userID, batchID)
		if err != nil {
			return errors.Wrap(err, "load claimed preview")
		}
		result = applicationView(batch, bookID, state, true)
		return nil
	})
	if err != nil {
		return Batch{}, errors.Wrap(err, "claim book application transaction")
	}
	return result, nil
}

// FinalizeApplied records commit metadata only for the exact private claim generation and book.
func (s *SQLRepository) FinalizeApplied(ctx context.Context, request MarkAppliedRequest) (Batch, error) {
	entryIDs, err := json.Marshal(request.EntryIDs)
	if err != nil {
		return Batch{}, errors.Wrap(err, "encode applied entry ids")
	}
	skips, err := json.Marshal(cloneAppliedSkippedRows(request.SkippedRows))
	if err != nil {
		return Batch{}, errors.Wrap(err, "encode applied skipped rows")
	}
	var result Batch
	err = s.db.WithTx(ctx, func(tx storage.DBTX) error {
		if err := s.lockBatch(ctx, tx, request.Actor.UserID, request.BatchID); err != nil {
			return errors.Wrap(err, "finalize import artifact")
		}
		if request.ClaimID == "" {
			return errors.Wrap(ErrConflict, "application claim is required")
		}
		now := time.Now().UTC()
		res, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `UPDATE import_applications SET status='applied',claim_id='',applied_entry_ids=?,applied_skipped_rows=?,applied_at=?,updated_at=?
		WHERE batch_id=? AND book_id=? AND status='applying' AND claim_id=?`), string(entryIDs), string(skips), now, now, request.BatchID, request.BookID, request.ClaimID)
		if err != nil {
			return errors.Wrap(err, "finalize book application")
		}
		count, err := res.RowsAffected()
		if err != nil {
			return errors.Wrap(err, "read application finalize result")
		}
		if count != 1 {
			return errors.Wrap(ErrConflict, "import application claim does not match")
		}
		batch, err := s.loadBatch(ctx, tx, request.Actor.UserID, request.BatchID)
		if err != nil {
			return errors.Wrap(err, "load finalized preview")
		}
		state := applicationState{Status: BatchStatusApplied, EntryIDs: request.EntryIDs, SkippedRows: request.SkippedRows, AppliedAt: &now, UpdatedAt: now}
		result = applicationView(batch, request.BookID, state, false)
		return nil
	})
	if err != nil {
		return Batch{}, errors.Wrap(err, "finalize book application transaction")
	}
	return result, nil
}

// RevertToPreview removes only the caller's in-flight generation, never a newer claim or a finalized application.
func (s *SQLRepository) RevertToPreview(ctx context.Context, userID, batchID, bookID, claimID string) error {
	return s.db.WithTx(ctx, func(tx storage.DBTX) error {
		if err := s.lockBatch(ctx, tx, userID, batchID); err != nil {
			return errors.Wrap(err, "revert import artifact")
		}
		res, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `DELETE FROM import_applications WHERE batch_id=? AND book_id=? AND status='applying' AND claim_id=?`), batchID, bookID, claimID)
		if err != nil {
			return errors.Wrap(err, "revert application claim")
		}
		count, err := res.RowsAffected()
		if err != nil {
			return errors.Wrap(err, "read application revert result")
		}
		if count == 0 {
			state, err := s.application(ctx, tx, batchID, bookID)
			if err != nil {
				return errors.Wrap(err, "read unreverted application")
			}
			if state.Status == BatchStatusApplying {
				return errors.Wrap(ErrConflict, "import application claim does not match")
			}
		}
		return nil
	})
}

// upsertBatchRow inserts or replaces the scalar batch row, keeping preview rows in import_rows.
func (s *SQLRepository) upsertBatchRow(ctx context.Context, tx storage.DBTX, values []any) error {
	_, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `
		INSERT INTO import_batches (`+importBatchColumns+`)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT (id) DO UPDATE SET
			user_id = excluded.user_id,
			source = excluded.source,
			filename = excluded.filename,
			content_type = excluded.content_type,
			source_hash = excluded.source_hash,
			parser_version = excluded.parser_version,
			status = excluded.status,
			detected_schema = excluded.detected_schema,
			detected = excluded.detected,
			error_count = excluded.error_count,
			warning_count = excluded.warning_count,
			applied_book_id = excluded.applied_book_id,
			applied_entry_ids = excluded.applied_entry_ids,
			applied_skipped_rows = excluded.applied_skipped_rows,
			applied_at = excluded.applied_at,
			created_at = excluded.created_at,
			updated_at = excluded.updated_at`), values...)
	if err != nil {
		return errors.Wrap(err, "upsert import batch")
	}
	return nil
}

// insertBatchRow inserts the scalar batch row and lets the UNIQUE(user_id, source_hash) constraint reject duplicates.
func (s *SQLRepository) insertBatchRow(ctx context.Context, tx storage.DBTX, values []any) error {
	_, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `
		INSERT INTO import_batches (`+importBatchColumns+`)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`), values...)
	if err != nil {
		return errors.Wrap(err, "insert import batch")
	}
	return nil
}

// replaceRows deletes then reinserts the preview rows for a batch so SaveBatch stays authoritative.
func (s *SQLRepository) replaceRows(ctx context.Context, tx storage.DBTX, batch Batch) error {
	if _, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `
		DELETE FROM import_rows WHERE batch_id = ?`), batch.ID); err != nil {
		return errors.Wrap(err, "delete import rows")
	}
	return s.insertRows(ctx, tx, batch)
}

// insertRows persists each preview row into import_rows, one row per PreviewRow.
func (s *SQLRepository) insertRows(ctx context.Context, tx storage.DBTX, batch Batch) error {
	const chunkSize = 128
	for start := 0; start < len(batch.Rows); start += chunkSize {
		end := min(start+chunkSize, len(batch.Rows))
		args := make([]any, 0, (end-start)*5)
		for _, row := range batch.Rows[start:end] {
			data, err := json.Marshal(row)
			if err != nil {
				return errors.Wrap(err, "encode import row")
			}
			args = append(args, batch.ID, row.RowNumber, string(data), len(row.Errors), batch.CreatedAt)
		}
		query := storage.Rebind(s.dialect, `INSERT INTO import_rows (batch_id,row_number,data,error_count,created_at) VALUES `+strings.Repeat("(?,?,?,?,?),", end-start-1)+"(?,?,?,?,?)")
		if _, err := tx.ExecContext(ctx, query, args...); err != nil {
			return errors.Wrap(err, "insert import rows")
		} //nolint:gosec // fixed SQL identifiers, bounded placeholders, all values parameterized
	}
	return nil
}

// loadRows returns the preview rows for a batch ordered by row_number.
func (s *SQLRepository) loadRows(ctx context.Context, batchID string) ([]PreviewRow, error) {
	return s.loadRowsWith(ctx, s.db.SQLDB(), batchID)
}

func (s *SQLRepository) loadRowsWith(ctx context.Context, runner storage.DBTX, batchID string) ([]PreviewRow, error) {
	query := storage.Rebind(s.dialect, `SELECT data FROM import_rows WHERE batch_id = ? ORDER BY row_number ASC`)
	rows, err := runner.QueryContext(ctx, query, batchID) //nolint:gosec // static query; batch id is parameterized
	if err != nil {
		return nil, errors.Wrap(err, "list import rows")
	}
	defer func() { _ = rows.Close() }()

	previews := []PreviewRow{}
	for rows.Next() {
		var data jsonRaw
		if err := rows.Scan(&data); err != nil {
			return nil, errors.Wrap(err, "scan import row")
		}
		var preview PreviewRow
		if err := json.Unmarshal(data, &preview); err != nil {
			return nil, errors.Wrap(err, "decode import row")
		}
		previews = append(previews, preview)
	}
	if err := rows.Err(); err != nil {
		return nil, errors.Wrap(err, "iterate import rows")
	}
	return previews, nil
}

// scanRow abstracts *sql.Row and *sql.Rows for shared batch scanning.
type scanRow interface {
	Scan(dest ...any) error
}

// scanBatchRow scans one import_batches row into a Batch without its preview rows.
func (s *SQLRepository) scanBatchRow(row scanRow) (Batch, error) {
	var batch Batch
	var detectedSchema jsonRaw
	var detected jsonRaw
	var appliedEntryIDs jsonRaw
	var appliedSkippedRows jsonRaw
	var appliedBookID sql.NullString
	var appliedAt importNullableTime
	if err := row.Scan(
		&batch.ID, &batch.UserID, &batch.Source, &batch.Filename, &batch.ContentType, &batch.SourceHash,
		&batch.ParserVersion, &batch.Status, &detectedSchema, &detected, &batch.ErrorCount, &batch.WarningCount,
		&appliedBookID, &appliedEntryIDs, &appliedSkippedRows, &appliedAt,
		(*importSQLTime)(&batch.CreatedAt), (*importSQLTime)(&batch.UpdatedAt),
	); err != nil {
		return Batch{}, err
	}

	if err := json.Unmarshal(detectedSchema, &batch.DetectedSchema); err != nil {
		return Batch{}, errors.Wrap(err, "decode detected schema")
	}
	if err := json.Unmarshal(detected, &batch.Detected); err != nil {
		return Batch{}, errors.Wrap(err, "decode detected values")
	}
	if err := json.Unmarshal(appliedEntryIDs, &batch.AppliedEntryIDs); err != nil {
		return Batch{}, errors.Wrap(err, "decode applied entry ids")
	}
	if err := json.Unmarshal(appliedSkippedRows, &batch.AppliedSkippedRows); err != nil {
		return Batch{}, errors.Wrap(err, "decode applied skipped rows")
	}
	batch.AppliedBookID = appliedBookID.String
	if appliedAt.Valid {
		applied := appliedAt.Time.UTC()
		batch.AppliedAt = &applied
	}
	return batch, nil
}

// batchRowValues returns the ordered import_batches column values for one batch.
func batchRowValues(batch Batch) ([]any, error) {
	detectedSchema, err := json.Marshal(batch.DetectedSchema)
	if err != nil {
		return nil, errors.Wrap(err, "encode detected schema")
	}
	detected, err := json.Marshal(batch.Detected)
	if err != nil {
		return nil, errors.Wrap(err, "encode detected values")
	}
	appliedEntryIDs, err := json.Marshal(batch.AppliedEntryIDs)
	if err != nil {
		return nil, errors.Wrap(err, "encode applied entry ids")
	}
	appliedSkippedRows, err := json.Marshal(batch.AppliedSkippedRows)
	if err != nil {
		return nil, errors.Wrap(err, "encode applied skipped rows")
	}
	var appliedAt any
	if batch.AppliedAt != nil {
		appliedAt = batch.AppliedAt.UTC()
	}
	return []any{
		batch.ID, batch.UserID, batch.Source, batch.Filename, batch.ContentType, batch.SourceHash,
		batch.ParserVersion, string(batch.Status), string(detectedSchema), string(detected),
		batch.ErrorCount, batch.WarningCount, nullString(batch.AppliedBookID),
		string(appliedEntryIDs), string(appliedSkippedRows), appliedAt,
		batch.CreatedAt.UTC(), batch.UpdatedAt.UTC(),
	}, nil
}

// nullString returns a NULL-aware string parameter, treating empty as SQL NULL.
func nullString(value string) sql.NullString {
	return sql.NullString{String: value, Valid: value != ""}
}

// jsonRaw scans a JSON/JSONB column into raw bytes regardless of the driver's native representation.
type jsonRaw []byte

func (j *jsonRaw) Scan(src any) error {
	switch typed := src.(type) {
	case nil:
		*j = nil
	case []byte:
		*j = append([]byte(nil), typed...)
	case string:
		*j = []byte(typed)
	default:
		return errors.Errorf("unsupported json source %T", src)
	}
	return nil
}

// importSQLTime scans a timestamp column stored as time.Time, string, or bytes into UTC.
type importSQLTime time.Time

func (t *importSQLTime) Scan(src any) error {
	parsed, err := parseImportSQLTime(src)
	if err != nil {
		return err
	}
	*t = importSQLTime(parsed)
	return nil
}

// importNullableTime scans an optional timestamp column, tracking SQL NULL separately.
type importNullableTime struct {
	Time  time.Time
	Valid bool
}

func (t *importNullableTime) Scan(src any) error {
	if src == nil {
		t.Time = time.Time{}
		t.Valid = false
		return nil
	}
	parsed, err := parseImportSQLTime(src)
	if err != nil {
		return err
	}
	t.Time = parsed
	t.Valid = true
	return nil
}

func parseImportSQLTime(src any) (time.Time, error) {
	switch typed := src.(type) {
	case time.Time:
		return typed.UTC(), nil
	case string:
		return parseImportSQLTimeString(typed)
	case []byte:
		return parseImportSQLTimeString(string(typed))
	default:
		return time.Time{}, errors.Errorf("unsupported time source %T", src)
	}
}

func parseImportSQLTimeString(value string) (time.Time, error) {
	layouts := []string{
		time.RFC3339Nano,
		"2006-01-02 15:04:05Z07:00",
		"2006-01-02 15:04:05.999999999Z07:00",
		"2006-01-02 15:04:05.999999999-07:00",
		"2006-01-02 15:04:05.999999999",
		"2006-01-02 15:04:05",
	}
	var lastErr error
	for _, layout := range layouts {
		parsed, err := time.Parse(layout, value)
		if err == nil {
			return parsed.UTC(), nil
		}
		lastErr = err
	}
	return time.Time{}, errors.Wrapf(lastErr, "parse sql time %q", value)
}

var _ Store = (*SQLRepository)(nil)
