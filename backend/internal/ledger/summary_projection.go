package ledger

import (
	"context"
	"strings"
	"time"

	"github.com/Laisky/Accounting/backend/internal/storage"
	"github.com/Laisky/errors/v2"
)

type summaryAmount struct {
	Type                                    EntryType
	AmountCents                             int64
	Currency, ExchangeRate, ValuationStatus string
	Informational, ExplicitTransfer         bool
	Count                                   int
}

// VisitSummaryAmounts groups only monetary facts, never raw transaction payloads.
// Each native currency/type is aggregated before any display conversion.
func (s *SQLRepository) VisitSummaryAmounts(ctx context.Context, bookID string, start, end time.Time, visit func(summaryAmount) error) error {
	query := `SELECT e.type,SUM(e.amount_cents),e.transaction_currency,'',e.informational,
 l.entry_id IS NOT NULL,CASE WHEN l.valuation_status='unknown' AND COALESCE(e.raw_source,'')='' AND l.fee_treatment='none' THEN '' ELSE COALESCE(l.valuation_status,'') END,COUNT(*)
 FROM entries e LEFT JOIN entry_transfer_legs l ON l.entry_id=e.id WHERE e.book_id=?`
	args := []any{bookID}
	if !start.IsZero() {
		query += " AND e.occurred_at>=?"
		args = append(args, start.UTC())
	}
	if !end.IsZero() {
		query += " AND e.occurred_at<?"
		args = append(args, end.UTC())
	}
	query += " GROUP BY e.type,e.transaction_currency,e.informational,l.entry_id IS NOT NULL,CASE WHEN l.valuation_status='unknown' AND COALESCE(e.raw_source,'')='' AND l.fee_treatment='none' THEN '' ELSE COALESCE(l.valuation_status,'') END"
	rows, err := s.db.SQLDB().QueryContext(ctx, storage.Rebind(s.dialect, query), args...) //nolint:gosec // fixed fragments, all values bound
	if err != nil {
		return errors.Wrap(err, "read grouped summary amounts")
	}
	defer func() { _ = rows.Close() }()
	for rows.Next() {
		var row summaryAmount
		if err = rows.Scan(&row.Type, &row.AmountCents, &row.Currency, &row.ExchangeRate, &row.Informational, &row.ExplicitTransfer, &row.ValuationStatus, &row.Count); err != nil {
			return errors.Wrap(err, "scan summary amount")
		}
		if err = visit(row); err != nil {
			return err
		}
	}
	return errors.Wrap(rows.Err(), "iterate grouped summary amounts")
}
func (s *MemoryStore) VisitSummaryAmounts(_ context.Context, bookID string, start, end time.Time, visit func(summaryAmount) error) error {
	s.mu.RLock()
	defer s.mu.RUnlock()
	groups := map[summaryAmount]summaryAmount{}
	for _, entry := range s.entries {
		if entry.BookID != bookID || !entryInRange(entry, start, end) {
			continue
		}
		row := summaryAmount{Type: entry.Type, Currency: entry.TransactionCurrency, Informational: entry.Informational, ExplicitTransfer: entry.TransferLegs != nil}
		if entry.TransferLegs != nil {
			row.ValuationStatus = entry.TransferLegs.ValuationStatus
			if row.ValuationStatus == ValuationUnknown && entry.RawSource == "" && !sourceOnlyTransfer(entry.TransferLegs) {
				row.ValuationStatus = ""
			}
		}
		total := groups[row]
		total.AmountCents += entry.AmountCents
		total.Count++
		groups[row] = total
	}
	for row, total := range groups {
		row.Count = total.Count
		row.AmountCents = total.AmountCents
		if err := visit(row); err != nil {
			return err
		}
	}
	return nil
}

// EntriesByIDs retrieves only receipt-specific IDs, in bounded parameter chunks.
func (s *SQLRepository) EntriesByIDs(ctx context.Context, bookID string, ids []string) ([]Entry, error) {
	result := []Entry{}
	for offset := 0; offset < len(ids); offset += 100 {
		chunk := ids[offset:min(offset+100, len(ids))]
		args := []any{bookID}
		for _, id := range chunk {
			args = append(args, id)
		}
		placeholders := strings.TrimSuffix(strings.Repeat("?,", len(chunk)), ",")
		rows, err := s.db.SQLDB().QueryContext(ctx, storage.Rebind(s.dialect, entryListSelect+" AND e.id IN ("+placeholders+")"), args...) //nolint:gosec // fixed placeholders and bound receipt IDs
		if err != nil {
			return nil, errors.Wrap(err, "read receipt entry IDs")
		}
		entries, err := s.scanEntries(rows)
		if err != nil {
			return nil, err
		}
		result = append(result, entries...)
	}
	return result, nil
}
func (s *MemoryStore) EntriesByIDs(_ context.Context, bookID string, ids []string) ([]Entry, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	requested := map[string]bool{}
	for _, id := range ids {
		requested[id] = true
	}
	result := []Entry{}
	for _, entry := range s.entries {
		if entry.BookID == bookID && requested[entry.ID] {
			result = append(result, cloneEntry(entry))
		}
	}
	return result, nil
}
