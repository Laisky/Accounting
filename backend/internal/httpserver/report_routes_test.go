package httpserver

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/Laisky/Accounting/backend/internal/ledger"
	"github.com/Laisky/Accounting/backend/internal/logger"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/require"
)

func TestReportRouteAuthorizationAndCacheScope(t *testing.T) {
	gin.SetMode(gin.TestMode)
	router := gin.New()
	router.Use(requestLoggerForTest(logger.Setup(false)))
	cfg := testConfig()
	authService := testAuthServiceWithUsers(t, cfg, "user-owner", "user-stranger")
	RegisterRoutes(router, cfg, ledger.NewService(), authService)
	path := "/api/v1/books/book-household/report?from=2026-07-01T00:00:00Z&before=2026-08-01T00:00:00Z&dimension=category&currency=USD&page=1"
	call := func(cookie *http.Cookie, path string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, path, nil)
		if cookie != nil {
			req.AddCookie(cookie)
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec
	}
	require.Equal(t, http.StatusUnauthorized, call(nil, path).Code)
	owner := loginSeededUser(t, router, cfg, "user-owner")
	first := call(owner, path)
	require.Equal(t, http.StatusOK, first.Code)
	var result ledger.ReportResult
	require.NoError(t, json.Unmarshal(first.Body.Bytes(), &result))
	require.Equal(t, 1, result.HistoryCount)
	require.NotContains(t, first.Body.String(), "creatorUserId")
	require.NotContains(t, first.Body.String(), "rawSource")
	stranger := loginSeededUser(t, router, cfg, "user-stranger")
	require.Equal(t, http.StatusForbidden, call(stranger, path).Code)
	require.Equal(t, http.StatusBadRequest, call(owner, path+"&page_size=99999&subject=unknown").Code)
}
