package httpserver

import (
	"net/http"
	"time"

	gmw "github.com/Laisky/gin-middlewares/v7"
	glog "github.com/Laisky/go-utils/v6/log"
	"github.com/Laisky/zap"
	"github.com/gin-gonic/gin"
	"go.opentelemetry.io/otel/trace"

	"github.com/Laisky/Accounting/backend/internal/telemetry"
)

// privateRequestTelemetry avoids raw URL, request metadata and client IDs in
// OTLP. Gin's matched route is registered by the application and cannot contain
// actual path parameters; unknown routes receive a static label.
func privateRequestTelemetry(logger glog.Logger, traceEnabled bool) gin.HandlerFunc {
	return func(c *gin.Context) {
		start := time.Now()
		route := c.FullPath()
		if route == "" {
			route = "unmatched"
		}
		method := telemetry.BoundedMethod(c.Request.Method)
		ctx := c.Request.Context()
		var span trace.Span
		if traceEnabled {
			ctx, span = telemetry.StartRequest(ctx, c.Request.Header, method, route)
		}
		ctxLogger := logger.Named("gin").With(zap.String("http.route", route), zap.String("http.method", method))
		if sc := trace.SpanContextFromContext(ctx); sc.IsValid() {
			ctxLogger = ctxLogger.With(zap.String("trace_id", sc.TraceID().String()), zap.String("span_id", sc.SpanID().String()))
		}
		c.Request = c.Request.WithContext(ctx)
		c.Request = c.Request.WithContext(gmw.SetLogger(c, ctxLogger))
		defer func() {
			if recover() != nil {
				c.AbortWithStatus(http.StatusInternalServerError)
			}
			telemetry.EndRequest(ctx, method, route, c.Writer.Status(), time.Since(start), span)
		}()
		c.Next()
	}
}
