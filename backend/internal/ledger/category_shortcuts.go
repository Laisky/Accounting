package ledger

import (
	"cmp"
	"context"
	"slices"

	"github.com/Laisky/Accounting/backend/internal/storage"
	"github.com/Laisky/errors/v2"
)

const categoryShortcutLimit = 30

// CategoryShortcut reports the actual number of book entries referencing an active leaf category.
type CategoryShortcut struct {
	CategoryID string `json:"categoryId"`
	Count      int64  `json:"count"`
}

// ListCategoryShortcuts ranks active leaf categories by all-time book-scoped use.
func (s *Service) ListCategoryShortcuts(ctx context.Context, actor Actor, bookID string, direction CategoryDirection) ([]CategoryShortcut, error) {
	if actor.UserID == "" || bookID == "" || (direction != CategoryDirectionIncome && direction != CategoryDirectionExpense && direction != "all") {
		return nil, errors.Wrap(ErrInvalidInput, "invalid category shortcut scope")
	}
	if _, err := s.store.Member(ctx, bookID, actor.UserID); err != nil {
		return nil, errors.Wrap(ErrAccessDenied, "authorize category shortcuts")
	}
	shortcuts, err := s.store.CategoryShortcuts(ctx, bookID, direction)
	if err != nil {
		return nil, errors.Wrap(err, "rank categories")
	}
	return shortcuts, nil
}

// CategoryShortcuts computes the bounded ranking without copying transaction history.
func (s *MemoryStore) CategoryShortcuts(_ context.Context, bookID string, direction CategoryDirection) ([]CategoryShortcut, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	counts := map[string]int64{}
	parents := map[string]bool{}
	for _, e := range s.entries {
		if e.BookID == bookID && e.CategoryID != "" {
			counts[e.CategoryID]++
		}
	}
	for _, c := range s.categories {
		if c.BookID == bookID && !c.Archived && c.ParentID != "" {
			parents[c.ParentID] = true
		}
	}
	candidates := make([]Category, 0)
	for _, c := range s.categories {
		if c.BookID == bookID && !c.Archived && !parents[c.ID] && (direction == "all" || direction == c.Direction) {
			candidates = append(candidates, c)
		}
	}
	slices.SortFunc(candidates, func(a, b Category) int {
		if order := cmp.Compare(counts[b.ID], counts[a.ID]); order != 0 {
			return order
		}
		if order := cmp.Compare(a.SortOrder, b.SortOrder); order != 0 {
			return order
		}
		return cmp.Compare(a.ID, b.ID)
	})
	result := make([]CategoryShortcut, 0, min(categoryShortcutLimit, len(candidates)))
	for _, c := range candidates[:min(categoryShortcutLimit, len(candidates))] {
		result = append(result, CategoryShortcut{CategoryID: c.ID, Count: counts[c.ID]})
	}
	return result, nil
}

// CategoryShortcuts uses one scoped SQL aggregate and returns no transaction payloads.
// Seeded zero-use leaves remain available and ties use the same sort order and ID as memory.
func (s *SQLRepository) CategoryShortcuts(ctx context.Context, bookID string, direction CategoryDirection) ([]CategoryShortcut, error) {
	rows, err := s.db.SQLDB().QueryContext(ctx, storage.Rebind(s.dialect, `
 SELECT c.id, COALESCE(u.use_count,0)
 FROM categories c
 LEFT JOIN (
   SELECT category_id, COUNT(*) AS use_count FROM entries
   WHERE book_id = ? AND category_id IS NOT NULL GROUP BY category_id
 ) u ON u.category_id = c.id
 WHERE c.book_id = ? AND NOT c.archived AND (? = 'all' OR c.direction = ?)
   AND NOT EXISTS (SELECT 1 FROM categories child WHERE child.book_id = c.book_id AND child.parent_id = c.id AND NOT child.archived)
 ORDER BY COALESCE(u.use_count,0) DESC, c.sort_order ASC, c.id ASC
 LIMIT 30`), bookID, bookID, direction, direction)
	if err != nil {
		return nil, errors.Wrap(err, "query category shortcuts")
	}
	defer func() { _ = rows.Close() }()
	result := make([]CategoryShortcut, 0, categoryShortcutLimit)
	for rows.Next() {
		var item CategoryShortcut
		if err := rows.Scan(&item.CategoryID, &item.Count); err != nil {
			return nil, errors.Wrap(err, "scan category shortcut")
		}
		result = append(result, item)
	}
	if err := rows.Err(); err != nil {
		return nil, errors.Wrap(err, "iterate category shortcuts")
	}
	return result, nil
}
