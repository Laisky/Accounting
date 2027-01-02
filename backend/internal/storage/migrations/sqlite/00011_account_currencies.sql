-- +goose Up
CREATE TABLE account_currencies (
 account_id text NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
 currency text NOT NULL,
 PRIMARY KEY (account_id,currency)
);
INSERT INTO account_currencies(account_id,currency) SELECT id,currency FROM accounts;
CREATE INDEX entries_book_category_account_idx ON entries(book_id, category_id, account_id);
-- +goose Down
DROP INDEX entries_book_category_account_idx;
DROP TABLE account_currencies;
