package httpserver

import (
	"math"
	"math/big"
	"regexp"
	"strings"

	importsvc "github.com/Laisky/Accounting/backend/internal/imports"
	"github.com/Laisky/Accounting/backend/internal/ledger"
	"github.com/Laisky/errors/v2"
)

const maxWacaiMonetaryIssues = 500

// wacaiMonetaryIssue contains only the bounded authorized source evidence
// required to locate and review a truly unresolved row in the staged batch.
type wacaiMonetaryIssue struct {
	RowNumber      int    `json:"rowNumber"`
	Reason         string `json:"reason"`
	OccurredAt     string `json:"occurredAt"`
	SourceType     string `json:"sourceType"`
	SourceAmount   string `json:"sourceAmount"`
	SourceCurrency string `json:"sourceCurrency"`
	SourceAccount  string `json:"sourceAccount,omitempty"`
	Note           string `json:"note,omitempty"`
	Action         string `json:"action"`
}

func wacaiSourceLiteral(row importsvc.PreviewRow, schema importsvc.DetectedSchema, field, fallback string) string {
	if column, ok := schema.Columns[field]; ok {
		if value, ok := row.Raw[column]; ok {
			return value
		}
	}
	return fallback
}

func boundedWacaiEvidence(value string) string {
	runes := []rune(value)
	if len(runes) > 500 {
		return string(runes[:500])
	}
	return value
}

func (p *wacaiAccountPlan) addSourceMonetaryIssue(row importsvc.PreviewRow, schema importsvc.DetectedSchema, reason, action string) {
	p.addMonetaryReview(row.RowNumber, reason)
	if len(p.MonetaryIssues) >= maxWacaiMonetaryIssues {
		return
	}
	p.MonetaryIssues = append(p.MonetaryIssues, wacaiMonetaryIssue{
		RowNumber: row.RowNumber, Reason: reason, Action: action,
		OccurredAt:     boundedWacaiEvidence(wacaiSourceLiteral(row, schema, "occurredAt", row.OccurredAt)),
		SourceType:     boundedWacaiEvidence(wacaiSourceLiteral(row, schema, "type", row.Type)),
		SourceAmount:   boundedWacaiEvidence(wacaiSourceLiteral(row, schema, "amount", row.Amount)),
		SourceCurrency: boundedWacaiEvidence(wacaiSourceLiteral(row, schema, "currency", row.Currency)),
		SourceAccount:  boundedWacaiEvidence(wacaiSourceLiteral(row, schema, "account", row.Account)),
		Note:           boundedWacaiEvidence(row.Note),
	})
}

// Signed amount is converted to exact cents without floating point, implicit
// rounding, or changing the original row used to construct its durable identity.
func wacaiSignedAmountCents(raw string) (int64, error) {
	amount, ok := new(big.Rat).SetString(strings.ReplaceAll(strings.TrimSpace(raw), ",", ""))
	if !ok {
		return 0, errors.Wrap(ledger.ErrInvalidInput, "import amount requires review")
	}
	cents := new(big.Rat).Mul(amount, big.NewRat(100, 1))
	if !cents.IsInt() || !cents.Num().IsInt64() {
		return 0, errors.Wrap(ledger.ErrInvalidInput, "import amount precision or range requires review")
	}
	return cents.Num().Int64(), nil
}

type wacaiAmountClassification struct {
	entryType       ledger.EntryType
	amountCents     int64
	automaticRefund bool
	informational   bool
}

func classifyWacaiAmount(row importsvc.PreviewRow) (wacaiAmountClassification, error) {
	entryType, ok := importEntryType(row.Type)
	if !ok {
		return wacaiAmountClassification{}, errors.Wrap(ledger.ErrInvalidInput, "unsupported transaction type")
	}
	amount, err := wacaiSignedAmountCents(row.Amount)
	if err != nil {
		return wacaiAmountClassification{}, err
	}
	result := wacaiAmountClassification{entryType: entryType, amountCents: amount}
	switch {
	case amount == 0:
		result.informational = true
	case amount < 0:
		// Wacai uses a negative expense for an opposite-signed refund.
		// Other negative types have no established source interpretation.
		if entryType != ledger.EntryTypeExpense || amount == math.MinInt64 {
			return wacaiAmountClassification{}, errors.Wrap(ledger.ErrInvalidInput, "negative source amount requires review")
		}
		result.entryType = ledger.EntryTypeRefund
		result.amountCents = -amount
		result.automaticRefund = true
	}
	return result, nil
}

// Currency code markers require ASCII lexical boundaries, so e.g. CADENCE and
// USD123 do not imply a currency. Chinese aliases are exact written markers
// and may naturally be embedded adjacent to other Chinese characters.
var wacaiCurrencyMarkers = []struct {
	currency string
	ascii    *regexp.Regexp
	aliases  []string
}{
	{"CAD", regexp.MustCompile(`(?i)(^|[^a-z0-9])CAD([^a-z0-9]|$)`), []string{"加元", "加拿大元", "加币"}},
	{"CNY", regexp.MustCompile(`(?i)(^|[^a-z0-9])(CNY|RMB)([^a-z0-9]|$)`), []string{"人民币"}},
	{"USD", regexp.MustCompile(`(?i)(^|[^a-z0-9])USD([^a-z0-9]|$)`), []string{"美元", "美金"}},
	{"HKD", regexp.MustCompile(`(?i)(^|[^a-z0-9])HKD([^a-z0-9]|$)`), []string{"港币", "港元"}},
	{"JPY", regexp.MustCompile(`(?i)(^|[^a-z0-9])JPY([^a-z0-9]|$)`), []string{"日元", "日币"}},
	{"EUR", regexp.MustCompile(`(?i)(^|[^a-z0-9])EUR([^a-z0-9]|$)`), []string{"欧元"}},
}

func wacaiCurrencyMarker(label string) (currency string, conflict bool) {
	_, currency = wacaiAccountCurrencySuffix(label)
	for _, marker := range wacaiCurrencyMarkers {
		matched := marker.ascii.MatchString(label)
		for _, alias := range marker.aliases {
			matched = matched || strings.Contains(label, alias)
		}
		if !matched {
			continue
		}
		if currency != "" && currency != marker.currency {
			return "", true
		}
		currency = marker.currency
	}
	return currency, false
}

// A zero source row is informational only if any present signed native amounts
// are also exactly zero. Malformed or nonzero evidence requires review.
func wacaiZeroTransferConsistent(row importsvc.PreviewRow, schema importsvc.DetectedSchema) bool {
	raw := strings.TrimSpace(row.Raw[schema.Columns["account"]])
	if !strings.ContainsAny(raw, ":：") {
		return true
	}
	seenDebit, seenCredit := false, false
	for raw != "" {
		match := strictWacaiTransferLeg.FindStringSubmatch(raw)
		if len(match) != 3 {
			return false
		}
		amount, err := wacaiSignedAmountCents(match[2])
		if err != nil || amount != 0 {
			return false
		}
		if strings.HasPrefix(match[2], "-") {
			if seenDebit {
				return false
			}
			seenDebit = true
		} else {
			if seenCredit {
				return false
			}
			seenCredit = true
		}
		raw = strings.TrimSpace(raw[len(match[0]):])
	}
	return true
}

// automaticWacaiTransfer uses only complete, exact, opposite signed evidence
// with a matching source headline, unambiguous destination currency, and
// consistent source/destination labels. Destination currency must be explicit
// in the immutable source label, never inferred from mutable target-account
// inventory or amount ratios. The comparison valuation is known only when one
// observed native currency is the book reporting currency and not contradicted.
func automaticWacaiTransfer(row importsvc.PreviewRow, schema importsvc.DetectedSchema, reporting string) (*ledger.TransferLegs, bool) {
	evidence, ok := wacaiExactNativeEvidence(row, schema)
	amount, err := importAmountCents(row.Amount)
	if !ok || err != nil || evidence.source != amount {
		return nil, false
	}
	// A parser default is not explicit evidence for an otherwise unknown native currency.
	if row.Raw != nil && strings.TrimSpace(wacaiSourceLiteral(row, schema, "currency", "")) == "" {
		return nil, false
	}
	src, dst := wacaiAccountSides(row, schema, ledger.EntryTypeTransfer)
	if src.uncertain || dst.uncertain || src.name != evidence.sourceName || dst.name != evidence.destinationName {
		return nil, false
	}
	sourceMarker, conflict := wacaiCurrencyMarker(src.name)
	if conflict || sourceMarker != "" && sourceMarker != row.Currency {
		return nil, false
	}
	destination, conflict := wacaiCurrencyMarker(dst.name)
	if conflict {
		return nil, false
	}
	if destination == "" {
		// For equal, unmarked native legs the established ordinary transfer
		// path uses the source headline currency for BOTH accounts. Unequal
		// unmarked amounts require exact explicit user confirmation instead.
		return nil, false
	}
	// Equal same-currency transfers retain the ordinary existing representation.
	if destination == row.Currency && evidence.destination == evidence.source {
		return nil, false
	}
	legs := &ledger.TransferLegs{
		SourceAmountCents: evidence.source, SourceCurrency: row.Currency,
		DestinationAmountCents: evidence.destination, DestinationCurrency: destination,
		ReportingCurrency: reporting, ValuationStatus: "unknown", FeeTreatment: "unclassified",
	}
	if destination == row.Currency && evidence.destination != evidence.source {
		return legs, true
	}
	switch reporting {
	case row.Currency:
		legs.ReportingAmountCents = ledger.ReportingAmount(evidence.source)
		legs.ValuationStatus = "known"
	case destination:
		legs.ReportingAmountCents = ledger.ReportingAmount(evidence.destination)
		legs.ValuationStatus = "known"
	}
	return legs, true
}

// wacaiSingleSidedTransfer permits an unassigned nonphysical counterpart only
// when the file records exactly one signed leg matching its headline principal
// and an explicit source currency. Blank, malformed or contradictory transfers
// must retain their explicit-review behavior.
func wacaiSingleSidedTransfer(row importsvc.PreviewRow, schema importsvc.DetectedSchema, src, dst wacaiAccountSide) bool {
	if src.uncertain || dst.uncertain || (src.name == "") == (dst.name == "") || strings.TrimSpace(wacaiSourceLiteral(row, schema, "currency", "")) == "" {
		return false
	}
	raw := strings.TrimSpace(wacaiSourceLiteral(row, schema, "account", ""))
	match := strictWacaiTransferLeg.FindStringSubmatch(raw)
	if len(match) != 3 || len(match[0]) != len(raw) || wacaiTransferMonetaryReview(row, schema) {
		return false
	}
	return strings.HasPrefix(match[2], "-") == (src.name != "")
}
