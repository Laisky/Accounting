-- +goose Up
CREATE TABLE import_entry_keys (
    book_id text NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    source_identity text NOT NULL,
    PRIMARY KEY (book_id, source_identity)
);
ALTER TABLE import_batches ADD COLUMN identity_backfilled integer NOT NULL DEFAULT 0;

-- +goose Down
ALTER TABLE import_batches DROP COLUMN identity_backfilled;
DROP TABLE import_entry_keys;
