package imports

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestWacaiRowIdentitiesStableAcrossReorderingAndFormatting(t *testing.T) {
	a := PreviewRow{RowNumber: 2, Type: "expense", OccurredAt: "2026-07-01", Amount: "12.30", Currency: "CNY", Book: "Household",
		Account: "Cash", Category: "Food", Note: "same row", Tags: []string{"food", "work"}}
	b := a
	b.RowNumber = 3
	b.Note = "different"
	first := WacaiRowIdentities([]PreviewRow{a, b})
	a.RowNumber = 15
	a.Amount = "12.300"
	a.OccurredAt = "2026/07/01"
	a.Tags = []string{"work", "food"}
	b.RowNumber = 14
	second := WacaiRowIdentities([]PreviewRow{b, a})
	require.Equal(t, first[2], second[15])
	require.Equal(t, first[3], second[14])
	same := a
	same.RowNumber = 16
	repeated := WacaiRowIdentities([]PreviewRow{a, same})
	require.Equal(t, second[15], repeated[15])
	require.NotEqual(t, repeated[15], repeated[16])
	a.Raw = map[string]string{"transaction_id": "fixture-0001"}
	a.RowNumber = 20
	same = a
	same.Note = "source change"
	same.RowNumber = 21
	byID := WacaiRowIdentities([]PreviewRow{a, same})
	require.Equal(t, byID[20], byID[21])
	same.Book = "Different source book"
	require.NotEqual(t, byID[20], WacaiRowIdentities([]PreviewRow{same})[21])
	nilTags := PreviewRow{RowNumber: 1}
	emptyTags := PreviewRow{RowNumber: 3, Tags: []string{}, Participants: []string{}}
	require.Equal(t, WacaiRowIdentities([]PreviewRow{nilTags})[1], WacaiRowIdentities([]PreviewRow{emptyTags})[3])
}
