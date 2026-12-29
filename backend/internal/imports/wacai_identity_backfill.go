package imports

import (
	"context"
	"database/sql"
	"encoding/json"

	"github.com/Laisky/Accounting/backend/internal/storage"
	"github.com/Laisky/errors/v2"
)

// backfillWacaiIdentities reconstructs legacy successful import-row claims from
// durable applied batch metadata. It does not inspect or modify current ledger
// entries, so edits and deletions remain intact. One transaction marks each
// batch only after its claims have been registered.
func (s *SQLRepository) backfillWacaiIdentities(ctx context.Context) error {
	for {
		found := false
		err := s.db.WithTx(ctx, func(tx storage.DBTX) error {
			var batchID, bookID string
			var applied, skipped jsonRaw
			err := tx.QueryRowContext(ctx, `SELECT id, applied_book_id, applied_entry_ids, applied_skipped_rows FROM import_batches WHERE source='wacai' AND status='applied' AND identity_backfilled=0 ORDER BY id LIMIT 1`).Scan(&batchID, &bookID, &applied, &skipped)
			if errors.Is(err, sql.ErrNoRows) {
				return nil
			}
			if err != nil {
				return errors.Wrap(err, "read legacy batch")
			}
			found = true
			var entryIDs []string
			var skippedRows []AppliedSkippedRow
			if err := json.Unmarshal(applied, &entryIDs); err != nil {
				return errors.Wrap(err, "decode legacy applied entries")
			}
			if err := json.Unmarshal(skipped, &skippedRows); err != nil {
				return errors.Wrap(err, "decode legacy skipped rows")
			}
			previews, err := func() ([]PreviewRow, error) {
				rows, err := tx.QueryContext(ctx, storage.Rebind(s.dialect, `SELECT data FROM import_rows WHERE batch_id=? ORDER BY row_number`), batchID)
				if err != nil {
					return nil, errors.Wrap(err, "read legacy import rows")
				}
				defer func() { _ = rows.Close() }()
				previews := []PreviewRow{}
				for rows.Next() {
					var data jsonRaw
					var row PreviewRow
					if err := rows.Scan(&data); err != nil {
						return nil, errors.Wrap(err, "scan legacy import row")
					}
					if err := json.Unmarshal(data, &row); err != nil {
						return nil, errors.Wrap(err, "decode legacy import row")
					}
					previews = append(previews, row)
				}
				if err := rows.Err(); err != nil {
					return nil, errors.Wrap(err, "iterate legacy import rows")
				}
				return previews, nil
			}()
			if err != nil {
				return err
			}
			skippedNumbers := make(map[int]bool, len(skippedRows))
			for _, row := range skippedRows {
				skippedNumbers[row.RowNumber] = true
			}
			identities := WacaiRowIdentities(previews)
			if len(previews)-len(skippedNumbers) != len(entryIDs) {
				// An inconsistent legacy batch cannot safely establish source
				// identities. Keep all its data and block further imports only
				// into this affected book; other workflows can still start.
				if _, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `UPDATE import_batches SET identity_backfilled=-1 WHERE id=?`), batchID); err != nil {
					return errors.Wrap(err, "mark inconsistent legacy import")
				}
				return nil
			}
			for _, row := range previews {
				if skippedNumbers[row.RowNumber] {
					continue
				}
				if _, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `INSERT INTO import_entry_keys (book_id,source_identity) VALUES (?,?) ON CONFLICT (book_id,source_identity) DO NOTHING`), bookID, identities[row.RowNumber]); err != nil {
					return errors.Wrap(err, "register legacy import identity")
				}
			}
			if _, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `UPDATE import_batches SET identity_backfilled=1 WHERE id=?`), batchID); err != nil {
				return errors.Wrap(err, "mark legacy import identity backfill")
			}
			return nil
		})
		if err != nil {
			return err
		}
		if !found {
			return nil
		}
	}
}
