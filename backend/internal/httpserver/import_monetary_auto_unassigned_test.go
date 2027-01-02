package httpserver

import (
	"testing"

	imports "github.com/Laisky/Accounting/backend/internal/imports"
	"github.com/Laisky/Accounting/backend/internal/ledger"
	"github.com/stretchr/testify/require"
)

func TestWacaiExactSingleSidedTransferEligibility(t *testing.T) {
	schema := imports.DetectedSchema{Columns: map[string]string{"account": "账户", "currency": "币种"}}
	for _, v := range []struct {
		name, raw, amount, currency string
		want                        bool
	}{
		{"signed source", "Cash:-10", "10", "USD", true},
		{"signed destination", "Cash:+10", "10", "USD", true},
		{"thousands", "Cash:-1,000.50", "1000.50", "USD", true},
		{"blank", "", "10", "USD", false},
		{"malformed", "Cash", "10", "USD", false},
		{"mismatch", "Cash:-20", "10", "USD", false},
		{"explicit both", "Cash:-10,Card:+10", "10", "USD", false},
		{"currency absent", "Cash:+10", "10", "", false},
		{"duplicate", "Cash:-10,Card:-10", "10", "USD", false},
	} {
		t.Run(v.name, func(t *testing.T) {
			row := imports.PreviewRow{Type: "transfer", Amount: v.amount, Currency: "USD", Raw: map[string]string{"账户": v.raw, "币种": v.currency}}
			src, dst := wacaiAccountSides(row, schema, ledger.EntryTypeTransfer)
			require.Equal(t, v.want, wacaiSingleSidedTransfer(row, schema, src, dst))
		})
	}
}
