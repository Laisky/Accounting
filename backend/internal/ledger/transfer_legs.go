package ledger

import (
	"context"
	"strings"

	"github.com/Laisky/Accounting/backend/internal/storage"

	"github.com/Laisky/errors/v2"
)

// validateTransferLegValues enforces explicit principal and valuation, without consulting
// today's exchange rates. Legacy amount/currency remain the source principal mirror.
func validateTransferLegValues(legs *TransferLegs, typ EntryType, sourceID, destID string, amount int64, transactionCurrency, accountCurrency, reportingCurrency, exchangeRate string) error {
	if typ != EntryTypeTransfer || strings.TrimSpace(sourceID) == "" || strings.TrimSpace(destID) == "" || strings.TrimSpace(sourceID) == strings.TrimSpace(destID) {
		return errors.Wrap(ErrInvalidInput, "explicit transfer requires distinct source and destination accounts")
	}
	if legs.SourceAmountCents <= 0 || legs.DestinationAmountCents <= 0 || legs.ReportingAmountCents <= 0 ||
		!isSupportedCurrency(legs.SourceCurrency) || !isSupportedCurrency(legs.DestinationCurrency) || !isSupportedCurrency(legs.ReportingCurrency) {
		return errors.Wrap(ErrInvalidInput, "explicit transfer requires positive amounts and supported currencies")
	}
	if amount != legs.SourceAmountCents || transactionCurrency != legs.SourceCurrency || accountCurrency != legs.SourceCurrency || reportingCurrency != legs.ReportingCurrency || strings.TrimSpace(exchangeRate) != "" {
		return errors.Wrap(ErrInvalidInput, "explicit transfer must mirror source amount and currencies; separate legacy exchangeRate is not allowed")
	}
	if legs.FeeTreatment != "none" {
		return errors.Wrap(ErrInvalidInput, "fee-bearing or unclassified transfer requires a separately resolved expense")
	}
	if legs.SourceCurrency == legs.DestinationCurrency && legs.SourceAmountCents != legs.DestinationAmountCents {
		return errors.Wrap(ErrInvalidInput, "same-currency principal mismatch requires explicit fee or adjustment resolution")
	}
	if legs.ReportingCurrency == legs.SourceCurrency && legs.ReportingAmountCents != legs.SourceAmountCents ||
		legs.ReportingCurrency == legs.DestinationCurrency && legs.ReportingAmountCents != legs.DestinationAmountCents {
		return errors.Wrap(ErrInvalidInput, "reporting valuation conflicts with native principal")
	}
	return nil
}
func validateTransferLegAccounts(legs *TransferLegs, source, destination Account, reportingCurrency string) error {
	if source.Currency != legs.SourceCurrency || destination.Currency != legs.DestinationCurrency || reportingCurrency != legs.ReportingCurrency {
		return errors.Wrap(ErrInvalidInput, "explicit transfer currencies must match the source, destination and reporting currencies")
	}
	return nil
}

// writeTransferLegs stores explicit native legs in the same transaction as the entry
// and journal. Old rows do not acquire a fabricated transfer leg record.
func (s *SQLRepository) writeTransferLegs(ctx context.Context, tx storage.DBTX, entry Entry) error {
	if entry.TransferLegs == nil {
		return nil
	}
	l := entry.TransferLegs
	_, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `
 INSERT INTO entry_transfer_legs(entry_id,source_amount_cents,source_currency,destination_amount_cents,destination_currency,reporting_amount_cents,reporting_currency,fee_treatment)
 VALUES (?,?,?,?,?,?,?,?)
 ON CONFLICT(entry_id) DO UPDATE SET source_amount_cents=excluded.source_amount_cents,source_currency=excluded.source_currency,destination_amount_cents=excluded.destination_amount_cents,destination_currency=excluded.destination_currency,reporting_amount_cents=excluded.reporting_amount_cents,reporting_currency=excluded.reporting_currency,fee_treatment=excluded.fee_treatment
 `), entry.ID, l.SourceAmountCents, l.SourceCurrency, l.DestinationAmountCents, l.DestinationCurrency, l.ReportingAmountCents, l.ReportingCurrency, l.FeeTreatment)
	if err != nil {
		return errors.Wrap(err, "store explicit transfer legs")
	}
	return nil
}
