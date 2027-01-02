package telemetry

import (
	"bytes"
	"compress/gzip"
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/getsentry/sentry-go"
	"github.com/stretchr/testify/require"
	"go.opentelemetry.io/otel/trace"
)

type sentryFixtureTransport struct {
	requests chan *http.Request
	payloads chan string
}

func (s sentryFixtureTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	var reader io.Reader = req.Body
	if req.Header.Get("Content-Encoding") == "gzip" {
		r, err := gzip.NewReader(reader)
		if err != nil {
			return nil, err
		}
		defer func() {
			if err := r.Close(); err != nil {
				panic(err)
			}
		}()
		reader = r
	}
	payload, err := io.ReadAll(reader)
	if err != nil {
		return nil, err
	}
	s.requests <- req.Clone(context.Background())
	s.payloads <- string(payload)
	return &http.Response{StatusCode: 200, Header: make(http.Header), Body: io.NopCloser(bytes.NewBufferString("{}")), Request: req}, nil
}

func TestSentryRelayNativeEnvelopePrivacyAndBound(t *testing.T) {
	disabled, err := NewSentryRelay("")
	require.NoError(t, err)
	require.Nil(t, disabled)
	disabled.ServerError(t.Context(), "GET", 500)
	disabled.BrowserError(t.Context())
	require.True(t, disabled.Shutdown(t.Context()))

	transport := sentryFixtureTransport{make(chan *http.Request, 8), make(chan string, 8)}
	httpClient := &http.Client{Transport: transport, Timeout: time.Second}
	relay, err := newSentryRelay("https://00000000000000000000000000000000@o123.ingest.us.sentry.io/456", httpClient)
	require.NoError(t, err)
	ctx, cancel := context.WithTimeout(t.Context(), 3*time.Second)
	defer cancel()
	traceID, err := trace.TraceIDFromHex("12345678901234567890123456789012")
	require.NoError(t, err)
	spanID, err := trace.SpanIDFromHex("1234567890123456")
	require.NoError(t, err)
	ctx = trace.ContextWithSpanContext(ctx, trace.NewSpanContext(trace.SpanContextConfig{TraceID: traceID, SpanID: spanID}))
	relay.ServerError(ctx, "private-fixture-secret", 400) // no event
	relay.ServerError(ctx, "private-fixture-secret", 500)
	relay.BrowserError(ctx) // global budget prevents second event in interval
	require.True(t, relay.client.FlushWithContext(ctx))
	require.Len(t, transport.requests, 1)
	req := <-transport.requests
	require.Equal(t, "o123.ingest.us.sentry.io", req.URL.Host)
	require.Equal(t, "/api/456/envelope/", req.URL.Path)
	payload := <-transport.payloads
	require.Contains(t, payload, sentryServerError)
	require.Contains(t, payload, `"http_method":"OTHER"`)
	require.Contains(t, payload, `"http_status":"500"`)
	require.Contains(t, payload, traceID.String())
	require.NotContains(t, payload, "private-fixture-secret")
	relay.nextAllowed.Store(0)
	relay.BrowserError(ctx)
	require.True(t, relay.Shutdown(ctx))
	require.Len(t, transport.payloads, 1)
	payload = <-transport.payloads
	require.Contains(t, payload, sentryBrowserError)
	require.NotContains(t, payload, "private-fixture-secret")
	require.NotContains(t, payload, "http_status")
}

func TestSentryFinalAllowlistDoesNotForwardSDKOrScopeData(t *testing.T) {
	raw := &sentry.Event{Message: sentryServerError, Tags: map[string]string{"http_method": "GET", "http_status": "503", "custom": "private-fixture-secret"}, Request: &sentry.Request{URL: "https://private-fixture-secret.invalid/", Cookies: "private-fixture-secret", Data: "private-fixture-secret"}, User: sentry.User{Email: "private-fixture-secret"}, Breadcrumbs: []*sentry.Breadcrumb{{Message: "private-fixture-secret"}}, Exception: []sentry.Exception{{Value: "private-fixture-secret"}}, Contexts: map[string]sentry.Context{"custom": {"key": "private-fixture-secret"}}}
	clean := sentryAllowlist(raw, nil)
	require.Equal(t, map[string]string{"http_method": "GET", "http_status": "503"}, clean.Tags)
	require.Nil(t, clean.Request)
	require.Empty(t, clean.User)
	require.Empty(t, clean.Breadcrumbs)
	require.Empty(t, clean.Exception)
	require.Empty(t, clean.Contexts)
	require.False(t, strings.Contains(clean.Message, "private-fixture-secret"))
	require.Nil(t, sentryAllowlist(&sentry.Event{Message: "private-fixture-secret"}, nil))
}
