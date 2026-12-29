package httpserver

import (
	"strings"

	importsvc "github.com/Laisky/Accounting/backend/internal/imports"
)

// wacaiAccountCurrencySuffix recognizes only a complete trailing, balanced
// parenthetical currency label. The source account name is otherwise opaque:
// substring matches, bare dollar/yuan symbols and unrelated qualifiers never
// authorize merging accounts.
func wacaiAccountCurrencySuffix(label string) (base, currency string) {
	label = strings.TrimSpace(label)
	var open string
	switch {
	case strings.HasSuffix(label, ")"):
		open = "("
	case strings.HasSuffix(label, "）"):
		open = "（"
	default:
		return label, ""
	}
	index := strings.LastIndex(label, open)
	if index <= 0 {
		return label, ""
	}
	closing := ")"
	if open == "（" {
		closing = "）"
	}
	value := strings.TrimSpace(strings.TrimSuffix(label[index+len(open):], closing))
	if strings.ContainsAny(value, "()（）") {
		return label, ""
	}
	base = strings.TrimSpace(label[:index])
	if base == "" {
		return label, ""
	}
	currency = importsvc.WacaiKnownCurrency(value)
	if currency == "" {
		return label, ""
	}
	return base, currency
}

// canonicalWacaiAccountName preserves the exact identity text unless a
// qualified suffix agrees with the immutable native posting currency.
func canonicalWacaiAccountName(label, nativeCurrency string) string {
	base, marker := wacaiAccountCurrencySuffix(label)
	if marker != "" && marker == nativeCurrency {
		if _, conflict := wacaiCurrencyMarker(label); conflict {
			return strings.TrimSpace(label)
		}
		return base
	}
	return strings.TrimSpace(label)
}
