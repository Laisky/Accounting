package httpserver

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"strings"

	"github.com/Laisky/errors/v2"

	importsvc "github.com/Laisky/Accounting/backend/internal/imports"
	"github.com/Laisky/Accounting/backend/internal/ledger"
)

// wacaiSubjectSourceKey hashes the exact trimmed source-book/name pair. Distinct
// case, punctuation, source books, and a literal "Unspecified" versus no label
// are preserved. The source key never contains a raw personal source label.
func wacaiSubjectSourceKey(row importsvc.PreviewRow) string {
	identity := [2]string{strings.TrimSpace(row.Book), strings.TrimSpace(importsvc.WacaiSubjectLabel(row))}
	encoded, _ := json.Marshal(identity) // A fixed string array cannot fail to encode.
	return fmt.Sprintf("v1:%x", sha256.Sum256(encoded))
}

// normalizeWacaiSubjectMappings permits explicitly selecting a book subject for
// a source name, not a registered user. Labels are exact after whitespace trim;
// ambiguous duplicate spellings in request keys are rejected rather than guessed.
func normalizeWacaiSubjectMappings(mappings map[string]string) (map[string]string, error) {
	normalized := make(map[string]string, len(mappings))
	for sourceName, subjectID := range mappings {
		sourceName = strings.TrimSpace(sourceName)
		subjectID = strings.TrimSpace(subjectID)
		if subjectID == "" {
			return nil, errors.Wrap(ledger.ErrInvalidInput, "subject mapping requires a subject id")
		}
		if previous, ok := normalized[sourceName]; ok && previous != subjectID {
			return nil, errors.Wrap(ledger.ErrInvalidInput, "conflicting subject mappings")
		}
		normalized[sourceName] = subjectID
	}
	return normalized, nil
}

// resolveWacaiSubjectMappings resolves distinct primary source labels, creating
// unlinked subjects for unmapped labels. A single participant is source attribution
// only if no explicit member column exists; other participants and payees remain
// informational. No source label becomes a user, subject link, or permission.
// A blank primary label has its own deterministic identity and display label.
func resolveWacaiSubjectMappings(ctx context.Context, ledgerService *ledger.Service, actor ledger.Actor, bookID string, rows []importsvc.PreviewRow, mappings map[string]string) (map[int]string, error) {
	normalized, err := normalizeWacaiSubjectMappings(mappings)
	if err != nil {
		return nil, err
	}
	resolved := make(map[string]string)
	subjects := make(map[int]string, len(rows))
	for _, row := range rows {
		if len(row.Errors) > 0 {
			continue
		}
		label := strings.TrimSpace(importsvc.WacaiSubjectLabel(row))
		sourceKey := wacaiSubjectSourceKey(row)
		subjectID, ok := resolved[sourceKey]
		if !ok {
			name := label
			if name == "" {
				name = "Unspecified"
			}
			subject, err := ledgerService.ResolveImportSubject(ctx, ledger.ResolveImportSubjectRequest{
				Actor: actor, BookID: bookID, Source: "wacai", SourceKey: sourceKey,
				Name: name, SubjectID: normalized[label],
			})
			if err != nil {
				return nil, errors.Wrap(err, "resolve source subject")
			}
			subjectID = subject.ID
			resolved[sourceKey] = subjectID
		}
		subjects[row.RowNumber] = subjectID
	}
	return subjects, nil
}
