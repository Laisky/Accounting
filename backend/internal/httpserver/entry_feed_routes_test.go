package httpserver

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/Laisky/Accounting/backend/internal/ledger"
	"github.com/stretchr/testify/require"
)

func TestEntryFeedRouteMembershipAndValidation(t *testing.T) {
	router, cfg := testEntryRouter(t, ledger.NewService(), "user-owner")
	cookie := loginSeededUser(t, router, cfg, "user-owner")
	for _, test := range []struct {
		query  string
		status int
	}{
		{"?page_size=1", http.StatusOK}, {"?page_size=0", http.StatusBadRequest}, {"?cursor=bad!", http.StatusBadRequest}, {"?page=2", http.StatusBadRequest}, {"?page_size=1&page_size=2", http.StatusBadRequest},
	} {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/books/book-household/entry-feed"+test.query, nil)
		req.AddCookie(cookie)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		require.Equal(t, test.status, rec.Code, rec.Body.String())
		if test.status == http.StatusOK {
			var feed ledger.EntryFeed
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &feed))
			require.Len(t, feed.Entries, 1)
			require.Empty(t, feed.NextCursor)
		}
	}
	router, cfg = testEntryRouter(t, ledger.NewService(), "user-stranger")
	req := httptest.NewRequest(http.MethodGet, "/api/v1/books/book-household/entry-feed?cursor=bad!", nil)
	req.AddCookie(loginSeededUser(t, router, cfg, "user-stranger"))
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusForbidden, rec.Code)
}
