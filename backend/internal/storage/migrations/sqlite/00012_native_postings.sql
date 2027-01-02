-- +goose Up
-- Derived reporting/account FX is discarded. Entries and explicit legs are authoritative.
CREATE TABLE native_postings (
    id TEXT PRIMARY KEY,
    journal_id TEXT NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
    entry_id TEXT NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
    book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id),
    direction TEXT NOT NULL,
    amount_cents INTEGER NOT NULL,
    currency TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    valuation_status TEXT NOT NULL DEFAULT 'known' CHECK (valuation_status IN ('known','unknown')),
    CONSTRAINT postings_direction_chk CHECK (direction IN ('debit','credit')),
    CONSTRAINT postings_amount_positive_chk CHECK (amount_cents > 0)
);

INSERT INTO native_postings(id,journal_id,entry_id,book_id,account_id,direction,amount_cents,currency,occurred_at,created_at,valuation_status)
SELECT p.id,p.journal_id,p.entry_id,p.book_id,p.account_id,p.direction,
 CASE WHEN l.entry_id IS NOT NULL AND p.direction='debit' THEN l.destination_amount_cents WHEN l.entry_id IS NOT NULL THEN l.source_amount_cents ELSE e.amount_cents END,
 CASE WHEN l.entry_id IS NOT NULL AND p.direction='debit' THEN l.destination_currency WHEN l.entry_id IS NOT NULL THEN l.source_currency ELSE e.transaction_currency END,
 p.occurred_at,p.created_at,CASE WHEN l.fee_treatment='unclassified' THEN 'unknown' ELSE COALESCE(l.valuation_status,p.valuation_status) END
FROM postings p JOIN entries e ON e.id=p.entry_id LEFT JOIN entry_transfer_legs l ON l.entry_id=e.id;
CREATE TEMP TABLE native_postings_count_guard(n BIGINT CHECK(n=0));
INSERT INTO native_postings_count_guard SELECT (SELECT COUNT(*) FROM postings)-(SELECT COUNT(*) FROM native_postings);
DROP TABLE native_postings_count_guard;
DROP TABLE postings;
ALTER TABLE native_postings RENAME TO postings;
CREATE INDEX postings_journal_idx ON postings (journal_id);
CREATE INDEX postings_account_idx ON postings (account_id, occurred_at);
CREATE INDEX postings_book_idx ON postings (book_id);
CREATE INDEX postings_account_entry_direction_idx ON postings (account_id,entry_id,direction);
CREATE TABLE new_entry_transfer_legs (
    entry_id TEXT PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
    source_amount_cents BIGINT NOT NULL CHECK (source_amount_cents > 0),
    source_currency TEXT NOT NULL CHECK (source_currency IN ('USD','EUR','CAD','CNY','HKD','JPY')),
    destination_amount_cents BIGINT NOT NULL CHECK (destination_amount_cents > 0),
    destination_currency TEXT NOT NULL CHECK (destination_currency IN ('USD','EUR','CAD','CNY','HKD','JPY')),
    reporting_amount_cents BIGINT,
    reporting_currency TEXT NOT NULL CHECK (reporting_currency IN ('USD','EUR','CAD','CNY','HKD','JPY')),
    fee_treatment TEXT NOT NULL CHECK (fee_treatment IN ('none','unclassified')),
    valuation_status TEXT NOT NULL CHECK (valuation_status IN ('known','unknown')),
    CHECK ((valuation_status='known' AND reporting_amount_cents IS NOT NULL AND reporting_amount_cents>0) OR (valuation_status='unknown' AND reporting_amount_cents IS NULL)),
    CHECK (fee_treatment='unclassified' OR source_currency <> destination_currency OR source_amount_cents = destination_amount_cents),
    CHECK (valuation_status='unknown' OR reporting_currency <> source_currency OR reporting_amount_cents = source_amount_cents),
    CHECK (valuation_status='unknown' OR reporting_currency <> destination_currency OR reporting_amount_cents = destination_amount_cents)
);
INSERT INTO new_entry_transfer_legs(entry_id,source_amount_cents,source_currency,destination_amount_cents,destination_currency,reporting_amount_cents,reporting_currency,fee_treatment,valuation_status)
SELECT entry_id,source_amount_cents,source_currency,destination_amount_cents,destination_currency,reporting_amount_cents,reporting_currency,fee_treatment,valuation_status FROM entry_transfer_legs;
CREATE TEMP TABLE native_transfer_count_guard(n BIGINT CHECK(n=0));
INSERT INTO native_transfer_count_guard SELECT (SELECT COUNT(*) FROM entry_transfer_legs)-(SELECT COUNT(*) FROM new_entry_transfer_legs);
DROP TABLE native_transfer_count_guard;
DROP TABLE entry_transfer_legs;
ALTER TABLE new_entry_transfer_legs RENAME TO entry_transfer_legs;
-- +goose Down
CREATE TEMP TABLE native_postings_down_guard(violation INTEGER CHECK(violation=0));
INSERT INTO native_postings_down_guard VALUES (1);
