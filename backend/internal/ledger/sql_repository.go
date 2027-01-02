package ledger

import (
	"context"
	"database/sql"
	"encoding/json"
	"slices"
	"strings"
	"time"

	"github.com/Laisky/errors/v2"

	"github.com/Laisky/Accounting/backend/internal/storage"
)

// SQLRepository persists ledger records in the relational core schema.
type SQLRepository struct {
	db      *storage.DB
	dialect string
}

// NewSQLRepository receives a migrated storage database and returns a relational ledger Store.
func NewSQLRepository(db *storage.DB) (*SQLRepository, error) {
	if db == nil || db.SQLDB() == nil {
		return nil, errors.WithStack(errors.New("storage database is nil"))
	}
	return &SQLRepository{db: db, dialect: db.Dialect()}, nil
}

// Book receives a book id and returns the matching book or an error when it does not exist.
func (s *SQLRepository) Book(ctx context.Context, bookID string) (Book, error) {
	var book Book
	err := s.db.SQLDB().QueryRowContext(ctx, storage.Rebind(s.dialect, `
		SELECT id, owner_user_id, name, reporting_currency, created_at, updated_at
		FROM books WHERE id = ?`), bookID).Scan(&book.ID, &book.OwnerUserID, &book.Name, &book.ReportingCurrency, (*sqlTime)(&book.CreatedAt), (*sqlTime)(&book.UpdatedAt))
	if errors.Is(err, sql.ErrNoRows) {
		return Book{}, errors.Wrapf(ErrNotFound, "book %q not found", bookID)
	}
	if err != nil {
		return Book{}, errors.Wrap(err, "load book")
	}
	return cloneBook(book), nil
}

// Books returns every book known to the relational store.
func (s *SQLRepository) Books(ctx context.Context) ([]Book, error) {
	rows, err := s.db.SQLDB().QueryContext(ctx, `
		SELECT id, owner_user_id, name, reporting_currency, created_at, updated_at
		FROM books ORDER BY id`)
	if err != nil {
		return nil, errors.Wrap(err, "list books")
	}
	defer func() { _ = rows.Close() }()

	books := []Book{}
	for rows.Next() {
		var book Book
		if err := rows.Scan(&book.ID, &book.OwnerUserID, &book.Name, &book.ReportingCurrency, (*sqlTime)(&book.CreatedAt), (*sqlTime)(&book.UpdatedAt)); err != nil {
			return nil, errors.Wrap(err, "scan book")
		}
		books = append(books, cloneBook(book))
	}
	if err := rows.Err(); err != nil {
		return nil, errors.Wrap(err, "iterate books")
	}
	return books, nil
}

// BookMemberships receives a user id and returns every explicit book membership for that user.
func (s *SQLRepository) BookMemberships(ctx context.Context, userID string) ([]BookMember, error) {
	rows, err := s.db.SQLDB().QueryContext(ctx, storage.Rebind(s.dialect, `
		SELECT book_id, user_id, role, display_name, created_at, updated_at
		FROM book_members WHERE user_id = ? ORDER BY book_id`), userID)
	if err != nil {
		return nil, errors.Wrap(err, "list book memberships")
	}
	return scanBookMembers(rows)
}

// BookMembers receives a book id and returns every explicit member of that book.
func (s *SQLRepository) BookMembers(ctx context.Context, bookID string) ([]BookMember, error) {
	rows, err := s.db.SQLDB().QueryContext(ctx, storage.Rebind(s.dialect, `
		SELECT book_id, user_id, role, display_name, created_at, updated_at
		FROM book_members WHERE book_id = ? ORDER BY user_id`), bookID)
	if err != nil {
		return nil, errors.Wrap(err, "list book members")
	}
	members, err := scanBookMembers(rows)
	if err != nil {
		return nil, err
	}
	if len(members) == 0 {
		return nil, errors.WithStack(errors.Errorf("book %q has no members", bookID))
	}
	return members, nil
}

// CreateBook receives a book, owner membership, and default categories and stores them in one transaction.
func (s *SQLRepository) CreateBook(ctx context.Context, book Book, owner BookMember, categories []Category) (Book, BookMember, error) {
	if book.ID != owner.BookID {
		return Book{}, BookMember{}, errors.WithStack(errors.New("book id and owner membership book id differ"))
	}
	book = cloneBook(book)
	owner = cloneBookMember(owner)
	categories = cloneCategories(categories)

	if err := s.db.WithTx(ctx, func(tx storage.DBTX) error {
		if err := s.insertBook(ctx, tx, book); err != nil {
			return err
		}
		if err := s.insertBookMember(ctx, tx, owner); err != nil {
			return err
		}
		if _, err := s.ensureCreatorSubject(ctx, tx, Entry{BookID: book.ID, CreatorUserID: owner.UserID, CreatedAt: owner.CreatedAt, UpdatedAt: owner.UpdatedAt}); err != nil {
			return errors.Wrap(err, "create owner subject")
		}
		for _, category := range categories {
			if category.BookID != book.ID {
				return errors.WithStack(errors.New("default category book id differs"))
			}
			if err := s.insertCategory(ctx, tx, category); err != nil {
				return err
			}
		}
		return nil
	}); err != nil {
		return Book{}, BookMember{}, err
	}

	return cloneBook(book), cloneBookMember(owner), nil
}

// UpdateBook receives a book and replaces mutable settings for an existing book.
func (s *SQLRepository) UpdateBook(ctx context.Context, book Book) (Book, error) {
	book = cloneBook(book)
	result, err := s.db.SQLDB().ExecContext(ctx, storage.Rebind(s.dialect, `
		UPDATE books SET owner_user_id = ?, name = ?, reporting_currency = ?, updated_at = ?
		WHERE id = ?`), book.OwnerUserID, book.Name, book.ReportingCurrency, book.UpdatedAt, book.ID)
	if err != nil {
		return Book{}, errors.Wrap(err, "update book")
	}
	if err := requireRowsAffected(result, ErrNotFound, "book %q not found", book.ID); err != nil {
		return Book{}, err
	}
	return cloneBook(book), nil
}

// CreateBookMember receives a membership and stores it when the book exists and the member is unique.
func (s *SQLRepository) CreateBookMember(ctx context.Context, member BookMember) (BookMember, error) {
	member = cloneBookMember(member)
	if err := s.insertBookMember(ctx, s.db.SQLDB(), member); err != nil {
		return BookMember{}, err
	}
	return cloneBookMember(member), nil
}

// UpdateBookMember receives a membership and replaces the matching existing member.
func (s *SQLRepository) UpdateBookMember(ctx context.Context, member BookMember) (BookMember, error) {
	member = cloneBookMember(member)
	result, err := s.db.SQLDB().ExecContext(ctx, storage.Rebind(s.dialect, `
		UPDATE book_members SET role = ?, display_name = ?, updated_at = ?
		WHERE book_id = ? AND user_id = ?`), member.Role, member.DisplayName, member.UpdatedAt, member.BookID, member.UserID)
	if err != nil {
		return BookMember{}, errors.Wrap(err, "update book member")
	}
	if err := requireRowsAffected(result, ErrNotFound, "user %q is not a member of book %q", member.UserID, member.BookID); err != nil {
		return BookMember{}, err
	}
	return cloneBookMember(member), nil
}

// DeleteBookMember receives book and user ids and removes the matching membership.
func (s *SQLRepository) DeleteBookMember(ctx context.Context, bookID string, userID string) error {
	result, err := s.db.SQLDB().ExecContext(ctx, storage.Rebind(s.dialect, `
		DELETE FROM book_members WHERE book_id = ? AND user_id = ?`), bookID, userID)
	if err != nil {
		return errors.Wrap(err, "delete book member")
	}
	return requireRowsAffected(result, ErrNotFound, "user %q is not a member of book %q", userID, bookID)
}

// Member receives a book id and user id and returns the explicit membership relationship.
func (s *SQLRepository) Member(ctx context.Context, bookID string, userID string) (BookMember, error) {
	var member BookMember
	err := s.db.SQLDB().QueryRowContext(ctx, storage.Rebind(s.dialect, `
		SELECT book_id, user_id, role, display_name, created_at, updated_at
		FROM book_members WHERE book_id = ? AND user_id = ?`), bookID, userID).Scan(&member.BookID, &member.UserID, &member.Role, &member.DisplayName, (*sqlTime)(&member.CreatedAt), (*sqlTime)(&member.UpdatedAt))
	if errors.Is(err, sql.ErrNoRows) {
		return BookMember{}, errors.WithStack(errors.Errorf("user %q is not a member of book %q", userID, bookID))
	}
	if err != nil {
		return BookMember{}, errors.Wrap(err, "load book member")
	}
	return cloneBookMember(member), nil
}

// Entry receives a book id and entry id and returns the matching entry.
func (s *SQLRepository) Entry(ctx context.Context, bookID string, entryID string) (Entry, error) {
	entry, err := s.entryByID(ctx, entryID)
	if err != nil {
		return Entry{}, err
	}
	if entry.BookID != bookID {
		return Entry{}, errors.Wrapf(ErrNotFound, "entry %q not found", entryID)
	}
	return cloneEntry(entry), nil
}

const entryListSelect = `SELECT e.id, e.book_id, e.creator_user_id, e.type, e.account_id, e.destination_account_id, e.category_id,
			e.amount_cents, e.transaction_currency, e.account_currency, e.book_reporting_currency, e.exchange_rate,
			e.occurred_at, e.note, e.merchant, e.tags, e.raw_source, e.created_at, e.updated_at,e.informational,
			l.source_amount_cents,l.source_currency,l.destination_amount_cents,l.destination_currency,
			l.reporting_amount_cents,l.reporting_currency,l.fee_treatment,l.valuation_status, COALESCE(es.subject_id,'')
		FROM entries e LEFT JOIN entry_transfer_legs l ON l.entry_id=e.id LEFT JOIN entry_subjects es ON es.entry_id=e.id AND es.book_id=e.book_id WHERE e.book_id = ?`

// Entries receives a book id and returns entries belonging to that book.
func (s *SQLRepository) Entries(ctx context.Context, bookID string) ([]Entry, error) {
	rows, err := s.db.SQLDB().QueryContext(ctx, storage.Rebind(s.dialect, entryListSelect+` ORDER BY e.occurred_at ASC, e.id ASC`), bookID)
	if err != nil {
		return nil, errors.Wrap(err, "list entries")
	}
	return s.scanEntries(rows)
}

// EntriesPage counts only matching book entries and decodes at most one requested page.
// The existing (book_id, occurred_at, id) index supports range, ordering and pagination.
func (s *SQLRepository) EntriesPage(ctx context.Context, request ListEntriesRequest) (EntryList, error) {
	page, size := normalizeEntryPage(request.Page, request.PageSize)
	filter := ""
	args := []any{request.BookID}
	if !request.OccurredFrom.IsZero() {
		filter += " AND e.occurred_at >= ?"
		args = append(args, request.OccurredFrom.UTC())
	}
	if !request.OccurredBefore.IsZero() {
		filter += " AND e.occurred_at < ?"
		args = append(args, request.OccurredBefore.UTC())
	}
	order := " ORDER BY e.occurred_at ASC, e.id ASC"
	if request.AccountID != "" {
		filter += " AND (e.account_id = ? OR e.destination_account_id = ?)"
		args = append(args, request.AccountID, request.AccountID)
		order = " ORDER BY e.occurred_at DESC, e.id DESC"
	}
	if request.CategoryID != "" {
		filter += " AND (e.category_id = ? OR EXISTS (SELECT 1 FROM categories cc WHERE cc.book_id=e.book_id AND cc.id=e.category_id AND cc.parent_id=?))"
		args = append(args, request.CategoryID, request.CategoryID)
	}
	if request.SubjectID != "" {
		filter += " AND EXISTS (SELECT 1 FROM entry_subjects sx WHERE sx.book_id=e.book_id AND sx.entry_id=e.id AND sx.subject_id=?)"
		args = append(args, request.SubjectID)
	}
	if request.Merchant != "" {
		filter += " AND e.merchant = ?"
		args = append(args, request.Merchant)
	}
	if request.Tag != "" {
		if s.dialect == storage.DialectPostgres {
			filter += " AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(e.tags) AS tag(value) WHERE tag.value=?)"
		} else {
			filter += " AND EXISTS (SELECT 1 FROM json_each(e.tags) AS tag WHERE tag.value=?)"
		}
		args = append(args, request.Tag)
	}
	if request.CategoryID != "" || request.SubjectID != "" || request.Merchant != "" || request.Tag != "" {
		order = " ORDER BY e.occurred_at DESC, e.id DESC"
	}
	if request.Query != "" {
		pattern := "%" + strings.NewReplacer("!", "!!", "%", "!%", "_", "!_").Replace(strings.ToLower(request.Query)) + "%"
		filter += ` AND (
			LOWER(e.note || ' ' || e.merchant || ' ' || e.type || ' ' || e.transaction_currency || ' ' || CAST(e.tags AS TEXT) || ' ' || CAST(e.amount_cents / 100.0 AS TEXT)) LIKE ? ESCAPE '!'
			OR EXISTS (SELECT 1 FROM accounts a WHERE (a.id=e.account_id OR a.id=e.destination_account_id) AND a.user_id=? AND LOWER(a.name) LIKE ? ESCAPE '!')
			OR EXISTS (SELECT 1 FROM categories c LEFT JOIN categories p ON p.id=c.parent_id AND p.book_id=c.book_id WHERE c.id=e.category_id AND c.book_id=e.book_id AND LOWER(c.name || ' ' || c.raw_source_name || ' ' || COALESCE(p.name,'')) LIKE ? ESCAPE '!')
			OR EXISTS (SELECT 1 FROM entry_subjects x JOIN book_subjects b ON b.book_id=x.book_id AND b.id=x.subject_id WHERE x.book_id=e.book_id AND x.entry_id=e.id AND LOWER(b.name) LIKE ? ESCAPE '!')
			OR EXISTS (SELECT 1 FROM entry_transfer_legs l WHERE l.entry_id=e.id AND LOWER(l.source_currency || ' ' || l.destination_currency || ' ' || CAST(l.source_amount_cents / 100.0 AS TEXT) || ' ' || CAST(l.destination_amount_cents / 100.0 AS TEXT)) LIKE ? ESCAPE '!')
		)`
		args = append(args, pattern, request.Actor.UserID, pattern, pattern, pattern, pattern)
		order = " ORDER BY e.occurred_at DESC, e.id DESC"
	}
	result := EntryList{Entries: []Entry{}, Page: page, PageSize: size}
	if err := s.db.SQLDB().QueryRowContext(ctx, storage.Rebind(s.dialect, "SELECT COUNT(*) FROM entries e WHERE e.book_id = ?"+filter), args...).Scan(&result.Total); err != nil { //nolint:gosec // fixed SQL fragments and bound parameters
		return EntryList{}, errors.Wrap(err, "count entries in period")
	}
	if page-1 > result.Total/size || (page-1)*size >= result.Total {
		return result, nil
	}
	query := entryListSelect + filter + order + " LIMIT ? OFFSET ?"
	args = append(args, size, (page-1)*size)
	rows, err := s.db.SQLDB().QueryContext(ctx, storage.Rebind(s.dialect, query), args...) //nolint:gosec // fixed SQL fragments and bound parameters
	if err != nil {
		return EntryList{}, errors.Wrap(err, "read entries page")
	}
	result.Entries, err = s.scanEntries(rows)
	return result, err
}

// EntriesBefore reads only the requested newest-first page using the book/time/ID index.
func (s *SQLRepository) EntriesBefore(ctx context.Context, bookID string, before *EntryFeedPosition, limit int) ([]Entry, error) {
	query := entryListSelect
	args := []any{bookID}
	if before != nil {
		query += ` AND (e.occurred_at, e.id) < (?, ?)`
		args = append(args, before.OccurredAt, before.ID)
	}
	query += ` ORDER BY e.occurred_at DESC, e.id DESC LIMIT ?`
	args = append(args, limit)
	rows, err := s.db.SQLDB().QueryContext(ctx, storage.Rebind(s.dialect, query), args...) //nolint:gosec // query is composed exclusively of fixed SQL fragments, all values are bound parameters
	if err != nil {
		return nil, errors.Wrap(err, "list newest entries")
	}
	return s.scanEntries(rows)
}

// CreateEntry receives an entry and stores it together with its balanced double-entry postings
// in one transaction, so a posting failure rolls back the entry and the external result is unchanged.
func (s *SQLRepository) CreateEntry(ctx context.Context, entry Entry) (Entry, error) {
	return s.createEntry(ctx, entry, "")
}

// ExistingImportKeys checks only the requested source identities in bounded indexed queries.
func (s *SQLRepository) ExistingImportKeys(ctx context.Context, bookID string, identities []string) (map[string]bool, error) {
	var blocked bool
	if err := s.db.SQLDB().QueryRowContext(ctx, storage.Rebind(s.dialect, `SELECT EXISTS (SELECT 1 FROM import_batches WHERE applied_book_id=? AND identity_backfilled=-1)`), bookID).Scan(&blocked); err != nil {
		return nil, errors.Wrap(err, "check legacy import identity state")
	}
	if blocked {
		return nil, errors.Wrap(ErrInvalidInput, "legacy import history needs reconciliation")
	}
	result := make(map[string]bool)
	for start := 0; start < len(identities); start += 256 {
		end := min(start+256, len(identities))
		args := make([]any, 1, end-start+1)
		args[0] = bookID
		for _, key := range identities[start:end] {
			args = append(args, key)
		}
		query := storage.Rebind(s.dialect, `SELECT source_identity FROM import_entry_keys WHERE book_id = ? AND source_identity IN (`+strings.Repeat("?,", end-start-1)+`?)`)
		if err := func() error {
			rows, err := s.db.SQLDB().QueryContext(ctx, query, args...) //nolint:gosec // fixed columns and placeholders; all values parameterized
			if err != nil {
				return errors.Wrap(err, "query existing import identities")
			}
			defer func() { _ = rows.Close() }()
			for rows.Next() {
				var identity string
				if err := rows.Scan(&identity); err != nil {
					return errors.Wrap(err, "scan import identity")
				}
				result[identity] = true
			}
			if err := rows.Err(); err != nil {
				return errors.Wrap(err, "iterate import identities")
			}
			return nil
		}(); err != nil {
			return nil, err
		}
	}
	return result, nil
}

// CreateImportedEntry persists a source claim, entry, and balanced postings atomically.
func (s *SQLRepository) CreateImportedEntry(ctx context.Context, entry Entry, identity string) (Entry, error) {
	return s.createEntry(ctx, entry, identity)
}

// CreateImportedEntries atomically claims and writes each bounded group of new rows.
func (s *SQLRepository) CreateImportedEntries(ctx context.Context, rows []ImportEntry) ([]ImportEntryResult, error) {
	results := make([]ImportEntryResult, len(rows))
	if len(rows) == 0 {
		return results, nil
	}
	if len(rows) > MaxImportWriteBatch {
		return nil, errors.Wrap(ErrInvalidInput, "import batch too large")
	}
	bookID := rows[0].Entry.BookID
	for _, row := range rows {
		if row.Entry.BookID != bookID || row.Identity == "" {
			return nil, errors.Wrap(ErrInvalidInput, "import rows must share book and identity")
		}
	}
	var directions []PostingDirection
	err := s.db.WithTx(ctx, func(tx storage.DBTX) error {
		identities := make([]string, 0, len(rows))
		for _, row := range rows {
			identities = append(identities, row.Identity)
		}
		slices.Sort(identities)
		args := make([]any, 0, len(identities)*2)
		for _, identity := range identities {
			args = append(args, bookID, identity)
		}
		q := storage.Rebind(s.dialect, "INSERT INTO import_entry_keys (book_id,source_identity) VALUES "+importPlaceholders(len(rows), 2)+" ON CONFLICT (book_id,source_identity) DO NOTHING RETURNING source_identity")
		claimed, err := func() (map[string]bool, error) {
			r, err := tx.QueryContext(ctx, q, args...) //nolint:gosec // fixed identifiers and bounded parameters
			if err != nil {
				return nil, errors.Wrap(err, "claim import rows")
			}
			defer func() { _ = r.Close() }()
			out := map[string]bool{}
			for r.Next() {
				var id string
				if err := r.Scan(&id); err != nil {
					return nil, errors.Wrap(err, "scan import claim")
				}
				out[id] = true
			}
			return out, errors.WithStack(r.Err())
		}()
		if err != nil {
			return err
		}
		if len(claimed) == 0 {
			for i := range results {
				results[i].Duplicate = true
			}
			return nil
		}
		entryArgs := make([]any, 0, len(rows)*20)
		subjectArgs := make([]any, 0, len(rows)*3)
		defaultSubjects := map[[2]string]string{}
		legArgs := make([]any, 0, len(rows)*9)
		journalArgs := make([]any, 0, len(rows)*4)
		postingArgs := make([]any, 0, len(rows)*20)
		for i, row := range rows {
			if !claimed[row.Identity] {
				results[i].Duplicate = true
				continue
			}
			delete(claimed, row.Identity)
			entry := cloneEntry(row.Entry)
			if err := validateStoredSourceCreation(entry, row.Identity); err != nil {
				return errors.Wrap(err, "validate imported source record")
			}
			entry.ID, err = normalizeEntryID(entry.ID)
			if err != nil {
				return err
			}
			if entry.SubjectID == "" {
				key := [2]string{entry.BookID, entry.CreatorUserID}
				entry.SubjectID = defaultSubjects[key]
				if entry.SubjectID == "" {
					entry.SubjectID, err = s.ensureCreatorSubject(ctx, tx, entry)
					if err != nil {
						return errors.Wrap(err, "ensure entry subject")
					}
					defaultSubjects[key] = entry.SubjectID
				}
			}
			subjectArgs = append(subjectArgs, entry.BookID, entry.ID, entry.SubjectID)
			tags, err := json.Marshal(entry.Tags)
			if err != nil {
				return errors.Wrap(err, "encode entry tags")
			}
			entryArgs = append(entryArgs, entry.ID, entry.BookID, entry.CreatorUserID, entry.Type, nullString(entry.AccountID), nullString(entry.DestinationAccountID), nullString(entry.CategoryID), entry.AmountCents, entry.TransactionCurrency, entry.AccountCurrency, entry.BookReportingCurrency, entry.ExchangeRate, entry.OccurredAt, entry.Note, entry.Merchant, string(tags), entry.RawSource, entry.CreatedAt, entry.UpdatedAt, entry.Informational)
			if legs := entry.TransferLegs; legs != nil {
				legArgs = append(legArgs, entry.ID, legs.SourceAmountCents, legs.SourceCurrency, legs.DestinationAmountCents, legs.DestinationCurrency, legs.ReportingAmountCents, legs.ReportingCurrency, legs.FeeTreatment, legs.ValuationStatus)
			}

			postings, err := buildPostings(entry, nil)
			if err != nil {
				return err
			}
			if len(postings) == 0 {
				results[i].Entry = entry
				continue
			}
			jid, err := newJournalID()
			if err != nil {
				return err
			}
			journalArgs = append(journalArgs, jid, entry.ID, entry.BookID, entry.OccurredAt)
			for _, posting := range postings {
				pid, err := newPostingID()
				if err != nil {
					return err
				}
				postingArgs = append(postingArgs, pid, jid, entry.ID, entry.BookID, posting.AccountID, string(posting.Direction), posting.AmountCents, posting.Currency, entry.OccurredAt, posting.ValuationStatus)
				directions = append(directions, posting.Direction)
			}
			results[i].Entry = entry
		}
		for _, b := range []struct {
			prefix string
			width  int
			args   []any
		}{
			{"INSERT INTO entries (id,book_id,creator_user_id,type,account_id,destination_account_id,category_id,amount_cents,transaction_currency,account_currency,book_reporting_currency,exchange_rate,occurred_at,note,merchant,tags,raw_source,created_at,updated_at,informational) VALUES ", 20, entryArgs},
			{"INSERT INTO entry_subjects (book_id,entry_id,subject_id) VALUES ", 3, subjectArgs},
			{"INSERT INTO entry_transfer_legs (entry_id,source_amount_cents,source_currency,destination_amount_cents,destination_currency,reporting_amount_cents,reporting_currency,fee_treatment,valuation_status) VALUES ", 9, legArgs},
			{"INSERT INTO journal_entries (id,entry_id,book_id,occurred_at) VALUES ", 4, journalArgs},
			{"INSERT INTO postings (id,journal_id,entry_id,book_id,account_id,direction,amount_cents,currency,occurred_at,valuation_status) VALUES ", 10, postingArgs},
		} {
			if len(b.args) == 0 {
				continue
			}
			// Keep each SQL statement below 999 bind parameters on both dialects.
			maxArgs := (900 / b.width) * b.width
			for start := 0; start < len(b.args); start += maxArgs {
				end := min(start+maxArgs, len(b.args))
				q := storage.Rebind(s.dialect, b.prefix+importPlaceholders((end-start)/b.width, b.width))
				if _, err := tx.ExecContext(ctx, q, b.args[start:end]...); err != nil {
					return errors.Wrap(err, "write imported entry batch")
				} //nolint:gosec // static identifiers with bound values
			}
		}
		created := make([]Entry, 0, len(results))
		for _, result := range results {
			if !result.Duplicate {
				created = append(created, result.Entry)
			}
		}
		return s.associateEntryAccounts(ctx, tx, created)
	})
	if err != nil {
		return nil, err
	}
	for _, d := range directions {
		recordPostingWritten(ctx, d)
	}
	return results, nil
}

func importPlaceholders(rows, width int) string {
	row := "(" + strings.Repeat("?,", width-1) + "?)"
	return strings.Repeat(row+",", rows-1) + row
}

func (s *SQLRepository) createEntry(ctx context.Context, entry Entry, identity string) (Entry, error) {
	entryID, err := normalizeEntryID(entry.ID)
	if err != nil {
		return Entry{}, err
	}
	entry.ID = entryID
	entry = cloneEntry(entry)
	if err := validateStoredSourceCreation(entry, identity); err != nil {
		return Entry{}, errors.Wrap(err, "validate source record")
	}
	if err := s.db.WithTx(ctx, func(tx storage.DBTX) error {
		if identity != "" {
			result, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `INSERT INTO import_entry_keys (book_id, source_identity) VALUES (?, ?) ON CONFLICT (book_id, source_identity) DO NOTHING`), entry.BookID, identity)
			if err != nil {
				return errors.Wrap(err, "claim import source row")
			}
			affected, err := result.RowsAffected()
			if err != nil {
				return errors.Wrap(err, "read import claim result")
			}
			if affected == 0 {
				return ErrImportDuplicate
			}
		}
		if entry.SubjectID == "" {
			var err error
			entry.SubjectID, err = s.ensureCreatorSubject(ctx, tx, entry)
			if err != nil {
				return errors.Wrap(err, "ensure entry subject")
			}
		}
		if err := s.insertEntry(ctx, tx, entry); err != nil {
			return err
		}
		if err := s.writeEntrySubject(ctx, tx, entry); err != nil {
			return errors.Wrap(err, "assign entry subject")
		}
		if err := s.writeEntryPostings(ctx, tx, entry); err != nil {
			return err
		}
		return s.associateEntryAccounts(ctx, tx, []Entry{entry})
	}); err != nil {
		return Entry{}, err
	}
	return cloneEntry(entry), nil
}

// UpdateEntry receives an entry and replaces the matching existing entry, rebuilding its
// postings (delete-then-insert) inside the same transaction.
func (s *SQLRepository) UpdateEntry(ctx context.Context, entry Entry) (Entry, error) {
	entry = cloneEntry(entry)
	tags, err := json.Marshal(entry.Tags)
	if err != nil {
		return Entry{}, errors.Wrap(err, "encode entry tags")
	}
	if err := s.db.WithTx(ctx, func(tx storage.DBTX) error {
		var previousSource, previousDestination sql.NullString
		if err := tx.QueryRowContext(ctx, storage.Rebind(s.dialect, "SELECT account_id,destination_account_id FROM entries WHERE id=? AND book_id=?"), entry.ID, entry.BookID).Scan(&previousSource, &previousDestination); err != nil {
			if err == sql.ErrNoRows {
				return errors.Wrap(ErrNotFound, "entry not found")
			}
			return errors.Wrap(err, "load prior entry account associations")
		}

		result, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `
			UPDATE entries SET type = ?, account_id = ?, destination_account_id = ?, category_id = ?,
				amount_cents = ?, transaction_currency = ?, account_currency = ?, book_reporting_currency = ?,
				exchange_rate = ?, occurred_at = ?, note = ?, merchant = ?, tags = ?, raw_source = ?, updated_at = ?
			WHERE id = ? AND book_id = ?`),
			entry.Type, nullString(entry.AccountID), nullString(entry.DestinationAccountID), nullString(entry.CategoryID),
			entry.AmountCents, entry.TransactionCurrency, entry.AccountCurrency, entry.BookReportingCurrency,
			entry.ExchangeRate, entry.OccurredAt, entry.Note, entry.Merchant, string(tags), entry.RawSource, entry.UpdatedAt,
			entry.ID, entry.BookID)
		if err != nil {
			return errors.Wrap(err, "update entry")
		}
		if err := requireRowsAffected(result, ErrNotFound, "entry %q not found", entry.ID); err != nil {
			return err
		}
		if entry.SubjectID != "" {
			if err := s.writeEntrySubject(ctx, tx, entry); err != nil {
				return errors.Wrap(err, "update entry subject")
			}
		}
		if entry.TransferLegs == nil {
			var count int
			if err := tx.QueryRowContext(ctx, storage.Rebind(s.dialect, `SELECT COUNT(*) FROM entry_transfer_legs WHERE entry_id=?`), entry.ID).Scan(&count); err != nil {
				return errors.Wrap(err, "check explicit transfer preservation")
			}
			if count != 0 {
				return errors.Wrap(ErrInvalidInput, "cannot discard explicit transfer legs")
			}
		}
		if err := s.writeTransferLegs(ctx, tx, entry); err != nil {
			return err
		}
		if err := s.deleteEntryPostings(ctx, tx, entry.ID); err != nil {
			return err
		}
		if err := s.writeEntryPostings(ctx, tx, entry); err != nil {
			return err
		}
		changed := entry
		if changed.AccountID == previousSource.String {
			changed.AccountID = ""
		}
		if changed.DestinationAccountID == previousDestination.String {
			changed.DestinationAccountID = ""
		}
		return s.associateEntryAccounts(ctx, tx, []Entry{changed})
	}); err != nil {
		return Entry{}, err
	}
	return cloneEntry(entry), nil
}

// DeleteEntry receives a book id and entry id and removes the matching entry and its postings
// in one transaction. Postings are deleted explicitly rather than relying on FK cascade ordering.
func (s *SQLRepository) DeleteEntry(ctx context.Context, bookID string, entryID string) error {
	return s.db.WithTx(ctx, func(tx storage.DBTX) error {
		if err := s.deleteEntryPostings(ctx, tx, entryID); err != nil {
			return err
		}
		result, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `
			DELETE FROM entries WHERE id = ? AND book_id = ?`), entryID, bookID)
		if err != nil {
			return errors.Wrap(err, "delete entry")
		}
		return requireRowsAffected(result, ErrNotFound, "entry %q not found", entryID)
	})
}

// Categories receives a book id and returns active and archived categories for that book.
func (s *SQLRepository) Categories(ctx context.Context, bookID string) ([]Category, error) {
	rows, err := s.db.SQLDB().QueryContext(ctx, storage.Rebind(s.dialect, `
		SELECT id, book_id, parent_id, name, direction, sort_order, archived, raw_source_name, created_at, updated_at
		FROM categories WHERE book_id = ? ORDER BY sort_order ASC, id ASC`), bookID)
	if err != nil {
		return nil, errors.Wrap(err, "list categories")
	}
	return scanCategories(rows)
}

// CreateCategory receives a category and stores it when its id is unique.
func (s *SQLRepository) CreateCategory(ctx context.Context, category Category) (Category, error) {
	category = cloneCategory(category)
	if err := s.insertCategory(ctx, s.db.SQLDB(), category); err != nil {
		return Category{}, err
	}
	return cloneCategory(category), nil
}

// UpdateCategory receives a category and replaces the matching existing category.
func (s *SQLRepository) UpdateCategory(ctx context.Context, category Category) (Category, error) {
	category = cloneCategory(category)
	result, err := s.db.SQLDB().ExecContext(ctx, storage.Rebind(s.dialect, `
		UPDATE categories SET parent_id = ?, name = ?, direction = ?, sort_order = ?, archived = ?, raw_source_name = ?, updated_at = ?
		WHERE id = ? AND book_id = ?`),
		nullString(category.ParentID), category.Name, category.Direction, category.SortOrder, category.Archived, category.RawSourceName, category.UpdatedAt, category.ID, category.BookID)
	if err != nil {
		return Category{}, errors.Wrap(err, "update category")
	}
	if err := requireRowsAffected(result, ErrNotFound, "category %q not found", category.ID); err != nil {
		return Category{}, err
	}
	return cloneCategory(category), nil
}

// AccountGroups returns every personal account group known to the relational store.
func (s *SQLRepository) AccountGroups(ctx context.Context) ([]AccountGroup, error) {
	rows, err := s.db.SQLDB().QueryContext(ctx, `
		SELECT id, user_id, name, sort_order, created_at, updated_at
		FROM account_groups ORDER BY sort_order ASC, id ASC`)
	if err != nil {
		return nil, errors.Wrap(err, "list account groups")
	}
	defer func() { _ = rows.Close() }()

	groups := []AccountGroup{}
	for rows.Next() {
		var group AccountGroup
		if err := rows.Scan(&group.ID, &group.UserID, &group.Name, &group.SortOrder, (*sqlTime)(&group.CreatedAt), (*sqlTime)(&group.UpdatedAt)); err != nil {
			return nil, errors.Wrap(err, "scan account group")
		}
		groups = append(groups, cloneAccountGroup(group))
	}
	if err := rows.Err(); err != nil {
		return nil, errors.Wrap(err, "iterate account groups")
	}
	return groups, nil
}

// CreateAccountGroup receives an account group and stores it when its id is unique.
func (s *SQLRepository) CreateAccountGroup(ctx context.Context, group AccountGroup) (AccountGroup, error) {
	group = cloneAccountGroup(group)
	_, err := s.db.SQLDB().ExecContext(ctx, storage.Rebind(s.dialect, `
		INSERT INTO account_groups (id, user_id, name, sort_order, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?)`), group.ID, group.UserID, group.Name, group.SortOrder, group.CreatedAt, group.UpdatedAt)
	if err != nil {
		return AccountGroup{}, errors.Wrap(err, "insert account group")
	}
	return cloneAccountGroup(group), nil
}

// UpdateAccountGroup receives an account group and replaces the matching existing group.
func (s *SQLRepository) UpdateAccountGroup(ctx context.Context, group AccountGroup) (AccountGroup, error) {
	group = cloneAccountGroup(group)
	result, err := s.db.SQLDB().ExecContext(ctx, storage.Rebind(s.dialect, `
		UPDATE account_groups SET user_id = ?, name = ?, sort_order = ?, updated_at = ? WHERE id = ?`),
		group.UserID, group.Name, group.SortOrder, group.UpdatedAt, group.ID)
	if err != nil {
		return AccountGroup{}, errors.Wrap(err, "update account group")
	}
	if err := requireRowsAffected(result, ErrNotFound, "account group %q not found", group.ID); err != nil {
		return AccountGroup{}, err
	}
	return cloneAccountGroup(group), nil
}

// Accounts returns every personal account known to the relational store.
func (s *SQLRepository) Accounts(ctx context.Context) ([]Account, error) {
	// One snapshot/read connection for both accounts and shares. A nested query
	// while iterating account rows deadlocks SQLite's one-connection pool.
	rows, err := s.db.SQLDB().QueryContext(ctx, `
		SELECT a.id, a.user_id, a.group_id, a.name, a.type, a.currency, a.opening_balance_cents, a.created_at, a.updated_at, sh.book_id, ac.currency
		FROM accounts a LEFT JOIN account_shared_books sh ON sh.account_id=a.id
		LEFT JOIN account_currencies ac ON ac.account_id=a.id
		ORDER BY a.id, sh.book_id, ac.currency`)
	if err != nil {
		return nil, errors.Wrap(err, "list accounts")
	}
	defer func() { _ = rows.Close() }()
	accounts := []Account{}
	for rows.Next() {
		var account Account
		var share, currency sql.NullString
		if err := rows.Scan(&account.ID, &account.UserID, &account.GroupID, &account.Name, &account.Type, &account.Currency, &account.OpeningBalance, (*sqlTime)(&account.CreatedAt), (*sqlTime)(&account.UpdatedAt), &share, &currency); err != nil {
			return nil, errors.Wrap(err, "scan account")
		}
		if len(accounts) == 0 || accounts[len(accounts)-1].ID != account.ID {
			account.SharedBookIDs = []string{}
			accounts = append(accounts, account)
		}
		last := &accounts[len(accounts)-1]
		if share.Valid && !slices.Contains(last.SharedBookIDs, share.String) {
			last.SharedBookIDs = append(last.SharedBookIDs, share.String)
		}
		if currency.Valid && !slices.Contains(last.Currencies, currency.String) {
			last.Currencies = append(last.Currencies, currency.String)
		}
	}
	if err := rows.Err(); err != nil {
		return nil, errors.Wrap(err, "iterate accounts")
	}
	for i := range accounts {
		accounts[i].Currencies = accountCurrencySet(accounts[i])
	}
	return accounts, nil
}

// CreateAccount receives an account and stores it when its id is unique.
func (s *SQLRepository) CreateAccount(ctx context.Context, account Account) (Account, error) {
	account = cloneAccount(account)
	if err := s.db.WithTx(ctx, func(tx storage.DBTX) error {
		return s.insertAccount(ctx, tx, account)
	}); err != nil {
		return Account{}, err
	}
	return cloneAccount(account), nil
}

// UpdateAccount receives an account and replaces the matching existing account.
func (s *SQLRepository) UpdateAccount(ctx context.Context, account Account) (Account, error) {
	account = cloneAccount(account)
	if err := s.db.WithTx(ctx, func(tx storage.DBTX) error {
		result, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `
			UPDATE accounts SET user_id = ?, group_id = ?, name = ?, type = ?, currency = ?, opening_balance_cents = ?, updated_at = ?
			WHERE id = ?`),
			account.UserID, account.GroupID, account.Name, account.Type, account.Currency, account.OpeningBalance, account.UpdatedAt, account.ID)
		if err != nil {
			return errors.Wrap(err, "update account")
		}
		if err := requireRowsAffected(result, ErrNotFound, "account %q not found", account.ID); err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `DELETE FROM account_shared_books WHERE account_id = ?`), account.ID); err != nil {
			return errors.Wrap(err, "delete account shares")
		}
		for _, bookID := range normalizeIDs(account.SharedBookIDs) {
			if _, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `
				INSERT INTO account_shared_books (account_id, book_id) VALUES (?, ?)`), account.ID, bookID); err != nil {
				return errors.Wrap(err, "insert account share")
			}
		}
		return nil
	}); err != nil {
		return Account{}, err
	}
	return cloneAccount(account), nil
}

// ExchangeRates returns every supported exchange rate known to the relational store.
func (s *SQLRepository) ExchangeRates(ctx context.Context) ([]ExchangeRate, error) {
	rows, err := s.db.SQLDB().QueryContext(ctx, `
		SELECT currency, units_per_usd, source, updated_at FROM exchange_rates ORDER BY currency`)
	if err != nil {
		return nil, errors.Wrap(err, "list exchange rates")
	}
	defer func() { _ = rows.Close() }()

	rates := []ExchangeRate{}
	for rows.Next() {
		var rate ExchangeRate
		if err := rows.Scan(&rate.Currency, &rate.UnitsPerUSD, &rate.Source, (*sqlTime)(&rate.UpdatedAt)); err != nil {
			return nil, errors.Wrap(err, "scan exchange rate")
		}
		rates = append(rates, cloneExchangeRate(rate))
	}
	if err := rows.Err(); err != nil {
		return nil, errors.Wrap(err, "iterate exchange rates")
	}
	return cloneExchangeRates(rates), nil
}

// ReplaceExchangeRates receives normalized exchange rates and atomically replaces the rate table.
func (s *SQLRepository) ReplaceExchangeRates(ctx context.Context, rates []ExchangeRate) error {
	return s.db.WithTx(ctx, func(tx storage.DBTX) error {
		if _, err := tx.ExecContext(ctx, `DELETE FROM exchange_rates`); err != nil {
			return errors.Wrap(err, "delete exchange rates")
		}
		for _, rate := range cloneExchangeRates(rates) {
			if _, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `
				INSERT INTO exchange_rates (currency, units_per_usd, source, updated_at)
				VALUES (?, ?, ?, ?)`), rate.Currency, rate.UnitsPerUSD, rate.Source, rate.UpdatedAt); err != nil {
				return errors.Wrap(err, "insert exchange rate")
			}
		}
		return nil
	})
}

func (s *SQLRepository) insertBook(ctx context.Context, tx storage.DBTX, book Book) error {
	_, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `
		INSERT INTO books (id, owner_user_id, name, reporting_currency, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?)`), book.ID, book.OwnerUserID, book.Name, book.ReportingCurrency, book.CreatedAt, book.UpdatedAt)
	if err != nil {
		return errors.Wrap(err, "insert book")
	}
	return nil
}

func (s *SQLRepository) insertBookMember(ctx context.Context, tx storage.DBTX, member BookMember) error {
	_, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `
		INSERT INTO book_members (book_id, user_id, role, display_name, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?)`), member.BookID, member.UserID, member.Role, member.DisplayName, member.CreatedAt, member.UpdatedAt)
	if err != nil {
		return errors.Wrap(err, "insert book member")
	}
	return nil
}

func (s *SQLRepository) insertCategory(ctx context.Context, tx storage.DBTX, category Category) error {
	_, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `
		INSERT INTO categories (id, book_id, parent_id, name, direction, sort_order, archived, raw_source_name, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
		category.ID, category.BookID, nullString(category.ParentID), category.Name, category.Direction, category.SortOrder, category.Archived, category.RawSourceName, category.CreatedAt, category.UpdatedAt)
	if err != nil {
		return errors.Wrap(err, "insert category")
	}
	return nil
}

func (s *SQLRepository) insertAccount(ctx context.Context, tx storage.DBTX, account Account) error {
	_, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `
		INSERT INTO accounts (id, user_id, group_id, name, type, currency, opening_balance_cents, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
		account.ID, account.UserID, account.GroupID, account.Name, account.Type, account.Currency, account.OpeningBalance, account.CreatedAt, account.UpdatedAt)
	if err != nil {
		return errors.Wrap(err, "insert account")
	}
	for _, currency := range accountCurrencySet(account) {
		if _, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `INSERT INTO account_currencies(account_id,currency) VALUES (?,?)`), account.ID, currency); err != nil {
			return errors.Wrap(err, "insert account currency")
		}
	}
	for _, bookID := range normalizeIDs(account.SharedBookIDs) {
		if _, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `
			INSERT INTO account_shared_books (account_id, book_id) VALUES (?, ?)`), account.ID, bookID); err != nil {
			return errors.Wrap(err, "insert account share")
		}
	}
	return nil
}

func (s *SQLRepository) insertEntry(ctx context.Context, tx storage.DBTX, entry Entry) error {
	tags, err := json.Marshal(entry.Tags)
	if err != nil {
		return errors.Wrap(err, "encode entry tags")
	}
	_, err = tx.ExecContext(ctx, storage.Rebind(s.dialect, `
		INSERT INTO entries (
			id, book_id, creator_user_id, type, account_id, destination_account_id, category_id,
			amount_cents, transaction_currency, account_currency, book_reporting_currency, exchange_rate,
			occurred_at, note, merchant, tags, raw_source, created_at, updated_at, informational
		) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
		entry.ID, entry.BookID, entry.CreatorUserID, entry.Type, nullString(entry.AccountID), nullString(entry.DestinationAccountID), nullString(entry.CategoryID),
		entry.AmountCents, entry.TransactionCurrency, entry.AccountCurrency, entry.BookReportingCurrency, entry.ExchangeRate,
		entry.OccurredAt, entry.Note, entry.Merchant, string(tags), entry.RawSource, entry.CreatedAt, entry.UpdatedAt, entry.Informational)
	if err != nil {
		return errors.Wrap(err, "insert entry")
	}
	return s.writeTransferLegs(ctx, tx, entry)
}

// writeEntryPostings builds the entry's balanced journal and inserts one journal_entries row
// plus its posting legs on the supplied transaction. A build or insert failure aborts the tx.
func (s *SQLRepository) writeEntryPostings(ctx context.Context, tx storage.DBTX, entry Entry) error {
	postings, err := buildPostings(entry, nil)
	if err != nil {
		return err
	}

	if len(postings) == 0 {
		return nil
	}
	journalID, err := newJournalID()
	if err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `
		INSERT INTO journal_entries (id, entry_id, book_id, occurred_at)
		VALUES (?, ?, ?, ?)`), journalID, entry.ID, entry.BookID, entry.OccurredAt); err != nil {
		return errors.Wrap(err, "insert journal entry")
	}

	for _, posting := range postings {
		postingID, err := newPostingID()
		if err != nil {
			return err
		}
		if _, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `
			INSERT INTO postings (id, journal_id, entry_id, book_id, account_id, direction, amount_cents, currency, occurred_at,valuation_status)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
			postingID, journalID, entry.ID, entry.BookID, posting.AccountID, string(posting.Direction),
			posting.AmountCents, posting.Currency, entry.OccurredAt, posting.ValuationStatus); err != nil {
			return errors.Wrap(err, "insert posting")
		}
		recordPostingWritten(ctx, posting.Direction)
	}
	return nil
}

// deleteEntryPostings removes an entry's postings and its journal on the supplied transaction.
func (s *SQLRepository) deleteEntryPostings(ctx context.Context, tx storage.DBTX, entryID string) error {
	if _, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `DELETE FROM postings WHERE entry_id = ?`), entryID); err != nil {
		return errors.Wrap(err, "delete postings")
	}
	if _, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `DELETE FROM journal_entries WHERE entry_id = ?`), entryID); err != nil {
		return errors.Wrap(err, "delete journal entry")
	}
	return nil
}

func (s *SQLRepository) entryByID(ctx context.Context, entryID string) (Entry, error) {
	rows, err := s.db.SQLDB().QueryContext(ctx, storage.Rebind(s.dialect, `
		SELECT e.id, e.book_id, e.creator_user_id, e.type, e.account_id, e.destination_account_id, e.category_id,
			e.amount_cents, e.transaction_currency, e.account_currency, e.book_reporting_currency, e.exchange_rate,
			e.occurred_at, e.note, e.merchant, e.tags, e.raw_source, e.created_at, e.updated_at,e.informational,
			l.source_amount_cents,l.source_currency,l.destination_amount_cents,l.destination_currency,
			l.reporting_amount_cents,l.reporting_currency,l.fee_treatment,l.valuation_status, COALESCE(es.subject_id,'')
		FROM entries e LEFT JOIN entry_transfer_legs l ON l.entry_id=e.id LEFT JOIN entry_subjects es ON es.entry_id=e.id AND es.book_id=e.book_id WHERE e.id = ?`), entryID)
	if err != nil {
		return Entry{}, errors.Wrap(err, "load entry")
	}
	entries, err := s.scanEntries(rows)
	if err != nil {
		return Entry{}, err
	}
	if len(entries) == 0 {
		return Entry{}, errors.Wrapf(ErrNotFound, "entry %q not found", entryID)
	}
	return entries[0], nil
}

func (s *SQLRepository) scanEntries(rows *sql.Rows) ([]Entry, error) {
	defer func() { _ = rows.Close() }()

	entries := []Entry{}
	for rows.Next() {
		var entry Entry
		var accountID sql.NullString
		var destinationAccountID sql.NullString
		var categoryID sql.NullString
		var tags string
		var sourceAmount, destAmount, reportingAmount sql.NullInt64
		var sourceCurrency, destCurrency, reportingCurrency, feeTreatment, valuationStatus sql.NullString
		if err := rows.Scan(&entry.ID, &entry.BookID, &entry.CreatorUserID, &entry.Type, &accountID, &destinationAccountID, &categoryID,
			&entry.AmountCents, &entry.TransactionCurrency, &entry.AccountCurrency, &entry.BookReportingCurrency, &entry.ExchangeRate,
			(*sqlTime)(&entry.OccurredAt), &entry.Note, &entry.Merchant, &tags, &entry.RawSource, (*sqlTime)(&entry.CreatedAt), (*sqlTime)(&entry.UpdatedAt), &entry.Informational, &sourceAmount, &sourceCurrency, &destAmount, &destCurrency, &reportingAmount, &reportingCurrency, &feeTreatment, &valuationStatus, &entry.SubjectID); err != nil {
			return nil, errors.Wrap(err, "scan entry")
		}
		if entry.SubjectID == "" {
			return nil, errors.Wrap(ErrInvalidInput, "stored entry missing subject attribution")
		}
		entry.AccountID = accountID.String
		entry.DestinationAccountID = destinationAccountID.String
		entry.CategoryID = categoryID.String
		if sourceAmount.Valid {
			entry.TransferLegs = &TransferLegs{SourceAmountCents: sourceAmount.Int64, SourceCurrency: sourceCurrency.String, DestinationAmountCents: destAmount.Int64, DestinationCurrency: destCurrency.String, ReportingCurrency: reportingCurrency.String, FeeTreatment: feeTreatment.String, ValuationStatus: valuationStatus.String}
			if reportingAmount.Valid {
				entry.TransferLegs.ReportingAmountCents = ReportingAmount(reportingAmount.Int64)
			}
		}
		if tags != "" {
			if err := json.Unmarshal([]byte(tags), &entry.Tags); err != nil {
				return nil, errors.Wrap(err, "decode entry tags")
			}
		}
		entries = append(entries, cloneEntry(entry))
	}
	if err := rows.Err(); err != nil {
		return nil, errors.Wrap(err, "iterate entries")
	}
	return entries, nil
}

func scanBookMembers(rows *sql.Rows) ([]BookMember, error) {
	defer func() { _ = rows.Close() }()

	members := []BookMember{}
	for rows.Next() {
		var member BookMember
		if err := rows.Scan(&member.BookID, &member.UserID, &member.Role, &member.DisplayName, (*sqlTime)(&member.CreatedAt), (*sqlTime)(&member.UpdatedAt)); err != nil {
			return nil, errors.Wrap(err, "scan book member")
		}
		members = append(members, cloneBookMember(member))
	}
	if err := rows.Err(); err != nil {
		return nil, errors.Wrap(err, "iterate book members")
	}
	return members, nil
}

func scanCategories(rows *sql.Rows) ([]Category, error) {
	defer func() { _ = rows.Close() }()

	categories := []Category{}
	for rows.Next() {
		var category Category
		var parentID sql.NullString
		if err := rows.Scan(&category.ID, &category.BookID, &parentID, &category.Name, &category.Direction, &category.SortOrder, (*sqlBool)(&category.Archived), &category.RawSourceName, (*sqlTime)(&category.CreatedAt), (*sqlTime)(&category.UpdatedAt)); err != nil {
			return nil, errors.Wrap(err, "scan category")
		}
		category.ParentID = parentID.String
		categories = append(categories, cloneCategory(category))
	}
	if err := rows.Err(); err != nil {
		return nil, errors.Wrap(err, "iterate categories")
	}
	return categories, nil
}

func requireRowsAffected(result sql.Result, target error, format string, args ...any) error {
	affected, err := result.RowsAffected()
	if err != nil {
		return errors.Wrap(err, "read affected rows")
	}
	if affected == 0 {
		return errors.Wrapf(target, format, args...)
	}
	return nil
}

func nullString(value string) sql.NullString {
	return sql.NullString{String: value, Valid: value != ""}
}

type sqlTime time.Time

func (t *sqlTime) Scan(value any) error {
	switch typed := value.(type) {
	case time.Time:
		*t = sqlTime(typed.UTC())
	case string:
		parsed, err := parseSQLTime(typed)
		if err != nil {
			return errors.Wrap(err, "parse sql time")
		}
		*t = sqlTime(parsed.UTC())
	case []byte:
		parsed, err := parseSQLTime(string(typed))
		if err != nil {
			return errors.Wrap(err, "parse sql time")
		}
		*t = sqlTime(parsed.UTC())
	default:
		return errors.Errorf("unsupported sql time value %T", value)
	}
	return nil
}

func parseSQLTime(value string) (time.Time, error) {
	layouts := []string{
		time.RFC3339Nano,
		"2006-01-02 15:04:05Z07:00",
		"2006-01-02 15:04:05.999999999Z07:00",
	}
	var lastErr error
	for _, layout := range layouts {
		parsed, err := time.Parse(layout, value)
		if err == nil {
			return parsed, nil
		}
		lastErr = err
	}
	return time.Time{}, lastErr
}

type sqlBool bool

func (b *sqlBool) Scan(value any) error {
	switch typed := value.(type) {
	case bool:
		*b = sqlBool(typed)
	case int64:
		*b = typed != 0
	case int:
		*b = typed != 0
	case []byte:
		*b = string(typed) == "1" || string(typed) == "true"
	case string:
		*b = typed == "1" || typed == "true"
	default:
		return errors.Errorf("unsupported sql bool value %T", value)
	}
	return nil
}

var _ Store = (*SQLRepository)(nil)

// associateEntryAccounts records a convenience association only for an owned
// account used in a ledger where its recorder is a current writer. The posting
// and association are committed together; membership confers no account ACL.
func (s *SQLRepository) associateEntryAccounts(ctx context.Context, tx storage.DBTX, entries []Entry) error {
	keys := map[[3]string]bool{}
	for _, entry := range entries {
		for _, accountID := range []string{entry.AccountID, entry.DestinationAccountID} {
			if accountID != "" {
				keys[[3]string{entry.BookID, entry.CreatorUserID, accountID}] = true
			}
		}
	}
	ordered := make([][3]string, 0, len(keys))
	for key := range keys {
		ordered = append(ordered, key)
	}
	slices.SortFunc(ordered, func(a, b [3]string) int {
		for i := range a {
			if cmp := strings.Compare(a[i], b[i]); cmp != 0 {
				return cmp
			}
		}
		return 0
	})
	for _, key := range ordered {
		if _, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `INSERT INTO account_shared_books(account_id,book_id)
			SELECT a.id,? FROM accounts a WHERE a.id=? AND a.user_id=? AND EXISTS (
				SELECT 1 FROM book_members m WHERE m.book_id=? AND m.user_id=? AND m.role<>?
			) ON CONFLICT(account_id,book_id) DO NOTHING`), key[0], key[2], key[1], key[0], key[1], RoleViewer); err != nil {
			return errors.Wrap(err, "associate owned account with recorded ledger")
		}
	}
	return nil
}
