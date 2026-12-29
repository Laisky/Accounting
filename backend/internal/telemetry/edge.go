package telemetry

import (
	"context"
	"errors"
	"math"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"time"

	"github.com/Laisky/Accounting/backend/internal/config"
	"go.opentelemetry.io/otel"
	"go.opentelemetry.io/otel/attribute"
	"go.opentelemetry.io/otel/codes"
	"go.opentelemetry.io/otel/exporters/otlp/otlplog/otlploghttp"
	"go.opentelemetry.io/otel/exporters/otlp/otlpmetric/otlpmetrichttp"
	"go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp"
	"go.opentelemetry.io/otel/log"
	"go.opentelemetry.io/otel/log/global"
	"go.opentelemetry.io/otel/propagation"
	sdklog "go.opentelemetry.io/otel/sdk/log"
	sdkmetric "go.opentelemetry.io/otel/sdk/metric"
	sdkresource "go.opentelemetry.io/otel/sdk/resource"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/trace"
)

const privateEdgeEndpoint = "http://observability-edge:4319"

// BoundedMethod maps hostile HTTP extension methods to one label.
func BoundedMethod(method string) string {
	switch method {
	case http.MethodGet, http.MethodHead, http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete, http.MethodOptions, http.MethodConnect, http.MethodTrace:
		return method
	default:
		return "OTHER"
	}
}

// ValidWebVital accepts only browser SDK metrics and ratings, not client-controlled labels.
func ValidWebVital(name, rating string, value float64) bool {
	switch name {
	case "CLS", "FCP", "INP", "LCP", "TTFB", "FID":
	default:
		return false
	}
	switch rating {
	case "good", "needs-improvement", "poor":
	default:
		return false
	}
	return value >= 0 && !math.IsNaN(value) && !math.IsInf(value, 0)
}

type edgeLookup func(context.Context, string, string) ([]netip.Addr, error)
type edgeDial func(context.Context, string, string) (net.Conn, error)

func privateHTTPClient() *http.Client {
	d := &net.Dialer{Timeout: 5 * time.Second, KeepAlive: 30 * time.Second}
	return newEdgeHTTPClient(net.DefaultResolver.LookupNetIP, d.DialContext)
}

// newEdgeHTTPClient follows the canonical same-host edge contract: resolve once,
// require exactly one RFC1918 IPv4 address and dial the validated literal only.
func newEdgeHTTPClient(lookup edgeLookup, dial edgeDial) *http.Client {
	transport := &http.Transport{Proxy: nil, ResponseHeaderTimeout: 5 * time.Second, MaxIdleConns: 2, MaxIdleConnsPerHost: 2, IdleConnTimeout: 30 * time.Second}
	transport.DialContext = func(ctx context.Context, network, address string) (net.Conn, error) {
		if address != "observability-edge:4319" {
			return nil, errors.New("unexpected private OTLP address")
		}
		ips, err := lookup(ctx, "ip", "observability-edge")
		if err != nil || len(ips) != 1 || !ips[0].Is4() || !ips[0].IsPrivate() {
			return nil, errors.New("private OTLP service must resolve to exactly one RFC1918 IPv4 address")
		}
		return dial(ctx, network, net.JoinHostPort(ips[0].String(), "4319"))
	}
	return &http.Client{Transport: transport, Timeout: 5 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return errors.New("OTLP redirects are disabled") }}
}

func validateEdge(cfg config.TelemetryConfig) error {
	if cfg.EdgeURL != privateEdgeEndpoint || !cfg.EdgeAllowHTTP || cfg.Enabled {
		return errors.New("private OTLP requires exact edge endpoint, explicit private HTTP opt-in and no legacy exporter")
	}
	if cfg.EdgeHost != "b1" || cfg.EdgeEnvironment != "production" {
		return errors.New("invalid private OTLP resource identity")
	}
	if len(cfg.EdgeToken) < 16 || len(cfg.EdgeToken) > 65536 || strings.IndexFunc(cfg.EdgeToken, func(r rune) bool { return r < 33 || r > 126 }) >= 0 {
		return errors.New("invalid private OTLP bearer")
	}
	return nil
}

func initPrivateEdge(ctx context.Context, cfg config.TelemetryConfig, client *http.Client) (*ProviderBundle, error) {
	if err := validateEdge(cfg); err != nil {
		return nil, err
	}
	resource := sdkresource.NewSchemaless(attribute.String("service.name", "accounting"), attribute.String("service.namespace", "laisky"), attribute.String("host.name", cfg.EdgeHost), attribute.String("deployment.environment.name", cfg.EdgeEnvironment))
	headers := map[string]string{"Authorization": "Bearer " + cfg.EdgeToken}
	logExporter, err := otlploghttp.New(ctx, otlploghttp.WithEndpointURL(cfg.EdgeURL), otlploghttp.WithURLPath("/v1/logs"), otlploghttp.WithHeaders(headers), otlploghttp.WithHTTPClient(client), otlploghttp.WithInsecure(), otlploghttp.WithTimeout(5*time.Second), otlploghttp.WithCompression(otlploghttp.GzipCompression))
	if err != nil {
		return nil, errors.New("create private log exporter")
	}
	lp := sdklog.NewLoggerProvider(sdklog.WithResource(resource), sdklog.WithProcessor(sdklog.NewBatchProcessor(logExporter, sdklog.WithMaxQueueSize(512), sdklog.WithExportMaxBatchSize(128), sdklog.WithExportInterval(time.Second), sdklog.WithExportTimeout(5*time.Second))))
	me, err := otlpmetrichttp.New(ctx, otlpmetrichttp.WithEndpointURL(cfg.EdgeURL), otlpmetrichttp.WithURLPath("/v1/metrics"), otlpmetrichttp.WithHeaders(headers), otlpmetrichttp.WithHTTPClient(client), otlpmetrichttp.WithInsecure(), otlpmetrichttp.WithTimeout(5*time.Second), otlpmetrichttp.WithCompression(otlpmetrichttp.GzipCompression))
	if err != nil {
		_ = lp.Shutdown(ctx)
		return nil, errors.New("create private metric exporter")
	}
	mp := sdkmetric.NewMeterProvider(sdkmetric.WithResource(resource), sdkmetric.WithReader(sdkmetric.NewPeriodicReader(me, sdkmetric.WithInterval(30*time.Second), sdkmetric.WithTimeout(5*time.Second))))
	bundle := &ProviderBundle{logProvider: lp, meterProvider: mp, edgeClient: client}
	if cfg.EdgeTrace {
		te, err := otlptracehttp.New(ctx, otlptracehttp.WithEndpointURL(cfg.EdgeURL), otlptracehttp.WithURLPath("/v1/traces"), otlptracehttp.WithHeaders(headers), otlptracehttp.WithHTTPClient(client), otlptracehttp.WithInsecure(), otlptracehttp.WithTimeout(5*time.Second), otlptracehttp.WithCompression(otlptracehttp.GzipCompression))
		if err != nil {
			_ = bundle.Shutdown(ctx)
			return nil, errors.New("create private trace exporter")
		}
		bundle.tracerProvider = sdktrace.NewTracerProvider(sdktrace.WithResource(resource), sdktrace.WithBatcher(te, sdktrace.WithMaxQueueSize(512), sdktrace.WithMaxExportBatchSize(128), sdktrace.WithBatchTimeout(time.Second), sdktrace.WithExportTimeout(5*time.Second)), sdktrace.WithSampler(sdktrace.ParentBased(sdktrace.AlwaysSample())))
		otel.SetTracerProvider(bundle.tracerProvider)
	}
	otel.SetTextMapPropagator(propagation.TraceContext{})
	otel.SetMeterProvider(mp)
	global.SetLoggerProvider(lp)
	return bundle, nil
}

// StartRequest uses only validated W3C context (no baggage or arbitrary request values).
// route is the authoritative Gin template or the static unmatched label.
func StartRequest(ctx context.Context, header http.Header, method, route string) (context.Context, trace.Span) {
	ctx = propagation.TraceContext{}.Extract(ctx, propagation.HeaderCarrier(http.Header{"Traceparent": header.Values("Traceparent")}))
	return otel.Tracer("accounting/http").Start(ctx, method+" "+route, trace.WithSpanKind(trace.SpanKindServer), trace.WithAttributes(attribute.String("http.request.method", method), attribute.String("http.route", route)))
}

// EndRequest records only server-defined fields; the span context supplies trace correlation.
func EndRequest(ctx context.Context, method, route string, status int, elapsed time.Duration, span trace.Span) {
	if span != nil {
		span.SetAttributes(attribute.Int("http.response.status_code", status))
		if status >= 500 {
			span.SetStatus(codes.Error, "HTTP server error")
		}
		defer span.End()
	}
	var record log.Record
	record.SetTimestamp(time.Now())
	record.SetBody(attribute.StringValue("HTTP request completed"))
	if status >= 500 {
		record.SetSeverity(log.SeverityError)
		record.SetSeverityText("ERROR")
	} else {
		record.SetSeverity(log.SeverityInfo)
		record.SetSeverityText("INFO")
	}
	record.AddAttributes(attribute.String("http.request.method", method), attribute.String("http.route", route), attribute.Int("http.response.status_code", status), attribute.Float64("duration_ms", float64(elapsed)/float64(time.Millisecond)))
	global.Logger("accounting/http").Emit(ctx, record)
}
