-- +goose Up
-- Match the real account posting by all three join keys. The date-oriented
-- account index otherwise rescans the account's postings for every entry.
CREATE INDEX postings_account_entry_direction_idx ON postings (account_id, entry_id, direction);

-- +goose Down
DROP INDEX postings_account_entry_direction_idx;
