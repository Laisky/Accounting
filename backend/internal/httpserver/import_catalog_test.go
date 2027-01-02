package httpserver

import (
	"context"
	"testing"

	"github.com/Laisky/Accounting/backend/internal/ledger"
	"github.com/stretchr/testify/require"
)

// TestExpandedWacaiCatalogue verifies generic Wacai labels reuse the seeded IDs.
func TestExpandedWacaiCatalogue(t *testing.T) {
	svc := ledger.NewService()
	actor := ledger.Actor{UserID: "user-owner"}
	categories, err := listAllImportCategories(context.Background(), svc, actor, "book-household")
	require.NoError(t, err)
	for _, tc := range []struct {
		source, target string
		direction      ledger.CategoryDirection
	}{
		{"餐饮/饮料水果", "Food & Dining/Drinks & Fruit", ledger.CategoryDirectionExpense},
		{"居家/快递邮政", "Housing & Utilities/Postage & Delivery", ledger.CategoryDirectionExpense},
		{"购物/文具玩具", "Shopping/Stationery & Toys", ledger.CategoryDirectionExpense},
		{"医教/医疗药品", "Health/Pharmacy", ledger.CategoryDirectionExpense},
		{"医教/幼儿教育", "Work & Study/Early Childhood Education", ledger.CategoryDirectionExpense},
		{"生意/运营费", "Business Expenses/Operating Expenses", ledger.CategoryDirectionExpense},
		{"兼职外快", "Work Income/Freelance", ledger.CategoryDirectionIncome},
		{"Drinks & Fruit", "Food & Dining/Drinks & Fruit", ledger.CategoryDirectionExpense},
		{"Stationery & Toys", "Shopping/Stationery & Toys", ledger.CategoryDirectionExpense},
	} {
		t.Run(tc.source, func(t *testing.T) {
			path := wacaiCategoryPath(categories, tc.source, tc.direction)
			require.Equal(t, tc.target, path)
			require.NotEmpty(t, categoryIDByPathDirection(categories, path, tc.direction))
		})
	}
}
