package ledger

import (
	"context"
	"encoding/json"
	"io"
	"math/big"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/Laisky/errors/v2"
)

const hourlyRateURL = "https://api.exchangerate.fun/latest?base=USD"
const hourlyRateSource = "exchangerate.fun"
const maxRateResponse = 256 << 10
const maxRateAge = 2 * time.Hour

var decimalRate = regexp.MustCompile(`^[0-9]{1,12}(\.[0-9]{1,18})?$`)

// HourlyExchangeRateFetcher reads a complete latest USD-relative snapshot. The
// source timestamp, rather than the retrieval time, is persisted for honest age.
type HourlyExchangeRateFetcher struct {
	client   *http.Client
	endpoint string
	now      func() time.Time
}

func NewHourlyExchangeRateFetcher() HourlyExchangeRateFetcher {
	return HourlyExchangeRateFetcher{
		client:   &http.Client{Timeout: 10 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }},
		endpoint: hourlyRateURL,
		now:      time.Now,
	}
}

func (f HourlyExchangeRateFetcher) FetchExchangeRates(ctx context.Context) ([]ExchangeRate, error) {
	endpoint, err := url.Parse(f.endpoint)
	if err != nil || endpoint.Scheme != "https" || endpoint.Host == "" || endpoint.User != nil {
		return nil, errors.Wrap(ErrInvalidInput, "rate endpoint must be HTTPS without credentials")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint.String(), nil)
	if err != nil {
		return nil, errors.Wrap(err, "create hourly exchange rate request")
	}
	req.Header.Set("Accept", "application/json")
	resp, err := f.client.Do(req)
	if err != nil {
		return nil, errors.Wrap(err, "fetch hourly exchange rates")
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return nil, errors.Wrapf(ErrInvalidInput, "hourly exchange rate status %d", resp.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(resp.Body, maxRateResponse+1))
	if err != nil {
		return nil, errors.Wrap(err, "read hourly exchange rates")
	}
	if len(body) > maxRateResponse {
		return nil, errors.Wrap(ErrInvalidInput, "hourly exchange rate response too large")
	}
	var snapshot struct {
		Timestamp int64                      `json:"timestamp"`
		Base      string                     `json:"base"`
		Rates     map[string]json.RawMessage `json:"rates"`
	}
	if err := json.Unmarshal(body, &snapshot); err != nil {
		return nil, errors.Wrap(err, "parse hourly exchange rates")
	}
	observed := time.Unix(snapshot.Timestamp, 0).UTC()
	now := f.now().UTC()
	if snapshot.Base != "USD" || snapshot.Timestamp <= 0 || observed.After(now) || now.Sub(observed) > maxRateAge {
		return nil, errors.Wrap(ErrInvalidInput, "hourly exchange rate base or observation time invalid")
	}
	rates := make([]ExchangeRate, 0, len(supportedCurrencies))
	for currency := range supportedCurrencies {
		raw := strings.TrimSpace(string(snapshot.Rates[currency]))
		if !decimalRate.MatchString(raw) {
			return nil, errors.Wrapf(ErrInvalidInput, "missing or invalid decimal rate for %s", currency)
		}
		value, ok := new(big.Rat).SetString(raw)
		if !ok || value.Sign() <= 0 || (currency == "USD" && value.Cmp(big.NewRat(1, 1)) != 0) {
			return nil, errors.Wrapf(ErrInvalidInput, "invalid positive USD-relative rate for %s", currency)
		}
		rates = append(rates, ExchangeRate{Currency: currency, UnitsPerUSD: raw, Source: hourlyRateSource, UpdatedAt: observed})
	}
	return normalizeExchangeRates(rates), nil
}
