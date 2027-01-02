package ledger

import (
	"context"
	"reflect"
	"strings"
	"time"

	"github.com/Laisky/errors/v2"
)

const (
	defaultEntryPageSize = 50
	maxEntryPageSize     = 100
	maxNoteLength        = 500
	maxMerchantLength    = 120
	maxTagLength         = 64
	maxTagsPerEntry      = 20
)

// ListEntries receives an actor and pagination request, enforces membership, and returns book entries.
func (s *Service) ListEntries(ctx context.Context, request ListEntriesRequest) (EntryList, error) {
	if request.Actor.UserID == "" {
		return EntryList{}, errors.Wrap(ErrInvalidInput, "actor user id is required")
	}
	if request.BookID == "" {
		return EntryList{}, errors.Wrap(ErrInvalidInput, "book id is required")
	}
	if _, err := s.store.Member(ctx, request.BookID, request.Actor.UserID); err != nil {
		return EntryList{}, errors.Wrapf(ErrAccessDenied, "authorize entry list for user %q", request.Actor.UserID)
	}

	if !request.OccurredFrom.IsZero() && !request.OccurredBefore.IsZero() && !request.OccurredFrom.Before(request.OccurredBefore) {
		return EntryList{}, errors.Wrap(ErrInvalidInput, "entry time range must be increasing")
	}
	request.Query = strings.TrimSpace(request.Query)
	if len([]rune(request.Query)) > 200 {
		return EntryList{}, errors.Wrap(ErrInvalidInput, "search query too long")
	}
	request.Page, request.PageSize = normalizeEntryPage(request.Page, request.PageSize)
	return s.store.EntriesPage(ctx, request)
}

// GetEntry reads one entry within a book after checking active membership.
func (s *Service) GetEntry(ctx context.Context, actor Actor, bookID, entryID string) (Entry, error) {
	if actor.UserID == "" || bookID == "" || entryID == "" {
		return Entry{}, errors.Wrap(ErrInvalidInput, "actor, book and entry identifiers are required")
	}
	if _, err := s.store.Member(ctx, bookID, actor.UserID); err != nil {
		return Entry{}, errors.Wrap(ErrAccessDenied, "authorize entry read")
	}
	return s.store.Entry(ctx, bookID, entryID)
}

// ImportEntriesByIDs returns entries in their original batch order after a single authorized read.
func (s *Service) ImportEntriesByIDs(ctx context.Context, actor Actor, bookID string, ids []string) ([]Entry, error) {
	if _, err := s.store.Member(ctx, bookID, actor.UserID); err != nil {
		return nil, errors.Wrap(ErrAccessDenied, "authorize applied import read")
	}
	entries, err := s.store.EntriesByIDs(ctx, bookID, ids)
	if err != nil {
		return nil, errors.Wrap(err, "load applied import entries by receipt identifiers")
	}
	indexed := make(map[string]Entry, len(entries))
	for _, entry := range entries {
		indexed[entry.ID] = entry
	}
	result := make([]Entry, 0, len(ids))
	for _, id := range ids {
		if entry, ok := indexed[id]; ok {
			result = append(result, entry)
		}
	}
	return result, nil
}

// ExistingImportKeys authorizes an import writer before checking book-local source identities.
func (s *Service) ExistingImportKeys(ctx context.Context, actor Actor, bookID string, identities []string) (map[string]bool, error) {
	member, err := s.store.Member(ctx, bookID, actor.UserID)
	if err != nil || member.Role == RoleViewer {
		return nil, errors.Wrap(ErrAccessDenied, "authorize import identities")
	}
	return s.store.ExistingImportKeys(ctx, bookID, identities)
}

// CreateEntry receives an actor request, enforces book policy, validates input, and stores an entry.
func (s *Service) CreateEntry(ctx context.Context, request CreateEntryRequest) (Entry, error) {
	if request.Actor.UserID == "" {
		return Entry{}, errors.Wrap(ErrInvalidInput, "actor user id is required")
	}
	if request.BookID == "" {
		return Entry{}, errors.Wrap(ErrInvalidInput, "book id is required")
	}

	book, err := s.store.Book(ctx, request.BookID)
	if err != nil {
		return Entry{}, errors.Wrap(err, "load book")
	}

	member, err := s.store.Member(ctx, request.BookID, request.Actor.UserID)
	if err != nil {
		return Entry{}, errors.Wrapf(ErrAccessDenied, "authorize entry create for user %q", request.Actor.UserID)
	}
	if member.Role == RoleViewer {
		return Entry{}, errors.Wrapf(ErrAccessDenied, "viewer %q cannot create entries", request.Actor.UserID)
	}
	creatorUserID, err := s.createEntryCreatorUserID(request)
	if err != nil {
		return Entry{}, errors.Wrap(err, "validate creator")
	}
	request.SubjectID = strings.TrimSpace(request.SubjectID)
	if err := s.validateEntrySubject(ctx, request.BookID, request.SubjectID); err != nil {
		return Entry{}, errors.Wrap(err, "validate entry subject")
	}

	request.TransferLegs = normalizeTransferLegs(request.TransferLegs)
	var account Account
	if !request.Informational || strings.TrimSpace(request.AccountID) != "" {
		account, err = s.visibleAccount(ctx, request.Actor, request.AccountID)
		if err != nil {
			return Entry{}, errors.Wrap(err, "load entry account")
		}
	}
	var destination Account
	if strings.TrimSpace(request.DestinationAccountID) != "" {
		destination, err = s.visibleAccount(ctx, request.Actor, request.DestinationAccountID)
		if err != nil {
			return Entry{}, err
		}
	}
	category, err := s.entryCategory(ctx, request.BookID, request.CategoryID)
	if err != nil {
		return Entry{}, err
	}
	account, err = selectEntryAccountCurrency(account, request.AccountCurrency, request.TransferLegs)
	if err != nil {
		return Entry{}, err
	}
	if request.TransferLegs != nil {
		if err := validateTransferLegAccounts(request.TransferLegs, account, destination, book.ReportingCurrency); err != nil {
			return Entry{}, err
		}
	}
	if err := validateImplicitTransferDestination(request.Type, request.TransferLegs, request.Informational, request.TransactionCurrency, account, destination); err != nil {
		return Entry{}, err
	}
	if err := validateCreateEntryRequest(request, account, book, category, trustedImportSource(request)); err != nil {
		return Entry{}, err
	}

	entry, err := newEntryFromRequest(request, book, account, creatorUserID)
	if err != nil {
		return Entry{}, err
	}

	var created Entry
	if request.ImportIdentity != "" {
		created, err = s.store.CreateImportedEntry(ctx, entry, request.ImportIdentity)
	} else {
		created, err = s.store.CreateEntry(ctx, entry)
	}
	if err != nil {
		return Entry{}, errors.Wrap(err, "create entry")
	}

	s.reportRevision.Add(1)
	return created, nil
}

// newEntryFromRequest builds the canonical server-controlled record shared by normal and import creation.
func newEntryFromRequest(request CreateEntryRequest, book Book, account Account, creatorUserID string) (Entry, error) {
	transactionCurrency := strings.ToUpper(strings.TrimSpace(request.TransactionCurrency))
	if transactionCurrency == "" {
		transactionCurrency = account.Currency
	}

	entryID, err := NewEntryID()
	if err != nil {
		return Entry{}, err
	}

	now := time.Now().UTC()
	entry := Entry{
		TransferLegs:          request.TransferLegs,
		ID:                    entryID,
		BookID:                request.BookID,
		CreatorUserID:         creatorUserID,
		SubjectID:             request.SubjectID,
		Type:                  request.Type,
		AccountID:             strings.TrimSpace(request.AccountID),
		DestinationAccountID:  strings.TrimSpace(request.DestinationAccountID),
		CategoryID:            strings.TrimSpace(request.CategoryID),
		AmountCents:           request.AmountCents,
		Informational:         request.Informational,
		TransactionCurrency:   transactionCurrency,
		AccountCurrency:       account.Currency,
		BookReportingCurrency: book.ReportingCurrency,
		ExchangeRate:          strings.TrimSpace(request.ExchangeRate),
		OccurredAt:            request.OccurredAt.UTC(),
		Note:                  strings.TrimSpace(request.Note),
		Merchant:              strings.TrimSpace(request.Merchant),
		Tags:                  normalizeTags(request.Tags),
		CreatedAt:             now,
		UpdatedAt:             now,
	}

	if request.ImportIdentity != "" {
		entry.RawSource = request.ImportRawSource
	}

	return entry, nil
}

// createEntryCreatorUserID verifies that the authenticated actor is the transaction creator.
func (s *Service) createEntryCreatorUserID(request CreateEntryRequest) (string, error) {
	creatorUserID := strings.TrimSpace(request.CreatorUserID)
	if creatorUserID != "" && creatorUserID != request.Actor.UserID {
		return "", errors.Wrap(ErrAccessDenied, "creator must be the authenticated actor")
	}
	return request.Actor.UserID, nil
}

// UpdateEntry receives an actor request, enforces mutation policy, validates final state, and stores the entry.
func (s *Service) UpdateEntry(ctx context.Context, request UpdateEntryRequest) (Entry, error) {
	if request.Actor.UserID == "" {
		return Entry{}, errors.Wrap(ErrInvalidInput, "actor user id is required")
	}
	if request.BookID == "" {
		return Entry{}, errors.Wrap(ErrInvalidInput, "book id is required")
	}
	if request.EntryID == "" {
		return Entry{}, errors.Wrap(ErrInvalidInput, "entry id is required")
	}
	if !updateEntryRequestHasFields(request) {
		return Entry{}, errors.Wrap(ErrInvalidInput, "entry update must include at least one field")
	}

	policy, err := s.EntryMutationPolicy(ctx, request.Actor, request.BookID, request.EntryID)
	if err != nil {
		return Entry{}, err
	}
	if !policy.CanUpdate {
		return Entry{}, errors.Wrapf(ErrAccessDenied, "actor %q cannot update entry %q", request.Actor.UserID, request.EntryID)
	}

	book, err := s.store.Book(ctx, request.BookID)
	if err != nil {
		return Entry{}, errors.Wrap(err, "load book")
	}
	entry, err := s.store.Entry(ctx, request.BookID, request.EntryID)
	if err != nil {
		return Entry{}, errors.Wrap(err, "load entry")
	}

	patched := patchEntry(entry, request)
	patched.TransferLegs = normalizeTransferLegs(patched.TransferLegs)
	if request.AccountCurrency != nil {
		patched.AccountCurrency = strings.ToUpper(strings.TrimSpace(*request.AccountCurrency))
	}
	if request.TransferLegs != nil && request.AccountCurrency == nil {
		patched.AccountCurrency = request.TransferLegs.SourceCurrency
	}
	// Source-only monetary facts are immutable until a dedicated review/resolution flow exists.
	sourceOnly := entry.Informational || sourceOnlyTransfer(entry.TransferLegs)
	if sourceOnly && (patched.AmountCents != entry.AmountCents || patched.Type != entry.Type || patched.AccountID != entry.AccountID || patched.DestinationAccountID != entry.DestinationAccountID || patched.TransactionCurrency != entry.TransactionCurrency || patched.AccountCurrency != entry.AccountCurrency || patched.ExchangeRate != entry.ExchangeRate || !reflect.DeepEqual(patched.TransferLegs, normalizeTransferLegs(entry.TransferLegs))) {
		return Entry{}, errors.Wrap(ErrInvalidInput, "source monetary facts cannot be manually changed")
	}
	if request.SubjectID != nil && patched.SubjectID != entry.SubjectID {
		if err := s.validateEntrySubject(ctx, request.BookID, patched.SubjectID); err != nil {
			return Entry{}, errors.Wrap(err, "validate changed subject")
		}
	}
	monetaryChanged := patched.AmountCents != entry.AmountCents || patched.Type != entry.Type ||
		patched.AccountID != entry.AccountID || patched.DestinationAccountID != entry.DestinationAccountID ||
		patched.TransactionCurrency != entry.TransactionCurrency || patched.AccountCurrency != entry.AccountCurrency ||
		patched.ExchangeRate != entry.ExchangeRate || !reflect.DeepEqual(patched.TransferLegs, normalizeTransferLegs(entry.TransferLegs))
	if monetaryChanged {
		for _, id := range []string{entry.AccountID, entry.DestinationAccountID, patched.AccountID, patched.DestinationAccountID} {
			if strings.TrimSpace(id) != "" {
				if _, err := s.visibleAccount(ctx, request.Actor, id); err != nil {
					return Entry{}, errors.Wrap(ErrAccessDenied, "monetary edit requires ownership of every account")
				}
			}
		}
	}
	var account Account
	if !patched.Informational || strings.TrimSpace(patched.AccountID) != "" {
		account, err = s.updateEntryAccount(ctx, request.Actor, entry.AccountID, patched.AccountID, request.AccountID != nil)
		if err != nil {
			return Entry{}, errors.Wrap(err, "load updated account")
		}
	}
	var destination Account
	if strings.TrimSpace(patched.DestinationAccountID) != "" {
		destination, err = s.updateEntryAccount(ctx, request.Actor, entry.DestinationAccountID, patched.DestinationAccountID, request.DestinationAccountID != nil)
		if err != nil {
			return Entry{}, err
		}
	}
	if patched.AccountID != entry.AccountID && request.AccountCurrency == nil && request.TransferLegs == nil {
		patched.AccountCurrency = account.Currency
	}
	account, err = selectEntryAccountCurrency(account, patched.AccountCurrency, patched.TransferLegs)
	if err != nil {
		return Entry{}, err
	}
	category, err := s.entryCategory(ctx, request.BookID, patched.CategoryID)
	if err != nil {
		return Entry{}, err
	}

	// A monetary edit to an explicit transfer requires the complete replacement valuation.
	if entry.TransferLegs != nil && request.TransferLegs == nil && (patched.Type != entry.Type || patched.AccountID != entry.AccountID || patched.DestinationAccountID != entry.DestinationAccountID || patched.AmountCents != entry.AmountCents || patched.TransactionCurrency != entry.TransactionCurrency || patched.AccountCurrency != entry.AccountCurrency || patched.ExchangeRate != entry.ExchangeRate) {
		return Entry{}, errors.Wrap(ErrInvalidInput, "explicit transfer monetary edits require complete transferLegs")
	}
	if patched.TransferLegs != nil && (request.TransferLegs == nil || sourceOnly) {
		// Preserve historical reporting snapshot when the book currency changed.
		book.ReportingCurrency = entry.BookReportingCurrency
	}
	if patched.TransferLegs != nil {
		if err := validateTransferLegAccounts(patched.TransferLegs, account, destination, book.ReportingCurrency); err != nil {
			return Entry{}, err
		}
	}
	validationRequest := CreateEntryRequest{
		TransferLegs:          patched.TransferLegs,
		Actor:                 request.Actor,
		BookID:                request.BookID,
		Type:                  patched.Type,
		AccountID:             patched.AccountID,
		DestinationAccountID:  patched.DestinationAccountID,
		CategoryID:            patched.CategoryID,
		AmountCents:           patched.AmountCents,
		Informational:         patched.Informational,
		TransactionCurrency:   patched.TransactionCurrency,
		BookReportingCurrency: book.ReportingCurrency,
		ExchangeRate:          patched.ExchangeRate,
		OccurredAt:            patched.OccurredAt,
		Note:                  patched.Note,
		Merchant:              patched.Merchant,
		Tags:                  patched.Tags,
	}
	if err := validateImplicitTransferDestination(patched.Type, patched.TransferLegs, patched.Informational, patched.TransactionCurrency, account, destination); err != nil {
		return Entry{}, err
	}
	if err := validateCreateEntryRequest(validationRequest, account, book, category, sourceOnly && entry.RawSource != ""); err != nil {
		return Entry{}, err
	}

	patched.AccountCurrency = account.Currency
	patched.BookReportingCurrency = book.ReportingCurrency
	patched.TransactionCurrency = strings.ToUpper(strings.TrimSpace(patched.TransactionCurrency))
	if patched.TransactionCurrency == "" {
		patched.TransactionCurrency = account.Currency
	}
	patched.UpdatedAt = time.Now().UTC()

	updated, err := s.store.UpdateEntry(ctx, patched)
	if err != nil {
		return Entry{}, errors.Wrap(err, "update entry")
	}

	s.reportRevision.Add(1)
	return updated, nil
}

// entryCategory receives a book id and optional category id and returns the matching active book category.
func (s *Service) entryCategory(ctx context.Context, bookID string, categoryID string) (*Category, error) {
	categoryID = strings.TrimSpace(categoryID)
	if categoryID == "" {
		return nil, nil //nolint:nilnil // Category is optional on entries.
	}

	categories, err := s.store.Categories(ctx, bookID)
	if err != nil {
		return nil, errors.Wrap(err, "load categories")
	}
	return entryCategoryFromList(categories, categoryID)
}

func entryCategoryFromList(categories []Category, categoryID string) (*Category, error) {
	categoryID = strings.TrimSpace(categoryID)
	if categoryID == "" {
		return nil, nil //nolint:nilnil // an entry may deliberately have no category
	} //nolint:nilnil // Category is optional.
	for _, category := range categories {
		if category.ID != categoryID {
			continue
		}
		if category.Archived {
			return nil, errors.Wrapf(ErrInvalidInput, "category %q is archived", categoryID)
		}

		return &category, nil
	}

	return nil, errors.Wrapf(ErrNotFound, "category %q not found", categoryID)
}

// updateEntryAccount receives account ids and returns the account while enforcing visibility for changed references.
func (s *Service) updateEntryAccount(ctx context.Context, actor Actor, currentAccountID string, nextAccountID string, _ bool) (Account, error) {
	if strings.TrimSpace(currentAccountID) != strings.TrimSpace(nextAccountID) {
		return s.visibleAccount(ctx, actor, nextAccountID)
	}

	account, err := s.accountByID(ctx, nextAccountID)
	if err != nil {
		return Account{}, err
	}

	return account, nil
}

// updateEntryRequestHasFields receives an update request and reports whether it changes any client-owned field.
func updateEntryRequestHasFields(request UpdateEntryRequest) bool {
	return request.SubjectID != nil || request.TransferLegs != nil || request.Type != nil ||
		request.AccountID != nil ||
		request.DestinationAccountID != nil ||
		request.CategoryID != nil ||
		request.AmountCents != nil ||
		request.TransactionCurrency != nil || request.AccountCurrency != nil ||
		request.ExchangeRate != nil ||
		request.OccurredAt != nil ||
		request.Note != nil ||
		request.Merchant != nil ||
		request.Tags != nil
}

// DeleteEntry receives actor identity and deletes an entry when role and creator policy allows it.
func (s *Service) DeleteEntry(ctx context.Context, actor Actor, bookID string, entryID string) error {
	policy, err := s.EntryMutationPolicy(ctx, actor, bookID, entryID)
	if err != nil {
		return err
	}
	if !policy.CanDelete {
		return errors.Wrapf(ErrAccessDenied, "actor %q cannot delete entry %q", actor.UserID, entryID)
	}
	if err := s.store.DeleteEntry(ctx, bookID, entryID); err != nil {
		return errors.Wrap(err, "delete entry")
	}
	s.reportRevision.Add(1)
	return nil
}

// patchEntry receives an existing entry and update request and returns the patched entry.
func patchEntry(entry Entry, request UpdateEntryRequest) Entry {
	patched := cloneEntry(entry)
	if request.SubjectID != nil {
		patched.SubjectID = strings.TrimSpace(*request.SubjectID)
	}
	if request.TransferLegs != nil {
		legs := *request.TransferLegs
		patched.TransferLegs = &legs
	}
	if request.Type != nil {
		patched.Type = *request.Type
	}
	if request.AccountID != nil {
		patched.AccountID = strings.TrimSpace(*request.AccountID)
	}
	if request.DestinationAccountID != nil {
		patched.DestinationAccountID = strings.TrimSpace(*request.DestinationAccountID)
	}
	if request.CategoryID != nil {
		patched.CategoryID = strings.TrimSpace(*request.CategoryID)
	}
	if request.AmountCents != nil {
		patched.AmountCents = *request.AmountCents
	}
	if request.TransactionCurrency != nil {
		patched.TransactionCurrency = strings.ToUpper(strings.TrimSpace(*request.TransactionCurrency))
	}
	if request.ExchangeRate != nil {
		patched.ExchangeRate = strings.TrimSpace(*request.ExchangeRate)
	}
	if request.OccurredAt != nil {
		patched.OccurredAt = request.OccurredAt.UTC()
	}
	if request.Note != nil {
		patched.Note = strings.TrimSpace(*request.Note)
	}
	if request.Merchant != nil {
		patched.Merchant = strings.TrimSpace(*request.Merchant)
	}
	if request.Tags != nil {
		patched.Tags = normalizeTags(*request.Tags)
	}

	return patched
}

// accountByID receives an account id and returns the matching account without applying actor visibility.
func (s *Service) accountByID(ctx context.Context, accountID string) (Account, error) {
	accountID = strings.TrimSpace(accountID)
	if accountID == "" {
		return Account{}, errors.Wrap(ErrInvalidInput, "account id is required")
	}

	accounts, err := s.store.Accounts(ctx)
	if err != nil {
		return Account{}, errors.Wrap(err, "load accounts")
	}
	for _, account := range accounts {
		if account.ID == accountID {
			return account, nil
		}
	}

	return Account{}, errors.Wrapf(ErrNotFound, "account %q not found", accountID)
}

// visibleAccount receives actor and account ids and returns an account visible for entry creation.
func (s *Service) visibleAccount(ctx context.Context, actor Actor, accountID string) (Account, error) {
	accountID = strings.TrimSpace(accountID)
	if accountID == "" {
		return Account{}, errors.Wrap(ErrInvalidInput, "account id is required")
	}

	accounts, err := s.store.Accounts(ctx)
	if err != nil {
		return Account{}, errors.Wrap(err, "load accounts")
	}
	return visibleAccountFromList(accounts, actor, accountID)
}

func visibleAccountFromList(accounts []Account, actor Actor, accountID string) (Account, error) {
	accountID = strings.TrimSpace(accountID)
	if accountID == "" {
		return Account{}, errors.Wrap(ErrInvalidInput, "account id is required")
	}
	for _, account := range accounts {
		if account.ID != accountID {
			continue
		}
		if account.UserID == actor.UserID {
			return account, nil
		}

		return Account{}, errors.Wrapf(ErrAccessDenied, "account %q is not owned by actor %q", accountID, actor.UserID)
	}

	return Account{}, errors.Wrapf(ErrNotFound, "account %q not found", accountID)
}

// validateCreateEntryRequest receives create input and references and returns an error when constraints fail.
func trustedImportSource(request CreateEntryRequest) bool {
	return request.ImportIdentity != "" && request.ImportRawSource != ""
}

func validateCreateEntryRequest(request CreateEntryRequest, account Account, book Book, category *Category, trustedSource bool) error {
	if !isSupportedEntryType(request.Type) {
		return errors.Wrap(ErrInvalidInput, "entry type is invalid")
	}
	if request.Informational {
		if !trustedSource || request.AmountCents != 0 || request.TransferLegs != nil {
			return errors.Wrap(ErrInvalidInput, "informational entry requires trusted zero source evidence without transfer movement")
		}
	} else if request.AmountCents <= 0 {
		return errors.Wrap(ErrInvalidInput, "amount must be positive")
	}
	if sourceOnlyTransfer(request.TransferLegs) && !trustedSource {
		return errors.Wrap(ErrInvalidInput, "unclassified or unknown transfer requires trusted source evidence")
	}
	if request.OccurredAt.IsZero() {
		return errors.Wrap(ErrInvalidInput, "occurred_at is required")
	}
	transactionCurrency := strings.ToUpper(strings.TrimSpace(request.TransactionCurrency))
	if transactionCurrency == "" {
		transactionCurrency = account.Currency
	}
	if !isSupportedCurrency(transactionCurrency) {
		return errors.Wrap(ErrInvalidInput, "transaction currency is invalid")
	}
	if (!request.Informational || request.AccountID != "") && !isSupportedCurrency(account.Currency) || !isSupportedCurrency(book.ReportingCurrency) {
		return errors.Wrap(ErrInvalidInput, "account or book currency is invalid")
	}
	if request.TransferLegs != nil {
		if err := validateTransferLegValues(request.TransferLegs, request.Type, request.AccountID, request.DestinationAccountID, request.AmountCents, transactionCurrency, account.Currency, book.ReportingCurrency, request.ExchangeRate); err != nil {
			return err
		}
	} else if strings.TrimSpace(request.ExchangeRate) != "" {
		rate, err := parseExchangeRate(request.ExchangeRate)
		if err != nil {
			return err
		}
		if rate.From != transactionCurrency && rate.To != transactionCurrency {
			return errors.Wrap(ErrInvalidInput, "exchange metadata must reference transaction currency")
		}
	}
	if err := validateEntryCategory(request.Type, category); err != nil {
		return err
	}
	if len([]rune(strings.TrimSpace(request.Note))) > maxNoteLength {
		return errors.Wrap(ErrInvalidInput, "note is too long")
	}
	if len([]rune(strings.TrimSpace(request.Merchant))) > maxMerchantLength {
		return errors.Wrap(ErrInvalidInput, "merchant is too long")
	}
	if !request.Informational && request.Type == EntryTypeTransfer && strings.TrimSpace(request.DestinationAccountID) == "" {
		return errors.Wrap(ErrInvalidInput, "destination account id is required for transfer")
	}
	for _, tag := range normalizeTags(request.Tags) {
		if len([]rune(tag)) > maxTagLength {
			return errors.Wrap(ErrInvalidInput, "tag is too long")
		}
	}
	if len(normalizeTags(request.Tags)) > maxTagsPerEntry {
		return errors.Wrap(ErrInvalidInput, "too many tags")
	}

	return nil
}

// validateEntryCategory receives an entry type and optional category and returns category policy errors.
func validateEntryCategory(entryType EntryType, category *Category) error {
	if category == nil {
		return nil
	}

	switch entryType {
	case EntryTypeExpense, EntryTypeRefund:
		if category.Direction != CategoryDirectionExpense {
			return errors.Wrap(ErrInvalidInput, "expense entry category must be expense")
		}
	case EntryTypeIncome:
		if category.Direction != CategoryDirectionIncome {
			return errors.Wrap(ErrInvalidInput, "income entry category must be income")
		}
	}

	return nil
}

// normalizeEntryPage receives raw pagination values and returns bounded page and page size values.
func normalizeEntryPage(page int, pageSize int) (int, int) {
	if page < 1 {
		page = 1
	}
	if pageSize < 1 {
		pageSize = defaultEntryPageSize
	}
	if pageSize > maxEntryPageSize {
		pageSize = maxEntryPageSize
	}

	return page, pageSize
}

// normalizeTags receives raw tags and returns trimmed unique tags preserving input order.
func normalizeTags(tags []string) []string {
	normalized := make([]string, 0, len(tags))
	seen := map[string]struct{}{}
	for _, tag := range tags {
		tag = strings.TrimSpace(tag)
		if tag == "" {
			continue
		}
		if _, ok := seen[tag]; ok {
			continue
		}
		seen[tag] = struct{}{}
		normalized = append(normalized, tag)
	}

	return normalized
}

// isSupportedEntryType receives an entry type and reports whether it is supported.
func isSupportedEntryType(entryType EntryType) bool {
	switch entryType {
	case EntryTypeExpense, EntryTypeIncome, EntryTypeTransfer, EntryTypeRefund,
		EntryTypeReimbursement, EntryTypeBorrow, EntryTypeLend, EntryTypeRepayment:
		return true
	default:
		return false
	}
}

// validateStoredSourceCreation rejects source-only records without a durable import claim.
func validateStoredSourceCreation(entry Entry, identity string) error {
	if entry.Informational || sourceOnlyTransfer(entry.TransferLegs) {
		if identity == "" || entry.RawSource == "" {
			return errors.Wrap(ErrInvalidInput, "source-only entry requires a durable import identity")
		}
	}
	if entry.Informational && (entry.AmountCents != 0 || entry.TransferLegs != nil) {
		return errors.Wrap(ErrInvalidInput, "invalid informational source entry")
	}
	if !entry.Informational && entry.AmountCents <= 0 {
		return errors.Wrap(ErrInvalidInput, "amount must be positive")
	}
	return nil
}
