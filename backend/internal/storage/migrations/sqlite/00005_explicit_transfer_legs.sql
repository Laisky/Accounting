-- +goose Up
-- Native principal and frozen reporting valuation; absence retains legacy semantics.
CREATE TABLE entry_transfer_legs (
    entry_id TEXT PRIMARY KEY REFERENCES entries(id) ON DELETE CASCADE,
    source_amount_cents BIGINT NOT NULL CHECK (source_amount_cents > 0),
    source_currency TEXT NOT NULL CHECK (source_currency IN ('USD','EUR','CAD','CNY')),
    destination_amount_cents BIGINT NOT NULL CHECK (destination_amount_cents > 0),
    destination_currency TEXT NOT NULL CHECK (destination_currency IN ('USD','EUR','CAD','CNY')),
    reporting_amount_cents BIGINT NOT NULL CHECK (reporting_amount_cents > 0),
    reporting_currency TEXT NOT NULL CHECK (reporting_currency IN ('USD','EUR','CAD','CNY')),
    fee_treatment TEXT NOT NULL CHECK (fee_treatment = 'none'),
    CHECK (source_currency <> destination_currency OR source_amount_cents = destination_amount_cents),
    CHECK (reporting_currency <> source_currency OR reporting_amount_cents = source_amount_cents),
    CHECK (reporting_currency <> destination_currency OR reporting_amount_cents = destination_amount_cents)
);

-- +goose Down
-- A failed CHECK aborts the migration if any explicit transfer exists.
CREATE TEMP TABLE transfer_legs_down_guard (count_value INTEGER CHECK (count_value = 0));
INSERT INTO transfer_legs_down_guard SELECT COUNT(*) FROM entry_transfer_legs;
DROP TABLE transfer_legs_down_guard;
DROP TABLE entry_transfer_legs;
