package auth

import (
	"slices"
	"strings"

	"github.com/Laisky/errors/v2"
)

// DefaultBaseCurrency is the user preference used when older records have no saved currency.
const DefaultBaseCurrency = "USD"

var supportedBaseCurrencies = map[string]struct{}{
	"CAD": {},
	"CNY": {},
	"HKD": {},
	"JPY": {},
	"USD": {},
}

// NormalizeBaseCurrency receives a currency code and returns a supported uppercase profile currency.
func NormalizeBaseCurrency(value string) (string, error) {
	currency := strings.ToUpper(strings.TrimSpace(value))
	if _, ok := supportedBaseCurrencies[currency]; !ok {
		return "", errors.WithStack(errors.New("base currency is not supported"))
	}

	return currency, nil
}

// DefaultPreferredDisplayCurrencies returns an independent ordered preference list.
func DefaultPreferredDisplayCurrencies() []string {
	return []string{"CNY", "USD", "CAD"}
}

// NormalizePreferredDisplayCurrencies validates a nonempty list without changing its order.
func NormalizePreferredDisplayCurrencies(values []string) ([]string, error) {
	if len(values) < 1 || len(values) > len(supportedBaseCurrencies) {
		return nil, errors.WithStack(errors.New("preferred display currencies must contain one to five currencies"))
	}
	result := make([]string, 0, len(values))
	for _, value := range values {
		code, err := NormalizeBaseCurrency(value)
		if err != nil {
			return nil, err
		}
		if slices.Contains(result, code) {
			return nil, errors.WithStack(errors.New("duplicate preferred display currency"))
		}
		result = append(result, code)
	}
	return result, nil
}
