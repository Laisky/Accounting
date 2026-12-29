package httpserver

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/Laisky/Accounting/backend/internal/logger"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
	"go.opentelemetry.io/otel"
	sdktrace "go.opentelemetry.io/otel/sdk/trace"
	"go.opentelemetry.io/otel/sdk/trace/tracetest"
)

// This exercises the actual Gin route integration, not just exporter encoding.
func TestPrivateRequestTelemetryRouteAndPanic(t *testing.T) {
	recorder := tracetest.NewSpanRecorder()
	provider := sdktrace.NewTracerProvider(sdktrace.WithSpanProcessor(recorder))
	previous := otel.GetTracerProvider()
	otel.SetTracerProvider(provider)
	defer otel.SetTracerProvider(previous)
	router := gin.New()
	router.Use(privateRequestTelemetry(logger.Setup(false), true))
	router.GET("/book/:id", func(c *gin.Context) { c.Status(http.StatusOK) })
	router.GET("/fixture-panic", func(c *gin.Context) { panic("private-fixture-secret") })
	req := httptest.NewRequest(http.MethodGet, "/book/private-fixture-secret?note=private-fixture-secret", nil)
	req.Header.Set("traceparent", "00-12345678901234567890123456789012-1234567890123456-01")
	req.Header.Set("baggage", "private=private-fixture-secret")
	req.Header.Set("Cookie", "private-fixture-secret")
	recorderHTTP := httptest.NewRecorder()
	router.ServeHTTP(recorderHTTP, req)
	require.Equal(t, 200, recorderHTTP.Code)
	require.Len(t, recorder.Ended(), 1)
	span := recorder.Ended()[0]
	require.Equal(t, "GET /book/:id", span.Name())
	require.Equal(t, "12345678901234567890123456789012", span.SpanContext().TraceID().String())
	require.NotContains(t, span.Attributes(), "private-fixture-secret")
	require.NotContains(t, span.Name(), "private-fixture-secret")
	for _, a := range span.Attributes() {
		require.NotContains(t, a.Value.String(), "private-fixture-secret")
	}
	recorderHTTP = httptest.NewRecorder()
	router.ServeHTTP(recorderHTTP, httptest.NewRequest(http.MethodGet, "/fixture-panic", nil))
	require.Equal(t, http.StatusInternalServerError, recorderHTTP.Code)
	require.Len(t, recorder.Ended(), 2)
	require.NotContains(t, recorder.Ended()[1].Status().Description, "private-fixture-secret")
}
