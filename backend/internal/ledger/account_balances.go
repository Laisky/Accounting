package ledger

import (
	"context"
	"math/big"

	"github.com/Laisky/Accounting/backend/internal/storage"
	"github.com/Laisky/errors/v2"
)

// AccountBalance is the owner's balance over every own posted movement.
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
// Only the account owner is authorized; previously posted movements remain in their own balance after ledger membership ends.
func (s *SQLRepository) AccountBalances(ctx context.Context, userID string) ([]AccountBalance, error) {
	rows, err := s.db.SQLDB().QueryContext(ctx, storage.Rebind(s.dialect, `
WITH own_accounts AS (
 SELECT id,currency,opening_balance_cents FROM accounts WHERE user_id=?
), own_currencies AS (
 SELECT a.id,c.currency,CASE WHEN a.currency=c.currency THEN a.opening_balance_cents ELSE 0 END AS opening_balance_cents
 FROM own_accounts a JOIN account_currencies c ON c.account_id=a.id
), visible_entries AS (
 SELECT e.id,e.type,e.account_id,e.destination_account_id,e.account_currency,e.transaction_currency,e.amount_cents,
 t.source_amount_cents,t.destination_amount_cents,t.destination_currency FROM entries e
 LEFT JOIN entry_transfer_legs t ON t.entry_id=e.id WHERE NOT e.informational AND (e.account_id IN (SELECT id FROM own_accounts) OR e.destination_account_id IN (SELECT id FROM own_accounts))
), native_legs AS (
 SELECT a.id AS account_id,e.id AS entry_id,e.account_currency AS expected_currency,COALESCE(e.source_amount_cents,e.amount_cents) AS expected_amount,
 CASE WHEN e.type IN ('expense','lend','transfer') THEN 'credit'
 WHEN e.type IN ('income','borrow','refund','reimbursement','repayment') THEN 'debit' ELSE 'unknown' END AS direction
 FROM own_accounts a JOIN visible_entries e ON e.account_id=a.id
 UNION ALL
 SELECT a.id AS account_id,e.id AS entry_id,COALESCE(e.destination_currency,e.transaction_currency) AS expected_currency,COALESCE(e.destination_amount_cents,e.amount_cents) AS expected_amount,'debit' AS direction
 FROM own_accounts a JOIN visible_entries e ON e.destination_account_id=a.id AND e.type='transfer'
), real_legs AS (
 SELECT l.*,COALESCE(c.currency,a.currency) AS balance_currency
 FROM native_legs l JOIN own_accounts a ON a.id=l.account_id
 LEFT JOIN own_currencies c ON c.id=l.account_id AND c.currency=l.expected_currency
), grouped AS (
SELECT a.id,a.currency,a.opening_balance_cents,l.entry_id,l.direction,l.expected_amount,l.expected_currency,
 COUNT(p.id) AS n,MAX(p.amount_cents) AS amount,MAX(p.currency) AS native_currency
FROM own_currencies a LEFT JOIN real_legs l ON l.account_id=a.id AND l.balance_currency=a.currency
LEFT JOIN postings p ON p.entry_id=l.entry_id AND p.account_id=a.id AND p.direction=l.direction
GROUP BY a.id,a.currency,a.opening_balance_cents,l.entry_id,l.direction,l.expected_amount,l.expected_currency
), summarized AS (
 SELECT id,currency,opening_balance_cents,
 SUM(CASE WHEN entry_id IS NOT NULL AND n=1 AND amount=expected_amount AND amount>0 AND native_currency=currency AND expected_currency=currency AND direction='credit' THEN -amount
 WHEN entry_id IS NOT NULL AND n=1 AND amount=expected_amount AND amount>0 AND native_currency=currency AND expected_currency=currency AND direction='debit' THEN amount ELSE 0 END) AS movement,
 SUM(CASE WHEN entry_id IS NOT NULL AND (n<>1 OR amount IS NULL OR amount<>expected_amount OR amount<=0 OR native_currency IS NULL OR native_currency<>currency OR expected_currency<>currency OR direction NOT IN ('credit','debit')) THEN 1 ELSE 0 END) AS unknown
 FROM grouped GROUP BY id,currency,opening_balance_cents
)
SELECT id,currency,opening_balance_cents,movement,unknown FROM summarized ORDER BY id,currency
`), userID)
	if err != nil {
		return nil, errors.Wrap(err, "read account balances")
	}
	defer func() { _ = rows.Close() }()
	result := []AccountBalance{}
	for rows.Next() {
		var id, currency string
		var opening, movement int64
		var unknown int
		if err := rows.Scan(&id, &currency, &opening, &movement, &unknown); err != nil {
			return nil, errors.Wrap(err, "scan aggregate native balance")
		}
		acc := newBalanceAccumulator(id, currency, opening)
		acc.sum.Add(acc.sum, big.NewInt(movement))
		acc.result.UnresolvedLegs = unknown
		result = append(result, acc.balance())
	}
	if err := rows.Err(); err != nil {
		return nil, errors.Wrap(err, "iterate account balances")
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
		accs := map[string]*balanceAccumulator{}
		for _, currency := range accountCurrencySet(account) {
			opening := int64(0)
			if currency == account.Currency {
				opening = account.OpeningBalance
			}
			accs[currency] = newBalanceAccumulator(account.ID, currency, opening)
		}
		add := func(direction PostingDirection, count int, amount int64, currency string) {
			acc := accs[currency]
			if acc == nil {
				acc = accs[account.Currency]
			}
			acc.add(direction, count, amount, currency)
		}
		for _, entry := range s.entries {
			if entry.Informational {
				continue
			}
			if entry.Type == EntryTypeTransfer && entry.TransferLegs != nil {
				legs := entry.TransferLegs
				if entry.AccountID == account.ID {
					add(PostingCredit, 1, legs.SourceAmountCents, legs.SourceCurrency)
				}
				if entry.DestinationAccountID == account.ID {
					add(PostingDebit, 1, legs.DestinationAmountCents, legs.DestinationCurrency)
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
				amount := entry.AmountCents
				count := 1
				if entry.TransactionCurrency != entry.AccountCurrency || !accountAllowsCurrency(account, entry.AccountCurrency) {
					count = 0
				}
				add(direction, count, amount, entry.AccountCurrency)
			}
			if entry.Type == EntryTypeTransfer && entry.DestinationAccountID == account.ID {
				add(PostingDebit, 1, entry.AmountCents, entry.TransactionCurrency)
			}
		}
		for _, currency := range accountCurrencySet(account) {
			result = append(result, accs[currency].balance())
		}
	}
	return result, nil
}
