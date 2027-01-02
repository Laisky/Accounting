package ledger

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

func TestHourlyProviderValidatesCompleteFreshSnapshotAndPreservesLastKnownGood(t *testing.T) {
	observed := time.Date(2027, 1, 1, 4, 0, 13, 0, time.UTC)
	now := observed.Add(20 * time.Minute)
	valid := fmt.Sprintf(`{"timestamp":%d,"base":"USD","rates":{"USD":1,"CNY":6.6667,"CAD":1.444997,"EUR":0.856123,"HKD":7.778234,"JPY":155.345678}}`, observed.Unix())
	body := valid
	status := http.StatusOK
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		require.Equal(t, http.MethodGet, r.Method)
		require.Empty(t, r.Header.Get("Authorization"))
		w.WriteHeader(status)
		_, _ = w.Write([]byte(body))
	}))
	defer server.Close()
	client := server.Client()
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	f := HourlyExchangeRateFetcher{client: client, endpoint: server.URL, now: func() time.Time { return now }}
	service := NewServiceWithStore(NewMemoryStore(SeedData{}))
	require.NoError(t, service.RefreshExchangeRates(t.Context(), f))
	first, err := service.ExchangeRates(t.Context())
	require.NoError(t, err)
	require.Len(t, first, 6)
	for _, r := range first {
		require.Equal(t, observed, r.UpdatedAt)
		require.Equal(t, hourlyRateSource, r.Source)
	}
	revision := service.reportRevision.Load()
	require.NoError(t, service.RefreshExchangeRates(t.Context(), f))
	require.Equal(t, revision, service.reportRevision.Load())
	for _, invalid := range []string{
		strings.Replace(valid, `"CNY":6.6667,`, "", 1),
		strings.Replace(valid, `"CAD":1.444997`, `"CAD":0`, 1),
		strings.Replace(valid, `"USD":1`, `"USD":2`, 1),
		strings.Replace(valid, `"base":"USD"`, `"base":"CAD"`, 1),
		strings.Replace(valid, fmt.Sprint(observed.Unix()), fmt.Sprint(now.Add(time.Second).Unix()), 1),
		strings.Replace(valid, fmt.Sprint(observed.Unix()), fmt.Sprint(now.Add(-3*time.Hour).Unix()), 1),
		strings.Repeat(" ", maxRateResponse+1),
		"not JSON",
	} {
		body = invalid
		require.Error(t, service.RefreshExchangeRates(t.Context(), f))
		last, err := service.ExchangeRates(t.Context())
		require.NoError(t, err)
		require.Equal(t, first, last)
		require.Equal(t, revision, service.reportRevision.Load())
	}
	status = http.StatusTemporaryRedirect
	body = valid
	require.Error(t, service.RefreshExchangeRates(t.Context(), f))
	status = http.StatusOK
	body = strings.Replace(valid, fmt.Sprint(observed.Unix()), fmt.Sprint(observed.Add(-time.Minute).Unix()), 1)
	require.Error(t, service.RefreshExchangeRates(t.Context(), f))
	require.Equal(t, revision, service.reportRevision.Load())
}

func TestHourlyProviderContextCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	f := NewHourlyExchangeRateFetcher()
	_, err := f.FetchExchangeRates(ctx)
	require.Error(t, err)
}
