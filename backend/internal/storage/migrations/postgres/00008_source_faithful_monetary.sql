-- +goose Up
ALTER TABLE entries ADD COLUMN informational boolean NOT NULL DEFAULT false;
ALTER TABLE entries DROP CONSTRAINT entries_amount_positive_chk;
ALTER TABLE entries ADD CONSTRAINT entries_amount_source_chk CHECK ((NOT informational AND amount_cents>0) OR (informational AND amount_cents=0 AND raw_source<>''));
ALTER TABLE entries DROP CONSTRAINT entries_transfer_dest_chk;
ALTER TABLE entries ADD CONSTRAINT entries_transfer_dest_chk CHECK (informational OR type<>'transfer' OR destination_account_id IS NOT NULL);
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

-- +goose Down
-- Restore the pre-upgrade backup rather than discarding source facts.
-- +goose StatementBegin
DO $$
BEGIN
    RAISE EXCEPTION 'source-faithful monetary migration is forward only';
END;
$$;
-- +goose StatementEnd
