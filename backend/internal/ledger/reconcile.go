package ledger

import (
	"context"
	"time"

	"github.com/Laisky/errors/v2"
	"github.com/Laisky/zap"

	"github.com/Laisky/Accounting/backend/internal/logger"
	"github.com/Laisky/Accounting/backend/internal/storage"
)

// defaultReconcileInterval is used when a non-positive interval is supplied.
const defaultReconcileInterval = time.Hour

// BookReconciler runs the pure-SQL journal-imbalance check for one book. Only stores backed
// by the relational schema (SQLRepository) implement it; the in-memory store does not.
type BookReconciler interface {
	ReconcileBook(ctx context.Context, bookID string) (int, error)
}

// ReconcileBook checks each native posting against its original entry or explicit transfer leg.
// A faithful native journal returns 0; cross-currency transfers need not balance in one synthetic currency.
func (s *SQLRepository) ReconcileBook(ctx context.Context, bookID string) (int, error) {
	var mismatches int
	err := s.db.SQLDB().QueryRowContext(ctx, storage.Rebind(s.dialect, `
		SELECT COUNT(*) FROM (
		 SELECT j.entry_id FROM journal_entries j JOIN entries e ON e.id=j.entry_id
		 LEFT JOIN entry_transfer_legs l ON l.entry_id=e.id LEFT JOIN postings p ON p.journal_id=j.id
		 WHERE j.book_id=?
		 GROUP BY j.entry_id,e.account_id,e.destination_account_id,e.type,e.amount_cents,e.transaction_currency,l.source_amount_cents,l.source_currency,l.destination_amount_cents,l.destination_currency,l.fee_treatment,l.valuation_status
		 HAVING COUNT(p.id)<>2 OR SUM(CASE WHEN p.direction='debit' THEN 1 ELSE 0 END)<>1
		 OR SUM(CASE WHEN p.currency<>CASE WHEN l.source_amount_cents IS NOT NULL AND p.direction='debit' THEN l.destination_currency WHEN l.source_amount_cents IS NOT NULL THEN l.source_currency ELSE e.transaction_currency END
		 OR p.amount_cents<>CASE WHEN l.source_amount_cents IS NOT NULL AND p.direction='debit' THEN l.destination_amount_cents WHEN l.source_amount_cents IS NOT NULL THEN l.source_amount_cents ELSE e.amount_cents END
		 OR p.account_id<>CASE WHEN e.type='transfer' AND p.direction='debit' THEN e.destination_account_id ELSE e.account_id END
 OR p.valuation_status<>CASE WHEN l.fee_treatment='unclassified' THEN 'unknown' ELSE COALESCE(l.valuation_status,'known') END THEN 1 ELSE 0 END)>0
		 ) AS imbalanced_journals`), bookID).Scan(&mismatches)
	if err != nil {
		return 0, errors.Wrap(err, "reconcile book journals")
	}
	return mismatches, nil
}

// ReconcileBook runs the journal-imbalance check for one book when the underlying store
// supports it, returning 0 for stores (such as the in-memory store) that keep no postings.
func (s *Service) ReconcileBook(ctx context.Context, bookID string) (int, error) {
	reconciler, ok := s.store.(BookReconciler)
	if !ok {
		return 0, nil
	}
	return reconciler.ReconcileBook(ctx, bookID)
}

// StartPeriodicReconciliation launches a shutdown-aware loop that reconciles every book on the
// given interval, logging an Error and bumping the mismatch counter whenever a journal imbalance
// is found. It mirrors StartPeriodicExchangeRateUpdater: one immediate sweep, then ticker-driven
// sweeps until ctx is cancelled. It is a no-op for stores without posting support.
func (s *Service) StartPeriodicReconciliation(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = defaultReconcileInterval
	}
	if _, ok := s.store.(BookReconciler); !ok {
		return
	}
	go func() {
		s.reconcileAllBooks(ctx)
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				s.reconcileAllBooks(ctx)
			}
		}
	}()
}

// reconcileAllBooks sweeps every book once, recording metrics and logging any imbalance.
func (s *Service) reconcileAllBooks(ctx context.Context) {
	reconciler, ok := s.store.(BookReconciler)
	if !ok {
		return
	}
	recordReconciliationRun(ctx)
	log := logger.FromContext(ctx)

	books, err := s.store.Books(ctx)
	if err != nil {
		if log != nil {
			log.Error("reconciliation could not list books", logger.StorageFailureFields(err)...)
		}
		return
	}

	for _, book := range books {
		mismatches, err := reconciler.ReconcileBook(ctx, book.ID)
		if err != nil {
			if log != nil {
				log.Error("reconciliation query failed", logger.StorageFailureFields(err)...)
			}
			continue
		}
		if mismatches > 0 {
			recordReconciliationMismatch(ctx, "journal_imbalance", int64(mismatches))
			if log != nil {
				log.Error("ledger journal imbalance detected",
					zap.String("error_kind", "journal_imbalance"),
					zap.Int("mismatches", mismatches))
			}
		}
	}
}
