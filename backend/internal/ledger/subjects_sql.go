package ledger

import (
	"context"
	"database/sql"

	"github.com/Laisky/Accounting/backend/internal/storage"
	"github.com/Laisky/errors/v2"
)

const subjectSelect = `SELECT s.book_id,s.id,s.name,s.archived,s.created_at,s.updated_at,COALESCE(l.member_user_id,'')
FROM book_subjects s LEFT JOIN book_subject_links l ON l.book_id=s.book_id AND l.subject_id=s.id`

func scanSubject(row interface{ Scan(...any) error }) (BookSubject, error) {
	var subject BookSubject
	err := row.Scan(&subject.BookID, &subject.ID, &subject.Name, &subject.Archived, (*sqlTime)(&subject.CreatedAt), (*sqlTime)(&subject.UpdatedAt), &subject.LinkedMemberUserID)
	if errors.Is(err, sql.ErrNoRows) {
		return BookSubject{}, errors.Wrap(ErrNotFound, "subject not found")
	}
	if err != nil {
		return BookSubject{}, errors.Wrap(err, "scan subject")
	}
	return subject, nil
}

// BookSubjects lists all accounting subjects in one book.
func (s *SQLRepository) BookSubjects(ctx context.Context, bookID string) ([]BookSubject, error) {
	rows, err := s.db.SQLDB().QueryContext(ctx, storage.Rebind(s.dialect, subjectSelect+` WHERE s.book_id=? ORDER BY s.name,s.id`), bookID) //nolint:gosec // Constant query template; bookID is a bound value.
	if err != nil {
		return nil, errors.Wrap(err, "list subjects")
	}
	defer func() { _ = rows.Close() }()
	result := []BookSubject{}
	for rows.Next() {
		subject, err := scanSubject(rows)
		if err != nil {
			return nil, errors.Wrap(err, "read subject")
		}
		result = append(result, subject)
	}
	if err := rows.Err(); err != nil {
		return nil, errors.Wrap(err, "iterate subjects")
	}
	return result, nil
}

// BookSubject returns one subject in its book.
func (s *SQLRepository) BookSubject(ctx context.Context, bookID, subjectID string) (BookSubject, error) {
	return s.bookSubject(ctx, s.db.SQLDB(), bookID, subjectID)
}

func (s *SQLRepository) bookSubject(ctx context.Context, tx storage.DBTX, bookID, subjectID string) (BookSubject, error) {
	return scanSubject(tx.QueryRowContext(ctx, storage.Rebind(s.dialect, subjectSelect+` WHERE s.book_id=? AND s.id=?`), bookID, subjectID))
}

func (s *SQLRepository) insertSubject(ctx context.Context, tx storage.DBTX, subject BookSubject) (bool, error) {
	result, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `INSERT INTO book_subjects(book_id,id,name,archived,created_at,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(book_id,id) DO NOTHING`),
		subject.BookID, subject.ID, subject.Name, subject.Archived, subject.CreatedAt, subject.UpdatedAt)
	if err != nil {
		return false, errors.Wrap(err, "insert subject")
	}
	count, err := result.RowsAffected()
	if err != nil {
		return false, errors.Wrap(err, "read subject insert result")
	}
	return count == 1, nil
}

func (s *SQLRepository) setSubjectLink(ctx context.Context, tx storage.DBTX, subject BookSubject) error {
	if _, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `DELETE FROM book_subject_links WHERE book_id=? AND subject_id=?`), subject.BookID, subject.ID); err != nil {
		return errors.Wrap(err, "remove old subject link")
	}
	if subject.LinkedMemberUserID != "" {
		result, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `INSERT INTO book_subject_links(book_id,subject_id,member_user_id)
		SELECT book_id,?,user_id FROM book_members WHERE book_id=? AND user_id=?`), subject.ID, subject.BookID, subject.LinkedMemberUserID)
		if err != nil {
			return errors.Wrap(err, "insert subject link")
		}
		if err := requireRowsAffected(result, ErrInvalidInput, "associated user must already be a member"); err != nil {
			return errors.Wrap(err, "validate subject link")
		}
	}
	return nil
}

// CreateBookSubject inserts one subject and its optional association in a single transaction.
func (s *SQLRepository) CreateBookSubject(ctx context.Context, subject BookSubject) (BookSubject, error) {
	err := s.db.WithTx(ctx, func(tx storage.DBTX) error {
		ok, err := s.insertSubject(ctx, tx, subject)
		if err != nil {
			return errors.Wrap(err, "create subject")
		}
		if !ok {
			return errors.Wrap(ErrInvalidInput, "subject already exists")
		}
		return s.setSubjectLink(ctx, tx, subject)
	})
	if err != nil {
		return BookSubject{}, errors.Wrap(err, "create subject transaction")
	}
	return subject, nil
}

// UpdateBookSubject replaces a subject name, archive state and optional association atomically.
func (s *SQLRepository) UpdateBookSubject(ctx context.Context, subject BookSubject) (BookSubject, error) {
	err := s.db.WithTx(ctx, func(tx storage.DBTX) error {
		result, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `UPDATE book_subjects SET name=?,archived=?,updated_at=? WHERE book_id=? AND id=?`), subject.Name, subject.Archived, subject.UpdatedAt, subject.BookID, subject.ID)
		if err != nil {
			return errors.Wrap(err, "update subject")
		}
		if err := requireRowsAffected(result, ErrNotFound, "subject not found"); err != nil {
			return errors.Wrap(err, "validate subject update")
		}
		return s.setSubjectLink(ctx, tx, subject)
	})
	if err != nil {
		return BookSubject{}, errors.Wrap(err, "update subject transaction")
	}
	return subject, nil
}

// ResolveImportSubject atomically binds one source key and returns the durable subject.
// A conflicting mapping fails instead of silently reassigning historical attribution.
func (s *SQLRepository) ResolveImportSubject(ctx context.Context, source, sourceKey, subjectID string, candidate BookSubject) (BookSubject, error) {
	var result BookSubject
	err := s.db.WithTx(ctx, func(tx storage.DBTX) error {
		bookID := candidate.BookID
		// Fast path for repeated incremental imports. A concurrent new mapping is handled below.
		var mapped string
		err := tx.QueryRowContext(ctx, storage.Rebind(s.dialect, `SELECT subject_id FROM import_subject_mappings WHERE book_id=? AND source=? AND source_key=?`), bookID, source, sourceKey).Scan(&mapped)
		if err == nil {
			if subjectID != "" && mapped != subjectID {
				return errors.Wrap(ErrInvalidInput, "source already mapped to a different subject")
			}
			var loadErr error
			result, loadErr = s.bookSubject(ctx, tx, bookID, mapped)
			return loadErr
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return errors.Wrap(err, "read import subject mapping")
		}
		selected := subjectID
		if selected == "" {
			selected = candidate.ID
			if _, err := s.insertSubject(ctx, tx, candidate); err != nil {
				return errors.Wrap(err, "create imported subject")
			}
		}
		subject, err := s.bookSubject(ctx, tx, bookID, selected)
		if err != nil {
			return errors.Wrap(err, "validate mapped subject")
		}
		if subject.Archived {
			return errors.Wrap(ErrInvalidInput, "mapped subject is archived")
		}
		_, err = tx.ExecContext(ctx, storage.Rebind(s.dialect, `INSERT INTO import_subject_mappings(book_id,source,source_key,subject_id) VALUES (?,?,?,?) ON CONFLICT(book_id,source,source_key) DO NOTHING`), bookID, source, sourceKey, selected)
		if err != nil {
			return errors.Wrap(err, "record import subject mapping")
		}
		if err := tx.QueryRowContext(ctx, storage.Rebind(s.dialect, `SELECT subject_id FROM import_subject_mappings WHERE book_id=? AND source=? AND source_key=?`), bookID, source, sourceKey).Scan(&mapped); err != nil {
			return errors.Wrap(err, "verify import subject mapping")
		}
		if mapped != selected {
			return errors.Wrap(ErrInvalidInput, "source concurrently mapped to another subject")
		}
		result = subject
		return nil
	})
	if err != nil {
		return BookSubject{}, errors.Wrap(err, "resolve subject mapping transaction")
	}
	return result, nil
}

func (s *SQLRepository) ensureCreatorSubject(ctx context.Context, tx storage.DBTX, entry Entry) (string, error) {
	var displayName, ownerUserID, memberUserID string
	err := tx.QueryRowContext(ctx, storage.Rebind(s.dialect, `
		SELECT b.owner_user_id, COALESCE(m.user_id,''), COALESCE(m.display_name,'')
		FROM books b LEFT JOIN book_members m ON m.book_id=b.id AND m.user_id=?
		WHERE b.id=?`), entry.CreatorUserID, entry.BookID).Scan(&ownerUserID, &memberUserID, &displayName)
	if err != nil {
		return "", errors.Wrap(err, "read creator membership")
	}
	memberPresent := memberUserID != ""
	subject := creatorSubject(entry.BookID, entry.CreatorUserID, displayName, ownerUserID == entry.CreatorUserID, entry.CreatedAt, entry.UpdatedAt)
	inserted, err := s.insertSubject(ctx, tx, subject)
	if err != nil {
		return "", errors.Wrap(err, "ensure creator subject")
	}
	if inserted && memberPresent {
		subject.LinkedMemberUserID = entry.CreatorUserID
		if err := s.setSubjectLink(ctx, tx, subject); err != nil {
			return "", errors.Wrap(err, "link creator subject")
		}
	}
	return subject.ID, nil
}

func (s *SQLRepository) writeEntrySubject(ctx context.Context, tx storage.DBTX, entry Entry) error {
	_, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, `INSERT INTO entry_subjects(book_id,entry_id,subject_id) VALUES (?,?,?) ON CONFLICT(book_id,entry_id) DO UPDATE SET subject_id=excluded.subject_id`), entry.BookID, entry.ID, entry.SubjectID)
	if err != nil {
		return errors.Wrap(err, "write entry subject")
	}
	return nil
}
