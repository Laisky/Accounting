package ledger

import "strings"

// annotateCategoryCatalogKeys derives stable localization identities without
// changing stored category names or IDs. Match the complete, direction-scoped
// canonical path, not the leaf text; renamed and custom paths stay literal.
func annotateCategoryCatalogKeys(categories []Category) {
	type catalogPath struct {
		direction CategoryDirection
		path      string
	}
	pathsByKey := make(map[string]string, len(defaultCategorySpecs))
	keysByPath := make(map[catalogPath]string, len(defaultCategorySpecs))
	for _, spec := range defaultCategorySpecs {
		path := spec.name
		if spec.parentKey != "" {
			path = pathsByKey[spec.parentKey] + "/" + path
		}
		pathsByKey[spec.key] = path
		keysByPath[catalogPath{spec.direction, path}] = spec.key
	}
	byID := make(map[string]Category, len(categories))
	for _, category := range categories {
		byID[category.ID] = category
	}
	for i := range categories {
		category := &categories[i]
		if category.RawSourceName != "" {
			// Import provenance stores the complete original source path on
			// leaves. Only project an explicitly recognized, unrenamed alias.
			parts := strings.FieldsFunc(category.RawSourceName, func(r rune) bool { return r == '/' || r == '\\' || r == '／' })
			for i := range parts {
				parts[i] = strings.TrimSpace(parts[i])
			}
			source := strings.Join(parts, "/")
			target := WacaiCanonicalCategoryPath(source, category.Direction)
			leaf := source[strings.LastIndex(source, "/")+1:]
			if target != "" && category.Name == leaf {
				category.CatalogKey = keysByPath[catalogPath{category.Direction, target}]
			}
			continue
		}
		parts := []string{category.Name}
		parentID := category.ParentID
		for parentID != "" && len(parts) <= len(categories) {
			parent, ok := byID[parentID]
			if !ok || parent.Direction != category.Direction || parent.RawSourceName != "" {
				break
			}
			parts = append(parts, parent.Name)
			parentID = parent.ParentID
		}
		if parentID != "" {
			continue
		}
		for left, right := 0, len(parts)-1; left < right; left, right = left+1, right-1 {
			parts[left], parts[right] = parts[right], parts[left]
		}
		category.CatalogKey = keysByPath[catalogPath{category.Direction, strings.Join(parts, "/")}]
	}
}
