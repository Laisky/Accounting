package httpserver

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

type fixtureSentryReporter struct {
	server, browser int
	method          string
	status          int
}

func (r *fixtureSentryReporter) ServerError(_ context.Context, method string, status int) {
	r.server++
	r.method = method
	r.status = status
}
func (r *fixtureSentryReporter) BrowserError(context.Context) { r.browser++ }

func TestSentryClassifiesOnlyAcceptedBrowserErrorsAndHTTP5xx(t *testing.T) {
	reporter := &fixtureSentryReporter{}
	router := newTelemetryTestRouter(t, sentryRequestTelemetry(reporter))
	require.Equal(t, http.StatusNoContent, postTelemetry(router, `{"kind":"error","errorName":"private-fixture-secret"}`).Code)
	require.Equal(t, 1, reporter.browser)
	require.Equal(t, http.StatusBadRequest, postTelemetry(router, `{"kind":"error","amount":123}`).Code)
	require.Equal(t, http.StatusBadRequest, postTelemetry(router, `{"kind":"error"}{}`).Code)
	require.Equal(t, http.StatusBadRequest, postTelemetry(router, `{"kind":"error","errorName":"`+strings.Repeat("x", 5000)+`"}`).Code)
	require.Equal(t, http.StatusNoContent, postTelemetry(router, `{"kind":"vitals","metricName":"LCP","metricValue":12,"rating":"good"}`).Code)
	require.Equal(t, 1, reporter.browser)
	require.Zero(t, reporter.server)
	other := gin.New()
	other.Use(sentryRequestTelemetry(reporter), gin.Recovery())
	other.GET("/fixture/:id", func(c *gin.Context) { c.Status(http.StatusInternalServerError) })
	other.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "/fixture/private-fixture-secret?note=private-fixture-secret", nil))
	require.Equal(t, 1, reporter.server)
	require.Equal(t, http.StatusInternalServerError, reporter.status)
	require.Equal(t, "GET", reporter.method)
}
