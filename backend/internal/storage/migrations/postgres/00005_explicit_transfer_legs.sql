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
-- Never discard native principal evidence during a database rollback.
-- +goose StatementBegin
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM entry_transfer_legs) THEN
        RAISE EXCEPTION 'cannot downgrade explicit transfer legs with recorded transactions';
    END IF;
END;
$$;
-- +goose StatementEnd
DROP TABLE entry_transfer_legs;
