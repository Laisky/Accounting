package ledger

import (
	"context"
	"strings"

	"github.com/Laisky/errors/v2"
)

// CreateImportedEntries validates a bounded group with exactly the same entry
// constraints and actor/book policy as ordinary creation. Shared reference/rate
// reads happen once per group; every group reauthorizes its actor.
func (s *Service) CreateImportedEntries(ctx context.Context, requests []CreateEntryRequest) ([]ImportEntryResult, error) {
	if len(requests) == 0 {
		return []ImportEntryResult{}, nil
	}
	if len(requests) > MaxImportWriteBatch {
		return nil, errors.Wrap(ErrInvalidInput, "import batch too large")
	}
	actor, bookID := requests[0].Actor, requests[0].BookID
	if actor.UserID == "" || bookID == "" {
		return nil, errors.Wrap(ErrInvalidInput, "actor and book are required")
	}
	book, err := s.store.Book(ctx, bookID)
	if err != nil {
		return nil, errors.Wrap(err, "load book")
	}
	member, err := s.store.Member(ctx, bookID, actor.UserID)
	if err != nil || member.Role == RoleViewer {
		return nil, errors.Wrap(ErrAccessDenied, "authorize import entry creation")
	}
	accounts, err := s.store.Accounts(ctx)
	if err != nil {
		return nil, errors.Wrap(err, "load accounts")
	}
	categories, err := s.store.Categories(ctx, bookID)
	if err != nil {
		return nil, errors.Wrap(err, "load categories")
	}
	rates, err := s.exchangeRateIndex(ctx)
	if err != nil {
		return nil, err
	}
	subjects := map[string]bool{}
	pending := make([]ImportEntry, 0, len(requests))
	for _, request := range requests {
		if request.Actor.UserID != actor.UserID || request.BookID != bookID || request.ImportIdentity == "" {
			return nil, errors.Wrap(ErrInvalidInput, "import rows must share actor and book and have source identity")
		}
		creator, err := s.createEntryCreatorUserID(request)
		if err != nil {
			return nil, errors.Wrap(err, "validate import creator")
		}
		request.SubjectID = strings.TrimSpace(request.SubjectID)
		if !subjects[request.SubjectID] {
			if err := s.validateEntrySubject(ctx, bookID, request.SubjectID); err != nil {
				return nil, errors.Wrap(err, "validate import subject")
			}
			subjects[request.SubjectID] = true
		}
		request.TransferLegs = normalizeTransferLegs(request.TransferLegs)
		var account Account
		if !request.Informational || strings.TrimSpace(request.AccountID) != "" {
			account, err = visibleAccountFromList(accounts, actor, bookID, request.AccountID)
			if err != nil {
				return nil, errors.Wrap(err, "load imported account")
			}
		}
		var destination Account
		if strings.TrimSpace(request.DestinationAccountID) != "" {
			destination, err = visibleAccountFromList(accounts, actor, bookID, request.DestinationAccountID)
			if err != nil {
				return nil, err
			}
		}
		account, err = selectEntryAccountCurrency(account, request.AccountCurrency, request.TransferLegs)
		if err != nil {
			return nil, err
		}
		if request.TransferLegs != nil {
			if err := validateTransferLegAccounts(request.TransferLegs, account, destination, book.ReportingCurrency); err != nil {
				return nil, err
			}
		}

		category, err := entryCategoryFromList(categories, request.CategoryID)
		if err != nil {
			return nil, err
		}
		if err := validateImplicitTransferDestination(request.Type, request.TransferLegs, request.Informational, request.TransactionCurrency, account, destination); err != nil {
			return nil, err
		}
		if err := validateCreateEntryRequest(request, account, book, category, rates, trustedImportSource(request)); err != nil {
			return nil, err
		}
		entry, err := newEntryFromRequest(request, book, account, creator)
		if err != nil {
			return nil, err
		}
		pending = append(pending, ImportEntry{Entry: entry, Identity: request.ImportIdentity})
	}
	result, err := s.store.CreateImportedEntries(ctx, pending)
	if err == nil {
		s.reportRevision.Add(1)
	}
	return result, err
}
