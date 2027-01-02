package ledger

import (
	"math/big"
	"time"

	"github.com/Laisky/errors/v2"
	"github.com/google/uuid"
)

// PostingDirection identifies whether a posting leg debits or credits its account.
type PostingDirection string

const (
	// PostingDebit records a debit leg (left side of the journal).
	PostingDebit PostingDirection = "debit"
	// PostingCredit records a credit leg (right side of the journal).
	PostingCredit PostingDirection = "credit"
)

// Posting is one native journal leg; amount and currency are original facts.
type Posting struct {
	ID              string           `json:"id"`
	JournalID       string           `json:"journalId"`
	EntryID         string           `json:"entryId"`
	BookID          string           `json:"bookId"`
	AccountID       string           `json:"accountId"`
	Direction       PostingDirection `json:"direction"`
	AmountCents     int64            `json:"amountCents"`
	ValuationStatus string           `json:"valuationStatus"`
	Currency        string           `json:"currency"`
	OccurredAt      time.Time        `json:"occurredAt"`
}

// buildPostings converts one entry into its balanced two-leg journal per the Appendix D
// direction table. It is pure: IDs and the JournalID are assigned by the persistence layer.
//
//   - income / borrow / refund / reimbursement / repayment: account leg debit, nominal (category) leg credit.
//   - expense / lend:                                        account leg credit, nominal (category) leg debit.
//   - transfer:                                              source account credit, destination account debit.
//
// Both nominal and real legs retain native facts; no stored FX projection.
func buildPostings(entry Entry, _ map[string]*big.Rat) ([]Posting, error) {
	if entry.Informational {
		if entry.AmountCents != 0 || entry.TransferLegs != nil || entry.RawSource == "" {
			return nil, errors.Wrap(ErrInvalidInput, "invalid informational source entry")
		}
		return []Posting{}, nil
	}
	if legs := normalizeTransferLegs(entry.TransferLegs); legs != nil {
		if err := validateTransferLegValues(legs, entry.Type, entry.AccountID, entry.DestinationAccountID, entry.AmountCents, entry.TransactionCurrency, entry.AccountCurrency, entry.BookReportingCurrency, entry.ExchangeRate); err != nil {
			return nil, err
		}
		postings := []Posting{
			entryLeg(entry, entry.AccountID, PostingCredit, legs.SourceAmountCents, legs.SourceCurrency),
			entryLeg(entry, entry.DestinationAccountID, PostingDebit, legs.DestinationAmountCents, legs.DestinationCurrency),
		}
		for i := range postings {
			postings[i].ValuationStatus = legs.ValuationStatus
			if legs.FeeTreatment == FeeUnclassified {
				postings[i].ValuationStatus = ValuationUnknown
			}
		}
		return postings, assertJournalBalanced(postings)
	}

	var postings []Posting
	switch entry.Type {
	case EntryTypeIncome, EntryTypeBorrow, EntryTypeRefund, EntryTypeReimbursement, EntryTypeRepayment:
		postings = []Posting{
			entryLeg(entry, entry.AccountID, PostingDebit, entry.AmountCents, entry.TransactionCurrency),
			entryLeg(entry, entry.AccountID, PostingCredit, entry.AmountCents, entry.TransactionCurrency),
		}
	case EntryTypeExpense, EntryTypeLend:
		postings = []Posting{
			entryLeg(entry, entry.AccountID, PostingCredit, entry.AmountCents, entry.TransactionCurrency),
			entryLeg(entry, entry.AccountID, PostingDebit, entry.AmountCents, entry.TransactionCurrency),
		}
	case EntryTypeTransfer:
		postings = []Posting{
			entryLeg(entry, entry.AccountID, PostingCredit, entry.AmountCents, entry.TransactionCurrency),
			entryLeg(entry, entry.DestinationAccountID, PostingDebit, entry.AmountCents, entry.TransactionCurrency),
		}
	default:
		return nil, errors.Wrapf(ErrInvalidInput, "entry type %q cannot be posted", entry.Type)
	}

	if err := assertJournalBalanced(postings); err != nil {
		return nil, err
	}
	return postings, nil
}

// entryLeg builds one posting leg from an entry, copying the shared journal context.
func entryLeg(entry Entry, accountID string, direction PostingDirection, amountCents int64, currency string) Posting {
	return Posting{
		EntryID:         entry.ID,
		BookID:          entry.BookID,
		AccountID:       accountID,
		Direction:       direction,
		AmountCents:     amountCents,
		ValuationStatus: ValuationKnown,
		Currency:        currency,
		OccurredAt:      entry.OccurredAt,
	}
}

// assertJournalBalanced checks native facts, never compares unlike currencies.
func assertJournalBalanced(postings []Posting) error {
	if len(postings) != 2 {
		return errors.Wrap(ErrInvalidInput, "journal requires two native legs")
	}
	a, b := postings[0], postings[1]
	for _, p := range postings {
		if p.AmountCents <= 0 || p.Currency == "" || (p.Direction != PostingDebit && p.Direction != PostingCredit) {
			return errors.Wrap(ErrInvalidInput, "invalid native leg")
		}
	}
	if a.Direction == b.Direction {
		return errors.Wrap(ErrInvalidInput, "journal requires debit and credit")
	}
	if a.Currency == b.Currency && a.AmountCents != b.AmountCents && a.ValuationStatus != ValuationUnknown && b.ValuationStatus != ValuationUnknown {
		return errors.Wrap(ErrInvalidInput, "native same-currency journal imbalance")
	}
	return nil
}

// newJournalID returns a stable UUIDv7 identifier for one journal entry.
func newJournalID() (string, error) {
	id, err := uuid.NewV7()
	if err != nil {
		return "", errors.Wrap(err, "generate journal uuid")
	}
	return id.String(), nil
}

// newPostingID returns a stable UUIDv7 identifier for one posting leg.
func newPostingID() (string, error) {
	id, err := uuid.NewV7()
	if err != nil {
		return "", errors.Wrap(err, "generate posting uuid")
	}
	return id.String(), nil
}
