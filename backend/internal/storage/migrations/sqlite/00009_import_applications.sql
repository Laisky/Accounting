-- +goose Up
-- A reusable source preview is uploader-owned. Only its application is book-scoped.
CREATE TABLE import_applications (
    batch_id TEXT NOT NULL REFERENCES import_batches(id) ON DELETE CASCADE,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK (status IN ('applying','applied')),
    claim_id TEXT NOT NULL DEFAULT '',
    applied_entry_ids TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(applied_entry_ids)),
    applied_skipped_rows TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(applied_skipped_rows)),
    applied_at TEXT,
    updated_at TEXT NOT NULL,
    PRIMARY KEY(batch_id,book_id),
    CHECK (status <> 'applying' OR claim_id <> '')
);
CREATE INDEX import_applications_book_idx ON import_applications(book_id);

-- Keep historical batches intact for the legacy source-identity reconstruction.
-- The old global state knows a destination only after successful application.
INSERT INTO import_applications(batch_id,book_id,status,applied_entry_ids,applied_skipped_rows,applied_at,updated_at)
SELECT id,applied_book_id,'applied',applied_entry_ids,applied_skipped_rows,applied_at,updated_at
FROM import_batches WHERE status='applied' AND applied_book_id IS NOT NULL;

-- +goose Down
-- Multiple destination applications cannot be represented by the old global state.
CREATE TEMP TABLE import_application_down_guard (count_value INTEGER CHECK(count_value=0));
INSERT INTO import_application_down_guard SELECT COUNT(*) FROM import_applications;
DROP TABLE import_application_down_guard;
DROP TABLE import_applications;
