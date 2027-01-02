package httpserver

import (
	"context"
	"crypto/sha256"
	"fmt"
	"math/big"
	"regexp"
	"slices"
	"strconv"
	"strings"

	importsvc "github.com/Laisky/Accounting/backend/internal/imports"
	"github.com/Laisky/Accounting/backend/internal/ledger"
	"github.com/Laisky/errors/v2"
)

const (
	wacaiPlaceholder          = "$placeholder"
	wacaiCreateAccount        = "$new"
	wacaiPlaceholderGroupName = "Wacai unresolved accounts"
)

type wacaiAccountPlanRequest struct {
	ReviewGroup         string                      `json:"reviewGroup,omitempty"`
	ReviewPage          int                         `json:"reviewPage,omitempty"`
	SourceHash          string                      `json:"sourceHash"`
	AccountMappings     map[string]string           `json:"accountMappings"`
	TransferLegMappings map[int]ledger.TransferLegs `json:"transferLegMappings"`
}

type wacaiAccountChoice struct {
	Currencies []string `json:"currencies"`
	ID         string   `json:"id"`
	Name       string   `json:"name"`
	Currency   string   `json:"currency"`
	GroupName  string   `json:"groupName"`
}

type wacaiAccountRequirement struct {
	Key                 string `json:"key"`
	Side                string `json:"side"`
	Currency            string `json:"currency"`
	SourceName          string `json:"sourceName"`
	SourceBook          string `json:"sourceBook"`
	Reason              string `json:"reason"`
	PlaceholderAllowed  bool   `json:"placeholderAllowed"`
	CreateAllowed       bool   `json:"createAllowed"`
	RowNumbers          []int  `json:"rowNumbers"`
	UnresolvedCount     int    `json:"unresolvedCount"`
	RememberedAccountID string `json:"rememberedAccountId,omitempty"`
	unresolvedRows      map[int]bool
}

type wacaiAccountReviewRow struct {
	NeedsAction        bool   `json:"needsAction"`
	RowNumber          int    `json:"rowNumber"`
	OccurredAt         string `json:"occurredAt"`
	Amount             string `json:"amount"`
	Currency           string `json:"currency"`
	Type               string `json:"type"`
	Category           string `json:"category"`
	Note               string `json:"note"`
	Merchant           string `json:"merchant"`
	Account            string `json:"account"`
	DestinationAccount string `json:"destinationAccount"`
}

const importReviewPageSize = 20

type wacaiAccountReviewPage struct {
	Page     int                     `json:"page"`
	Total    int                     `json:"total"`
	PageSize int                     `json:"pageSize"`
	Rows     []wacaiAccountReviewRow `json:"rows"`
}
type wacaiAccountPlan struct {
	Review                   *wacaiAccountReviewPage    `json:"review,omitempty"`
	Requirements             []*wacaiAccountRequirement `json:"requirements"`
	Accounts                 []wacaiAccountChoice       `json:"accounts"`
	UnresolvedCount          int                        `json:"unresolvedCount"`
	CandidateCount           int                        `json:"candidateCount"`
	AlreadyImportedCount     int                        `json:"alreadyImportedCount"`
	MonetaryReviewRows       []int                      `json:"monetaryReviewRows,omitempty"`
	MonetaryReviewReasons    map[int]string             `json:"monetaryReviewReasons,omitempty"`
	TransferReviews          []wacaiTransferReview      `json:"transferReviews,omitempty"`
	MonetaryIssues           []wacaiMonetaryIssue       `json:"monetaryIssues,omitempty"`
	AutomaticUnassignedCount int                        `json:"automaticUnassignedCount"`
	AutomaticRefundCount     int                        `json:"automaticRefundCount"`
	InformationalZeroCount   int                        `json:"informationalZeroCount"`
	AutomaticTransferCount   int                        `json:"automaticTransferCount"`
	rows                     map[int]wacaiResolvedRow
	allAccounts              []ledger.Account
	saveChoices              map[string]wacaiAccountTarget
}

func (p *wacaiAccountPlan) addMonetaryReview(row int, reason string) {
	if p.MonetaryReviewReasons == nil {
		p.MonetaryReviewReasons = map[int]string{}
	}
	p.MonetaryReviewRows = append(p.MonetaryReviewRows, row)
	p.MonetaryReviewReasons[row] = reason
	p.UnresolvedCount++
}

// wacaiTransferReview contains authorized source evidence for explicit no-fee FX review.
type wacaiTransferReview struct {
	RowNumber              int    `json:"rowNumber"`
	SourceAmountCents      int64  `json:"sourceAmountCents"`
	DestinationAmountCents int64  `json:"destinationAmountCents"`
	SourceCurrency         string `json:"sourceCurrency"`
	ReportingCurrency      string `json:"reportingCurrency"`
	SourceName             string `json:"sourceName"`
	DestinationName        string `json:"destinationName"`
	SuggestedCurrency      string `json:"suggestedCurrency,omitempty"`
}

func (p *wacaiAccountPlan) addTransferReview(row importsvc.PreviewRow, schema importsvc.DetectedSchema, reporting, bookID string) {
	source, dest, ok := wacaiExactNativeLegAmounts(row, schema)
	amount, err := importAmountCents(row.Amount)
	if !ok || err != nil || source != amount {
		p.addSourceMonetaryIssue(row, schema, "distinct_transfer_legs", "manual_review")
		return
	}
	src, dst := wacaiAccountSides(row, schema, ledger.EntryTypeTransfer)
	sourceMarker, sourceConflict := wacaiCurrencyMarker(src.name)
	_, destinationConflict := wacaiCurrencyMarker(dst.name)
	if src.uncertain || dst.uncertain || sourceConflict || destinationConflict ||
		sourceMarker != "" && sourceMarker != row.Currency {
		p.addSourceMonetaryIssue(row, schema, "distinct_transfer_legs", "manual_review")
		return
	}
	p.addSourceMonetaryIssue(row, schema, "distinct_transfer_legs", "confirm_transfer")
	review := wacaiTransferReview{RowNumber: row.RowNumber, SourceAmountCents: source, DestinationAmountCents: dest, SourceCurrency: row.Currency, ReportingCurrency: reporting, SourceName: src.name, DestinationName: dst.name}
	// Account inventory is evidence for a suggestion, not evidence of this
	// transaction's actual receiving currency. Never pre-select or persist it.
	matches := 0
	for _, account := range p.allAccounts {
		if strings.TrimSpace(account.Name) != dst.name || !wacaiAccountExclusiveToBook(account, bookID) {
			continue
		}
		matches++
		currencies := wacaiEnabledCurrencies(account)
		if len(currencies) == 1 {
			review.SuggestedCurrency = currencies[0]
		}
	}
	if matches != 1 {
		review.SuggestedCurrency = ""
	}
	p.TransferReviews = append(p.TransferReviews, review)
}

type wacaiResolvedRow struct {
	source            wacaiAccountTarget
	destination       wacaiAccountTarget
	transferLegs      *ledger.TransferLegs
	classification    wacaiAmountClassification
	automaticTransfer bool
}

type wacaiAccountTarget struct {
	id        string
	name      string
	currency  string
	groupName string
	forceNew  bool
}

func (t wacaiAccountTarget) key() string {
	if t.id != "" {
		return "id:" + t.id
	}
	if t.name != "" {
		if t.groupName == wacaiPlaceholderGroupName {
			return "new:" + t.groupName + "\x00" + t.currency + "\x00" + t.name
		}
		return "new:" + t.groupName + "\x00" + string(inferWacaiAccountType(t.name)) + "\x00" + t.name
	}
	return ""
}

type wacaiAccountSide struct {
	side      string
	name      string
	uncertain bool
}

// planWacaiAccounts resolves the complete persisted candidate set. It is read-only,
// and the exact same planner is used by apply before membership or reference writes.
func planWacaiAccounts(ctx context.Context, service *ledger.Service, actor ledger.Actor, bookID string, batch importsvc.Batch, candidates []importsvc.PreviewRow, mappings map[string]string, transferMappings ...map[int]ledger.TransferLegs) (wacaiAccountPlan, error) {
	var transfers map[int]ledger.TransferLegs
	if len(transferMappings) > 0 {
		transfers = transferMappings[0]
	}
	book, err := service.GetBook(ctx, ledger.GetBookRequest{Actor: actor, BookID: bookID})
	if err != nil {
		return wacaiAccountPlan{}, err
	}

	allAccounts, err := listAllImportAccounts(ctx, service, actor)
	if err != nil {
		return wacaiAccountPlan{}, err
	}
	groups, err := listAllImportAccountGroups(ctx, service, actor)
	if err != nil {
		return wacaiAccountPlan{}, err
	}
	plan := wacaiAccountPlan{Requirements: []*wacaiAccountRequirement{}, Accounts: []wacaiAccountChoice{}, CandidateCount: len(candidates), AlreadyImportedCount: len(batch.Rows) - len(candidates), rows: make(map[int]wacaiResolvedRow, len(candidates)), allAccounts: allAccounts}
	plan.saveChoices = map[string]wacaiAccountTarget{}
	remembered, err := service.ImportAccountMappings(ctx, actor, bookID)
	if err != nil {
		return wacaiAccountPlan{}, err
	}

	groupNames := make(map[string]string, len(groups))
	for _, g := range groups {
		groupNames[g.ID] = g.Name
	}
	choices := make(map[string]ledger.Account)
	for _, account := range allAccounts {
		choices[account.ID] = account
		plan.Accounts = append(plan.Accounts, wacaiAccountChoice{ID: account.ID, Name: account.Name, Currency: account.Currency, Currencies: wacaiEnabledCurrencies(account), GroupName: groupNames[account.GroupID]})
	}
	requirements := map[string]*wacaiAccountRequirement{}
	// Accept mapping keys belonging to this immutable batch even when a
	// previously planned row became a durable duplicate before retry.
	allowedMappings := map[string]bool{}
	allowedTransfers := map[int]bool{}
	automaticLegs := map[int]*ledger.TransferLegs{}
	for _, row := range batch.Rows {
		entryType, ok := importEntryType(row.Type)
		if !ok {
			continue
		}
		if entryType == ledger.EntryTypeTransfer {
			allowedTransfers[row.RowNumber] = true
			if legs, ok := automaticWacaiTransfer(row, batch.DetectedSchema, book.ReportingCurrency); ok {
				automaticLegs[row.RowNumber] = legs
			}
		}

		src, dst := wacaiAccountSides(row, batch.DetectedSchema, entryType)
		for _, side := range []wacaiAccountSide{src, dst} {
			if side.side == "" {
				continue
			}
			allowedMappings[wacaiAccountMappingKey(row, side)] = true
			legs, hasLegs := transfers[row.RowNumber]
			if !hasLegs && automaticLegs[row.RowNumber] != nil {
				legs = *automaticLegs[row.RowNumber]
				hasLegs = true
			}
			if hasLegs {
				adjusted := row
				if side.side == "destination" {
					adjusted.Currency = legs.DestinationCurrency
				} else {
					adjusted.Currency = legs.SourceCurrency
				}
				allowedMappings[wacaiAccountMappingKey(adjusted, side)] = true
			}
			allowedMappings["row:"+strconv.Itoa(row.RowNumber)+":"+side.side] = true
		}
	}
	for row := range transfers {
		if !allowedTransfers[row] {
			return wacaiAccountPlan{}, errors.Wrap(ledger.ErrInvalidInput, "transfer review does not belong to this batch")
		}
	}

	for _, row := range candidates {
		if _, ok := importEntryType(row.Type); !ok || len(row.Errors) > 0 {
			plan.addSourceMonetaryIssue(row, batch.DetectedSchema, "invalid_source", "correct_source")
			continue
		}
		if row.LegacyIdentityConflict {
			plan.addSourceMonetaryIssue(row, batch.DetectedSchema, "legacy_identity_conflict", "manual_review")
			continue
		}
		classification, err := classifyWacaiAmount(row)
		if err != nil {
			plan.addSourceMonetaryIssue(row, batch.DetectedSchema, "invalid_amount", "correct_source")
			continue
		}
		entryType := classification.entryType
		if _, err := importOccurredAt(row.OccurredAt); err != nil {
			plan.addSourceMonetaryIssue(row, batch.DetectedSchema, "invalid_date", "correct_source")
			continue
		}
		switch row.Currency {
		case "USD", "EUR", "CAD", "CNY", "HKD", "JPY":
		default:
			plan.addSourceMonetaryIssue(row, batch.DetectedSchema, "unsupported_currency", "correct_source")
			continue
		}
		src, dst := wacaiAccountSides(row, batch.DetectedSchema, entryType)
		resolved := wacaiResolvedRow{classification: classification}
		legs, hasLegs := transfers[row.RowNumber]
		if classification.informational {
			if hasLegs {
				return wacaiAccountPlan{}, errors.Wrap(ledger.ErrInvalidInput, "informational zero must not contain native postings")
			}
			if entryType == ledger.EntryTypeTransfer && !wacaiZeroTransferConsistent(row, batch.DetectedSchema) {
				plan.addSourceMonetaryIssue(row, batch.DetectedSchema, "zero_conflicts_with_native_legs", "manual_review")
				continue
			}
			// Zero-valued history needs no artificial account or posting. Attach
			// only an already-existing, unambiguous account; raw source is retained.
			for _, side := range []wacaiAccountSide{src, dst} {
				if side.side == "" || side.name == "" || side.uncertain {
					continue
				}
				target, _ := defaultWacaiAccountTarget(side, row.Currency, bookID, allAccounts)
				if target.id == "" || !slices.Contains(wacaiEnabledCurrencies(choices[target.id]), target.currency) {
					continue
				}
				if side.side == "source" {
					resolved.source = target
				} else if target.id != resolved.source.id {
					resolved.destination = target
				}
			}
			plan.InformationalZeroCount++
			plan.rows[row.RowNumber] = resolved
			continue
		}
		if hasLegs {
			if err := validateWacaiTransferReview(row, batch.DetectedSchema, book.ReportingCurrency, legs); err != nil {
				return wacaiAccountPlan{}, err
			}
		} else if automatic := automaticLegs[row.RowNumber]; automatic != nil {
			legs = *automatic
			hasLegs = true
			resolved.automaticTransfer = true
		} else if entryType == ledger.EntryTypeTransfer {
			srcMarker, srcConflict := wacaiCurrencyMarker(src.name)
			dstMarker, dstConflict := wacaiCurrencyMarker(dst.name)
			if wacaiTransferMonetaryReview(row, batch.DetectedSchema) || srcConflict || dstConflict ||
				(srcMarker != "" && srcMarker != row.Currency) || (dstMarker != "" && dstMarker != row.Currency) {
				plan.addTransferReview(row, batch.DetectedSchema, book.ReportingCurrency, bookID)
				continue
			}
		}
		if hasLegs {
			resolved.transferLegs = &legs
		}
		if classification.automaticRefund {
			plan.AutomaticRefundCount++
		}
		if resolved.automaticTransfer {
			plan.AutomaticTransferCount++
		}

		for _, side := range []wacaiAccountSide{src, dst} {
			if side.side == "" {
				continue
			}
			currency := row.Currency
			if hasLegs && side.side == "destination" {
				currency = legs.DestinationCurrency
			}
			keyedRow := row
			keyedRow.Currency = currency
			defaultTarget, reason := defaultWacaiAccountTarget(side, currency, bookID, allAccounts)
			automaticUnassigned := side.name == "" && !side.uncertain && (entryType != ledger.EntryTypeTransfer || wacaiSingleSidedTransfer(row, batch.DetectedSchema, src, dst))
			if automaticUnassigned {
				// A blank ordinary source or a single observed signed transfer leg
				// with an exact headline amount leaves a nonphysical unassigned side.
				// Never infer the missing bank account from notes or account inventory.
				defaultTarget, err = explicitWacaiAccountTarget(wacaiPlaceholder, side, currency, bookID, choices, groups, allAccounts)
				if err != nil {
					defaultTarget = wacaiAccountTarget{}
					reason = "ambiguous_account"
				}
			}
			key := wacaiAccountMappingKey(keyedRow, side)

			rowKey := "row:" + strconv.Itoa(row.RowNumber) + ":" + side.side
			choice, hasChoice := mappings[rowKey]
			bulkChoice, hasBulk := mappings[key]
			usesExplicitBulk := !hasChoice && hasBulk
			if usesExplicitBulk {
				choice, hasChoice = bulkChoice, true
			}
			target := defaultTarget
			var rememberedID string
			if !side.uncertain {
				if saved, ok := remembered[key]; ok {
					if _, eligible := choices[saved]; eligible {
						rememberedID = saved
						target = wacaiAccountTarget{id: saved, currency: currency}
						if reason == "" {
							reason = "remembered_account"
						}
					} else {
						target = wacaiAccountTarget{}
						reason = "saved_account_unavailable"
					}
				}
			}
			if hasChoice {
				target, err = explicitWacaiAccountTarget(choice, side, currency, bookID, choices, groups, allAccounts)
				if err != nil {
					return wacaiAccountPlan{}, err
				}
				// Explicit per-row overrides and uncertain raw transfer labels are not reusable.
				if usesExplicitBulk && !side.uncertain {
					plan.saveChoices[key] = target
				}
			}

			if hasLegs && target.key() != "" && target.currency != currency {
				if hasChoice {
					return wacaiAccountPlan{}, errors.Wrap(ledger.ErrInvalidInput, "mapped account currency conflicts with explicit native transfer leg")
				}
				target = wacaiAccountTarget{}
				reason = "ambiguous_account"
			}

			if automaticUnassigned && !hasChoice && rememberedID == "" && target.key() != "" {
				plan.AutomaticUnassignedCount++
			}
			if reason != "" {
				requirement := requirements[key]
				if requirement == nil {
					requirement = &wacaiAccountRequirement{Key: key, Side: side.side, Currency: currency, SourceName: side.name, SourceBook: row.Book, Reason: reason, PlaceholderAllowed: side.name == "" && !side.uncertain, CreateAllowed: side.name != "" && !side.uncertain, RowNumbers: []int{}, RememberedAccountID: rememberedID}
					requirements[key] = requirement
					plan.Requirements = append(plan.Requirements, requirement)
				}
				requirement.RowNumbers = append(requirement.RowNumbers, row.RowNumber)
				if target.key() == "" {
					requirement.UnresolvedCount++
					if requirement.unresolvedRows == nil {
						requirement.unresolvedRows = map[int]bool{}
					}
					requirement.unresolvedRows[row.RowNumber] = true
					plan.UnresolvedCount++
				}
			}
			if side.side == "source" {
				resolved.source = target
			} else {
				resolved.destination = target
			}
		}
		if entryType == ledger.EntryTypeTransfer && !hasLegs && resolved.source.key() != "" && resolved.destination.key() != "" {
			if resolved.source.currency != row.Currency || resolved.destination.currency != row.Currency {
				plan.addTransferReview(row, batch.DetectedSchema, book.ReportingCurrency, bookID)
				continue
			}
		}

		if entryType == ledger.EntryTypeTransfer && resolved.source.key() != "" && resolved.source.key() == resolved.destination.key() && resolved.source.currency == resolved.destination.currency {
			return wacaiAccountPlan{}, errors.Wrapf(ledger.ErrInvalidInput, "row %d requires distinct account-currency balances", row.RowNumber)
		}
		plan.rows[row.RowNumber] = resolved
	}
	for key := range mappings {
		if !allowedMappings[key] {
			return wacaiAccountPlan{}, errors.Wrap(ledger.ErrInvalidInput, "account mapping does not belong to this import plan")
		}
	}
	return plan, nil
}

func wacaiAccountMappingKey(row importsvc.PreviewRow, side wacaiAccountSide) string {
	sum := sha256.Sum256([]byte(fmt.Sprintf("%q\n%q\n%q\n%q\n%t", strings.TrimSpace(row.Book), strings.ToUpper(strings.TrimSpace(row.Currency)), side.side, strings.TrimSpace(side.name), side.uncertain)))
	return fmt.Sprintf("account:%x", sum)
}

// Automatic import identity is destination-ledger exclusive. All personal accounts
// remain explicit choices (including saved explicit
// mappings), but cannot silently pool source postings across independent books.
func wacaiAccountExclusiveToBook(account ledger.Account, bookID string) bool {
	return len(account.SharedBookIDs) == 1 && account.SharedBookIDs[0] == bookID
}

// wacaiEnabledCurrencies includes the account's preferred currency for older
// in-memory fixtures as well as every enabled native subbalance.
func wacaiEnabledCurrencies(account ledger.Account) []string {
	currencies := slices.Clone(account.Currencies)
	if account.Currency != "" && !slices.Contains(currencies, account.Currency) {
		currencies = append(currencies, account.Currency)
	}
	slices.Sort(currencies)
	return slices.Compact(currencies)
}

func defaultWacaiAccountTarget(side wacaiAccountSide, currency, bookID string, accounts []ledger.Account) (wacaiAccountTarget, string) {
	if side.uncertain {
		return wacaiAccountTarget{}, "transfer_requires_review"
	}
	if side.name == "" {
		return wacaiAccountTarget{}, "missing_account"
	}
	if _, marker := wacaiAccountCurrencySuffix(side.name); marker != "" && marker != currency {
		return wacaiAccountTarget{}, "ambiguous_account"
	}
	name := canonicalWacaiAccountName(side.name, currency)
	class := inferWacaiAccountType(name)
	var matches []ledger.Account
	classConflict := false
	for _, account := range accounts {
		if !wacaiAccountExclusiveToBook(account, bookID) {
			continue
		}
		accountName := strings.TrimSpace(account.Name)
		if _, marker := wacaiAccountCurrencySuffix(accountName); marker != "" &&
			slices.Contains(wacaiEnabledCurrencies(account), marker) {
			accountName = canonicalWacaiAccountName(accountName, marker)
		}
		if accountName != name {
			continue
		}
		// An explicit class marker (cash, credit, loan, etc.) may not silently
		// absorb a conflicting existing class. Unmarked names have no reliable
		// source class; exact unique scoped matching is the only evidence.
		if class != ledger.AccountTypeSavings && account.Type != class {
			classConflict = true
			continue
		}
		matches = append(matches, account)
	}
	if len(matches) == 0 && !classConflict {
		return wacaiAccountTarget{name: name, currency: currency, groupName: wacaiImportAccountGroupName}, ""
	}
	if len(matches) == 1 && !classConflict {
		return wacaiAccountTarget{id: matches[0].ID, currency: currency}, ""
	}
	// Do not merge already-existing physical accounts or ambiguous legacy
	// suffix variants. The user can explicitly select the intended target.
	return wacaiAccountTarget{}, "ambiguous_account"
}

func explicitWacaiAccountTarget(choice string, side wacaiAccountSide, currency, bookID string, choices map[string]ledger.Account, groups []ledger.AccountGroup, accounts []ledger.Account) (wacaiAccountTarget, error) {
	if account, ok := choices[choice]; ok {
		return wacaiAccountTarget{id: account.ID, currency: currency}, nil
	}
	switch choice {
	case wacaiCreateAccount:
		if side.name == "" || side.uncertain {
			break
		}
		return wacaiAccountTarget{name: canonicalWacaiAccountName(side.name, currency), currency: currency, groupName: wacaiImportAccountGroupName, forceNew: true}, nil
	case wacaiPlaceholder:
		if side.name != "" || side.uncertain {
			break
		}
		// Each side is a distinct non-physical placeholder, scoped to the selected book and currency.
		name := "Wacai Unspecified " + side.side + " (" + currency + ")"
		var groupIDs []string
		for _, g := range groups {
			if g.Name == wacaiPlaceholderGroupName {
				groupIDs = append(groupIDs, g.ID)
			}
		}
		var matches []ledger.Account
		for _, a := range accounts {
			if a.Name == name && a.Currency == currency && wacaiAccountExclusiveToBook(a, bookID) && slices.Contains(groupIDs, a.GroupID) {
				matches = append(matches, a)
			}
		}
		if len(matches) == 1 {
			return wacaiAccountTarget{id: matches[0].ID, currency: currency}, nil
		}
		if len(matches) > 1 || len(groupIDs) > 1 {
			return wacaiAccountTarget{}, errors.Wrap(ledger.ErrInvalidInput, "multiple matching import placeholders; select an explicit account")
		}
		return wacaiAccountTarget{name: name, currency: currency, groupName: wacaiPlaceholderGroupName}, nil
	}
	return wacaiAccountTarget{}, errors.Wrap(ledger.ErrInvalidInput, "account mapping must select an account shared with this book or an allowed explicit creation")
}

// The old parser's normalized fields remain unchanged for durable row identity.
// Read immutable raw transfer cells for account placement only. Never treat a
// thousands separator as an account or invent an unlabelled counterparty.
var strictWacaiTransferLeg = regexp.MustCompile(`^\s*([^,:：，;|]+?)[:：]\s*([+-][0-9]+(?:,[0-9]{3})*(?:\.[0-9]+)?)\s*(?:[,，;|]\s*|$)`)

type wacaiNativeEvidence struct {
	source, destination         int64
	sourceName, destinationName string
}

func wacaiExactNativeEvidence(row importsvc.PreviewRow, schema importsvc.DetectedSchema) (wacaiNativeEvidence, bool) {
	var evidence wacaiNativeEvidence
	remaining := strings.TrimSpace(row.Raw[schema.Columns["account"]])
	for remaining != "" {
		match := strictWacaiTransferLeg.FindStringSubmatch(remaining)
		if len(match) != 3 {
			return wacaiNativeEvidence{}, false
		}
		amount, err := importAmountCents(strings.TrimLeft(match[2], "+-"))
		if err != nil {
			return wacaiNativeEvidence{}, false
		}
		name := strings.TrimSpace(match[1])
		if name == "" {
			return wacaiNativeEvidence{}, false
		}
		if strings.HasPrefix(match[2], "-") {
			if evidence.source != 0 {
				return wacaiNativeEvidence{}, false
			}
			evidence.source = amount
			evidence.sourceName = name
		} else {
			if evidence.destination != 0 {
				return wacaiNativeEvidence{}, false
			}
			evidence.destination = amount
			evidence.destinationName = name
		}
		remaining = strings.TrimSpace(remaining[len(match[0]):])
	}
	return evidence, evidence.source > 0 && evidence.destination > 0
}

func wacaiExactNativeLegAmounts(row importsvc.PreviewRow, schema importsvc.DetectedSchema) (int64, int64, bool) {
	evidence, ok := wacaiExactNativeEvidence(row, schema)
	return evidence.source, evidence.destination, ok
}

func validateWacaiTransferReview(row importsvc.PreviewRow, schema importsvc.DetectedSchema, reporting string, legs ledger.TransferLegs) error {
	source, dest, ok := wacaiExactNativeLegAmounts(row, schema)
	rowAmount, err := importAmountCents(row.Amount)
	if !ok || err != nil || source != rowAmount || legs.SourceAmountCents != source || legs.DestinationAmountCents != dest || legs.SourceCurrency != row.Currency || legs.ReportingCurrency != reporting {
		return errors.Wrap(ledger.ErrInvalidInput, "transfer confirmation must match immutable native source amounts")
	}
	src, dst := wacaiAccountSides(row, schema, ledger.EntryTypeTransfer)
	if src.uncertain || dst.uncertain {
		return errors.Wrap(ledger.ErrInvalidInput, "transfer source labels are unresolved")
	}
	srcMarker, srcConflict := wacaiCurrencyMarker(src.name)
	dstMarker, dstConflict := wacaiCurrencyMarker(dst.name)
	if srcConflict || dstConflict || srcMarker != "" && srcMarker != legs.SourceCurrency || dstMarker != "" && dstMarker != legs.DestinationCurrency {
		return errors.Wrap(ledger.ErrInvalidInput, "transfer confirmation contradicts explicit currency evidence")
	}
	if legs.FeeTreatment != "none" && legs.FeeTreatment != "unclassified" {
		return errors.Wrap(ledger.ErrInvalidInput, "transfer fee treatment requires review")
	}
	switch legs.DestinationCurrency {
	case "USD", "CAD", "CNY", "EUR", "HKD", "JPY":
	default:
		return errors.Wrap(ledger.ErrInvalidInput, "unsupported destination currency")
	}
	sameCurrencyMismatch := legs.SourceCurrency == legs.DestinationCurrency && source != dest
	if sameCurrencyMismatch && (legs.FeeTreatment != "unclassified" || legs.ValuationStatus != "unknown") {
		return errors.Wrap(ledger.ErrInvalidInput, "same-currency unequal legs require unclassified fee and unknown valuation")
	}
	switch legs.ValuationStatus {
	case "unknown":
		if legs.ReportingAmountCents != nil {
			return errors.Wrap(ledger.ErrInvalidInput, "unknown valuation must be null")
		}
	case "known":
		if legs.ReportingAmountCents == nil || *legs.ReportingAmountCents <= 0 ||
			legs.ReportingCurrency == legs.SourceCurrency && *legs.ReportingAmountCents != source ||
			legs.ReportingCurrency == legs.DestinationCurrency && *legs.ReportingAmountCents != dest {
			return errors.Wrap(ledger.ErrInvalidInput, "transfer principal/reporting amounts require explicit fee or valuation review")
		}
	default:
		return errors.Wrap(ledger.ErrInvalidInput, "invalid transfer valuation status")
	}
	return nil
}

// wacaiTransferMonetaryReview distinguishes known equal one-amount transfers
// from immutable source evidence that needs distinct native leg interpretation.
// Account mappings alone cannot change or erase conflicting monetary evidence.
func wacaiTransferMonetaryReview(row importsvc.PreviewRow, schema importsvc.DetectedSchema) bool {
	raw := strings.TrimSpace(row.Raw[schema.Columns["account"]])
	if raw == "" || !strings.ContainsAny(raw, ":：") {
		return false
	}
	amount, ok := new(big.Rat).SetString(strings.ReplaceAll(strings.TrimSpace(row.Amount), ",", ""))
	if !ok || amount.Sign() <= 0 {
		return true
	}
	var debit, credit *big.Rat
	remaining := raw
	for remaining != "" {
		match := strictWacaiTransferLeg.FindStringSubmatch(remaining)
		if len(match) != 3 {
			return true
		}
		value, ok := new(big.Rat).SetString(strings.ReplaceAll(match[2], ",", ""))
		if !ok || value.Sign() == 0 {
			return true
		}
		if value.Sign() < 0 {
			if debit != nil {
				return true
			}
			debit = new(big.Rat).Neg(value)
		} else {
			if credit != nil {
				return true
			}
			credit = value
		}
		remaining = strings.TrimSpace(remaining[len(match[0]):])
	}
	return (debit != nil && debit.Cmp(amount) != 0) || (credit != nil && credit.Cmp(amount) != 0)
}

func wacaiAccountSides(row importsvc.PreviewRow, schema importsvc.DetectedSchema, entryType ledger.EntryType) (src wacaiAccountSide, dst wacaiAccountSide) {
	src = wacaiAccountSide{side: "source", name: strings.TrimSpace(row.Account)}
	dst = wacaiAccountSide{}
	if entryType != ledger.EntryTypeTransfer {
		return src, dst
	}
	dst.side = "destination"
	raw := strings.TrimSpace(row.Raw[schema.Columns["account"]])
	defer func() {
		if src.name != "" && src.name == dst.name {
			src.uncertain = true
			dst.uncertain = true
		}
		if src.uncertain || dst.uncertain {
			label := raw
			if label == "" {
				label = strings.TrimSpace(row.Account + " " + row.DestinationAccount)
			}
			src.name = label
			dst.name = label
		}
	}()
	var alternate string
	for header, value := range row.Raw {
		switch strings.ToLower(strings.TrimSpace(header)) {
		case "destination account", "destinationaccount", "destination_account", "target account", "转入账户", "目标账户", "收款账户":
			value = strings.TrimSpace(value)
			if value == "" {
				continue
			}
			if alternate != "" && alternate != value {
				src.uncertain = true
				dst.uncertain = true
				return src, dst
			}
			alternate = value
		}
	}
	if raw == "" {
		if src.name != "" {
			raw = src.name
		}
		if raw == "" {
			dst.name = alternate
			return src, dst
		}
	}
	if alternate != "" && !strings.ContainsAny(raw, ":：,，;|") {
		src.name = raw
		dst.name = alternate
		return src, dst
	}
	src.name = ""
	remaining := raw
	for remaining != "" {
		match := strictWacaiTransferLeg.FindStringSubmatch(remaining)
		if len(match) != 3 {
			src.uncertain = true
			dst.uncertain = true
			return src, dst
		}
		name := strings.TrimSpace(match[1])
		if name == "" {
			src.uncertain = true
			dst.uncertain = true
			return src, dst
		}
		if strings.HasPrefix(match[2], "-") {
			if src.name != "" {
				src.uncertain = true
				dst.uncertain = true
				return src, dst
			}
			src.name = name
		} else {
			if dst.name != "" {
				src.uncertain = true
				dst.uncertain = true
				return src, dst
			}
			dst.name = name
		}
		remaining = strings.TrimSpace(remaining[len(match[0]):])
	}
	if alternate != "" {
		if dst.name != "" && dst.name != alternate {
			src.uncertain = true
			dst.uncertain = true
			return src, dst
		}
		dst.name = alternate
	}
	return src, dst
}

// materializeWacaiAccounts creates only targets explicitly resolved by the plan.
// Separate target keys prevent missing source and destination collapsing into a self-transfer.
func materializeWacaiAccounts(ctx context.Context, service *ledger.Service, actor ledger.Actor, bookID string, plan wacaiAccountPlan) (map[int]wacaiResolvedRow, error) {
	if plan.UnresolvedCount > 0 {
		return nil, errors.Wrap(ledger.ErrInvalidInput, "unresolved Wacai account mappings")
	}
	if len(plan.rows) == 0 && len(plan.saveChoices) == 0 {
		return plan.rows, nil
	}
	// Refresh uploader-owned groups after acquiring an independent user
	// materialization lock; plans in different books can predate one another's
	// account-group creation. Source/application claims remain book-scoped.
	unlock := lockWacaiAccountMaterialization(actor.UserID)
	defer unlock()
	freshGroups, err := listAllImportAccountGroups(ctx, service, actor)
	if err != nil {
		return nil, err
	}
	freshAccounts, err := listAllImportAccounts(ctx, service, actor)
	if err != nil {
		return nil, err
	}
	accountByID := make(map[string]ledger.Account, len(freshAccounts))
	for _, account := range freshAccounts {
		accountByID[account.ID] = account
	}
	groupCount := len(freshGroups)
	created := map[string]string{}
	groups := map[string]string{}
	for _, group := range freshGroups {
		if groups[group.Name] == "" {
			groups[group.Name] = group.ID
		}
	}
	enableNative := func(target wacaiAccountTarget) (wacaiAccountTarget, error) {
		account, ok := accountByID[target.id]
		if !ok {
			return target, errors.Wrap(ledger.ErrInvalidInput, "mapped account is no longer owned by actor")
		}
		currencies := wacaiEnabledCurrencies(account)
		if !slices.Contains(currencies, target.currency) {
			updated, err := service.EnableAccountCurrencies(ctx, actor, target.id, append(currencies, target.currency))
			if err != nil {
				return target, err
			}
			accountByID[target.id] = updated
		}
		return target, nil
	}
	resolve := func(target wacaiAccountTarget) (wacaiAccountTarget, error) {
		if target.id != "" {
			return enableNative(target)
		}
		if target.name == "" {
			return target, nil
		}
		key := target.key()
		if id := created[key]; id != "" {
			target.id = id
			return enableNative(target)
		}
		// Plans can predate another application. Re-evaluate existing scoped
		// identities under the uploader materialization lock.
		if target.groupName == wacaiImportAccountGroupName && !target.forceNew {
			fresh, reason := defaultWacaiAccountTarget(wacaiAccountSide{side: "source", name: target.name}, target.currency, bookID, freshAccounts)
			if reason != "" {
				return target, errors.Wrap(ledger.ErrInvalidInput, "account identity changed; review the import plan")
			}
			if fresh.id != "" {
				target.id = fresh.id
				created[key] = fresh.id
				return enableNative(target)
			}
		}
		groupID := groups[target.groupName]
		if groupID == "" {
			group, err := service.CreateAccountGroup(ctx, ledger.CreateAccountGroupRequest{Actor: actor, Name: target.groupName, SortOrder: groupCount + 1})
			if err != nil {
				return target, err
			}
			groupID = group.ID
			groups[target.groupName] = groupID
			groupCount++
		}
		typeOfAccount := inferWacaiAccountType(target.name)
		if target.groupName == wacaiPlaceholderGroupName {
			typeOfAccount = ledger.AccountTypeCash
		}
		account, err := service.CreateAccount(ctx, ledger.CreateAccountRequest{Actor: actor, GroupID: groupID, Name: target.name, Type: typeOfAccount, Currency: target.currency, SharedBookIDs: []string{bookID}})
		if err != nil {
			return target, err
		}
		created[key] = account.ID
		accountByID[account.ID] = account
		freshAccounts = append(freshAccounts, account)
		target.id = account.ID
		return target, nil
	}
	// Resolve in source row order to preserve stable reference creation.
	numbers := make([]int, 0, len(plan.rows))
	for number := range plan.rows {
		numbers = append(numbers, number)
	}
	slices.Sort(numbers)
	for _, number := range numbers {
		row := plan.rows[number]
		var err error
		row.source, err = resolve(row.source)
		if err != nil {
			return nil, err
		}
		row.destination, err = resolve(row.destination)
		if err != nil {
			return nil, err
		}
		if row.destination.id != "" && row.source.id == row.destination.id && row.source.currency == row.destination.currency {
			return nil, errors.Wrap(ledger.ErrInvalidInput, "transfer requires distinct account-currency balances")
		}
		plan.rows[number] = row
	}
	approved := map[string]string{}
	for key, target := range plan.saveChoices {
		resolved, err := resolve(target)
		if err != nil {
			return nil, err
		}
		if resolved.id != "" {
			approved[key] = resolved.id
		}
	}
	if len(approved) > 0 {
		if err := service.SaveImportAccountMappings(ctx, actor, bookID, approved); err != nil {
			return nil, err
		}
	}

	return plan.rows, nil
}

// accountReviewPage returns only the requested bounded page of authorized staged source facts.
func accountReviewPage(plan wacaiAccountPlan, rows []importsvc.PreviewRow, group string, page int) (*wacaiAccountReviewPage, error) {
	if group == "" {
		if page != 0 {
			return nil, errors.Wrap(ledger.ErrInvalidInput, "review group required")
		}
		return nil, nil //nolint:nilnil // No requested review group means an optional page is intentionally omitted.
	}
	if page < 1 || page > 100000 {
		return nil, errors.Wrap(ledger.ErrInvalidInput, "invalid review page")
	}
	for _, req := range plan.Requirements {
		if req.Key != group {
			continue
		}
		start := (page - 1) * importReviewPageSize
		end := min(start+importReviewPageSize, len(req.RowNumbers))
		result := &wacaiAccountReviewPage{Page: page, Total: len(req.RowNumbers), PageSize: importReviewPageSize, Rows: []wacaiAccountReviewRow{}}
		if start >= end {
			return result, nil
		}
		selected := map[int]bool{}
		for _, n := range req.RowNumbers[start:end] {
			selected[n] = true
		}
		for _, row := range rows {
			if selected[row.RowNumber] {
				result.Rows = append(result.Rows, wacaiAccountReviewRow{NeedsAction: req.unresolvedRows[row.RowNumber], RowNumber: row.RowNumber, OccurredAt: row.OccurredAt, Amount: row.Amount, Currency: row.Currency, Type: row.Type, Category: row.Category, Note: row.Note, Merchant: row.Merchant, Account: row.Account, DestinationAccount: row.DestinationAccount})
			}
		}
		return result, nil
	}
	return nil, errors.Wrap(ledger.ErrInvalidInput, "review group does not belong to this import")
}
