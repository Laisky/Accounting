package httpserver

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/Laisky/Accounting/backend/internal/ledger"
	"github.com/stretchr/testify/require"
)

func TestAccountCurrencyRoutes(t *testing.T) {
	router, cfg := testEntryRouter(t, ledger.NewService(), "user-owner", "user-member", "user-stranger")
	owner := loginSeededUser(t, router, cfg, "user-owner")
	member := loginSeededUser(t, router, cfg, "user-member")
	stranger := loginSeededUser(t, router, cfg, "user-stranger")
	send := func(method, path, body string, cookie *http.Cookie, expected int) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, bytes.NewBufferString(body))
		req.Header.Set("Content-Type", "application/json")
		if cookie != nil {
			req.AddCookie(cookie)
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		require.Equal(t, expected, rec.Code, rec.Body.String())
		return rec
	}
	currencies := "/api/v1/accounts/acct-cash/currencies"
	send(http.MethodPatch, currencies, `{"currencies":["USD","CAD"]}`, nil, http.StatusUnauthorized)
	send(http.MethodPatch, currencies, `{"currencies":["USD","CAD"]}`, member, http.StatusForbidden)
	send(http.MethodPatch, currencies, `{"currencies":["CAD"]}`, owner, http.StatusBadRequest)
	send(http.MethodPatch, currencies, `{"currencies":["USD","CHF"]}`, owner, http.StatusBadRequest)
	rec := send(http.MethodPatch, currencies, `{"currencies":["USD","CAD","CNY"]}`, owner, http.StatusOK)
	var account ledger.Account
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &account))
	require.Equal(t, []string{"CAD", "CNY", "USD"}, account.Currencies)
	send(http.MethodPatch, currencies, `{"currencies":["USD"]}`, owner, http.StatusBadRequest)
	rec = send(http.MethodGet, "/api/v1/accounts/balances", "", owner, http.StatusOK)
	var balances []ledger.AccountBalance
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &balances))
	require.Len(t, balances, 3)
	rec = send(http.MethodGet, "/api/v1/books/book-household/categories/cat-income-work-salary/account-usage", "", owner, http.StatusOK)
	var usage []ledger.AccountUsage
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &usage))
	require.NotNil(t, usage)
	send(http.MethodGet, "/api/v1/books/book-household/categories/cat-income-work-salary/account-usage", "", stranger, http.StatusForbidden)
}
