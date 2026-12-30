package httpserver

import (
	"strings"

	"github.com/Laisky/Accounting/backend/internal/ledger"
)

// wacaiCategoryPath chooses a destination only if the canonical active path
// already exists. An explicit source-path category created by a ledger user
// always takes precedence, even if its name resembles a known Wacai label.
// Previously imported source aliases may converge for future records, but no
// existing entries or categories are rewritten.
//
// If only a known top-level parent is equivalent, keep the unmapped source
// child separate beneath that parent. A missing or archived canonical target
// never causes a replacement "canonical" category to be silently recreated.
func wacaiCategoryPath(categories []ledger.Category, sourcePath string, direction ledger.CategoryDirection) string {
	parts := splitWacaiCategoryPath(sourcePath)
	source := strings.Join(parts, "/")
	if len(parts) == 0 {
		return source
	}
	exact := categoryIDByPathDirection(categories, source, direction)
	if exact != "" {
		for _, category := range categories {
			if category.ID == exact && category.RawSourceName == "" {
				return source
			}
		}
	}
	target := ledger.WacaiCanonicalCategoryPath(source, direction)
	if target != "" &&
		categoryIDByPathDirection(categories, target, direction) != "" {
		return target
	}
	if exact != "" {
		return source
	}
	// Keep distinct custom children; do not infer a leaf from wording alone.
	// A user-created source root is also authoritative and must remain intact.
	if len(parts) > 1 && categoryIDByPathDirection(categories, parts[0], direction) == "" {
		if target := ledger.WacaiCanonicalCategoryPath(parts[0], direction); target != "" && !strings.Contains(target, "/") &&
			categoryIDByPathDirection(categories, target, direction) != "" {
			return target + "/" + strings.Join(parts[1:], "/")
		}
	}
	return source
}
