package ledger

import (
	"context"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/Laisky/errors/v2"
)

// Store defines ledger persistence operations required by the service layer.
type Store interface {
	Book(ctx context.Context, bookID string) (Book, error)
	Books(ctx context.Context) ([]Book, error)
	BookMemberships(ctx context.Context, userID string) ([]BookMember, error)
	BookMembers(ctx context.Context, bookID string) ([]BookMember, error)
	CreateBook(ctx context.Context, book Book, owner BookMember, categories []Category) (Book, BookMember, error)
	UpdateBook(ctx context.Context, book Book) (Book, error)
	CreateBookMember(ctx context.Context, member BookMember) (BookMember, error)
	UpdateBookMember(ctx context.Context, member BookMember) (BookMember, error)
	DeleteBookMember(ctx context.Context, bookID string, userID string) error
	Member(ctx context.Context, bookID string, userID string) (BookMember, error)
	BookSubjects(ctx context.Context, bookID string) ([]BookSubject, error)
	BookSubject(ctx context.Context, bookID, subjectID string) (BookSubject, error)
	CreateBookSubject(ctx context.Context, subject BookSubject) (BookSubject, error)
	UpdateBookSubject(ctx context.Context, subject BookSubject) (BookSubject, error)
	ResolveImportSubject(ctx context.Context, source, sourceKey, subjectID string, candidate BookSubject) (BookSubject, error)
	Entry(ctx context.Context, bookID string, entryID string) (Entry, error)
	Entries(ctx context.Context, bookID string) ([]Entry, error)
	EntriesByIDs(ctx context.Context, bookID string, ids []string) ([]Entry, error)
	VisitSummaryAmounts(ctx context.Context, bookID string, start, end time.Time, visit func(summaryAmount) error) error
	EntriesPage(ctx context.Context, request ListEntriesRequest) (EntryList, error)
	EntriesBefore(ctx context.Context, bookID string, before *EntryFeedPosition, limit int) ([]Entry, error)
	CreateEntry(ctx context.Context, entry Entry) (Entry, error)
	CreateImportedEntry(ctx context.Context, entry Entry, identity string) (Entry, error)
	CreateImportedEntries(ctx context.Context, entries []ImportEntry) ([]ImportEntryResult, error)
	ExistingImportKeys(ctx context.Context, bookID string, identities []string) (map[string]bool, error)
	ExistingImportIdentityPrefixes(ctx context.Context, bookID string, prefixes []string) (map[string]bool, error)
	ImportAccountMappings(ctx context.Context, bookID string) (map[string]string, error)
	SaveImportAccountMappings(ctx context.Context, bookID string, mappings map[string]string) error
	UpdateEntry(ctx context.Context, entry Entry) (Entry, error)
	DeleteEntry(ctx context.Context, bookID string, entryID string) error
	Categories(ctx context.Context, bookID string) ([]Category, error)
	CategoryShortcuts(ctx context.Context, bookID string, direction CategoryDirection) ([]CategoryShortcut, error)
	CreateCategory(ctx context.Context, category Category) (Category, error)
	UpdateCategory(ctx context.Context, category Category) (Category, error)
	AccountGroups(ctx context.Context) ([]AccountGroup, error)
	CreateAccountGroup(ctx context.Context, group AccountGroup) (AccountGroup, error)
	UpdateAccountGroup(ctx context.Context, group AccountGroup) (AccountGroup, error)
	Accounts(ctx context.Context) ([]Account, error)
	AccountBalances(ctx context.Context, userID string) ([]AccountBalance, error)
	AccountHistory(ctx context.Context, request AccountHistoryRequest, account Account) (AccountHistory, error)
	PatchAccountSettings(ctx context.Context, request AccountSettingsRequest) error
	EnableAccountCurrencies(ctx context.Context, userID, accountID string, currencies []string) error
	CategoryAccountUsage(ctx context.Context, userID, bookID, categoryID string) ([]AccountUsage, error)
	CreateAccount(ctx context.Context, account Account) (Account, error)
	UpdateAccount(ctx context.Context, account Account) (Account, error)
	ExchangeRates(ctx context.Context) ([]ExchangeRate, error)
	ReplaceExchangeRates(ctx context.Context, rates []ExchangeRate) error
}

// MemoryStore keeps ledger data in process for the first architecture-shaped implementation.
type MemoryStore struct {
	mu                    sync.RWMutex
	books                 map[string]Book
	members               map[string]map[string]BookMember
	entries               []Entry
	categories            []Category
	groups                []AccountGroup
	accounts              []Account
	rates                 []ExchangeRate
	importKeys            map[string]map[string]bool
	importAccountMappings map[string]map[string]string
	subjects              map[string]map[string]BookSubject
	importSubjectMappings map[string]map[[2]string]string
}

// NewMemoryStore receives seed data and returns an in-memory Store implementation.
func NewMemoryStore(data SeedData) *MemoryStore {
	books := make(map[string]Book, len(data.Books))
	for _, book := range data.Books {
		books[book.ID] = book
	}

	members := map[string]map[string]BookMember{}
	for _, member := range data.Members {
		if members[member.BookID] == nil {
			members[member.BookID] = map[string]BookMember{}
		}
		members[member.BookID][member.UserID] = member
	}

	store := &MemoryStore{
		books:                 books,
		members:               members,
		entries:               cloneEntries(data.Entries),
		categories:            cloneCategories(data.Categories),
		groups:                slices.Clone(data.Groups),
		accounts:              cloneAccounts(data.Accounts),
		rates:                 cloneExchangeRates(data.Rates),
		importKeys:            make(map[string]map[string]bool),
		importAccountMappings: make(map[string]map[string]string),
		subjects:              make(map[string]map[string]BookSubject),
		importSubjectMappings: make(map[string]map[[2]string]string),
	}
	for _, subject := range data.Subjects {
		store.putSubject(subject)
	}
	for _, book := range data.Books {
		member := members[book.ID][book.OwnerUserID]
		store.ensureCreatorSubject(book.ID, book.OwnerUserID, member.CreatedAt, member.UpdatedAt)
	}
	for i := range store.entries {
		if store.entries[i].SubjectID == "" {
			e := &store.entries[i]
			e.SubjectID = store.ensureCreatorSubject(e.BookID, e.CreatorUserID, e.CreatedAt, e.UpdatedAt).ID
		}
	}
	return store
}

// Snapshot returns a detached durable representation of the store.
func (s *MemoryStore) Snapshot() SeedData {
	s.mu.RLock()
	defer s.mu.RUnlock()

	books := make([]Book, 0, len(s.books))
	for _, book := range s.books {
		books = append(books, cloneBook(book))
	}
	slices.SortFunc(books, func(left Book, right Book) int {
		return cmpString(left.ID, right.ID)
	})

	members := make([]BookMember, 0)
	for _, bookMembers := range s.members {
		for _, member := range bookMembers {
			members = append(members, cloneBookMember(member))
		}
	}
	slices.SortFunc(members, func(left BookMember, right BookMember) int {
		if cmp := cmpString(left.BookID, right.BookID); cmp != 0 {
			return cmp
		}
		return cmpString(left.UserID, right.UserID)
	})

	subjects := []BookSubject{}
	for _, byID := range s.subjects {
		for _, subject := range byID {
			subjects = append(subjects, subject)
		}
	}
	slices.SortFunc(subjects, func(a, b BookSubject) int {
		if c := cmpString(a.BookID, b.BookID); c != 0 {
			return c
		}
		return cmpString(a.ID, b.ID)
	})
	return SeedData{
		Subjects:   subjects,
		Books:      books,
		Members:    members,
		Entries:    cloneEntries(s.entries),
		Categories: cloneCategories(s.categories),
		Groups:     slices.Clone(s.groups),
		Accounts:   cloneAccounts(s.accounts),
		Rates:      cloneExchangeRates(s.rates),
	}
}

// Book receives a book id and returns the matching book or an error when it does not exist.
func (s *MemoryStore) Book(_ context.Context, bookID string) (Book, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	book, ok := s.books[bookID]
	if !ok {
		return Book{}, errors.WithStack(errors.Errorf("book %q not found", bookID))
	}

	return book, nil
}

// Books returns every book known to the in-memory store.
func (s *MemoryStore) Books(_ context.Context) ([]Book, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	books := make([]Book, 0, len(s.books))
	for _, book := range s.books {
		books = append(books, book)
	}

	slices.SortFunc(books, func(left Book, right Book) int {
		return cmpString(left.ID, right.ID)
	})

	return books, nil
}

// BookMemberships receives a user id and returns every explicit book membership for that user.
func (s *MemoryStore) BookMemberships(_ context.Context, userID string) ([]BookMember, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	members := make([]BookMember, 0)
	for _, bookMembers := range s.members {
		member, ok := bookMembers[userID]
		if ok {
			members = append(members, member)
		}
	}

	slices.SortFunc(members, func(left BookMember, right BookMember) int {
		return cmpString(left.BookID, right.BookID)
	})

	return members, nil
}

// BookMembers receives a book id and returns every explicit member of that book.
func (s *MemoryStore) BookMembers(_ context.Context, bookID string) ([]BookMember, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	bookMembers := s.members[bookID]
	if bookMembers == nil {
		return nil, errors.WithStack(errors.Errorf("book %q has no members", bookID))
	}

	members := make([]BookMember, 0, len(bookMembers))
	for _, member := range bookMembers {
		members = append(members, cloneBookMember(member))
	}

	slices.SortFunc(members, func(left BookMember, right BookMember) int {
		return cmpString(left.UserID, right.UserID)
	})

	return members, nil
}

// CreateBook receives a book, owner membership, and default categories and stores them when ids are unique.
func (s *MemoryStore) CreateBook(_ context.Context, book Book, owner BookMember, categories []Category) (Book, BookMember, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if _, ok := s.books[book.ID]; ok {
		return Book{}, BookMember{}, errors.WithStack(errors.New("book id already exists"))
	}
	if book.ID != owner.BookID {
		return Book{}, BookMember{}, errors.WithStack(errors.New("book id and owner membership book id differ"))
	}
	if _, ok := s.members[book.ID][owner.UserID]; ok {
		return Book{}, BookMember{}, errors.WithStack(errors.New("book owner membership already exists"))
	}
	categoryIDs := make(map[string]struct{}, len(categories))
	for _, category := range categories {
		if category.BookID != book.ID {
			return Book{}, BookMember{}, errors.WithStack(errors.New("default category book id differs"))
		}
		if _, ok := categoryIDs[category.ID]; ok {
			return Book{}, BookMember{}, errors.WithStack(errors.New("default category id duplicated"))
		}
		categoryIDs[category.ID] = struct{}{}
		for _, existing := range s.categories {
			if existing.ID == category.ID {
				return Book{}, BookMember{}, errors.WithStack(errors.New("category id already exists"))
			}
		}
	}

	book = cloneBook(book)
	owner = cloneBookMember(owner)
	categories = cloneCategories(categories)
	s.books[book.ID] = book
	if s.members[book.ID] == nil {
		s.members[book.ID] = map[string]BookMember{}
	}
	s.members[book.ID][owner.UserID] = owner
	s.ensureCreatorSubject(book.ID, owner.UserID, owner.CreatedAt, owner.UpdatedAt)
	s.categories = append(s.categories, categories...)

	return cloneBook(book), cloneBookMember(owner), nil
}

// CreateBookMember receives a membership and stores it when the book exists and the member is unique.
func (s *MemoryStore) CreateBookMember(_ context.Context, member BookMember) (BookMember, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if _, ok := s.books[member.BookID]; !ok {
		return BookMember{}, errors.Wrapf(ErrNotFound, "book %q not found", member.BookID)
	}
	member = cloneBookMember(member)
	if s.members[member.BookID] == nil {
		s.members[member.BookID] = map[string]BookMember{}
	}
	if _, ok := s.members[member.BookID][member.UserID]; ok {
		return BookMember{}, errors.WithStack(errors.New("book member already exists"))
	}
	s.members[member.BookID][member.UserID] = member

	return cloneBookMember(member), nil
}

// UpdateBookMember receives a membership and replaces the matching existing member.
func (s *MemoryStore) UpdateBookMember(_ context.Context, member BookMember) (BookMember, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if _, ok := s.books[member.BookID]; !ok {
		return BookMember{}, errors.Wrapf(ErrNotFound, "book %q not found", member.BookID)
	}
	bookMembers := s.members[member.BookID]
	if bookMembers == nil {
		return BookMember{}, errors.Wrapf(ErrNotFound, "book %q has no members", member.BookID)
	}
	if _, ok := bookMembers[member.UserID]; !ok {
		return BookMember{}, errors.Wrapf(ErrNotFound, "user %q is not a member of book %q", member.UserID, member.BookID)
	}

	member = cloneBookMember(member)
	bookMembers[member.UserID] = member

	return cloneBookMember(member), nil
}

// DeleteBookMember receives book and user ids and removes the matching membership.
func (s *MemoryStore) DeleteBookMember(_ context.Context, bookID string, userID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	bookMembers := s.members[bookID]
	if bookMembers == nil {
		return errors.Wrapf(ErrNotFound, "book %q has no members", bookID)
	}
	if _, ok := bookMembers[userID]; !ok {
		return errors.Wrapf(ErrNotFound, "user %q is not a member of book %q", userID, bookID)
	}

	delete(bookMembers, userID)
	for id, subject := range s.subjects[bookID] {
		if subject.LinkedMemberUserID == userID {
			subject.LinkedMemberUserID = ""
			s.subjects[bookID][id] = subject
		}
	}
	return nil
}

// UpdateBook receives a book and replaces mutable settings for an existing book.
func (s *MemoryStore) UpdateBook(_ context.Context, book Book) (Book, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if _, ok := s.books[book.ID]; !ok {
		return Book{}, errors.Wrapf(ErrNotFound, "book %q not found", book.ID)
	}

	book = cloneBook(book)
	s.books[book.ID] = book

	return cloneBook(book), nil
}

// Member receives a book id and user id and returns the explicit membership relationship.
func (s *MemoryStore) Member(_ context.Context, bookID string, userID string) (BookMember, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	bookMembers := s.members[bookID]
	if bookMembers == nil {
		return BookMember{}, errors.WithStack(errors.Errorf("book %q has no members", bookID))
	}

	member, ok := bookMembers[userID]
	if !ok {
		return BookMember{}, errors.WithStack(errors.Errorf("user %q is not a member of book %q", userID, bookID))
	}

	return cloneBookMember(member), nil
}

// Entry receives a book id and entry id and returns the matching entry.
func (s *MemoryStore) Entry(_ context.Context, bookID string, entryID string) (Entry, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	for _, entry := range s.entries {
		if entry.BookID == bookID && entry.ID == entryID {
			return cloneEntry(entry), nil
		}
	}

	return Entry{}, errors.Wrapf(ErrNotFound, "entry %q not found", entryID)
}

// Entries receives a book id and returns entries belonging to that book.
func (s *MemoryStore) Entries(_ context.Context, bookID string) ([]Entry, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	entries := make([]Entry, 0)
	for _, entry := range s.entries {
		if entry.BookID == bookID {
			entries = append(entries, cloneEntry(entry))
		}
	}

	slices.SortFunc(entries, func(left Entry, right Entry) int {
		if cmp := left.OccurredAt.Compare(right.OccurredAt); cmp != 0 {
			return cmp
		}
		return strings.Compare(left.ID, right.ID)
	})

	return entries, nil
}

// entrySnapshot copies entry values under the lock, avoiding deep-cloning tags and
// transfer legs for the entire ledger. Writes replace entries rather than mutate
// their referenced values; callers clone the bounded returned page.
func (s *MemoryStore) entrySnapshot(bookID string) []Entry {
	s.mu.RLock()
	entries := make([]Entry, 0)
	for _, e := range s.entries {
		if e.BookID == bookID {
			entries = append(entries, e)
		}
	}
	s.mu.RUnlock()
	slices.SortFunc(entries, func(a, b Entry) int {
		if cmp := a.OccurredAt.Compare(b.OccurredAt); cmp != 0 {
			return cmp
		}
		return strings.Compare(a.ID, b.ID)
	})
	return entries
}

// EntriesPage returns one chronologically ordered page restricted to the requested half-open period.
func (s *MemoryStore) EntriesPage(ctx context.Context, request ListEntriesRequest) (EntryList, error) {
	entries := s.entrySnapshot(request.BookID)
	entries = slices.DeleteFunc(entries, func(entry Entry) bool {
		return (!request.OccurredFrom.IsZero() && entry.OccurredAt.Before(request.OccurredFrom)) ||
			(!request.OccurredBefore.IsZero() && !entry.OccurredAt.Before(request.OccurredBefore))
	})
	if request.AccountID != "" {
		entries = slices.DeleteFunc(entries, func(e Entry) bool {
			return e.AccountID != request.AccountID && e.DestinationAccountID != request.AccountID
		})
	}
	categoryIDs := map[string]bool{request.CategoryID: true}
	if request.CategoryID != "" {
		categories, err := s.Categories(ctx, request.BookID)
		if err != nil {
			return EntryList{}, err
		}
		for _, c := range categories {
			if c.ParentID == request.CategoryID {
				categoryIDs[c.ID] = true
			}
		}
	}
	entries = slices.DeleteFunc(entries, func(e Entry) bool {
		return (request.CategoryID != "" && !categoryIDs[e.CategoryID]) ||
			(request.SubjectID != "" && e.SubjectID != request.SubjectID) ||
			(request.Merchant != "" && e.Merchant != request.Merchant) ||
			(request.Tag != "" && !slices.Contains(e.Tags, request.Tag))
	})
	if request.Query != "" {
		accounts, err := s.Accounts(ctx)
		if err != nil {
			return EntryList{}, err
		}
		categories, err := s.Categories(ctx, request.BookID)
		if err != nil {
			return EntryList{}, err
		}
		subjects, err := s.BookSubjects(ctx, request.BookID)
		if err != nil {
			return EntryList{}, err
		}
		names := map[string]string{}
		cats := map[string]Category{}
		sub := map[string]string{}
		for _, a := range accounts {
			if a.UserID == request.Actor.UserID {
				names[a.ID] = a.Name
			}
		}
		for _, c := range categories {
			cats[c.ID] = c
		}
		for _, b := range subjects {
			sub[b.ID] = b.Name
		}
		query := strings.ToLower(request.Query)
		entries = slices.DeleteFunc(entries, func(e Entry) bool {
			c := cats[e.CategoryID]
			fields := []string{e.Note, e.Merchant, string(e.Type), e.TransactionCurrency, strconv.FormatFloat(float64(e.AmountCents)/100, 'f', -1, 64), names[e.AccountID], names[e.DestinationAccountID], c.Name, c.RawSourceName, cats[c.ParentID].Name, sub[e.SubjectID]}
			fields = append(fields, e.Tags...)
			if l := e.TransferLegs; l != nil {
				fields = append(fields, l.SourceCurrency, l.DestinationCurrency, strconv.FormatFloat(float64(l.SourceAmountCents)/100, 'f', -1, 64), strconv.FormatFloat(float64(l.DestinationAmountCents)/100, 'f', -1, 64))
			}
			return !strings.Contains(strings.ToLower(strings.Join(fields, " ")), query)
		})
	}
	if request.Query != "" || request.AccountID != "" || request.CategoryID != "" || request.SubjectID != "" || request.Merchant != "" || request.Tag != "" {
		slices.Reverse(entries)
	}
	total := len(entries)
	page, size := normalizeEntryPage(request.Page, request.PageSize)
	if page-1 > total/size || (page-1)*size >= total {
		return EntryList{Entries: []Entry{}, Page: page, PageSize: size, Total: total}, nil
	}
	start := (page - 1) * size
	return EntryList{Entries: cloneEntries(entries[start:min(start+size, total)]), Page: page, PageSize: size, Total: total}, nil
}

// EntriesBefore returns a bounded newest-first page, using the same timestamp and ID ordering as SQL.
func (s *MemoryStore) EntriesBefore(ctx context.Context, bookID string, before *EntryFeedPosition, limit int) ([]Entry, error) {
	entries := s.entrySnapshot(bookID)
	result := make([]Entry, 0, min(limit, len(entries)))
	for i := len(entries) - 1; i >= 0 && len(result) < limit; i-- {
		entry := entries[i]
		if before != nil && (entry.OccurredAt.After(before.OccurredAt) || (entry.OccurredAt.Equal(before.OccurredAt) && entry.ID >= before.ID)) {
			continue
		}
		result = append(result, cloneEntry(entry))
	}
	return result, nil
}

// CreateEntry receives an entry and stores it when its id is unique.
func (s *MemoryStore) CreateEntry(_ context.Context, entry Entry) (Entry, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := validateStoredSourceCreation(entry, ""); err != nil {
		return Entry{}, errors.Wrap(err, "validate source record")
	}
	return s.createEntry(entry)
}

func (s *MemoryStore) ExistingImportKeys(_ context.Context, bookID string, identities []string) (map[string]bool, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	result := make(map[string]bool)
	for _, identity := range identities {
		if s.importKeys[bookID][identity] {
			result[identity] = true
		}
	}
	return result, nil
}

// CreateImportedEntries atomically writes a bounded chunk and its source claims.
func (s *MemoryStore) CreateImportedEntries(_ context.Context, entries []ImportEntry) ([]ImportEntryResult, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(entries) > MaxImportWriteBatch {
		return nil, errors.Wrap(ErrInvalidInput, "import batch too large")
	}
	results := make([]ImportEntryResult, len(entries))
	type pendingImport struct {
		index int
		ImportEntry
	}
	pending := make([]pendingImport, 0, len(entries))
	ids := make(map[string]bool, len(s.entries)+len(entries))
	for _, entry := range s.entries {
		ids[entry.ID] = true
	}
	claims := make(map[string]map[string]bool)
	for i, input := range entries {
		entry := input.Entry
		if err := validateStoredSourceCreation(entry, input.Identity); err != nil {
			return nil, errors.Wrap(err, "validate imported source record")
		}
		if input.Identity == "" {
			return nil, errors.Wrap(ErrInvalidInput, "import identity is required")
		}
		if claims[entry.BookID] == nil {
			claims[entry.BookID] = make(map[string]bool)
		}
		if s.importKeys[entry.BookID][input.Identity] || claims[entry.BookID][input.Identity] {
			results[i].Duplicate = true
			continue
		}
		id, err := normalizeEntryID(entry.ID)
		if err != nil {
			return nil, err
		}
		if ids[id] {
			return nil, errors.WithStack(errors.New("entry id already exists"))
		}
		entry.ID = id
		ids[id] = true
		entry = cloneEntry(entry)
		if entry.SubjectID != "" {
			if _, ok := s.subjects[entry.BookID][entry.SubjectID]; !ok {
				return nil, errors.Wrap(ErrNotFound, "entry subject not found")
			}
		}
		pending = append(pending, pendingImport{index: i, ImportEntry: ImportEntry{Entry: entry, Identity: input.Identity}})
		claims[entry.BookID][input.Identity] = true
		results[i].Entry = cloneEntry(entry)
	}
	for _, input := range pending {
		entry := input.Entry
		if entry.SubjectID == "" {
			entry.SubjectID = s.ensureCreatorSubject(entry.BookID, entry.CreatorUserID, entry.CreatedAt, entry.UpdatedAt).ID
			results[input.index].Entry.SubjectID = entry.SubjectID
		}
		if s.importKeys[entry.BookID] == nil {
			s.importKeys[entry.BookID] = make(map[string]bool)
		}
		s.importKeys[entry.BookID][input.Identity] = true
		s.entries = append(s.entries, entry)
		s.associateEntryAccounts(entry)
	}
	return results, nil
}

func (s *MemoryStore) CreateImportedEntry(_ context.Context, entry Entry, identity string) (Entry, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.importKeys[entry.BookID] == nil {
		s.importKeys[entry.BookID] = make(map[string]bool)
	}
	if s.importKeys[entry.BookID][identity] {
		return Entry{}, ErrImportDuplicate
	}
	if err := validateStoredSourceCreation(entry, identity); err != nil {
		return Entry{}, errors.Wrap(err, "validate source record")
	}
	result, err := s.createEntry(entry)
	if err != nil {
		return Entry{}, err
	}
	s.importKeys[entry.BookID][identity] = true
	return result, nil
}

func (s *MemoryStore) createEntry(entry Entry) (Entry, error) {
	entryID, err := normalizeEntryID(entry.ID)
	if err != nil {
		return Entry{}, err
	}
	entry.ID = entryID

	for _, existing := range s.entries {
		if existing.ID == entry.ID {
			return Entry{}, errors.WithStack(errors.New("entry id already exists"))
		}
	}

	entry = cloneEntry(entry)
	if entry.SubjectID == "" {
		entry.SubjectID = s.ensureCreatorSubject(entry.BookID, entry.CreatorUserID, entry.CreatedAt, entry.UpdatedAt).ID
	}
	if _, ok := s.subjects[entry.BookID][entry.SubjectID]; !ok {
		return Entry{}, errors.Wrap(ErrNotFound, "entry subject not found")
	}
	s.entries = append(s.entries, entry)
	s.associateEntryAccounts(entry)

	return cloneEntry(entry), nil
}

// UpdateEntry receives an entry and replaces the matching existing entry.
func (s *MemoryStore) UpdateEntry(_ context.Context, entry Entry) (Entry, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	entryIndex := slices.IndexFunc(s.entries, func(existing Entry) bool {
		return existing.BookID == entry.BookID && existing.ID == entry.ID
	})
	if entryIndex < 0 {
		return Entry{}, errors.Wrapf(ErrNotFound, "entry %q not found", entry.ID)
	}

	entry = cloneEntry(entry)
	if entry.SubjectID == "" {
		entry.SubjectID = s.entries[entryIndex].SubjectID
	}
	if _, ok := s.subjects[entry.BookID][entry.SubjectID]; !ok {
		return Entry{}, errors.Wrap(ErrNotFound, "entry subject not found")
	}
	previous := s.entries[entryIndex]
	s.entries[entryIndex] = entry
	changed := entry
	if changed.AccountID == previous.AccountID {
		changed.AccountID = ""
	}
	if changed.DestinationAccountID == previous.DestinationAccountID {
		changed.DestinationAccountID = ""
	}
	s.associateEntryAccounts(changed)
	return cloneEntry(entry), nil
}

// DeleteEntry receives a book id and entry id and removes the matching entry.
func (s *MemoryStore) DeleteEntry(_ context.Context, bookID string, entryID string) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	entryIndex := slices.IndexFunc(s.entries, func(entry Entry) bool {
		return entry.BookID == bookID && entry.ID == entryID
	})
	if entryIndex < 0 {
		return errors.Wrapf(ErrNotFound, "entry %q not found", entryID)
	}

	s.entries = slices.Delete(s.entries, entryIndex, entryIndex+1)
	return nil
}

// Categories receives a book id and returns active and archived categories for that book.
func (s *MemoryStore) Categories(_ context.Context, bookID string) ([]Category, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	categories := make([]Category, 0)
	for _, category := range s.categories {
		if category.BookID == bookID {
			categories = append(categories, cloneCategory(category))
		}
	}

	slices.SortFunc(categories, func(left Category, right Category) int {
		if left.SortOrder != right.SortOrder {
			return left.SortOrder - right.SortOrder
		}

		return cmpString(left.ID, right.ID)
	})

	return categories, nil
}

// CreateCategory receives a category and stores it when its id is unique.
func (s *MemoryStore) CreateCategory(_ context.Context, category Category) (Category, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	for _, existing := range s.categories {
		if existing.ID == category.ID {
			return Category{}, errors.WithStack(errors.New("category id already exists"))
		}
	}

	category = cloneCategory(category)
	s.categories = append(s.categories, category)

	return cloneCategory(category), nil
}

// UpdateCategory receives a category and replaces the matching existing category.
func (s *MemoryStore) UpdateCategory(_ context.Context, category Category) (Category, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	categoryIndex := slices.IndexFunc(s.categories, func(existing Category) bool {
		return existing.BookID == category.BookID && existing.ID == category.ID
	})
	if categoryIndex < 0 {
		return Category{}, errors.Wrapf(ErrNotFound, "category %q not found", category.ID)
	}

	category = cloneCategory(category)
	s.categories[categoryIndex] = category

	return cloneCategory(category), nil
}

// AccountGroups returns every personal account group known to the in-memory store.
func (s *MemoryStore) AccountGroups(_ context.Context) ([]AccountGroup, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	groups := slices.Clone(s.groups)
	slices.SortFunc(groups, func(left AccountGroup, right AccountGroup) int {
		if left.SortOrder != right.SortOrder {
			return left.SortOrder - right.SortOrder
		}

		return cmpString(left.ID, right.ID)
	})

	return groups, nil
}

// CreateAccountGroup receives an account group and stores it when its id is unique.
func (s *MemoryStore) CreateAccountGroup(_ context.Context, group AccountGroup) (AccountGroup, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	for _, existing := range s.groups {
		if existing.ID == group.ID {
			return AccountGroup{}, errors.WithStack(errors.New("account group id already exists"))
		}
	}

	group = cloneAccountGroup(group)
	s.groups = append(s.groups, group)

	return cloneAccountGroup(group), nil
}

// UpdateAccountGroup receives an account group and replaces the matching existing group.
func (s *MemoryStore) UpdateAccountGroup(_ context.Context, group AccountGroup) (AccountGroup, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	groupIndex := slices.IndexFunc(s.groups, func(existing AccountGroup) bool {
		return existing.ID == group.ID
	})
	if groupIndex < 0 {
		return AccountGroup{}, errors.Wrapf(ErrNotFound, "account group %q not found", group.ID)
	}

	group = cloneAccountGroup(group)
	s.groups[groupIndex] = group

	return cloneAccountGroup(group), nil
}

// Accounts returns every personal account known to the in-memory store.
func (s *MemoryStore) Accounts(_ context.Context) ([]Account, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	accounts := cloneAccounts(s.accounts)
	slices.SortFunc(accounts, func(left Account, right Account) int {
		return cmpString(left.ID, right.ID)
	})

	return accounts, nil
}

// CreateAccount receives an account and stores it when its id is unique.
func (s *MemoryStore) CreateAccount(_ context.Context, account Account) (Account, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	for _, existing := range s.accounts {
		if existing.ID == account.ID {
			return Account{}, errors.WithStack(errors.New("account id already exists"))
		}
	}

	account = cloneAccount(account)
	s.accounts = append(s.accounts, account)

	return cloneAccount(account), nil
}

// UpdateAccount receives an account and replaces the matching existing account.
func (s *MemoryStore) UpdateAccount(_ context.Context, account Account) (Account, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	accountIndex := slices.IndexFunc(s.accounts, func(existing Account) bool {
		return existing.ID == account.ID
	})
	if accountIndex < 0 {
		return Account{}, errors.Wrapf(ErrNotFound, "account %q not found", account.ID)
	}

	account = cloneAccount(account)
	s.accounts[accountIndex] = account

	return cloneAccount(account), nil
}

// ExchangeRates returns every supported exchange rate known to the in-memory store.
func (s *MemoryStore) ExchangeRates(_ context.Context) ([]ExchangeRate, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	return cloneExchangeRates(s.rates), nil
}

// ReplaceExchangeRates receives normalized exchange rates and atomically replaces the rate table.
func (s *MemoryStore) ReplaceExchangeRates(_ context.Context, rates []ExchangeRate) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	s.rates = cloneExchangeRates(rates)
	return nil
}

// cmpString receives two strings and returns their lexical ordering as an integer.
func cmpString(left string, right string) int {
	switch {
	case left < right:
		return -1
	case left > right:
		return 1
	default:
		return 0
	}
}

// cloneBook receives a book and returns a detached copy.
func cloneBook(book Book) Book {
	return book
}

// cloneBookMember receives a book member and returns a detached copy.
func cloneBookMember(member BookMember) BookMember {
	return member
}

// cloneEntry receives an entry and returns a detached copy.
func cloneEntry(entry Entry) Entry {
	entry.Tags = slices.Clone(entry.Tags)
	entry.TransferLegs = normalizeTransferLegs(entry.TransferLegs)
	return entry
}

// cloneEntries receives entries and returns detached copies.
func cloneEntries(entries []Entry) []Entry {
	cloned := make([]Entry, 0, len(entries))
	for _, entry := range entries {
		cloned = append(cloned, cloneEntry(entry))
	}

	return cloned
}

// cloneCategory receives a category and returns a detached copy.
func cloneCategory(category Category) Category {
	return category
}

// cloneCategories receives categories and returns detached copies.
func cloneCategories(categories []Category) []Category {
	cloned := make([]Category, 0, len(categories))
	for _, category := range categories {
		cloned = append(cloned, cloneCategory(category))
	}

	return cloned
}

// cloneAccountGroup receives an account group and returns a detached copy.
func cloneAccountGroup(group AccountGroup) AccountGroup {
	return group
}

// cloneAccount receives an account and returns a detached copy.
func cloneAccount(account Account) Account {
	account.SharedBookIDs = slices.Clone(account.SharedBookIDs)
	account.Currencies = accountCurrencySet(account)
	return account
}

// cloneAccounts receives accounts and returns detached copies.
func cloneAccounts(accounts []Account) []Account {
	cloned := make([]Account, 0, len(accounts))
	for _, account := range accounts {
		cloned = append(cloned, cloneAccount(account))
	}

	return cloned
}

// cloneExchangeRate receives an exchange rate and returns a detached copy.
func cloneExchangeRate(rate ExchangeRate) ExchangeRate {
	return rate
}

// cloneExchangeRates receives exchange rates and returns detached copies.
func cloneExchangeRates(rates []ExchangeRate) []ExchangeRate {
	cloned := make([]ExchangeRate, 0, len(rates))
	for _, rate := range rates {
		cloned = append(cloned, cloneExchangeRate(rate))
	}

	slices.SortFunc(cloned, func(left ExchangeRate, right ExchangeRate) int {
		return cmpString(left.Currency, right.Currency)
	})

	return cloned
}

// Caller holds the memory store lock; association is not a grant of access.
func (s *MemoryStore) associateEntryAccounts(entry Entry) {
	member, ok := s.members[entry.BookID][entry.CreatorUserID]
	if !ok || member.Role == RoleViewer {
		return
	}
	for i, account := range s.accounts {
		if account.UserID != entry.CreatorUserID || (account.ID != entry.AccountID && account.ID != entry.DestinationAccountID) {
			continue
		}
		if !slices.Contains(account.SharedBookIDs, entry.BookID) {
			account.SharedBookIDs = normalizeIDs(append(account.SharedBookIDs, entry.BookID))
			s.accounts[i] = account
		}
	}
}
