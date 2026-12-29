package httpserver

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestCanonicalWacaiAccountNameQualifiedCurrencyOnly(t *testing.T) {
	for _, tc := range []struct{ label, currency, want string }{
		{"现金", "CNY", "现金"},
		{"现金(加拿大元)", "CAD", "现金"},
		{"现金（CAD）", "CAD", "现金"},
		{"Cash (US$)", "USD", "Cash"},
		{"Cash (CAD)", "CNY", "Cash (CAD)"},
		{"Cash (travel)", "CAD", "Cash (travel)"},
		{"Cash ($)", "CAD", "Cash ($)"},
		{"Cash (CADENCE)", "CAD", "Cash (CADENCE)"},
		{"Cash (CAD) Savings", "CAD", "Cash (CAD) Savings"},
		{"Cash (CAD）", "CAD", "Cash (CAD）"},
		{"Cash (Savings) (CAD)", "CAD", "Cash (Savings)"},
		{"Cash 2 (CAD)", "CAD", "Cash 2"},
		{"现金（港币）", "CNY", "现金（港币）"},
	} {
		t.Run(tc.label+"/"+tc.currency, func(t *testing.T) {
			require.Equal(t, tc.want, canonicalWacaiAccountName(tc.label, tc.currency))
		})
	}
}
