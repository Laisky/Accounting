package ledger

import (
	"context"
	"strings"

	"github.com/Laisky/Accounting/backend/internal/storage"

	"github.com/Laisky/errors/v2"
)

const (
	// ValuationKnown indicates a positive, frozen reporting valuation.
	ValuationKnown = "known"
	// ValuationUnknown indicates exact native movements without an asserted reporting value.
	ValuationUnknown = "unknown"
	// FeeNone indicates the native legs are treated as principal without a separate fee.
	FeeNone = "none"
	// FeeUnclassified retains an unresolved difference without guessing a fee or exchange rate.
	FeeUnclassified = "unclassified"
)

// ReportingAmount returns a detached pointer to a known reporting valuation.
func ReportingAmount(cents int64) *int64 { return &cents }

// normalizeTransferLegs detaches the request and normalizes old known-only legs.
func normalizeTransferLegs(legs *TransferLegs) *TransferLegs {
	if legs == nil {
		return nil
	}
	cloned := *legs
	if legs.ReportingAmountCents != nil {
		cloned.ReportingAmountCents = ReportingAmount(*legs.ReportingAmountCents)
	}
	if cloned.ValuationStatus == "" && cloned.ReportingAmountCents != nil && cloned.FeeTreatment == FeeNone {
		cloned.ValuationStatus = ValuationKnown
	}
	return &cloned
}

// sourceOnlyTransfer identifies native facts allowed only from a trusted source.
func sourceOnlyTransfer(legs *TransferLegs) bool {
	return legs != nil && (legs.ValuationStatus == ValuationUnknown || legs.FeeTreatment == FeeUnclassified)
}

// validateTransferLegValues enforces native principal and explicit valuation, without inventing a fee.
func validateTransferLegValues(legs *TransferLegs, typ EntryType, sourceID, destID string, amount int64, transactionCurrency, accountCurrency, reportingCurrency, exchangeRate string) error {
	legs = normalizeTransferLegs(legs)
	if typ != EntryTypeTransfer || strings.TrimSpace(sourceID) == "" || strings.TrimSpace(destID) == "" || (strings.TrimSpace(sourceID) == strings.TrimSpace(destID) && legs.SourceCurrency == legs.DestinationCurrency) {
		return errors.Wrap(ErrInvalidInput, "explicit transfer requires distinct account/currency balances")
	}
	if legs.SourceAmountCents <= 0 || legs.DestinationAmountCents <= 0 ||
		!isSupportedCurrency(legs.SourceCurrency) || !isSupportedCurrency(legs.DestinationCurrency) || !isSupportedCurrency(legs.ReportingCurrency) {
		return errors.Wrap(ErrInvalidInput, "explicit transfer requires positive native amounts and supported currencies")
	}
	if amount != legs.SourceAmountCents || transactionCurrency != legs.SourceCurrency || accountCurrency != legs.SourceCurrency || reportingCurrency != legs.ReportingCurrency || strings.TrimSpace(exchangeRate) != "" {
		return errors.Wrap(ErrInvalidInput, "explicit transfer must mirror source amount and currencies; separate legacy exchangeRate is not allowed")
	}
	if legs.FeeTreatment != FeeNone && legs.FeeTreatment != FeeUnclassified {
		return errors.Wrap(ErrInvalidInput, "invalid transfer fee treatment")
	}
	if legs.FeeTreatment == FeeNone && legs.SourceCurrency == legs.DestinationCurrency && legs.SourceAmountCents != legs.DestinationAmountCents {
		return errors.Wrap(ErrInvalidInput, "same-currency principal mismatch requires unclassified source evidence")
	}
	switch legs.ValuationStatus {
	case ValuationUnknown:
		if legs.ReportingAmountCents != nil {
			return errors.Wrap(ErrInvalidInput, "unknown valuation must not assert a reporting amount")
		}
	case ValuationKnown:
		if legs.ReportingAmountCents == nil || *legs.ReportingAmountCents <= 0 {
			return errors.Wrap(ErrInvalidInput, "known valuation requires positive reporting amount")
		}
		if legs.ReportingCurrency == legs.SourceCurrency && *legs.ReportingAmountCents != legs.SourceAmountCents ||
			legs.ReportingCurrency == legs.DestinationCurrency && *legs.ReportingAmountCents != legs.DestinationAmountCents {
			return errors.Wrap(ErrInvalidInput, "reporting valuation conflicts with native principal")
		}
	default:
		return errors.Wrap(ErrInvalidInput, "invalid transfer valuation status")
	}
	return nil
}
func validateTransferLegAccounts(legs *TransferLegs, source, destination Account, reportingCurrency string) error {
	if !accountAllowsCurrency(source, legs.SourceCurrency) || !accountAllowsCurrency(destination, legs.DestinationCurrency) || reportingCurrency != legs.ReportingCurrency {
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
	l := normalizeTransferLegs(entry.TransferLegs)
	_, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `
 INSERT INTO entry_transfer_legs(entry_id,source_amount_cents,source_currency,destination_amount_cents,destination_currency,reporting_amount_cents,reporting_currency,fee_treatment,valuation_status)
 VALUES (?,?,?,?,?,?,?,?,?)
 ON CONFLICT(entry_id) DO UPDATE SET source_amount_cents=excluded.source_amount_cents,source_currency=excluded.source_currency,destination_amount_cents=excluded.destination_amount_cents,destination_currency=excluded.destination_currency,reporting_amount_cents=excluded.reporting_amount_cents,reporting_currency=excluded.reporting_currency,fee_treatment=excluded.fee_treatment,valuation_status=excluded.valuation_status
 `), entry.ID, l.SourceAmountCents, l.SourceCurrency, l.DestinationAmountCents, l.DestinationCurrency, l.ReportingAmountCents, l.ReportingCurrency, l.FeeTreatment, l.ValuationStatus)
	if err != nil {
		return errors.Wrap(err, "store explicit transfer legs")
	}
	return nil
}
