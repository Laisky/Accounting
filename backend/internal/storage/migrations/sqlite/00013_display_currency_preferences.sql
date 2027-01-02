-- +goose Up
ALTER TABLE users ADD COLUMN preferred_display_currencies text NOT NULL DEFAULT 'CNY,USD,CAD';
UPDATE users SET base_currency = 'USD' WHERE base_currency NOT IN ('CNY','USD','CAD');
-- +goose Down
ALTER TABLE users DROP COLUMN preferred_display_currencies;
