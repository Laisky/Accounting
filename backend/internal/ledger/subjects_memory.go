package ledger

import (
	"context"
	"slices"
	"time"

	"github.com/Laisky/errors/v2"
)

func (s *MemoryStore) putSubject(subject BookSubject) {
	if s.subjects[subject.BookID] == nil {
		s.subjects[subject.BookID] = map[string]BookSubject{}
	}
	s.subjects[subject.BookID][subject.ID] = subject
}

func (s *MemoryStore) ensureCreatorSubject(bookID, userID string, created, updated time.Time) BookSubject {
	id := "creator:" + userID
	if subject, ok := s.subjects[bookID][id]; ok {
		return subject
	}
	member, linked := s.members[bookID][userID]
	subject := creatorSubject(bookID, userID, member.DisplayName, s.books[bookID].OwnerUserID == userID, created, updated)
	if linked {
		subject.LinkedMemberUserID = userID
	}
	s.putSubject(subject)
	return subject
}

// BookSubjects lists all accounting subjects for one book.
func (s *MemoryStore) BookSubjects(_ context.Context, bookID string) ([]BookSubject, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	result := make([]BookSubject, 0, len(s.subjects[bookID]))
	for _, subject := range s.subjects[bookID] {
		result = append(result, subject)
	}
	slices.SortFunc(result, func(a, b BookSubject) int {
		if c := cmpString(a.Name, b.Name); c != 0 {
			return c
		}
		return cmpString(a.ID, b.ID)
	})
	return result, nil
}

// BookSubject returns one subject in the specified book.
func (s *MemoryStore) BookSubject(_ context.Context, bookID, subjectID string) (BookSubject, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	subject, ok := s.subjects[bookID][subjectID]
	if !ok {
		return BookSubject{}, errors.Wrap(ErrNotFound, "subject not found")
	}
	return subject, nil
}

// CreateBookSubject inserts an independent subject and an optional existing-member association.
func (s *MemoryStore) CreateBookSubject(_ context.Context, subject BookSubject) (BookSubject, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.books[subject.BookID]; !ok {
		return BookSubject{}, errors.Wrap(ErrNotFound, "book not found")
	}
	if _, ok := s.subjects[subject.BookID][subject.ID]; ok {
		return BookSubject{}, errors.Wrap(ErrInvalidInput, "subject already exists")
	}
	if subject.LinkedMemberUserID != "" {
		if _, ok := s.members[subject.BookID][subject.LinkedMemberUserID]; !ok {
			return BookSubject{}, errors.Wrap(ErrInvalidInput, "subject member not found")
		}
	}
	s.putSubject(subject)
	return subject, nil
}

// UpdateBookSubject replaces the display identity and optional member association.
func (s *MemoryStore) UpdateBookSubject(_ context.Context, subject BookSubject) (BookSubject, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.subjects[subject.BookID][subject.ID]; !ok {
		return BookSubject{}, errors.Wrap(ErrNotFound, "subject not found")
	}
	if subject.LinkedMemberUserID != "" {
		if _, ok := s.members[subject.BookID][subject.LinkedMemberUserID]; !ok {
			return BookSubject{}, errors.Wrap(ErrInvalidInput, "subject member not found")
		}
	}
	s.putSubject(subject)
	return subject, nil
}

// ResolveImportSubject atomically records a stable source mapping or returns its existing subject.
func (s *MemoryStore) ResolveImportSubject(_ context.Context, source, sourceKey, subjectID string, candidate BookSubject) (BookSubject, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if _, ok := s.books[candidate.BookID]; !ok {
		return BookSubject{}, errors.Wrap(ErrNotFound, "book not found")
	}
	key := [2]string{source, sourceKey}
	if s.importSubjectMappings[candidate.BookID] == nil {
		s.importSubjectMappings[candidate.BookID] = map[[2]string]string{}
	}
	mappings := s.importSubjectMappings[candidate.BookID]
	if existing := mappings[key]; existing != "" {
		if subjectID != "" && subjectID != existing {
			return BookSubject{}, errors.Wrap(ErrInvalidInput, "source already mapped to a different subject")
		}
		return s.subjects[candidate.BookID][existing], nil
	}
	subject := candidate
	if subjectID != "" {
		var ok bool
		subject, ok = s.subjects[candidate.BookID][subjectID]
		if !ok {
			return BookSubject{}, errors.Wrap(ErrNotFound, "mapped subject not found")
		}
		if subject.Archived {
			return BookSubject{}, errors.Wrap(ErrInvalidInput, "mapped subject is archived")
		}
	} else if existing, ok := s.subjects[candidate.BookID][candidate.ID]; ok {
		subject = existing
	}
	s.putSubject(subject)
	mappings[key] = subject.ID
	return subject, nil
}
