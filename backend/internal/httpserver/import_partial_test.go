package httpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	importsvc "github.com/Laisky/Accounting/backend/internal/imports"
	"github.com/Laisky/Accounting/backend/internal/ledger"
	"github.com/stretchr/testify/require"
)

func TestWacaiReadyOnlyKeepsPendingSource(t *testing.T) {
	svc := ledger.NewService()
	router, cfg := testEntryRouter(t, svc, "user-owner")
	cookie := loginSeededUser(t, router, cfg, "user-owner")
	actor := ledger.Actor{UserID: "user-owner"}
	ctx := context.Background()
	group, err := svc.CreateAccountGroup(ctx, ledger.CreateAccountGroupRequest{Actor: actor, Name: "Fixture group"})
	require.NoError(t, err)
	_, err = svc.CreateAccount(ctx, ledger.CreateAccountRequest{Actor: actor, Name: "Fixture receiving", GroupID: group.ID, Currency: "USD", Type: ledger.AccountTypeCash, SharedBookIDs: []string{"book-household"}})
	require.NoError(t, err)
	body, ctype := multipartImportBody(t, "fixture.csv", "date,type,amount,currency,account,category,book,member,note\n2026-07-01,expense,1.23,USD,Fixture cash,Dining,Household,Self,ready\n2026-07-02,transfer,72.00,CNY,\"Fixture source:-72,Fixture receiving:+10\",,Household,Self,pending\n")
	req := httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
	req.Header.Set("Content-Type", ctype)
	req.AddCookie(cookie)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	var batch importsvc.Batch
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &batch))
	call := func(route string, input any) *httptest.ResponseRecorder {
		t.Helper()
		encoded, err := json.Marshal(input)
		require.NoError(t, err)
		req := httptest.NewRequest(http.MethodPost, "/api/v1/books/book-household/imports/"+batch.ID+"/"+route, bytes.NewReader(encoded))
		req.AddCookie(cookie)
		r := httptest.NewRecorder()
		router.ServeHTTP(r, req)
		return r
	}
	getPlan := func() wacaiAccountPlan {
		r := call("account-plan", wacaiAccountPlanRequest{SourceHash: batch.SourceHash})
		require.Equal(t, http.StatusOK, r.Code, r.Body.String())
		var p wacaiAccountPlan
		require.NoError(t, json.Unmarshal(r.Body.Bytes(), &p))
		return p
	}
	p := getPlan()
	require.Equal(t, 2, p.CandidateCount)
	require.Equal(t, 1, p.UnresolvedCount)
	require.Equal(t, "USD", p.TransferReviews[0].SuggestedCurrency)
	row := p.MonetaryReviewRows[0]
	// Default all-or-nothing and stale expected plan both fail before writing.
	full := importCommitRequest{SourceHash: batch.SourceHash}
	require.Equal(t, http.StatusBadRequest, call("apply", full).Code)
	wrong := importCommitRequest{SourceHash: batch.SourceHash, ReadyOnly: &importReadyOnly{ReadyCount: 2, PendingRows: []int{row}}}
	require.Equal(t, http.StatusBadRequest, call("apply", wrong).Code)
	require.Equal(t, 2, getPlan().CandidateCount)
	partial := importCommitRequest{SourceHash: batch.SourceHash, ReadyOnly: &importReadyOnly{ReadyCount: 1, PendingRows: []int{row}}}
	r := call("apply", partial)
	require.Equal(t, http.StatusCreated, r.Code, r.Body.String())
	var result importCommitResponse
	require.NoError(t, json.Unmarshal(r.Body.Bytes(), &result))
	require.Equal(t, "partial", result.Status)
	require.Equal(t, 1, result.PendingCount)
	require.Equal(t, 1, result.ImportedCount)
	require.Zero(t, result.SkippedCount)
	require.Equal(t, "ready", result.Entries[0].Note)
	p = getPlan()
	require.Equal(t, 1, p.CandidateCount)
	require.Equal(t, 1, p.AlreadyImportedCount)
	require.Equal(t, 1, p.UnresolvedCount)
	require.Equal(t, http.StatusBadRequest, call("apply", partial).Code)
	require.Equal(t, 1, getPlan().CandidateCount)
	full.TransferLegMappings = map[int]ledger.TransferLegs{row: {SourceAmountCents: 7200, SourceCurrency: "CNY", DestinationAmountCents: 1000, DestinationCurrency: "USD", ReportingCurrency: "USD", ReportingAmountCents: func() *int64 { n := int64(1000); return &n }(), ValuationStatus: "known", FeeTreatment: "unclassified"}}
	r = call("apply", full)
	require.Equal(t, http.StatusCreated, r.Code, r.Body.String())
	require.NoError(t, json.Unmarshal(r.Body.Bytes(), &result))
	require.Equal(t, "applied", result.Status)
	require.Equal(t, 1, result.ImportedCount)
	require.Equal(t, 1, result.SkippedCount)
	p = getPlan()
	require.Zero(t, p.CandidateCount)
	require.Equal(t, 2, p.AlreadyImportedCount)
	r = call("apply", full)
	require.Equal(t, http.StatusOK, r.Code, r.Body.String())
}
