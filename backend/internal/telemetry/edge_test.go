package telemetry

import (
	"compress/gzip"
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/Laisky/Accounting/backend/internal/config"
	"github.com/stretchr/testify/require"
	"go.opentelemetry.io/otel"
	collectorlogs "go.opentelemetry.io/proto/otlp/collector/logs/v1"
	collectormetrics "go.opentelemetry.io/proto/otlp/collector/metrics/v1"
	collectortraces "go.opentelemetry.io/proto/otlp/collector/trace/v1"
	"google.golang.org/protobuf/encoding/protojson"
	"google.golang.org/protobuf/proto"
)

func TestBoundedMethod(t *testing.T) {
	require.Equal(t, "GET", BoundedMethod("GET"))
	require.Equal(t, "OTHER", BoundedMethod("private-fixture-secret"))
	require.False(t, ValidWebVital("private-fixture-secret", "good", 1))
	require.False(t, ValidWebVital("LCP", "private-fixture-secret", 1))
	require.True(t, ValidWebVital("LCP", "good", 1))
}

func fixtureEdgeConfig() config.TelemetryConfig {
	return config.TelemetryConfig{PrivateEdge: true, EdgeTrace: true, EdgeAllowHTTP: true, EdgeHost: "b1", EdgeEnvironment: "production", EdgeURL: privateEdgeEndpoint, EdgeToken: "fixture-token-only-not-real"}
}

func TestEdgeRejectsNoncanonicalEndpointAndToken(t *testing.T) {
	for _, mutate := range []func(*config.TelemetryConfig){
		func(c *config.TelemetryConfig) { c.EdgeURL = "http://fixture.invalid:4319" },
		func(c *config.TelemetryConfig) { c.EdgeAllowHTTP = false },
		func(c *config.TelemetryConfig) { c.EdgeToken = "private-fixture-secret\n" },
		func(c *config.TelemetryConfig) { c.Enabled = true },
		func(c *config.TelemetryConfig) { c.EdgeEnvironment = "not-production" },
	} {
		c := fixtureEdgeConfig()
		mutate(&c)
		p, e := initPrivateEdge(context.Background(), c, privateHTTPClient())
		require.Nil(t, p)
		require.Error(t, e)
		require.NotContains(t, e.Error(), "private-fixture-secret")
	}
}

func TestEdgeTransportRejectsNonprivateAndMixedResults(t *testing.T) {
	for _, ips := range [][]netip.Addr{{netip.MustParseAddr("127.0.0.1")}, {netip.MustParseAddr("192.0.2.1")}, {netip.MustParseAddr("10.2.3.4"), netip.MustParseAddr("10.2.3.5")}, {netip.MustParseAddr("fd00::1")}} {
		client := newEdgeHTTPClient(func(context.Context, string, string) ([]netip.Addr, error) { return ips, nil }, func(context.Context, string, string) (net.Conn, error) {
			t.Fatal("unsafe lookup reached dial")
			return nil, errors.New("unexpected dial")
		})
		resp, err := client.Get(privateEdgeEndpoint + "/v1/logs")
		if resp != nil {
			require.NoError(t, resp.Body.Close())
		}
		require.Error(t, err)
	}
}

func TestPrivateEdgeNativeOTLPAndTraceContinuity(t *testing.T) {
	var mu sync.Mutex
	received := map[string]string{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer "+fixtureEdgeConfig().EdgeToken {
			w.WriteHeader(401)
			return
		}
		var msg proto.Message
		switch r.URL.Path {
		case "/v1/logs":
			msg = &collectorlogs.ExportLogsServiceRequest{}
		case "/v1/traces":
			msg = &collectortraces.ExportTraceServiceRequest{}
		case "/v1/metrics":
			msg = &collectormetrics.ExportMetricsServiceRequest{}
		default:
			w.WriteHeader(404)
			return
		}
		var reader io.Reader = r.Body
		if r.Header.Get("Content-Encoding") == "gzip" {
			gz, err := gzip.NewReader(r.Body)
			if err != nil {
				w.WriteHeader(400)
				return
			}
			defer func() {
				if err := gz.Close(); err != nil {
					t.Errorf("close gzip reader: %v", err)
				}
			}()
			reader = gz
		}
		body, err := io.ReadAll(reader)
		if err != nil {
			w.WriteHeader(400)
			return
		}
		if err = proto.Unmarshal(body, msg); err != nil {
			w.WriteHeader(400)
			return
		}
		encoded, err := protojson.Marshal(msg)
		if err != nil {
			w.WriteHeader(400)
			return
		}
		mu.Lock()
		received[r.URL.Path] += string(encoded)
		mu.Unlock()
		w.Header().Set("Content-Type", "application/x-protobuf")
		w.WriteHeader(200)
	}))
	defer srv.Close()
	oldTracer, oldMeter, oldLogs, oldPropagator := otel.GetTracerProvider(), otel.GetMeterProvider(), otel.GetLoggerProvider(), otel.GetTextMapPropagator()
	defer func() {
		otel.SetTracerProvider(oldTracer)
		otel.SetMeterProvider(oldMeter)
		otel.SetLoggerProvider(oldLogs)
		otel.SetTextMapPropagator(oldPropagator)
	}()
	// Only injected synthetic test dial differs from the validated transport; no
	// production DNS or service is accessed. Literal address check precedes dial.
	var dial net.Dialer
	client := newEdgeHTTPClient(func(context.Context, string, string) ([]netip.Addr, error) {
		return []netip.Addr{netip.MustParseAddr("10.23.4.5")}, nil
	}, func(ctx context.Context, network, address string) (net.Conn, error) {
		if address != "10.23.4.5:4319" {
			t.Errorf("unexpected validated literal %s", address)
		}
		return dial.DialContext(ctx, network, strings.TrimPrefix(srv.URL, "http://"))
	})
	p, err := initPrivateEdge(context.Background(), fixtureEdgeConfig(), client)
	require.NoError(t, err)
	headers := http.Header{}
	headers.Set("traceparent", "00-12345678901234567890123456789012-1234567890123456-01")
	headers.Set("baggage", "financial=private-fixture-secret")
	headers.Set("tracestate", "fixture=private-fixture-secret")
	headers.Set("Authorization", "private-fixture-secret")
	headers.Set("Cookie", "private-fixture-secret")
	ctx, span := StartRequest(context.Background(), headers, "GET", "/api/v1/books/:bookID")
	require.Equal(t, "12345678901234567890123456789012", span.SpanContext().TraceID().String())
	NewMetrics().RecordHTTP(ctx, "GET", "/api/v1/books/:bookID", 200, .01)
	EndRequest(ctx, "GET", "/api/v1/books/:bookID", 200, time.Millisecond, span)
	require.NoError(t, p.Shutdown(context.Background()))
	mu.Lock()
	defer mu.Unlock()
	for _, path := range []string{"/v1/logs", "/v1/traces", "/v1/metrics"} {
		require.Contains(t, received[path], "accounting", path)
		require.Contains(t, received[path], "/api/v1/books/:bookID", path)
		require.NotContains(t, received[path], "private-fixture-secret", path)
		require.NotContains(t, received[path], fixtureEdgeConfig().EdgeToken, path)
	}
	require.Contains(t, received["/v1/logs"], "traceId")
	require.Contains(t, received["/v1/traces"], "parentSpanId")
}
