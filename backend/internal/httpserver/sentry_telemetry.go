package httpserver

import (
	"context"
	"net/http"

	"github.com/gin-gonic/gin"
)

const browserErrorMarker = "accountingAcceptedBrowserError"

// sentryRequestTelemetry runs outside recovery so panics and completed 5xx
// responses are classified without capturing values or request details.
type sentryErrorReporter interface {
	ServerError(context.Context, string, int)
	BrowserError(context.Context)
}

func sentryRequestTelemetry(relay sentryErrorReporter) gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Next()
		status := c.Writer.Status()
		if status >= http.StatusInternalServerError {
			relay.ServerError(c.Request.Context(), c.Request.Method, status)
		} else if status == http.StatusNoContent && c.GetBool(browserErrorMarker) {
			relay.BrowserError(c.Request.Context())
		}
	}
}
