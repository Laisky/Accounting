-- +goose NO TRANSACTION
-- +goose Up
-- SQLite cannot ALTER CHECK constraints. Rebuild the parent table with foreign keys
-- disabled on the migration's single connection, retaining every child row and index.
PRAGMA foreign_keys=OFF;
BEGIN IMMEDIATE;
CREATE TABLE new_entries (
    id TEXT PRIMARY KEY,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    creator_user_id TEXT NOT NULL REFERENCES users(id),
    type TEXT NOT NULL,
    account_id TEXT REFERENCES accounts(id),
    destination_account_id TEXT REFERENCES accounts(id),
    category_id TEXT REFERENCES categories(id),
    amount_cents INTEGER NOT NULL,
    informational INTEGER NOT NULL DEFAULT 0 CHECK (informational IN (0,1)),
    transaction_currency TEXT NOT NULL,
    account_currency TEXT NOT NULL,
    book_reporting_currency TEXT NOT NULL,
    exchange_rate TEXT NOT NULL DEFAULT '',
    occurred_at TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    merchant TEXT NOT NULL DEFAULT '',
    tags TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(tags)),
    raw_source TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    CONSTRAINT entries_amount_source_chk CHECK ((informational=0 AND amount_cents>0) OR (informational=1 AND amount_cents=0 AND raw_source<>'')),
    CONSTRAINT entries_type_chk CHECK (type IN ('expense','income','transfer','refund','reimbursement','borrow','lend','repayment')),
    CONSTRAINT entries_transfer_dest_chk CHECK (informational=1 OR type <> 'transfer' OR destination_account_id IS NOT NULL)
);
INSERT INTO new_entries(id,book_id,creator_user_id,type,account_id,destination_account_id,category_id,amount_cents,transaction_currency,account_currency,book_reporting_currency,exchange_rate,occurred_at,note,merchant,tags,raw_source,created_at,updated_at,informational)
SELECT id,book_id,creator_user_id,type,account_id,destination_account_id,category_id,amount_cents,transaction_currency,account_currency,book_reporting_currency,exchange_rate,occurred_at,note,merchant,tags,raw_source,created_at,updated_at,0 FROM entries;
DROP TABLE entries;
ALTER TABLE new_entries RENAME TO entries;
CREATE INDEX entries_book_keyset_idx ON entries(book_id,occurred_at DESC,id DESC);
CREATE INDEX entries_account_idx ON entries(account_id);
CREATE UNIQUE INDEX entries_book_id_id_idx ON entries(book_id,id);

ALTER TABLE postings ADD COLUMN valuation_status TEXT NOT NULL DEFAULT 'known' CHECK (valuation_status IN ('known','unknown') AND (valuation_status='known' OR reporting_cents=0));
CREATE TABLE new_entry_transfer_legs (
    entry_id TEXT PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
    source_amount_cents BIGINT NOT NULL CHECK (source_amount_cents > 0),
    source_currency TEXT NOT NULL CHECK (source_currency IN ('USD','EUR','CAD','CNY')),
    destination_amount_cents BIGINT NOT NULL CHECK (destination_amount_cents > 0),
    destination_currency TEXT NOT NULL CHECK (destination_currency IN ('USD','EUR','CAD','CNY')),
    reporting_amount_cents BIGINT,
    reporting_currency TEXT NOT NULL CHECK (reporting_currency IN ('USD','EUR','CAD','CNY')),
    fee_treatment TEXT NOT NULL CHECK (fee_treatment IN ('none','unclassified')),
    valuation_status TEXT NOT NULL CHECK (valuation_status IN ('known','unknown')),
    CHECK ((valuation_status='known' AND reporting_amount_cents IS NOT NULL AND reporting_amount_cents>0) OR (valuation_status='unknown' AND reporting_amount_cents IS NULL)),
    CHECK (fee_treatment='unclassified' OR source_currency <> destination_currency OR source_amount_cents = destination_amount_cents),
    CHECK (valuation_status='unknown' OR reporting_currency <> source_currency OR reporting_amount_cents = source_amount_cents),
    CHECK (valuation_status='unknown' OR reporting_currency <> destination_currency OR reporting_amount_cents = destination_amount_cents)
);
INSERT INTO new_entry_transfer_legs(entry_id,source_amount_cents,source_currency,destination_amount_cents,destination_currency,reporting_amount_cents,reporting_currency,fee_treatment,valuation_status)
SELECT entry_id,source_amount_cents,source_currency,destination_amount_cents,destination_currency,reporting_amount_cents,reporting_currency,fee_treatment,'known' FROM entry_transfer_legs;
DROP TABLE entry_transfer_legs;
ALTER TABLE new_entry_transfer_legs RENAME TO entry_transfer_legs;

CREATE TEMP TABLE source_monetary_fk_guard(violations INTEGER CHECK(violations=0));
INSERT INTO source_monetary_fk_guard SELECT COUNT(*) FROM pragma_foreign_key_check;
DROP TABLE source_monetary_fk_guard;
COMMIT;
PRAGMA foreign_keys=ON;

-- +goose Down
-- Refuse destructive downgrade; use the verified pre-upgrade backup instead.
CREATE TEMP TABLE source_monetary_down_guard(violation INTEGER CHECK(violation=0));
INSERT INTO source_monetary_down_guard VALUES (1);
