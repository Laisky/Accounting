package ledger

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"maps"
	"slices"
	"strings"

	"github.com/Laisky/Accounting/backend/internal/storage"
	"github.com/Laisky/errors/v2"
)

// ImportAccountMappings returns reusable approved source-account choices for an authorized import writer.
func (s *Service) ImportAccountMappings(ctx context.Context, actor Actor, bookID string) (map[string]string, error) {
	member, err := s.store.Member(ctx, bookID, actor.UserID)
	if err != nil || member.Role == RoleViewer {
		return nil, errors.Wrap(ErrAccessDenied, "authorize import account mappings")
	}
	stored, err := s.store.ImportAccountMappings(ctx, bookID)
	if err != nil {
		return nil, err
	}
	accounts, err := s.store.Accounts(ctx)
	if err != nil {
		return nil, err
	}
	owned := map[string]bool{}
	for _, account := range accounts {
		if account.UserID == actor.UserID {
			owned[account.ID] = true
		}
	}
	out := map[string]string{}
	prefix := importAccountOwnerPrefix(actor.UserID)
	for key, id := range stored {
		if strings.HasPrefix(key, "account:") && owned[id] {
			out[key] = id
		}
	}
	for key, id := range stored {
		if raw, ok := strings.CutPrefix(key, prefix); ok && owned[id] {
			out[raw] = id
		}
	}
	return out, nil
}

// SaveImportAccountMappings stores explicit source-group decisions, never raw rows or guessed defaults.
func (s *Service) SaveImportAccountMappings(ctx context.Context, actor Actor, bookID string, mappings map[string]string) error {
	member, err := s.store.Member(ctx, bookID, actor.UserID)
	if err != nil || member.Role == RoleViewer {
		return errors.Wrap(ErrAccessDenied, "authorize import account mapping save")
	}
	accounts, err := s.store.Accounts(ctx)
	if err != nil {
		return errors.Wrap(err, "load import mapping accounts")
	}
	for key, id := range mappings {
		raw, ok := strings.CutPrefix(key, "account:")
		if !ok || len(raw) != 64 {
			return errors.Wrap(ErrInvalidInput, "invalid import account mapping key")
		}
		if _, err := hex.DecodeString(raw); err != nil {
			return errors.Wrap(ErrInvalidInput, "invalid import account mapping key")
		}
		_, err := visibleAccountFromList(accounts, actor, id)
		if err != nil {
			return err
		}
	}
	scoped := make(map[string]string, len(mappings))
	prefix := importAccountOwnerPrefix(actor.UserID)
	for key, id := range mappings {
		scoped[prefix+key] = id
	}
	return s.store.SaveImportAccountMappings(ctx, bookID, scoped)
}

func importAccountOwnerPrefix(userID string) string {
	sum := sha256.Sum256([]byte(userID))
	return "owner:" + hex.EncodeToString(sum[:]) + ":"
}

func (s *MemoryStore) ImportAccountMappings(_ context.Context, bookID string) (map[string]string, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return maps.Clone(s.importAccountMappings[bookID]), nil
}

func (s *MemoryStore) SaveImportAccountMappings(_ context.Context, bookID string, mappings map[string]string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.importAccountMappings[bookID] == nil {
		s.importAccountMappings[bookID] = map[string]string{}
	}
	maps.Copy(s.importAccountMappings[bookID], mappings)
	return nil
}

func (s *SQLRepository) ImportAccountMappings(ctx context.Context, bookID string) (map[string]string, error) {
	rows, err := s.db.SQLDB().QueryContext(ctx, storage.Rebind(s.dialect, "SELECT source_key,account_id FROM import_account_mappings WHERE book_id=?"), bookID)
	if err != nil {
		return nil, errors.Wrap(err, "load import account mappings")
	}
	defer func() { _ = rows.Close() }()
	out := map[string]string{}
	for rows.Next() {
		var key, id string
		if err := rows.Scan(&key, &id); err != nil {
			return nil, errors.Wrap(err, "scan import account mapping")
		}
		out[key] = id
	}
	return out, errors.WithStack(rows.Err())
}

func (s *SQLRepository) SaveImportAccountMappings(ctx context.Context, bookID string, mappings map[string]string) error {
	if len(mappings) == 0 {
		return nil
	}
	return s.db.WithTx(ctx, func(tx storage.DBTX) error {
		// Stable key order avoids lock inversion if two instances update overlapping choices.
		keys := slices.Sorted(maps.Keys(mappings))
		for _, key := range keys {
			if _, err := tx.ExecContext(ctx, storage.Rebind(s.dialect, "INSERT INTO import_account_mappings(book_id,source_key,account_id) VALUES(?,?,?) ON CONFLICT(book_id,source_key) DO UPDATE SET account_id=excluded.account_id"), bookID, key, mappings[key]); err != nil {
				return errors.Wrap(err, "save import account mapping")
			}
		}
		return nil
	})
}

// ExistingImportIdentityPrefixes checks legacy occurrence families before a
// new distinct-native identity is accepted, even when only a higher occurrence
// has been claimed. Prefixes are immutable, internally derived hash families.
func (s *Service) ExistingImportIdentityPrefixes(ctx context.Context, actor Actor, bookID string, prefixes []string) (map[string]bool, error) {
	member, err := s.store.Member(ctx, bookID, actor.UserID)
	if err != nil || member.Role == RoleViewer {
		return nil, errors.Wrap(ErrAccessDenied, "authorize legacy import identity prefixes")
	}
	for _, prefix := range prefixes {
		raw, ok := strings.CutPrefix(prefix, "wacai:v1:row:")
		if !ok || len(raw) != 64 {
			return nil, errors.Wrap(ErrInvalidInput, "invalid legacy identity prefix")
		}
		if _, err := hex.DecodeString(raw); err != nil {
			return nil, errors.Wrap(ErrInvalidInput, "invalid legacy identity prefix")
		}
	}
	return s.store.ExistingImportIdentityPrefixes(ctx, bookID, prefixes)
}

func (s *MemoryStore) ExistingImportIdentityPrefixes(_ context.Context, bookID string, prefixes []string) (map[string]bool, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	wanted := map[string]bool{}
	for _, prefix := range prefixes {
		wanted[prefix] = true
	}
	result := map[string]bool{}
	for key := range s.importKeys[bookID] {
		last := strings.LastIndex(key, ":")
		prefix := ""
		ok := last >= 0
		if ok {
			prefix = key[:last]
		}
		if ok && wanted[prefix] {
			result[prefix] = true
		}
	}
	return result, nil
}

func (s *SQLRepository) ExistingImportIdentityPrefixes(ctx context.Context, bookID string, prefixes []string) (map[string]bool, error) {
	out := map[string]bool{}
	// A bounded, parameterized OR query can check all relevant families without
	// hydrating the book's full transaction history. ASCII prefixes contain no wildcards.
	const chunk = 128
	for start := 0; start < len(prefixes); start += chunk {
		end := min(start+chunk, len(prefixes))
		args := make([]any, 0, 1+end-start)
		args = append(args, bookID)
		predicates := make([]string, 0, end-start)
		for _, prefix := range prefixes[start:end] {
			predicates = append(predicates, "source_identity LIKE ?")
			args = append(args, prefix+":%")
		}
		q := storage.Rebind(s.dialect, "SELECT source_identity FROM import_entry_keys WHERE book_id=? AND ("+strings.Join(predicates, " OR ")+")")
		if err := func() error {
			rows, err := s.db.SQLDB().QueryContext(ctx, q, args...) //nolint:gosec // fixed predicate and bound hash prefix values
			if err != nil {
				return errors.Wrap(err, "load legacy import identity families")
			}
			defer func() { _ = rows.Close() }()
			for rows.Next() {
				var key string
				if err := rows.Scan(&key); err != nil {
					return errors.Wrap(err, "scan legacy import identity")
				}
				last := strings.LastIndex(key, ":")
				prefix := ""
				ok := last >= 0
				if ok {
					prefix = key[:last]
				}
				if ok {
					out[prefix] = true
				}
			}
			return errors.WithStack(rows.Err())
		}(); err != nil {
			return nil, err
		}
	}
	return out, nil
}
