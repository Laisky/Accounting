package ledger

import (
	"context"
	"slices"
	"sort"

	"github.com/Laisky/Accounting/backend/internal/storage"
	"github.com/Laisky/errors/v2"
)

const maxCategoryAccountUsage = 10

// AccountUsage counts actual non-informational entries using one visible source account.
type AccountUsage struct {
	AccountID string `json:"accountId"`
	Count     int    `json:"count"`
}

// CategoryAccountUsage returns a deterministic bounded count for an active category in a visible book.
func (s *Service) CategoryAccountUsage(ctx context.Context, actor Actor, bookID, categoryID string) ([]AccountUsage, error) {
	if _, _, err := s.authorizeBookMember(ctx, actor, bookID); err != nil {
		return nil, err
	}
	cat, err := s.categoryByID(ctx, bookID, categoryID)
	if err != nil {
		return nil, err
	}
	if cat.Archived {
		return nil, errors.Wrap(ErrInvalidInput, "category is archived")
	}
	return s.store.CategoryAccountUsage(ctx, actor.UserID, bookID, categoryID)
}

// CategoryAccountUsage uses a category-scoped index and a bounded result.
func (s *SQLRepository) CategoryAccountUsage(ctx context.Context, userID, bookID, categoryID string) ([]AccountUsage, error) {
	rows, err := s.db.SQLDB().QueryContext(ctx, storage.Rebind(s.dialect, `
 SELECT e.account_id,COUNT(*) AS usage_count FROM entries e JOIN accounts a ON a.id=e.account_id
 WHERE e.book_id=? AND e.category_id=? AND NOT e.informational AND (a.user_id=? OR EXISTS (
 SELECT 1 FROM account_shared_books sh WHERE sh.account_id=a.id AND sh.book_id=e.book_id))
 GROUP BY e.account_id ORDER BY usage_count DESC,e.account_id LIMIT ?`), bookID, categoryID, userID, maxCategoryAccountUsage)
	if err != nil {
		return nil, errors.Wrap(err, "read category account use")
	}
	defer func() { _ = rows.Close() }()
	result := []AccountUsage{}
	for rows.Next() {
		var item AccountUsage
		if err := rows.Scan(&item.AccountID, &item.Count); err != nil {
			return nil, errors.Wrap(err, "scan account use")
		}
		result = append(result, item)
	}
	if err := rows.Err(); err != nil {
		return nil, errors.Wrap(err, "iterate account use")
	}
	return result, nil
}

// CategoryAccountUsage returns the same deterministic bounded counts in-memory.
func (s *MemoryStore) CategoryAccountUsage(_ context.Context, userID, bookID, categoryID string) ([]AccountUsage, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	visible := map[string]bool{}
	for _, a := range s.accounts {
		visible[a.ID] = a.UserID == userID || slices.Contains(a.SharedBookIDs, bookID)
	}
	counts := map[string]int{}
	for _, e := range s.entries {
		if e.BookID == bookID && e.CategoryID == categoryID && !e.Informational && visible[e.AccountID] {
			counts[e.AccountID]++
		}
	}
	result := make([]AccountUsage, 0, len(counts))
	for id, count := range counts {
		result = append(result, AccountUsage{id, count})
	}
	sort.Slice(result, func(i, j int) bool {
		if result[i].Count != result[j].Count {
			return result[i].Count > result[j].Count
		}
		return result[i].AccountID < result[j].AccountID
	})
	return result[:min(len(result), maxCategoryAccountUsage)], nil
}
