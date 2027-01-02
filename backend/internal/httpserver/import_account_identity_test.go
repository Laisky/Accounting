package httpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	importsvc "github.com/Laisky/Accounting/backend/internal/imports"
	"github.com/Laisky/Accounting/backend/internal/ledger"

	"github.com/stretchr/testify/require"
)

func TestCanonicalWacaiAccountNameQualifiedCurrencyOnly(t *testing.T) {
	for _, tc := range []struct{ label, currency, want string }{
		{"现金", "CNY", "现金"},
		{"现金(加拿大元)", "CAD", "现金"},
		{"现金（CAD）", "CAD", "现金"},
		{"Cash (US$)", "USD", "Cash"},
		{"Cash (CAD)", "CNY", "Cash (CAD)"},
		{"Cash (travel)", "CAD", "Cash (travel)"},
		{"Cash ($)", "CAD", "Cash ($)"},
		{"Cash (CADENCE)", "CAD", "Cash (CADENCE)"},
		{"Cash (CAD) Savings", "CAD", "Cash (CAD) Savings"},
		{"Cash (CAD）", "CAD", "Cash (CAD）"},
		{"Cash (Savings) (CAD)", "CAD", "Cash (Savings)"},
		{"Cash 2 (CAD)", "CAD", "Cash 2"},
		{"现金（港币）", "CNY", "现金（港币）"},
	} {
		t.Run(tc.label+"/"+tc.currency, func(t *testing.T) {
			require.Equal(t, tc.want, canonicalWacaiAccountName(tc.label, tc.currency))
		})
	}
}

// The ordinary expense currency and explicit two-leg transfer currency, not an
// account's display/default currency, determine its independent native balances.
func TestWacaiCanonicalCashAccountNativeCurrencyOverlap(t *testing.T) {
	service := ledger.NewService()
	actor := ledger.Actor{UserID: "user-owner"}
	router, cfg := testEntryRouter(t, service, actor.UserID)
	cookie := loginSeededUser(t, router, cfg, actor.UserID)
	const header = "date,type,amount,currency,account,category,book,note\n"
	rows := []string{
		"2026-07-01,expense,10.00,CNY,现金,Groceries,Fixture,synthetic cny",
		"2026-07-02,expense,5.00,CAD,现金(加拿大元),Groceries,Fixture,synthetic cad",
		"2026-07-03,transfer,7.20,CNY,\"现金:-7.20,现金(USD):+1.00\",,Fixture,synthetic fx",
		"2026-07-04,expense,2.00,CAD,现金备用(CAD),Groceries,Fixture,separate wallet",
	}
	apply := func(items []string) importCommitResponse {
		t.Helper()
		body, ctype := multipartImportBody(t, "synthetic-cash.csv", header+strings.Join(items, "\n")+"\n")
		req := httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
		req.Header.Set("Content-Type", ctype)
		req.AddCookie(cookie)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		require.Equal(t, http.StatusCreated, rec.Code)
		var batch importsvc.Batch
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &batch))
		payload, err := json.Marshal(importCommitRequest{SourceHash: batch.SourceHash})
		require.NoError(t, err)
		req = httptest.NewRequest(http.MethodPost, "/api/v1/books/book-household/imports/"+batch.ID+"/apply", bytes.NewReader(payload))
		req.AddCookie(cookie)
		rec = httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
		var result importCommitResponse
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &result))
		return result
	}
	first := apply(rows[:2])
	require.Equal(t, 2, first.NewlyImportedCount)
	cash := first.Entries[0].AccountID
	require.Equal(t, cash, first.Entries[1].AccountID)
	require.Equal(t, "CNY", first.Entries[0].AccountCurrency)
	require.Equal(t, "CAD", first.Entries[1].AccountCurrency)
	second := apply(rows[1:])
	require.Equal(t, 2, second.NewlyImportedCount)
	require.Equal(t, 1, second.SkippedCount)
	fx := second.Entries[0]
	require.Equal(t, cash, fx.AccountID)
	require.Equal(t, cash, fx.DestinationAccountID)
	require.Equal(t, "CNY", fx.TransferLegs.SourceCurrency)
	require.Equal(t, "USD", fx.TransferLegs.DestinationCurrency)
	require.NotEqual(t, cash, second.Entries[1].AccountID)
	accounts, err := service.ListAccounts(context.Background(), ledger.ListAccountsRequest{Actor: actor, PageSize: 100})
	require.NoError(t, err)
	var cashCount int
	for _, account := range accounts.Items {
		if account.Name == "现金" {
			cashCount++
			require.ElementsMatch(t, []string{"CNY", "CAD", "USD"}, wacaiEnabledCurrencies(account))
		}
		require.NotEqual(t, "现金(加拿大元)", account.Name)
	}
	require.Equal(t, 1, cashCount)
	balances, err := service.AccountBalances(context.Background(), actor)
	require.NoError(t, err)
	actual := map[string]int64{}
	for _, balance := range balances {
		if balance.AccountID == cash {
			require.Zero(t, balance.UnresolvedLegs)
			actual[balance.Currency] = balance.KnownBalanceCents
		}
	}
	require.Equal(t, map[string]int64{"CNY": -1720, "CAD": -500, "USD": 100}, actual)
	var source wacaiEntrySourceMetadata
	require.NoError(t, json.Unmarshal([]byte(first.Entries[1].RawSource), &source))
	require.Equal(t, "现金(加拿大元)", source.SourceAccount)
}

func TestWacaiCanonicalAccountScopeAndAmbiguity(t *testing.T) {
	local := ledger.Account{ID: "local", Name: "现金", Type: ledger.AccountTypeCash, Currency: "CNY", Currencies: []string{"CNY"}, SharedBookIDs: []string{"book"}}
	foreign := local
	foreign.ID = "foreign"
	foreign.SharedBookIDs = []string{"other"}
	similar := local
	similar.ID = "similar"
	similar.Name = "现金备用"
	target, reason := defaultWacaiAccountTarget(wacaiAccountSide{side: "source", name: "现金(加拿大元)"}, "CAD", "book", []ledger.Account{local, foreign, similar})
	require.Empty(t, reason)
	require.Equal(t, local.ID, target.id)
	require.Equal(t, "CAD", target.currency)
	target, reason = defaultWacaiAccountTarget(wacaiAccountSide{side: "source", name: "现金备用(CAD)"}, "CAD", "book", []ledger.Account{local, foreign, similar})
	require.Empty(t, reason)
	require.Equal(t, similar.ID, target.id)
	target, reason = defaultWacaiAccountTarget(wacaiAccountSide{side: "source", name: "现金(加拿大元)"}, "CNY", "book", []ledger.Account{local})
	require.Equal(t, "ambiguous_account", reason)
	require.Empty(t, target.key())
	legacy := local
	legacy.ID = "legacy"
	legacy.Name = "现金(加拿大元)"
	legacy.Currency = "CAD"
	legacy.Currencies = []string{"CAD"}
	target, reason = defaultWacaiAccountTarget(wacaiAccountSide{side: "source", name: "现金"}, "CNY", "book", []ledger.Account{local, legacy})
	require.Equal(t, "ambiguous_account", reason, "existing separate physical accounts need explicit review")
	require.Empty(t, target.key())
	wrongClass := local
	wrongClass.Type = ledger.AccountTypeCreditCard
	target, reason = defaultWacaiAccountTarget(wacaiAccountSide{side: "source", name: "现金"}, "CNY", "book", []ledger.Account{wrongClass})
	require.Equal(t, "ambiguous_account", reason)
	require.Empty(t, target.key())
}
