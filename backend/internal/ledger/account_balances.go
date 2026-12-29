package ledger

import (
	"context"
	"database/sql"
	"math/big"

	"github.com/Laisky/Accounting/backend/internal/storage"
	"github.com/Laisky/errors/v2"
)

// AccountBalance is the owner's balance over current ledger memberships only.
// An unresolved real posting prevents the known subtotal from being presented as
// a full balance. A missing historical currency conversion is never guessed.
type AccountBalance struct {
	AccountID         string `json:"accountId"`
	Currency          string `json:"currency"`
	KnownBalanceCents int64  `json:"knownBalanceCents"`
	UnresolvedLegs    int    `json:"unresolvedLegs"`
}

type balanceAccumulator struct {
	result AccountBalance
	sum    *big.Int
}

func newBalanceAccumulator(id, currency string, opening int64) *balanceAccumulator {
	return &balanceAccumulator{
		result: AccountBalance{AccountID: id, Currency: currency},
		sum:    big.NewInt(opening),
	}
}

func (a *balanceAccumulator) add(direction PostingDirection, count int, amount int64, currency string) {
	if count != 1 || amount <= 0 || a.result.Currency != currency ||
		(direction != PostingDebit && direction != PostingCredit) {
		a.result.UnresolvedLegs++
		return
	}
	if direction == PostingCredit {
		a.sum.Sub(a.sum, big.NewInt(amount))
	} else {
		a.sum.Add(a.sum, big.NewInt(amount))
	}
}

func (a *balanceAccumulator) balance() AccountBalance {
	if !a.sum.IsInt64() {
		a.result.UnresolvedLegs++
		a.result.KnownBalanceCents = 0
	} else {
		a.result.KnownBalanceCents = a.sum.Int64()
	}
	return a.result
}

func (s *Service) AccountBalances(ctx context.Context, actor Actor) ([]AccountBalance, error) {
	if actor.UserID == "" {
		return nil, errors.Wrap(ErrInvalidInput, "actor user id is required")
	}
	return s.store.AccountBalances(ctx, actor.UserID)
}

// AccountBalances reads real posting legs in one consistent SQL statement.
// The non-transfer counter-leg deliberately reuses account_id in the legacy
// journal; filtering by entry type and direction avoids falsely netting it out.
// The owner filter and live book membership join are both necessary.
func (s *SQLRepository) AccountBalances(ctx context.Context, userID string) ([]AccountBalance, error) {
	rows, err := s.db.SQLDB().QueryContext(ctx, storage.Rebind(s.dialect, `
WITH own_accounts AS (
 SELECT id,currency,opening_balance_cents FROM accounts WHERE user_id=?
), visible_entries AS (
 SELECT e.id,e.type,e.account_id,e.destination_account_id FROM entries e
 JOIN book_members m ON m.book_id=e.book_id AND m.user_id=? WHERE NOT e.informational
), real_legs AS (
 SELECT a.id AS account_id,e.id AS entry_id,
 CASE WHEN e.type IN ('expense','lend','transfer') THEN 'credit'
 WHEN e.type IN ('income','borrow','refund','reimbursement','repayment') THEN 'debit' ELSE 'unknown' END AS direction
 FROM own_accounts a JOIN visible_entries e ON e.account_id=a.id
 UNION ALL
 SELECT a.id AS account_id,e.id AS entry_id,'debit' AS direction
 FROM own_accounts a JOIN visible_entries e ON e.destination_account_id=a.id AND e.type='transfer'
)
SELECT a.id,a.currency,a.opening_balance_cents,l.entry_id,l.direction,
 COUNT(p.id),MAX(p.amount_cents),MAX(p.currency)
FROM own_accounts a LEFT JOIN real_legs l ON l.account_id=a.id
LEFT JOIN postings p ON p.entry_id=l.entry_id AND p.account_id=a.id AND p.direction=l.direction
GROUP BY a.id,a.currency,a.opening_balance_cents,l.entry_id,l.direction
ORDER BY a.id,l.entry_id,l.direction
`), userID, userID)
	if err != nil {
		return nil, errors.Wrap(err, "read account balances")
	}
	defer func() { _ = rows.Close() }()
	result := []AccountBalance{}
	var acc *balanceAccumulator
	for rows.Next() {
		var id, currency string
		var opening int64
		var entryID, direction, postedCurrency sql.NullString
		var count int
		var amount sql.NullInt64
		if err := rows.Scan(&id, &currency, &opening, &entryID, &direction, &count, &amount, &postedCurrency); err != nil {
			return nil, errors.Wrap(err, "scan account balance")
		}
		if acc == nil || acc.result.AccountID != id {
			if acc != nil {
				result = append(result, acc.balance())
			}
			acc = newBalanceAccumulator(id, currency, opening)
		}
		if entryID.Valid {
			acc.add(PostingDirection(direction.String), count, amount.Int64, postedCurrency.String)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, errors.Wrap(err, "iterate account balances")
	}
	if acc != nil {
		result = append(result, acc.balance())
	}
	return result, nil
}

// AccountBalances uses only currency-exact historical facts from the in-memory
// store (which has no persisted journals). Cross-currency amounts without a
// recorded explicit rate remain unresolved rather than using current rates.
func (s *MemoryStore) AccountBalances(_ context.Context, userID string) ([]AccountBalance, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	result := []AccountBalance{}
	for _, account := range s.accounts {
		if account.UserID != userID {
			continue
		}
		acc := newBalanceAccumulator(account.ID, account.Currency, account.OpeningBalance)
		for _, entry := range s.entries {
			if entry.Informational {
				continue
			}
			if _, allowed := s.members[entry.BookID][userID]; !allowed {
				continue
			}
			if entry.Type == EntryTypeTransfer && entry.TransferLegs != nil {
				legs := entry.TransferLegs
				if entry.AccountID == account.ID {
					acc.add(PostingCredit, 1, legs.SourceAmountCents, legs.SourceCurrency)
				}
				if entry.DestinationAccountID == account.ID {
					acc.add(PostingDebit, 1, legs.DestinationAmountCents, legs.DestinationCurrency)
				}
				continue
			}

			if entry.AccountID == account.ID {
				direction := PostingDebit
				switch entry.Type {
				case EntryTypeExpense, EntryTypeLend, EntryTypeTransfer:
					direction = PostingCredit
				case EntryTypeIncome, EntryTypeBorrow, EntryTypeRefund, EntryTypeReimbursement, EntryTypeRepayment:
				default:
					direction = ""
				}
				amount, err := convertAmountCents(entry.AmountCents, entry.TransactionCurrency, account.Currency, entry.ExchangeRate, nil)
				count := 1
				if err != nil || entry.AccountCurrency != account.Currency {
					count = 0
				}
				acc.add(direction, count, amount, account.Currency)
			}
			if entry.Type == EntryTypeTransfer && entry.DestinationAccountID == account.ID {
				acc.add(PostingDebit, 1, entry.AmountCents, entry.TransactionCurrency)
			}
		}
		result = append(result, acc.balance())
	}
	return result, nil
}
