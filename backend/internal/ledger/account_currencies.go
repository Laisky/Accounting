package ledger

import (
	"context"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/Laisky/Accounting/backend/internal/storage"
	"github.com/Laisky/errors/v2"
)

const maxAccountCurrencies = 64

func normalizedCurrencies(currencies []string) []string {
	result := make([]string, 0, len(currencies))
	for _, currency := range currencies {
		currency = strings.ToUpper(strings.TrimSpace(currency))
		if currency != "" && !slices.Contains(result, currency) {
			result = append(result, currency)
		}
	}
	sort.Strings(result)
	return result
}
func accountCurrencySet(account Account) []string {
	return normalizedCurrencies(append(slices.Clone(account.Currencies), account.Currency))
}
func accountAllowsCurrency(account Account, currency string) bool {
	return slices.Contains(accountCurrencySet(account), strings.ToUpper(strings.TrimSpace(currency)))
}
func selectEntryAccountCurrency(account Account, requested string, legs *TransferLegs) (Account, error) {
	requested = strings.ToUpper(strings.TrimSpace(requested))
	if legs != nil {
		if requested != "" && requested != legs.SourceCurrency {
			return Account{}, errors.Wrap(ErrInvalidInput, "selected account currency differs from source transfer currency")
		}
		requested = legs.SourceCurrency
	}
	if requested == "" {
		requested = account.Currency
	}
	if requested != "" && !accountAllowsCurrency(account, requested) {
		return Account{}, errors.Wrap(ErrInvalidInput, "currency is not enabled for account")
	}
	account.Currency = requested
	return account, nil
}
func validateImplicitTransferDestination(typ EntryType, legs *TransferLegs, informational bool, currency string, source, dest Account) error {
	if typ != EntryTypeTransfer || legs != nil || informational {
		return nil
	}
	currency = strings.ToUpper(strings.TrimSpace(currency))
	if currency == "" {
		currency = source.Currency
	}
	if source.ID == dest.ID {
		return errors.Wrap(ErrInvalidInput, "same-account transfer requires distinct explicit currency legs")
	}
	if !accountAllowsCurrency(dest, currency) {
		return errors.Wrap(ErrInvalidInput, "destination currency is not enabled; specify explicit transfer legs")
	}
	return nil
}

// EnableAccountCurrencies extends an owned account's supported native currencies.
// Currencies with historical amounts never disappear from the account model.
func (s *Service) EnableAccountCurrencies(ctx context.Context, actor Actor, accountID string, currencies []string) (Account, error) {
	if actor.UserID == "" || len(currencies) == 0 || len(currencies) > maxAccountCurrencies {
		return Account{}, errors.Wrap(ErrInvalidInput, "invalid account currency set")
	}
	account, err := s.accountByID(ctx, accountID)
	if err != nil {
		return Account{}, err
	}
	if account.UserID != actor.UserID {
		return Account{}, errors.Wrap(ErrAccessDenied, "account is not owned by actor")
	}
	for _, currency := range currencies {
		if !isSupportedCurrency(currency) {
			return Account{}, errors.Wrap(ErrInvalidInput, "account currency is invalid")
		}
	}
	requested := normalizedCurrencies(currencies)
	// Monotonic additions prevent concurrent writes and historical postings from becoming orphaned.
	for _, currency := range accountCurrencySet(account) {
		if !slices.Contains(requested, currency) {
			return Account{}, errors.Wrap(ErrInvalidInput, "enabled currencies cannot be removed")
		}
	}
	if err := s.store.EnableAccountCurrencies(ctx, actor.UserID, accountID, requested); err != nil {
		return Account{}, errors.Wrap(err, "enable account currencies")
	}
	return s.accountByID(ctx, accountID)
}

// EnableAccountCurrencies adds currencies atomically to an account owned by the actor.
func (s *MemoryStore) EnableAccountCurrencies(_ context.Context, userID, accountID string, currencies []string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	for i, account := range s.accounts {
		if account.ID == accountID && account.UserID == userID {
			account.Currencies = normalizedCurrencies(append(accountCurrencySet(account), currencies...))
			account.UpdatedAt = time.Now().UTC()
			s.accounts[i] = account
			return nil
		}
	}
	return errors.Wrap(ErrNotFound, "owned account not found")
}

// EnableAccountCurrencies adds currencies atomically to an account owned by the actor.
func (s *SQLRepository) EnableAccountCurrencies(ctx context.Context, userID, accountID string, currencies []string) error {
	return s.db.WithTx(ctx, func(tx storage.DBTX) error {
		result, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `UPDATE accounts SET updated_at=? WHERE id=? AND user_id=?`), time.Now().UTC(), accountID, userID)
		if err != nil {
			return errors.Wrap(err, "update account settings")
		}
		if err := requireRowsAffected(result, ErrNotFound, "owned account not found"); err != nil {
			return err
		}
		for _, currency := range currencies {
			if _, err = tx.ExecContext(ctx, storage.Rebind(s.dialect, `INSERT INTO account_currencies(account_id,currency) VALUES (?,?) ON CONFLICT(account_id,currency) DO NOTHING`), accountID, currency); err != nil {
				return errors.Wrap(err, "insert account currency")
			}
		}
		return nil
	})
}
