package httpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	importsvc "github.com/Laisky/Accounting/backend/internal/imports"
	"github.com/Laisky/Accounting/backend/internal/ledger"
	"github.com/stretchr/testify/require"
)

func TestWacaiCategorySemanticResolution(t *testing.T) {
	categories := []ledger.Category{
		{ID: "food", Name: "Food & Dining", Direction: ledger.CategoryDirectionExpense},
		{ID: "breakfast", ParentID: "food", Name: "Breakfast", Direction: ledger.CategoryDirectionExpense},
		{ID: "custom-root", Name: "餐饮", Direction: ledger.CategoryDirectionExpense},
		{ID: "custom-leaf", ParentID: "custom-root", Name: "早餐", Direction: ledger.CategoryDirectionExpense},
		{ID: "income", Name: "Work Income", Direction: ledger.CategoryDirectionIncome},
		{ID: "salary", ParentID: "income", Name: "Salary", Direction: ledger.CategoryDirectionIncome},
	}
	require.Equal(t, "餐饮/早餐", wacaiCategoryPath(categories, "餐饮/早餐", ledger.CategoryDirectionExpense))
	categories[3].RawSourceName = "餐饮/早餐"
	require.Equal(t, "Food & Dining/Breakfast", wacaiCategoryPath(categories, "餐饮／早餐", ledger.CategoryDirectionExpense))
	categories[1].Archived = true
	require.Equal(t, "餐饮/早餐", wacaiCategoryPath(categories, "餐饮/早餐", ledger.CategoryDirectionExpense))
	require.Equal(t, "工资薪水", wacaiCategoryPath(categories, "工资薪水", ledger.CategoryDirectionExpense))
	require.Equal(t, "Work Income/Salary", wacaiCategoryPath(categories, "工资薪水", ledger.CategoryDirectionIncome))
	require.Equal(t, "餐饮/早餐代购", wacaiCategoryPath(categories, "餐饮/早餐代购", ledger.CategoryDirectionExpense))
	require.Equal(t, "Food & Dining/早餐代购", wacaiCategoryPath(categories[:2], "餐饮/早餐代购", ledger.CategoryDirectionExpense))
	require.Equal(t, "医教/医疗药品", wacaiCategoryPath(categories, "医教/医疗药品", ledger.CategoryDirectionExpense))
	categories[1].Archived = false
	require.Equal(t, "Food & Dining/Breakfast", wacaiCategoryPath(categories, "Breakfast", ledger.CategoryDirectionExpense))
	require.Equal(t, "Food & Dining/Breakfast", wacaiCategoryPath(categories, "breakfast", ledger.CategoryDirectionExpense))
	require.Equal(t, "Work Income/Salary", wacaiCategoryPath(categories, "Salary", ledger.CategoryDirectionIncome))
	require.Equal(t, "Salary", wacaiCategoryPath(categories, "Salary", ledger.CategoryDirectionExpense))
	require.Equal(t, "Insurance", wacaiCategoryPath(categories, "Insurance", ledger.CategoryDirectionExpense))
}

func TestWacaiSemanticCategoryImportPreservesSourceAndOverlaps(t *testing.T) {
	service := ledger.NewService()
	router, cfg := testEntryRouter(t, service, "user-owner")
	cookie := loginSeededUser(t, router, cfg, "user-owner")
	const header = "date,type,amount,currency,account,category,book,note\n"
	rows := []string{
		"2026-07-01,支出,12.30,人民币,Cash,餐饮/早餐,Household,synthetic breakfast",
		"2026-07-02,支出,3.00,US$,Cash,交通/公交,Household,synthetic transit",
		"2026-07-03,收入,12.00,加币,Cash,工资薪水,Household,synthetic salary",
		"2026-07-04,支出,2.00,人民币,Cash,餐饮/独立自定义,Household,synthetic custom",
		"2026-07-05,支出,-2.00,人民币,Cash,餐饮/早餐,Household,synthetic refund",
		"2026-07-06,expense,4.00,CNY,Cash,Breakfast,Household,synthetic English breakfast",
	}
	apply := func(input []string) importCommitResponse {
		t.Helper()
		body, contentType := multipartImportBody(t, "wacai.csv", header+strings.Join(input, "\n")+"\n")
		req := httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
		req.Header.Set("Content-Type", contentType)
		req.AddCookie(cookie)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		require.Equal(t, http.StatusCreated, rec.Code)
		var batch importsvc.Batch
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &batch))
		req = httptest.NewRequest(http.MethodPost, "/api/v1/books/book-household/imports/"+batch.ID+"/apply", bytes.NewBufferString("{\"sourceHash\":\""+batch.SourceHash+"\"}"))
		req.AddCookie(cookie)
		rec = httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		require.Equal(t, http.StatusCreated, rec.Code)
		var result importCommitResponse
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &result))
		return result
	}
	first := apply(rows[:4])
	require.Equal(t, 4, first.NewlyImportedCount)
	second := apply(rows[2:])
	require.Equal(t, 2, second.NewlyImportedCount)
	require.Equal(t, 2, second.SkippedCount)

	categories, err := service.ListCategories(context.Background(), ledger.ListCategoriesRequest{
		Actor: ledger.Actor{UserID: "user-owner"}, BookID: "book-household", Page: 1, PageSize: 100,
	})
	require.NoError(t, err)
	targets := []string{"Food & Dining/Breakfast", "Transportation/Public Transit", "Work Income/Salary", "Food & Dining/独立自定义"}
	currencies := []string{"CNY", "USD", "CAD", "CNY"}
	for i, entry := range first.Entries {
		require.Equal(t, categoryIDByPathDirection(categories.Items, targets[i], importCategoryDirection(entry.Type)), entry.CategoryID)
		require.NotEmpty(t, entry.CategoryID)
		require.Equal(t, currencies[i], entry.TransactionCurrency)
		var provenance wacaiEntrySourceMetadata
		require.NoError(t, json.Unmarshal([]byte(entry.RawSource), &provenance))
		require.Equal(t, strings.Split(rows[i], ",")[5], provenance.SourceCategory)
	}
	require.Empty(t, categoryIDByPathDirection(categories.Items, "餐饮", ledger.CategoryDirectionExpense))
	require.Empty(t, categoryIDByPathDirection(categories.Items, "交通", ledger.CategoryDirectionExpense))
	require.Len(t, second.Entries, 2)
	require.Equal(t, ledger.EntryTypeRefund, second.Entries[0].Type)
	require.Equal(t, first.Entries[0].CategoryID, second.Entries[0].CategoryID)
	require.Equal(t, first.Entries[0].CategoryID, second.Entries[1].CategoryID)
}
