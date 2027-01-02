package httpserver

import (
	"testing"

	importsvc "github.com/Laisky/Accounting/backend/internal/imports"
	"github.com/stretchr/testify/require"
)

func TestAccountReviewPageIsBoundedAndGroupScoped(t *testing.T) {
	rows := make([]importsvc.PreviewRow, 25)
	req := &wacaiAccountRequirement{Key: "group", RowNumbers: []int{}}
	for i := range rows {
		rows[i] = importsvc.PreviewRow{RowNumber: i + 2, OccurredAt: "2026-07-01", Amount: "12.34", Currency: "USD", Note: "synthetic", Raw: map[string]string{"privateRaw": "not returned"}}
		req.RowNumbers = append(req.RowNumbers, i+2)
	}
	plan := wacaiAccountPlan{Requirements: []*wacaiAccountRequirement{req}}
	first, err := accountReviewPage(plan, rows, "group", 1)
	require.NoError(t, err)
	require.Len(t, first.Rows, 20)
	require.Equal(t, 25, first.Total)
	second, err := accountReviewPage(plan, rows, "group", 2)
	require.NoError(t, err)
	require.Len(t, second.Rows, 5)
	require.Equal(t, 22, second.Rows[0].RowNumber)
	require.Equal(t, "12.34", second.Rows[0].Amount)
	_, err = accountReviewPage(plan, rows, "foreign", 1)
	require.Error(t, err)
	_, err = accountReviewPage(plan, rows, "group", 0)
	require.Error(t, err)
}
