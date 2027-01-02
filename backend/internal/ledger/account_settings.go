package ledger

import (
	"context"
	"slices"
	"strings"
	"time"

	"github.com/Laisky/Accounting/backend/internal/storage"
	"github.com/Laisky/errors/v2"
)

// AccountSettingsRequest contains the owner's account metadata and optional enabled currencies.
// The default currency and opening balance remain immutable historical facts.
type AccountSettingsRequest struct {
	Actor      Actor
	AccountID  string
	Name       *string
	Type       *AccountType
	GroupID    *string
	Currencies []string
}

// UpdateAccountSettings validates an owned account patch and atomically updates its settings.
func (s *Service) UpdateAccountSettings(ctx context.Context, request AccountSettingsRequest) (Account, error) {
	if request.Actor.UserID == "" || strings.TrimSpace(request.AccountID) == "" ||
		(request.Name == nil && request.Type == nil && request.GroupID == nil && request.Currencies == nil) {
		return Account{}, errors.Wrap(ErrInvalidInput, "account settings must include a field")
	}
	account, err := s.accountByID(ctx, request.AccountID)
	if err != nil {
		return Account{}, errors.Wrap(err, "load account for edit")
	}
	if account.UserID != request.Actor.UserID {
		return Account{}, errors.Wrap(ErrAccessDenied, "account is not owned by actor")
	}
	if request.Name != nil {
		name := strings.TrimSpace(*request.Name)
		if name == "" || len([]rune(name)) > maxAccountNameLength {
			return Account{}, errors.Wrap(ErrInvalidInput, "invalid account name")
		}
		request.Name = &name
	}
	if request.Type != nil && !isSupportedAccountType(*request.Type) {
		return Account{}, errors.Wrap(ErrInvalidInput, "account type is invalid")
	}
	if request.GroupID != nil {
		groupID := strings.TrimSpace(*request.GroupID)
		if groupID == "" {
			return Account{}, errors.Wrap(ErrInvalidInput, "account group is required")
		}
		if err := s.validateAccountGroup(ctx, request.Actor, groupID); err != nil {
			return Account{}, errors.Wrap(err, "validate account group")
		}
		request.GroupID = &groupID
	}
	if request.Currencies != nil {
		if len(request.Currencies) == 0 || len(request.Currencies) > maxAccountCurrencies {
			return Account{}, errors.Wrap(ErrInvalidInput, "invalid account currency set")
		}
		for _, currency := range request.Currencies {
			if !isSupportedCurrency(currency) {
				return Account{}, errors.Wrap(ErrInvalidInput, "account currency is invalid")
			}
		}
		request.Currencies = normalizedCurrencies(request.Currencies)
		for _, currency := range accountCurrencySet(account) {
			if !slices.Contains(request.Currencies, currency) {
				return Account{}, errors.Wrap(ErrInvalidInput, "enabled currencies cannot be removed")
			}
		}
	}
	if err := s.store.PatchAccountSettings(ctx, request); err != nil {
		return Account{}, errors.Wrap(err, "patch account settings")
	}
	return s.accountByID(ctx, request.AccountID)
}

// PatchAccountSettings updates only account metadata and adds currencies under the memory-store lock.
func (s *MemoryStore) PatchAccountSettings(_ context.Context, request AccountSettingsRequest) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, account := range s.accounts {
		if account.ID != request.AccountID || account.UserID != request.Actor.UserID {
			continue
		}
		if request.Name != nil {
			account.Name = *request.Name
		}
		if request.Type != nil {
			account.Type = *request.Type
		}
		if request.GroupID != nil {
			account.GroupID = *request.GroupID
		}
		account.Currencies = normalizedCurrencies(append(accountCurrencySet(account), request.Currencies...))
		account.UpdatedAt = time.Now().UTC()
		s.accounts[i] = account
		return nil
	}
	return errors.Wrap(ErrNotFound, "owned account not found")
}

// PatchAccountSettings updates owned metadata and adds native currencies in one transaction.
func (s *SQLRepository) PatchAccountSettings(ctx context.Context, request AccountSettingsRequest) error {
	return s.db.WithTx(ctx, func(tx storage.DBTX) error {
		result, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `UPDATE accounts SET name=COALESCE(?,name), type=COALESCE(?,type), group_id=COALESCE(?,group_id), updated_at=? WHERE id=? AND user_id=?`),
			request.Name, request.Type, request.GroupID, time.Now().UTC(), request.AccountID, request.Actor.UserID)
		if err != nil {
			return errors.Wrap(err, "update account metadata")
		}
		if err := requireRowsAffected(result, ErrNotFound, "owned account not found"); err != nil {
			return errors.Wrap(err, "verify account update")
		}
		for _, currency := range request.Currencies {
			if _, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `INSERT INTO account_currencies(account_id,currency) VALUES (?,?) ON CONFLICT(account_id,currency) DO NOTHING`), request.AccountID, currency); err != nil {
				return errors.Wrap(err, "insert account currency")
			}
		}
		return nil
	})
}
