package httpserver

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/Laisky/Accounting/backend/internal/ledger"
	"github.com/stretchr/testify/require"
)

func TestSharedLedgerReadRedactsOtherRecorderImportProvenance(t *testing.T) {
	seed := ledger.DemoSeedData()
	require.NotEmpty(t, seed.Entries)
	entry := &seed.Entries[0]
	entry.RawSource = "Synthetic private source provenance"
	require.Equal(t, "user-owner", entry.CreatorUserID)
	service := ledger.NewServiceWithStore(ledger.NewMemoryStore(seed))
	router, cfg := testEntryRouter(t, service, "user-owner", "user-member")
	for _, actor := range []string{"user-owner", "user-member"} {
		cookie := loginSeededUser(t, router, cfg, actor)
		for _, path := range []string{
			"/api/v1/books/" + entry.BookID + "/entries/" + entry.ID,
			"/api/v1/books/" + entry.BookID + "/entries",
			"/api/v1/books/" + entry.BookID + "/entry-feed",
		} {
			rec := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodGet, path, nil)
			req.AddCookie(cookie)
			router.ServeHTTP(rec, req)
			require.Equal(t, http.StatusOK, rec.Code, path)
			require.Contains(t, rec.Body.String(), entry.ID)
			if actor == entry.CreatorUserID {
				require.Contains(t, rec.Body.String(), entry.RawSource)
			} else {
				require.NotContains(t, rec.Body.String(), entry.RawSource)
			}
		}
	}
}
