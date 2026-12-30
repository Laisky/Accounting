package ledger

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestCategoryCatalogProjection(t *testing.T) {
	categories := DemoSeedData().Categories
	categories = append(categories,
		Category{ID: "legacy", ParentID: "cat-expense-food", Direction: CategoryDirectionExpense, Name: "饮料水果", RawSourceName: "餐饮／饮料水果"},
		Category{ID: "legacy-renamed", ParentID: "cat-expense-food", Direction: CategoryDirectionExpense, Name: "Personal label", RawSourceName: "餐饮/饮料水果"},
		Category{ID: "custom", Direction: CategoryDirectionExpense, Name: "饮料水果"},
		Category{ID: "unknown", Direction: CategoryDirectionIncome, Name: "自定义项目", RawSourceName: "自定义项目"},
	)
	annotateCategoryCatalogKeys(categories)
	byID := map[string]Category{}
	for _, c := range categories {
		byID[c.ID] = c
	}
	require.Equal(t, "expense-food-drinks-fruit", byID["cat-expense-food-drinks-fruit"].CatalogKey)
	require.Equal(t, "expense-food-drinks-fruit", byID["legacy"].CatalogKey)
	require.Equal(t, "饮料水果", byID["legacy"].Name)
	require.Empty(t, byID["legacy-renamed"].CatalogKey)
	require.Empty(t, byID["custom"].CatalogKey)
	require.Empty(t, byID["unknown"].CatalogKey)
}

func TestCatalogAliasesResolveToSeededPaths(t *testing.T) {
	categories := DemoSeedData().Categories
	annotateCategoryCatalogKeys(categories)
	keys := map[string]bool{}
	for _, c := range categories {
		require.NotEmpty(t, c.CatalogKey)
		keys[c.CatalogKey] = true
	}
	require.Len(t, keys, len(defaultCategorySpecs))
	byKey := map[string]string{}
	paths := map[CategoryDirection]map[string]bool{CategoryDirectionExpense: {}, CategoryDirectionIncome: {}}
	for _, spec := range defaultCategorySpecs {
		path := spec.name
		if spec.parentKey != "" {
			path = byKey[spec.parentKey] + "/" + path
		}
		byKey[spec.key] = path
		paths[spec.direction][path] = true
	}
	for src, target := range wacaiExpenseCategoryAliases {
		require.True(t, paths[CategoryDirectionExpense][target], src)
	}
	for src, target := range wacaiIncomeCategoryAliases {
		require.True(t, paths[CategoryDirectionIncome][target], src)
	}
}
