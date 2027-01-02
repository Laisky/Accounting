package ledger

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/Laisky/errors/v2"
	"github.com/google/uuid"
)

// BookSubject is a book-scoped attribution identity, independent of authenticated membership.
type BookSubject struct {
	ID                 string    `json:"id"`
	BookID             string    `json:"bookId"`
	Name               string    `json:"name"`
	LinkedMemberUserID string    `json:"linkedMemberUserId,omitempty"`
	Archived           bool      `json:"archived"`
	CreatedAt          time.Time `json:"createdAt"`
	UpdatedAt          time.Time `json:"updatedAt"`
}

// ListBookSubjectsRequest identifies the actor and book for a paginated subject list.
type ListBookSubjectsRequest struct {
	Actor          Actor
	BookID         string
	Page, PageSize int
}

// CreateBookSubjectRequest contains a manager's request to create an accounting subject.
type CreateBookSubjectRequest struct {
	Actor                            Actor
	BookID, Name, LinkedMemberUserID string
}

// UpdateBookSubjectRequest changes a subject, with empty linked-member string explicitly unlinking it.
type UpdateBookSubjectRequest struct {
	Actor                    Actor
	BookID, SubjectID        string
	Name, LinkedMemberUserID *string
	Archived                 *bool
}

// ResolveImportSubjectRequest resolves one stable source label to a book subject without granting membership.
type ResolveImportSubjectRequest struct {
	Actor                                      Actor
	BookID, Source, SourceKey, Name, SubjectID string
}

// ListBookSubjects lists all active and archived subjects to an authenticated book member.
func (s *Service) ListBookSubjects(ctx context.Context, req ListBookSubjectsRequest) (Page[BookSubject], error) {
	if _, _, err := s.authorizeBookMember(ctx, req.Actor, req.BookID); err != nil {
		return Page[BookSubject]{}, errors.Wrap(err, "authorize subject list")
	}
	items, err := s.store.BookSubjects(ctx, req.BookID)
	if err != nil {
		return Page[BookSubject]{}, errors.Wrap(err, "list book subjects")
	}
	return paginate(items, req.Page, req.PageSize), nil
}

// CreateBookSubject creates a named subject, optionally linked to an existing book member.
func (s *Service) CreateBookSubject(ctx context.Context, req CreateBookSubjectRequest) (BookSubject, error) {
	if err := s.authorizeSubjectManager(ctx, req.Actor, req.BookID); err != nil {
		return BookSubject{}, errors.Wrap(err, "authorize subject creation")
	}
	name := strings.TrimSpace(req.Name)
	if !validSubjectName(name) {
		return BookSubject{}, errors.Wrap(ErrInvalidInput, "subject name is required and at most 120 characters")
	}
	linked := strings.TrimSpace(req.LinkedMemberUserID)
	if err := s.validateSubjectLink(ctx, req.BookID, linked); err != nil {
		return BookSubject{}, errors.Wrap(err, "validate subject association")
	}
	now := time.Now().UTC()
	subject := BookSubject{ID: uuid.NewString(), BookID: req.BookID, Name: name, LinkedMemberUserID: linked, CreatedAt: now, UpdatedAt: now}
	result, err := s.store.CreateBookSubject(ctx, subject)
	if err != nil {
		return BookSubject{}, errors.Wrap(err, "create subject")
	}
	return result, nil
}

// UpdateBookSubject patches the display identity or association without altering entries or access rights.
func (s *Service) UpdateBookSubject(ctx context.Context, req UpdateBookSubjectRequest) (BookSubject, error) {
	if err := s.authorizeSubjectManager(ctx, req.Actor, req.BookID); err != nil {
		return BookSubject{}, errors.Wrap(err, "authorize subject update")
	}
	if req.Name == nil && req.LinkedMemberUserID == nil && req.Archived == nil {
		return BookSubject{}, errors.Wrap(ErrInvalidInput, "subject update requires a field")
	}
	subject, err := s.store.BookSubject(ctx, req.BookID, req.SubjectID)
	if err != nil {
		return BookSubject{}, errors.Wrap(err, "load subject")
	}
	if req.Name != nil {
		subject.Name = strings.TrimSpace(*req.Name)
		if !validSubjectName(subject.Name) {
			return BookSubject{}, errors.Wrap(ErrInvalidInput, "subject name is required and at most 120 characters")
		}
	}
	if req.LinkedMemberUserID != nil {
		subject.LinkedMemberUserID = strings.TrimSpace(*req.LinkedMemberUserID)
		if err := s.validateSubjectLink(ctx, req.BookID, subject.LinkedMemberUserID); err != nil {
			return BookSubject{}, errors.Wrap(err, "validate subject association")
		}
	}
	if req.Archived != nil {
		subject.Archived = *req.Archived
	}
	subject.UpdatedAt = time.Now().UTC()
	result, err := s.store.UpdateBookSubject(ctx, subject)
	if err != nil {
		return BookSubject{}, errors.Wrap(err, "update subject")
	}
	return result, nil
}

func validSubjectName(name string) bool {
	return name != "" && utf8.ValidString(name) && utf8.RuneCountInString(name) <= 120
}

func (s *Service) authorizeSubjectManager(ctx context.Context, actor Actor, bookID string) error {
	member, _, err := s.authorizeBookMember(ctx, actor, bookID)
	if err != nil {
		return errors.Wrap(err, "authorize subject manager")
	}
	if member.Role != RoleOwner && member.Role != RoleAdministrator {
		return errors.Wrap(ErrAccessDenied, "only book managers may manage subjects")
	}
	return nil
}

// ValidateSubjectMemberLink verifies manager authority and an explicit existing ledger member
// before returning a registered identity to the caller; it never creates membership.
func (s *Service) ValidateSubjectMemberLink(ctx context.Context, actor Actor, bookID, userID string) error {
	if err := s.authorizeSubjectManager(ctx, actor, bookID); err != nil {
		return err
	}
	return s.validateSubjectLink(ctx, bookID, userID)
}

func (s *Service) validateSubjectLink(ctx context.Context, bookID, userID string) error {
	if userID == "" {
		return nil
	}
	if _, err := s.store.Member(ctx, bookID, userID); err != nil {
		return errors.Wrap(ErrInvalidInput, "associated user must already be a member of this book")
	}
	return nil
}

func (s *Service) validateEntrySubject(ctx context.Context, bookID, subjectID string) error {
	if strings.TrimSpace(subjectID) == "" {
		return errors.Wrap(ErrInvalidInput, "subject id is required")
	}
	subject, err := s.store.BookSubject(ctx, bookID, subjectID)
	if err != nil {
		return errors.Wrap(err, "load entry subject")
	}
	if subject.Archived {
		return errors.Wrap(ErrInvalidInput, "subject is archived")
	}
	return nil
}

// ResolveImportSubject obtains one stable, ledger-local mapping for a source subject label.
// It does not look up a global user, invite a user, or link by matching names.
func (s *Service) ResolveImportSubject(ctx context.Context, req ResolveImportSubjectRequest) (BookSubject, error) {
	member, _, err := s.authorizeBookMember(ctx, req.Actor, req.BookID)
	if err != nil || member.Role == RoleViewer {
		return BookSubject{}, errors.Wrap(ErrAccessDenied, "authorize subject import")
	}
	if req.Source != "wacai" || req.SourceKey == "" || len(req.SourceKey) > 512 || !utf8.ValidString(req.SourceKey) || !validSubjectName(strings.TrimSpace(req.Name)) {
		return BookSubject{}, errors.Wrap(ErrInvalidInput, "invalid import subject source")
	}
	now := time.Now().UTC()
	sum := sha256.Sum256([]byte(req.Source + "\x00" + req.SourceKey))
	candidate := BookSubject{ID: "source:" + hex.EncodeToString(sum[:]), BookID: req.BookID, Name: strings.TrimSpace(req.Name), CreatedAt: now, UpdatedAt: now}
	result, err := s.store.ResolveImportSubject(ctx, req.Source, req.SourceKey, req.SubjectID, candidate)
	if err != nil {
		return BookSubject{}, errors.Wrap(err, "resolve subject source mapping")
	}
	if result.Archived {
		return BookSubject{}, errors.Wrap(ErrInvalidInput, "mapped subject is archived")
	}
	return result, nil
}

func creatorSubject(bookID, userID, displayName string, owner bool, createdAt, updatedAt time.Time) BookSubject {
	name := strings.TrimSpace(displayName)
	// Membership defaults may contain an identity rather than a chosen display name.
	// Keep the subject identifier stable but never use an internal UID or email as its automatic label.
	if name == "" || name == userID || strings.Contains(name, "@") {
		name = "Member"
		if owner {
			name = "Me"
		}
	}
	return BookSubject{ID: "creator:" + userID, BookID: bookID, Name: name, CreatedAt: createdAt, UpdatedAt: updatedAt}
}
