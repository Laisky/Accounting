package imports

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestWacaiKnownCurrencyQualifiedAliases(t *testing.T) {
	for input, want := range map[string]string{
		"人民币": "CNY", "人民币元": "CNY", " CN¥ ": "CNY", "rmb": "CNY", "CNY": "CNY",
		"加拿大元": "CAD", "加元": "CAD", "加币": "CAD", "CA$": "CAD", "cad": "CAD",
		"美元": "USD", "美金": "USD", "US$": "USD", "USD": "USD",
		"欧元": "EUR", "€": "EUR", "EUR": "EUR",
		"港币": "HKD", "HKD": "HKD", "日元": "JPY", "JPY": "JPY",
	} {
		require.Equal(t, want, WacaiKnownCurrency(input), input)
		require.Equal(t, want, normalizeWacaiCurrency(input), input)
	}
	for _, input := range []string{"", "$", "¥", "￥", "CADENCE", "USD/CAD"} {
		require.Empty(t, WacaiKnownCurrency(input), input)
	}
	require.Equal(t, "HKD", normalizeWacaiCurrency("hkd"))
}
