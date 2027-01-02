package telemetry

import (
	"context"
	"net/http"
	"regexp"
	"runtime/debug"
	"strconv"
	"sync/atomic"
	"time"

	"github.com/Laisky/errors/v2"
	"github.com/getsentry/sentry-go"
	"go.opentelemetry.io/otel/trace"

	"github.com/Laisky/Accounting/backend/internal/config"
)

const (
	sentryServerError  = "Accounting HTTP server error"
	sentryBrowserError = "Accounting browser error"
	sentryMinInterval  = 10 * time.Second
)

var revisionPattern = regexp.MustCompile(`^[a-f0-9]{40}$`)

// SentryRelay is an optional errors-only adapter. No SDK integrations, user scope,
// request capture, exception/stack, session, tracing or default PII are installed.
type SentryRelay struct {
	client      *sentry.Client
	nextAllowed atomic.Int64
	httpClient  *http.Client
}

// NewSentryRelay returns nil when disabled, without initializing the SDK or opening a connection.
func NewSentryRelay(dsn string) (*SentryRelay, error) {
	if dsn == "" {
		return nil, nil //nolint:nilnil // Disabled relay intentionally has no client and no error.
	}
	transport := http.DefaultTransport.(*http.Transport).Clone()
	transport.Proxy = nil
	httpClient := &http.Client{
		Transport:     transport,
		Timeout:       5 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
	return newSentryRelay(dsn, httpClient)
}

func newSentryRelay(dsn string, httpClient *http.Client) (*SentryRelay, error) {
	if dsn == "" {
		return nil, nil //nolint:nilnil // Disabled relay intentionally has no client and no error.
	}
	if err := config.ValidateSentryDSN(dsn); err != nil {
		return nil, err
	}
	transport := sentry.NewHTTPTransport()
	transport.Timeout = 5 * time.Second
	transport.BufferSize = 16
	client, err := sentry.NewClient(sentry.ClientOptions{
		Dsn:                  dsn,
		Environment:          "production",
		ServerName:           "accounting",
		Release:              "accounting", // prevent automatic Git/environment release discovery
		Transport:            transport,
		HTTPClient:           httpClient,
		DisableClientReports: true,
		MaxBreadcrumbs:       -1,
		Integrations:         func([]sentry.Integration) []sentry.Integration { return nil },
		BeforeSend:           sentryAllowlist,
	})
	if err != nil {
		return nil, errors.New("initialize Accounting Sentry relay")
	}
	return &SentryRelay{client: client, httpClient: httpClient}, nil
}

// sentryAllowlist reconstructs the event from fixed schemas rather than removing
// a list of sensitive fields. No automatic scope/context from the SDK survives.
func sentryAllowlist(event *sentry.Event, _ *sentry.EventHint) *sentry.Event {
	if event.Message != sentryServerError && event.Message != sentryBrowserError {
		return nil
	}
	clean := &sentry.Event{
		EventID: event.EventID, Timestamp: event.Timestamp, Message: event.Message,
		Level: sentry.LevelError, Platform: "go", ServerName: "accounting", Environment: "production",
		Fingerprint: []string{event.Message}, Tags: map[string]string{},
	}
	if event.Message == sentryServerError {
		// Route deliberately omitted: event only records bounded classification.
		clean.Tags["http_method"] = BoundedMethod(event.Tags["http_method"])
		status, err := strconv.Atoi(event.Tags["http_status"])
		if err == nil && status >= 500 && status <= 599 {
			clean.Tags["http_status"] = strconv.Itoa(status)
		}
	} else {
		clean.Tags["origin"] = "browser"
	}
	if info, ok := debug.ReadBuildInfo(); ok {
		for _, setting := range info.Settings {
			if setting.Key == "vcs.revision" && revisionPattern.MatchString(setting.Value) {
				clean.Release = "accounting@" + setting.Value
			}
		}
	}
	// Trace identifiers are protocol identifiers, not account/transaction IDs.
	if traceID, err := trace.TraceIDFromHex(event.Tags["trace_id"]); err == nil && traceID.IsValid() {
		clean.Tags["trace_id"] = traceID.String()
	}
	return clean
}

func (r *SentryRelay) report(ctx context.Context, message string, tags map[string]string) {
	if r == nil {
		return
	}
	now := time.Now().UnixNano()
	prev := r.nextAllowed.Load()
	if now < prev || !r.nextAllowed.CompareAndSwap(prev, now+int64(sentryMinInterval)) {
		return
	}
	if span := trace.SpanContextFromContext(ctx); span.IsValid() {
		tags["trace_id"] = span.TraceID().String()
	}
	r.client.CaptureEvent(&sentry.Event{Message: message, Tags: tags}, nil, nil)
}

// ServerError records only a completed HTTP 5xx classification.
func (r *SentryRelay) ServerError(ctx context.Context, method string, status int) {
	if status >= 500 && status <= 599 {
		r.report(ctx, sentryServerError, map[string]string{"http_method": BoundedMethod(method), "http_status": strconv.Itoa(status)})
	}
}

// BrowserError accepts no browser-provided fields, even if they match the API schema.
func (r *SentryRelay) BrowserError(ctx context.Context) {
	r.report(ctx, sentryBrowserError, map[string]string{})
}

// Shutdown flushes buffered events within caller's bounded shutdown deadline.
func (r *SentryRelay) Shutdown(ctx context.Context) bool {
	if r == nil {
		return true
	}
	ok := r.client.FlushWithContext(ctx)
	r.client.Close()
	r.httpClient.CloseIdleConnections()
	return ok
}
