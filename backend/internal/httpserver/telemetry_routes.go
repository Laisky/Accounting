package httpserver

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	gmw "github.com/Laisky/gin-middlewares/v7"
	"github.com/Laisky/zap"
	"github.com/gin-gonic/gin"

	"github.com/Laisky/Accounting/backend/internal/config"
	"github.com/Laisky/Accounting/backend/internal/telemetry"
)

// metricsMiddleware records HTTP RED metrics for every API request plus derived domain
// counters (entry writes, import preview/apply, login outcomes) from the matched route.
func metricsMiddleware(metrics *telemetry.Metrics) gin.HandlerFunc {
	return func(c *gin.Context) {
		start := time.Now()
		// c.FullPath() is the matched route template and is already populated before the
		// handler chain runs, so the active-requests gauge is labelled low-cardinality.
		route := c.FullPath()
		if route == "" {
			route = "unmatched"
		}
		method := telemetry.BoundedMethod(c.Request.Method)
		ctx := c.Request.Context()
		metrics.IncActiveRequests(ctx, method, route)
		defer metrics.DecActiveRequests(ctx, method, route)
		c.Next()
		status := c.Writer.Status()
		metrics.RecordHTTP(ctx, method, route, status, time.Since(start).Seconds())
		recordDomainMetric(metrics, ctx, method, route, status)
	}
}

// recordDomainMetric maps a matched route+method+status to a domain metric.
func recordDomainMetric(metrics *telemetry.Metrics, ctx context.Context, method, route string, status int) {
	ok := status < http.StatusBadRequest
	switch {
	case method == http.MethodPost && route == "/api/v1/auth/login":
		if status == http.StatusUnauthorized {
			metrics.RecordLoginOutcome(ctx, "failure")
		} else if ok {
			metrics.RecordLoginOutcome(ctx, "success")
		} else {
			metrics.RecordLoginOutcome(ctx, "rejected")
		}
	case ok && method == http.MethodPost && strings.HasSuffix(route, "/entries"):
		metrics.RecordEntryWrite(ctx, "create")
	case ok && method == http.MethodPatch && strings.HasSuffix(route, "/entries/:entryID"):
		metrics.RecordEntryWrite(ctx, "update")
	case ok && method == http.MethodDelete && strings.HasSuffix(route, "/entries/:entryID"):
		metrics.RecordEntryWrite(ctx, "delete")
	case ok && method == http.MethodPost && strings.HasSuffix(route, "/preview"):
		metrics.RecordImportPreview(ctx)
	case ok && method == http.MethodPost && strings.HasSuffix(route, "/apply"):
		metrics.RecordImportApply(ctx)
	}
}

// clientTelemetryPayload is the STRICT allowlist for POST /api/v1/telemetry/client. Decoding
// rejects unknown fields, so no amount, note, account name, email, token, OTP/TOTP secret,
// WebAuthn material, or SSO token can ever be accepted. See handbook Phase 6 allowlist.
type clientTelemetryPayload struct {
	Kind               string  `json:"kind"`
	EventID            string  `json:"eventId"`
	RequestID          string  `json:"requestId"`
	RoutePattern       string  `json:"routePattern"`
	ComponentStackHash string  `json:"componentStackHash"`
	ErrorName          string  `json:"errorName"`
	ErrorMessageHash   string  `json:"errorMessageHash"`
	MetricName         string  `json:"metricName"`
	MetricValue        float64 `json:"metricValue"`
	Rating             string  `json:"rating"`
	NavigationType     string  `json:"navigationType"`
	UserAgentFamily    string  `json:"userAgentFamily"`
	Timestamp          int64   `json:"timestamp"`
}

const clientTelemetryFieldMax = 200

// registerTelemetryRoutes binds the sanitized client telemetry ingestion endpoint.
func registerTelemetryRoutes(api *gin.RouterGroup, metrics *telemetry.Metrics) {
	limiter := newAuthRateLimiter(config.AuthRateLimitConfig{Enabled: true, Limit: 120, Window: time.Minute})

	api.POST("/telemetry/client", func(c *gin.Context) {
		if !requireAuthRateLimit(c, limiter, "telemetry", "") {
			return
		}

		log := gmw.GetLogger(c)
		dec := json.NewDecoder(http.MaxBytesReader(c.Writer, c.Request.Body, 4096))
		dec.DisallowUnknownFields()
		var payload clientTelemetryPayload
		if err := dec.Decode(&payload); err != nil {
			respondAPIMessage(c, http.StatusBadRequest, "invalid telemetry payload")
			return
		}
		if err := dec.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
			respondAPIMessage(c, http.StatusBadRequest, "invalid telemetry payload")
			return
		}
		if payload.Kind != "error" && payload.Kind != "vitals" {
			respondAPIMessage(c, http.StatusBadRequest, "invalid telemetry kind")
			return
		}

		sanitize(&payload)
		if payload.Kind == "vitals" && !telemetry.ValidWebVital(payload.MetricName, payload.Rating, payload.MetricValue) {
			respondAPIMessage(c, http.StatusBadRequest, "invalid telemetry vital")
			return
		}
		fields := []zap.Field{zap.String("kind", payload.Kind)}
		if payload.Kind == "vitals" {
			fields = append(fields, zap.String("metric", payload.MetricName), zap.String("rating", payload.Rating), zap.Float64("value", payload.MetricValue))
		}

		if payload.Kind == "error" {
			// Error-level logs feed the existing alertpusher, so a synthetic frontend error
			// reaches operators without any sensitive field (Phase 6 alert drill).
			log.Error("client telemetry error", fields...)
			c.Set(browserErrorMarker, true)
			metrics.RecordClientError(c.Request.Context())
		} else {
			log.Info("client telemetry vitals", fields...)
			metrics.RecordWebVital(c.Request.Context(), payload.MetricName, payload.MetricValue, payload.Rating)
		}

		c.Status(http.StatusNoContent)
	})
}

// sanitize bounds every string field so a hostile client cannot flood logs, and drops any
// stray characters beyond the documented shapes are irrelevant because unknown JSON fields
// were already rejected during decode.
func sanitize(payload *clientTelemetryPayload) {
	payload.Kind = clamp(payload.Kind)
	payload.EventID = clamp(payload.EventID)
	payload.RequestID = clamp(payload.RequestID)
	payload.RoutePattern = clamp(payload.RoutePattern)
	payload.ComponentStackHash = clamp(payload.ComponentStackHash)
	payload.ErrorName = clamp(payload.ErrorName)
	payload.ErrorMessageHash = clamp(payload.ErrorMessageHash)
	payload.MetricName = clamp(payload.MetricName)
	payload.Rating = clamp(payload.Rating)
	payload.NavigationType = clamp(payload.NavigationType)
	payload.UserAgentFamily = clamp(payload.UserAgentFamily)
}

// clamp truncates a field to the maximum accepted length.
func clamp(value string) string {
	if len(value) <= clientTelemetryFieldMax {
		return value
	}
	return value[:clientTelemetryFieldMax]
}
