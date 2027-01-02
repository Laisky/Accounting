package ledger

import (
	"context"
	"sync/atomic"
	"time"

	utils "github.com/Laisky/go-utils/v6"
	"golang.org/x/sync/singleflight"

	"github.com/Laisky/errors/v2"
	"github.com/Laisky/zap"

	"github.com/Laisky/Accounting/backend/internal/logger"
)

// Service owns ledger use cases and coordinates store access with policy checks.
type Service struct {
	store          Store
	reportCache    reportCache
	reportTTL      time.Duration
	reportRevision atomic.Uint64
	reportFlight   singleflight.Group
}

// NewService creates an in-memory ledger service for local development and initial API behavior.
func NewService() *Service {
	return NewServiceWithStore(NewMemoryStore(DemoSeedData()))
}

// NewServiceWithStore receives a ledger store and returns a Service that uses it.
func NewServiceWithStore(store Store) *Service {
	return &Service{
		store:       store,
		reportCache: utils.NewLruCache[reportCacheKey, reportCacheValue](128, 0),
		reportTTL:   5 * time.Minute,
	}
}

// Summary returns a default actor summary for compatibility with the initial unauthenticated scaffold.
func (s *Service) Summary(ctx context.Context) Summary {
	summary, err := s.BookSummary(ctx, SummaryRequest{
		Actor:  Actor{UserID: defaultUserID},
		BookID: defaultBookID,
	})
	if err != nil {
		log := logger.FromContext(ctx)
		if log != nil {
			log.Error("load default ledger summary", logger.StorageFailureFields(err)...)
		}

		return Summary{
			BookID:   defaultBookID,
			Currency: "USD",
		}
	}

	return summary
}

// BookSummary receives an actor and filters, verifies membership, and returns a book summary.
func (s *Service) BookSummary(ctx context.Context, request SummaryRequest) (Summary, error) {
	if request.Actor.UserID == "" {
		return Summary{}, errors.WithStack(errors.New("actor user id is required"))
	}
	if request.BookID == "" {
		return Summary{}, errors.WithStack(errors.New("book id is required"))
	}

	book, err := s.store.Book(ctx, request.BookID)
	if err != nil {
		return Summary{}, errors.Wrap(err, "load book")
	}

	member, err := s.store.Member(ctx, request.BookID, request.Actor.UserID)
	if err != nil {
		return Summary{}, errors.Wrapf(ErrAccessDenied, "authorize book summary for user %q", request.Actor.UserID)
	}

	categories, err := s.store.Categories(ctx, request.BookID)
	if err != nil {
		return Summary{}, errors.Wrap(err, "load categories")
	}

	accounts, err := s.visibleAccounts(ctx, request.Actor)
	if err != nil {
		return Summary{}, err
	}
	rates, _ := s.exchangeRateIndex(ctx) // Native summary remains available if display rates are missing.

	start, end := normalizeDateRange(request.StartDate, request.EndDate)
	summary := Summary{
		NativeAmounts: []NativeSummaryAmount{},
		BookID:        book.ID,
		BookName:      book.Name,
		Currency:      book.ReportingCurrency,
		Accounts:      accounts,
		Categories:    categories,
	}

	err = s.store.VisitSummaryAmounts(ctx, book.ID, start, end, func(row summaryAmount) error {
		count := row.Count
		summary.EntryCount += count
		if row.Informational {
			summary.InformationalCount += count
			return nil
		}
		if row.Type == EntryTypeTransfer {
			if row.ValuationStatus == ValuationUnknown {
				summary.UnknownValuationCount += count
			}
			summary.TransferCount += count
			return nil
		}
		summary.NativeAmounts = append(summary.NativeAmounts, NativeSummaryAmount{Type: row.Type, AmountCents: row.AmountCents, Currency: row.Currency, Count: count})
		converted, err := convertAmountCents(row.AmountCents, row.Currency, book.ReportingCurrency, "", rates)
		if err != nil {
			summary.UnknownValuationCount += count
			return nil //nolint:nilerr // Unknown rates are explicitly counted; keep native amounts and omit only unavailable valuation.
		}
		amountCents := converted
		switch row.Type {
		case EntryTypeIncome, EntryTypeBorrow:
			summary.IncomeCents += amountCents
			summary.BalanceCents += amountCents
		case EntryTypeExpense, EntryTypeLend:
			summary.ExpenseCents += amountCents
			summary.NetExpenseCents += amountCents
			summary.BalanceCents -= amountCents
		case EntryTypeRefund, EntryTypeReimbursement, EntryTypeRepayment:
			if row.Type == EntryTypeRefund {
				summary.NetExpenseCents -= amountCents
			}
			summary.RefundCents += amountCents
			summary.BalanceCents += amountCents
		case EntryTypeTransfer:
			summary.TransferCount += count
		}
		return nil
	})
	if err != nil {
		return Summary{}, errors.Wrap(err, "calculate book summary from monetary projection")
	}

	log := logger.FromContext(ctx)
	if log != nil {
		log.Debug("ledger summary calculated",
			zap.String("book_id", request.BookID),
			zap.String("actor_user_id", request.Actor.UserID),
			zap.String("role", string(member.Role)),
			zap.Int("entry_count", summary.EntryCount))
	}

	return summary, nil
}

// ExchangeRates receives a context and returns the current supported exchange-rate table.
func (s *Service) ExchangeRates(ctx context.Context) ([]ExchangeRate, error) {
	rates, err := s.store.ExchangeRates(ctx)
	if err != nil {
		return nil, errors.Wrap(err, "load exchange rates")
	}
	if len(rates) == 0 {
		return defaultExchangeRates(time.Now().UTC()), nil
	}

	return normalizeExchangeRates(rates), nil
}

// EntryMutationPolicy receives an actor and entry id and returns the allowed mutation operations.
func (s *Service) EntryMutationPolicy(ctx context.Context, actor Actor, bookID string, entryID string) (MutationPolicy, error) {
	if actor.UserID == "" {
		return MutationPolicy{}, errors.WithStack(errors.New("actor user id is required"))
	}
	if bookID == "" {
		return MutationPolicy{}, errors.WithStack(errors.New("book id is required"))
	}
	if entryID == "" {
		return MutationPolicy{}, errors.WithStack(errors.New("entry id is required"))
	}

	member, err := s.store.Member(ctx, bookID, actor.UserID)
	if err != nil {
		return MutationPolicy{}, errors.Wrapf(ErrAccessDenied, "authorize entry mutation for user %q", actor.UserID)
	}

	entry, err := s.store.Entry(ctx, bookID, entryID)
	if err != nil {
		return MutationPolicy{}, errors.Wrap(err, "load scoped entry mutation target")
	}
	allowed := member.Role == RoleOwner || member.Role == RoleAdministrator || (member.Role == RoleMember && entry.CreatorUserID == actor.UserID)

	return MutationPolicy{
		CanUpdate: allowed,
		CanDelete: allowed,
	}, nil
}

// visibleAccounts receives an actor and returns only the actor’s personal accounts.
func (s *Service) visibleAccounts(ctx context.Context, actor Actor) ([]AccountSummary, error) {
	accounts, err := s.store.Accounts(ctx)
	if err != nil {
		return nil, errors.Wrap(err, "load accounts")
	}

	visible := make([]AccountSummary, 0, len(accounts))
	for _, account := range accounts {
		if account.UserID != actor.UserID {
			continue
		}

		visible = append(visible, AccountSummary{
			ID:       account.ID,
			Name:     account.Name,
			Type:     account.Type,
			Currency: account.Currency,
		})
	}

	return visible, nil
}

// normalizeDateRange receives optional date filters and returns UTC inclusive-exclusive bounds.
func normalizeDateRange(startDate time.Time, endDate time.Time) (time.Time, time.Time) {
	var start time.Time
	var end time.Time

	if !startDate.IsZero() {
		start = startDate.UTC()
	}
	if !endDate.IsZero() {
		endDay := time.Date(endDate.UTC().Year(), endDate.UTC().Month(), endDate.UTC().Day(), 0, 0, 0, 0, time.UTC)
		end = endDay.AddDate(0, 0, 1)
	}

	return start, end
}

// entryInRange receives an entry and UTC bounds and reports whether the entry is included.
func entryInRange(entry Entry, start time.Time, end time.Time) bool {
	occurredAt := entry.OccurredAt.UTC()
	if !start.IsZero() && occurredAt.Before(start) {
		return false
	}
	if !end.IsZero() && !occurredAt.Before(end) {
		return false
	}

	return true
}
