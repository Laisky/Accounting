package ledger

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"time"

	"github.com/Laisky/errors/v2"
)

// EntryFeedPosition is the strict exclusive boundary of a newest-first feed page.
type EntryFeedPosition struct {
	BookID     string    `json:"book"`
	OccurredAt time.Time `json:"at"`
	ID         string    `json:"id"`
}

// EntryFeed is a bounded newest-first list and an optional continuation.
type EntryFeed struct {
	Entries    []Entry `json:"entries"`
	NextCursor string  `json:"nextCursor,omitempty"`
}

// ListEntryFeed authorizes membership before reading a bounded index-backed page.
func (s *Service) ListEntryFeed(ctx context.Context, actor Actor, bookID, cursor string, pageSize int) (EntryFeed, error) {
	if actor.UserID == "" || bookID == "" || pageSize < 1 || pageSize > maxEntryPageSize {
		return EntryFeed{}, errors.Wrap(ErrInvalidInput, "invalid entry feed request")
	}
	if _, err := s.store.Member(ctx, bookID, actor.UserID); err != nil {
		return EntryFeed{}, errors.Wrap(ErrAccessDenied, "authorize entry feed")
	}
	var before *EntryFeedPosition
	if cursor != "" {
		if len(cursor) > 2048 {
			return EntryFeed{}, errors.Wrap(ErrInvalidInput, "invalid entry cursor")
		}
		data, err := base64.RawURLEncoding.DecodeString(cursor)
		if err != nil {
			return EntryFeed{}, errors.Wrap(ErrInvalidInput, "invalid entry cursor")
		}
		var position EntryFeedPosition
		if err = json.Unmarshal(data, &position); err != nil || position.BookID != bookID || position.OccurredAt.IsZero() || position.ID == "" || len(position.ID) > 256 {
			return EntryFeed{}, errors.Wrap(ErrInvalidInput, "invalid entry cursor")
		}
		before = &position
	}
	entries, err := s.store.EntriesBefore(ctx, bookID, before, pageSize+1)
	if err != nil {
		return EntryFeed{}, errors.Wrap(err, "load entry feed")
	}
	result := EntryFeed{Entries: entries}
	if len(entries) > pageSize {
		result.Entries = entries[:pageSize]
		last := result.Entries[len(result.Entries)-1]
		encoded, err := json.Marshal(EntryFeedPosition{BookID: bookID, OccurredAt: last.OccurredAt, ID: last.ID})
		if err != nil {
			return EntryFeed{}, errors.Wrap(err, "encode entry cursor")
		}
		result.NextCursor = base64.RawURLEncoding.EncodeToString(encoded)
	}
	return result, nil
}
