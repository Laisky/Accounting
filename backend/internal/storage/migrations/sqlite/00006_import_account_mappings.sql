-- +goose Up
CREATE TABLE import_account_mappings (
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    source_key TEXT NOT NULL,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    PRIMARY KEY(book_id, source_key)
);
CREATE INDEX import_account_mappings_account_idx ON import_account_mappings(account_id);

-- +goose Down
-- Preserve explicitly approved mapping choices on rollback.
CREATE TEMP TABLE import_account_mappings_down_guard (count_value INTEGER CHECK (count_value = 0));
INSERT INTO import_account_mappings_down_guard SELECT COUNT(*) FROM import_account_mappings;
DROP TABLE import_account_mappings_down_guard;
DROP TABLE import_account_mappings;
