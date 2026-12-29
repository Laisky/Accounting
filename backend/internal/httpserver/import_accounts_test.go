package httpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	importsvc "github.com/Laisky/Accounting/backend/internal/imports"
	"github.com/Laisky/Accounting/backend/internal/ledger"
	"github.com/stretchr/testify/require"
)

func TestWacaiAccountPlanPreventsPartialFinalizationAndResolvesBlanks(t *testing.T) {
	service := ledger.NewService()
	router, cfg := testEntryRouter(t, service, "user-owner")
	cookie := loginSeededUser(t, router, cfg, "user-owner")
	csv := "date,type,amount,currency,account,category,book,note\n" +
		"2026-07-01,expense,12.30,usd,Cash,Groceries,Household,synthetic valid\n" +
		"2026-07-02,expense,5.00,usd,,Groceries,Household,synthetic blank\n" +
		"2026-07-03,transfer,8.00,usd,Cash:-8.00,,Household,synthetic missing destination\n" +
		"2026-07-04,transfer,3.00,usd,Card:+3.00,,Household,synthetic missing source\n"
	body, contentType := multipartImportBody(t, "synthetic-mixed.csv", csv)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
	req.Header.Set("Content-Type", contentType)
	req.AddCookie(cookie)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusCreated, rec.Code)
	var batch importsvc.Batch
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &batch))
	require.Zero(t, batch.ErrorCount)
	require.NotEmpty(t, batch.WarningCount)
	call := func(route string, mappings map[string]string) (int, []byte) {
		data, err := json.Marshal(wacaiAccountPlanRequest{SourceHash: batch.SourceHash, AccountMappings: mappings})
		require.NoError(t, err)
		req := httptest.NewRequest(http.MethodPost, "/api/v1/books/book-household/imports/"+batch.ID+"/"+route, bytes.NewReader(data))
		req.AddCookie(cookie)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec.Code, rec.Body.Bytes()
	}
	actor := ledger.Actor{UserID: "user-owner"}
	before, err := service.ListEntries(context.Background(), ledger.ListEntriesRequest{Actor: actor, BookID: "book-household", Page: 1, PageSize: 100})
	require.NoError(t, err)
	beforeAccounts, err := service.ListAccounts(context.Background(), ledger.ListAccountsRequest{Actor: actor, Page: 1, PageSize: 100})
	require.NoError(t, err)
	code, _ := call("apply", nil)
	require.Equal(t, http.StatusBadRequest, code)
	after, err := service.ListEntries(context.Background(), ledger.ListEntriesRequest{Actor: actor, BookID: "book-household", Page: 1, PageSize: 100})
	require.NoError(t, err)
	require.Equal(t, before.Total, after.Total)
	afterAccounts, err := service.ListAccounts(context.Background(), ledger.ListAccountsRequest{Actor: actor, Page: 1, PageSize: 100})
	require.NoError(t, err)
	require.Equal(t, beforeAccounts.Total, afterAccounts.Total)
	code, raw := call("account-plan", nil)
	require.Equal(t, http.StatusOK, code, string(raw))
	var plan wacaiAccountPlan
	require.NoError(t, json.Unmarshal(raw, &plan))
	require.Equal(t, 3, plan.UnresolvedCount)
	require.Equal(t, 4, plan.CandidateCount)
	mappings := map[string]string{}
	for _, requirement := range plan.Requirements {
		require.True(t, requirement.PlaceholderAllowed)
		mappings[requirement.Key] = wacaiPlaceholder
	}
	// Explicit per-row override is also accepted, and never changes raw identity.
	for _, requirement := range plan.Requirements {
		if requirement.Side == "destination" {
			delete(mappings, requirement.Key)
			mappings["row:4:destination"] = wacaiPlaceholder
		}
	}
	code, raw = call("account-plan", mappings)
	require.Equal(t, http.StatusOK, code, string(raw))
	require.NoError(t, json.Unmarshal(raw, &plan))
	require.Zero(t, plan.UnresolvedCount)
	code, raw = call("apply", mappings)
	require.Equal(t, http.StatusCreated, code, string(raw))
	var result importCommitResponse
	require.NoError(t, json.Unmarshal(raw, &result))
	require.Equal(t, 4, result.ImportedCount)
	require.Zero(t, result.SkippedCount)
	accounts, err := service.ListAccounts(context.Background(), ledger.ListAccountsRequest{Actor: actor, Page: 1, PageSize: 100})
	require.NoError(t, err)
	source := accountIDByNameCurrency(accounts.Items, "Wacai unassigned source (USD)", "USD")
	destination := accountIDByNameCurrency(accounts.Items, "Wacai unassigned destination (USD)", "USD")
	require.NotEmpty(t, source)
	require.NotEmpty(t, destination)
	require.NotEqual(t, source, destination)
	require.Equal(t, source, result.Entries[1].AccountID)
	require.Equal(t, destination, result.Entries[2].DestinationAccountID)
	require.Equal(t, source, result.Entries[3].AccountID)
	require.NotEqual(t, result.Entries[2].AccountID, result.Entries[2].DestinationAccountID)
	code, raw = call("apply", mappings)
	require.Equal(t, http.StatusOK, code, string(raw))
	require.NoError(t, json.Unmarshal(raw, &result))
	require.Equal(t, 4, result.ImportedCount)
	require.Zero(t, result.SkippedCount)
}

func TestWacaiAccountPlanRequiresExplicitScopeAndCurrency(t *testing.T) {
	service := ledger.NewService()
	actor := ledger.Actor{UserID: "user-owner"}
	foreign, err := service.CreateBook(context.Background(), ledger.CreateBookRequest{Actor: actor, Name: "Synthetic other ledger", ReportingCurrency: "USD"})
	require.NoError(t, err)
	group, err := service.CreateAccountGroup(context.Background(), ledger.CreateAccountGroupRequest{Actor: actor, Name: "Synthetic accounts"})
	require.NoError(t, err)
	first, err := service.CreateAccount(context.Background(), ledger.CreateAccountRequest{Actor: actor, GroupID: group.ID, Name: "Synthetic collision", Type: ledger.AccountTypeCash, Currency: "USD", SharedBookIDs: []string{foreign.ID}})
	require.NoError(t, err)
	second, err := service.CreateAccount(context.Background(), ledger.CreateAccountRequest{Actor: actor, GroupID: group.ID, Name: "Synthetic collision", Type: ledger.AccountTypeCash, Currency: "CAD", SharedBookIDs: []string{"book-household"}})
	require.NoError(t, err)
	row := importsvc.PreviewRow{RowNumber: 2, Type: "expense", Account: "Synthetic collision", Currency: "USD", Amount: "5", OccurredAt: "2026-07-01"}
	batch := importsvc.Batch{Rows: []importsvc.PreviewRow{row}}
	plan, err := planWacaiAccounts(context.Background(), service, actor, "book-household", batch, batch.Rows, nil)
	require.NoError(t, err)
	require.Equal(t, 1, plan.UnresolvedCount)
	require.Equal(t, "ambiguous_account", plan.Requirements[0].Reason)
	key := plan.Requirements[0].Key
	_, err = planWacaiAccounts(context.Background(), service, actor, "book-household", batch, batch.Rows, map[string]string{key: first.ID})
	require.ErrorIs(t, err, ledger.ErrInvalidInput)
	plan, err = planWacaiAccounts(context.Background(), service, actor, "book-household", batch, batch.Rows, map[string]string{key: second.ID})
	require.NoError(t, err)
	require.Zero(t, plan.UnresolvedCount)
	require.Equal(t, second.ID, plan.rows[2].source.id)
	// Choosing an existing account in a different currency is explicit; no duplicate financial account minted.
	once, err := materializeWacaiAccounts(context.Background(), service, actor, "book-household", plan)
	require.NoError(t, err)
	require.Equal(t, second.ID, once[2].source.id)
}

func TestWacaiAccountPlanStrictTransferLegsFromImmutableRaw(t *testing.T) {
	cases := []struct {
		raw, src, dst string
		review        bool
	}{
		{"Bank:-1,234.56，Wallet:+1,234.56", "Bank", "Wallet", false},
		{"Bank:-20,Wallet:-10", "", "", true},
		{"Bank:10,Wallet:10", "", "", true},
		{"Bank:-12,Wallet:+7,Third:+5", "", "", true},
		{"Bank:-5", "Bank", "", false},
		{"Wallet:+5", "", "Wallet", false},
	}
	schema := importsvc.DetectedSchema{Columns: map[string]string{"account": "account"}}
	for _, tc := range cases {
		row := importsvc.PreviewRow{Raw: map[string]string{"account": tc.raw}, Type: "transfer"}
		src, dst := wacaiAccountSides(row, schema, ledger.EntryTypeTransfer)
		require.Equal(t, tc.review, src.uncertain, tc.raw)
		require.Equal(t, tc.review, dst.uncertain, tc.raw)
		if !tc.review {
			require.Equal(t, tc.src, src.name, tc.raw)
			require.Equal(t, tc.dst, dst.name, tc.raw)
		}
	}
	row := importsvc.PreviewRow{Raw: map[string]string{"account": "Bank", "destination account": "Wallet"}, Type: "transfer"}
	src, dst := wacaiAccountSides(row, schema, ledger.EntryTypeTransfer)
	require.False(t, src.uncertain)
	require.Equal(t, "Bank", src.name)
	require.Equal(t, "Wallet", dst.name)
}

func TestWacaiMonetaryReviewPreventsUnequalLegWrite(t *testing.T) {
	service := ledger.NewService()
	router, cfg := testEntryRouter(t, service, "user-owner")
	cookie := loginSeededUser(t, router, cfg, "user-owner")
	csv := "date,type,amount,currency,account,category,book,note\n" +
		"2026-07-01,transfer,10.00,USD,\"Cash:-10,Bank:+8\",,Household,synthetic unequal\n" +
		"2026-07-02,transfer,10.00,USD,\"Cash:-10,Bank:-10\",,Household,synthetic same signs\n" +
		"2026-07-03,transfer,10.00,USD,\"Cash:-10,Bank:+10\",,Household,synthetic equal\n"
	body, ctype := multipartImportBody(t, "synthetic-monetary-review.csv", csv)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
	req.Header.Set("Content-Type", ctype)
	req.AddCookie(cookie)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusCreated, rec.Code)
	var batch importsvc.Batch
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &batch))
	require.Len(t, batch.Rows, 3)
	require.Equal(t, "Cash:-10,Bank:+8", batch.Rows[0].Raw["account"])
	call := func(route string) (int, []byte) {
		payload, err := json.Marshal(wacaiAccountPlanRequest{SourceHash: batch.SourceHash})
		require.NoError(t, err)
		req := httptest.NewRequest(http.MethodPost, "/api/v1/books/book-household/imports/"+batch.ID+"/"+route, bytes.NewReader(payload))
		req.AddCookie(cookie)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec.Code, rec.Body.Bytes()
	}
	actor := ledger.Actor{UserID: "user-owner"}
	before, err := service.ListEntries(context.Background(), ledger.ListEntriesRequest{Actor: actor, BookID: "book-household"})
	require.NoError(t, err)
	code, raw := call("account-plan")
	require.Equal(t, http.StatusOK, code, string(raw))
	var plan wacaiAccountPlan
	require.NoError(t, json.Unmarshal(raw, &plan))
	require.Equal(t, []int{2, 3}, plan.MonetaryReviewRows)
	require.Equal(t, 2, plan.UnresolvedCount)
	code, _ = call("apply")
	require.Equal(t, http.StatusBadRequest, code)
	after, err := service.ListEntries(context.Background(), ledger.ListEntriesRequest{Actor: actor, BookID: "book-household"})
	require.NoError(t, err)
	require.Equal(t, before.Total, after.Total)
	code, raw = call("account-plan")
	require.Equal(t, http.StatusOK, code)
	require.NoError(t, json.Unmarshal(raw, &plan))
	require.Equal(t, []int{2, 3}, plan.MonetaryReviewRows)
}

func TestWacaiPayerPayeeIsNotHouseholdMember(t *testing.T) {
	service := ledger.NewService()
	router, cfg := testEntryRouter(t, service, "user-owner")
	cookie := loginSeededUser(t, router, cfg, "user-owner")
	csv := "日期,类型,金额,币种,收付账户,分类,账本,收付款人,参与人,商家,备注\n" +
		"2026-07-01,支出,10.00,USD,Cash,Groceries,Household,Synthetic payer A,Self,Synthetic merchant,fixture\n" +
		"2026-07-01,支出,10.00,USD,Cash,Groceries,Household,Synthetic payer B,Self,Synthetic merchant,fixture\n"
	body, ctype := multipartImportBody(t, "synthetic-payer.csv", csv)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
	req.Header.Set("Content-Type", ctype)
	req.AddCookie(cookie)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	var batch importsvc.Batch
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &batch))
	require.Empty(t, batch.Detected.Members)
	require.Len(t, batch.Rows, 2)
	require.Empty(t, batch.Rows[0].Member)
	require.Equal(t, "Synthetic payer A", batch.Rows[0].PayerPayee)
	require.Equal(t, "Synthetic merchant", batch.Rows[0].Merchant)
	require.Equal(t, []string{"Self"}, batch.Rows[0].Participants)
	req = httptest.NewRequest(http.MethodPost, "/api/v1/books/book-household/imports/"+batch.ID+"/apply", bytes.NewBufferString(`{"sourceHash":"`+batch.SourceHash+`"}`))
	req.AddCookie(cookie)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	var result importCommitResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &result))
	require.Equal(t, 2, result.ImportedCount)
	require.Equal(t, "Synthetic merchant", result.Entries[0].Merchant)
	require.Contains(t, result.Entries[0].RawSource, "Synthetic payer A")
	require.Contains(t, result.Entries[1].RawSource, "Synthetic payer B")
	require.Equal(t, "user-owner", result.Entries[0].CreatorUserID)
	require.NotEmpty(t, result.Entries[0].SubjectID)
	require.Equal(t, result.Entries[0].SubjectID, result.Entries[1].SubjectID)
	require.Contains(t, result.Entries[0].RawSource, "Self")
	list, err := service.ListBookSubjects(context.Background(), ledger.ListBookSubjectsRequest{Actor: ledger.Actor{UserID: "user-owner"}, BookID: "book-household", PageSize: 100})
	require.NoError(t, err)
	subject := findFixtureSubject(t, list.Items, result.Entries[0].SubjectID)
	require.Equal(t, "Unspecified", subject.Name)
	require.Empty(t, subject.LinkedMemberUserID)

}

func TestWacaiPlanRetainsNonpositiveAmountsForReview(t *testing.T) {
	service := ledger.NewService()
	actor := ledger.Actor{UserID: "user-owner"}
	rows := []importsvc.PreviewRow{
		{RowNumber: 2, Type: "expense", Amount: "0.00", Currency: "USD", Account: "Cash", OccurredAt: "2026-07-01"},
		{RowNumber: 3, Type: "income", Amount: "-2.00", Currency: "USD", Account: "Cash", OccurredAt: "2026-07-02"},
		{RowNumber: 4, Type: "expense", Amount: "1.001", Currency: "USD", Account: "Cash", OccurredAt: "2026-07-03"},
		{RowNumber: 5, Type: "expense", Amount: "1.01", Currency: "USD", Account: "Cash", OccurredAt: "2026-07-04"},
	}
	plan, err := planWacaiAccounts(context.Background(), service, actor, "book-household", importsvc.Batch{Rows: rows}, rows, nil)
	require.NoError(t, err)
	require.Equal(t, []int{2, 3, 4}, plan.MonetaryReviewRows)
	require.Equal(t, map[int]string{2: "invalid_amount", 3: "invalid_amount", 4: "invalid_amount"}, plan.MonetaryReviewReasons)
	require.Equal(t, 3, plan.UnresolvedCount)
	require.Equal(t, 4, plan.CandidateCount)
	require.Len(t, plan.rows, 1)
	_, err = materializeWacaiAccounts(context.Background(), service, actor, "book-household", plan)
	require.ErrorIs(t, err, ledger.ErrInvalidInput)
	for _, value := range []string{"0", "-2", "1.001", "NaN", "Inf", "9999999999999999999999999"} {
		_, err := importAmountCents(value)
		require.ErrorIs(t, err, ledger.ErrInvalidInput, value)
	}
	amount, err := importAmountCents("1,234.56")
	require.NoError(t, err)
	require.Equal(t, int64(123456), amount)
}

func TestWacaiDurableAccountMappingAcrossOverlappingBatches(t *testing.T) {
	service := ledger.NewService()
	router, cfg := testEntryRouter(t, service, "user-owner")
	cookie := loginSeededUser(t, router, cfg, "user-owner")
	actor := ledger.Actor{UserID: "user-owner"}
	const header = "date,type,amount,currency,account,category,book,note\n"
	const a = "2026-07-01,expense,1.00,USD,,Groceries,Source ledger,synthetic a\n"
	const b = "2026-07-02,expense,2.00,USD,,Groceries,Source ledger,synthetic b\n"
	const d = "2026-07-03,expense,3.00,USD,,Groceries,Source ledger,synthetic c\n"
	preview := func(name, content string) importsvc.Batch {
		body, ctype := multipartImportBody(t, name, content)
		req := httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
		req.Header.Set("Content-Type", ctype)
		req.AddCookie(cookie)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
		var batch importsvc.Batch
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &batch))
		return batch
	}
	call := func(book, route string, batch importsvc.Batch, mappings map[string]string) (int, []byte) {
		data, err := json.Marshal(wacaiAccountPlanRequest{SourceHash: batch.SourceHash, AccountMappings: mappings})
		require.NoError(t, err)
		req := httptest.NewRequest(http.MethodPost, "/api/v1/books/"+book+"/imports/"+batch.ID+"/"+route, bytes.NewReader(data))
		req.AddCookie(cookie)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec.Code, rec.Body.Bytes()
	}
	first := preview("fixture-a.csv", header+a+b)
	code, raw := call("book-household", "account-plan", first, nil)
	require.Equal(t, http.StatusOK, code)
	var plan wacaiAccountPlan
	plan = wacaiAccountPlan{}
	require.NoError(t, json.Unmarshal(raw, &plan))
	require.Equal(t, 2, plan.UnresolvedCount)
	require.Len(t, plan.Requirements, 1)
	key := plan.Requirements[0].Key
	before, err := service.ImportAccountMappings(context.Background(), actor, "book-household")
	require.NoError(t, err)
	require.Empty(t, before)
	code, raw = call("book-household", "apply", first, map[string]string{key: wacaiPlaceholder})
	require.Equal(t, http.StatusCreated, code, string(raw))
	var result importCommitResponse
	require.NoError(t, json.Unmarshal(raw, &result))
	require.Equal(t, 2, result.ImportedCount)
	accountID := result.Entries[0].AccountID
	saved, err := service.ImportAccountMappings(context.Background(), actor, "book-household")
	require.NoError(t, err)
	require.Equal(t, accountID, saved[key])
	second := preview("fixture-b.csv", header+b+d)
	code, raw = call("book-household", "account-plan", second, nil)
	require.Equal(t, http.StatusOK, code, string(raw))
	plan = wacaiAccountPlan{}
	require.NoError(t, json.Unmarshal(raw, &plan))
	require.Zero(t, plan.UnresolvedCount)
	require.Equal(t, 1, plan.CandidateCount)
	require.Len(t, plan.Requirements, 1)
	require.Equal(t, accountID, plan.Requirements[0].RememberedAccountID)
	code, raw = call("book-household", "apply", second, nil)
	require.Equal(t, http.StatusCreated, code, string(raw))
	require.NoError(t, json.Unmarshal(raw, &result))
	require.Equal(t, 1, result.ImportedCount)
	require.Equal(t, 1, result.SkippedCount)
	require.Equal(t, accountID, result.Entries[0].AccountID)
	code, raw = call("book-household", "apply", second, nil)
	require.Equal(t, http.StatusOK, code, string(raw))
	require.NoError(t, json.Unmarshal(raw, &result))
	require.Equal(t, 1, result.ImportedCount)
	other, err := service.CreateBook(context.Background(), ledger.CreateBookRequest{Actor: actor, Name: "Other fixture", ReportingCurrency: "USD"})
	require.NoError(t, err)
	code, raw = call(other.ID, "account-plan", first, nil)
	require.Equal(t, http.StatusOK, code, string(raw))
	plan = wacaiAccountPlan{}
	require.NoError(t, json.Unmarshal(raw, &plan))
	require.Equal(t, 2, plan.UnresolvedCount)
	require.Empty(t, plan.Requirements[0].RememberedAccountID)
	foreign, err := service.ImportAccountMappings(context.Background(), actor, other.ID)
	require.NoError(t, err)
	require.Empty(t, foreign)
}

func TestWacaiExplicitNativeTransferReview(t *testing.T) {
	service := ledger.NewService()
	router, cfg := testEntryRouter(t, service, "user-owner")
	cookie := loginSeededUser(t, router, cfg, "user-owner")
	csv := "date,type,amount,currency,account,category,book,note\n2026-07-01,transfer,72.00,CNY,\"Synthetic source:-72,Synthetic destination:+10\",,Household,synthetic transfer\n"
	body, ctype := multipartImportBody(t, "synthetic-explicit-transfer.csv", csv)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
	req.Header.Set("Content-Type", ctype)
	req.AddCookie(cookie)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	var batch importsvc.Batch
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &batch))
	call := func(route string, legs map[int]ledger.TransferLegs) (int, []byte) {
		data, err := json.Marshal(wacaiAccountPlanRequest{SourceHash: batch.SourceHash, TransferLegMappings: legs})
		require.NoError(t, err)
		req := httptest.NewRequest(http.MethodPost, "/api/v1/books/book-household/imports/"+batch.ID+"/"+route, bytes.NewReader(data))
		req.AddCookie(cookie)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec.Code, rec.Body.Bytes()
	}
	code, raw := call("account-plan", nil)
	require.Equal(t, http.StatusOK, code, string(raw))
	var plan wacaiAccountPlan
	require.NoError(t, json.Unmarshal(raw, &plan))
	require.Equal(t, 1, plan.UnresolvedCount)
	require.Len(t, plan.TransferReviews, 1)
	evidence := plan.TransferReviews[0]
	require.Equal(t, int64(7200), evidence.SourceAmountCents)
	require.Equal(t, int64(1000), evidence.DestinationAmountCents)
	legs := ledger.TransferLegs{SourceAmountCents: 7200, SourceCurrency: "CNY", DestinationAmountCents: 1000, DestinationCurrency: "USD", ReportingAmountCents: 1000, ReportingCurrency: "USD", FeeTreatment: "none"}
	bad := legs
	bad.DestinationAmountCents = 800
	code, _ = call("apply", map[int]ledger.TransferLegs{2: bad})
	require.Equal(t, http.StatusBadRequest, code)
	bad = legs
	bad.FeeTreatment = "unresolved"
	code, _ = call("apply", map[int]ledger.TransferLegs{2: bad})
	require.Equal(t, http.StatusBadRequest, code)
	code, raw = call("account-plan", map[int]ledger.TransferLegs{2: legs})
	require.Equal(t, http.StatusOK, code, string(raw))
	plan = wacaiAccountPlan{}
	require.NoError(t, json.Unmarshal(raw, &plan))
	require.Zero(t, plan.UnresolvedCount)
	code, raw = call("apply", map[int]ledger.TransferLegs{2: legs})
	require.Equal(t, http.StatusCreated, code, string(raw))
	var result importCommitResponse
	require.NoError(t, json.Unmarshal(raw, &result))
	require.Equal(t, 1, result.ImportedCount)
	require.Equal(t, legs, *result.Entries[0].TransferLegs)
	code, raw = call("apply", map[int]ledger.TransferLegs{2: legs})
	require.Equal(t, http.StatusOK, code, string(raw))
	require.NoError(t, json.Unmarshal(raw, &result))
	require.Equal(t, legs, *result.Entries[0].TransferLegs)
}

func TestWacaiDistinctDestinationAmountsDoNotCollapseAcrossBatches(t *testing.T) {
	service := ledger.NewService()
	router, cfg := testEntryRouter(t, service, "user-owner")
	cookie := loginSeededUser(t, router, cfg, "user-owner")
	header := "date,type,amount,currency,account,category,book,note\n"
	importRow := func(name, credit string, creditCents int64) importCommitResponse {
		csv := header + "2026-07-01,transfer,72.00,CNY,\"Synthetic source:-72,Synthetic destination:+" + credit + "\",,Household,synthetic same\n"
		body, ctype := multipartImportBody(t, name, csv)
		req := httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
		req.Header.Set("Content-Type", ctype)
		req.AddCookie(cookie)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
		var batch importsvc.Batch
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &batch))
		legs := ledger.TransferLegs{SourceAmountCents: 7200, SourceCurrency: "CNY", DestinationAmountCents: creditCents, DestinationCurrency: "USD", ReportingAmountCents: creditCents, ReportingCurrency: "USD", FeeTreatment: "none"}
		data, err := json.Marshal(wacaiAccountPlanRequest{SourceHash: batch.SourceHash, TransferLegMappings: map[int]ledger.TransferLegs{2: legs}})
		require.NoError(t, err)
		req = httptest.NewRequest(http.MethodPost, "/api/v1/books/book-household/imports/"+batch.ID+"/apply", bytes.NewReader(data))
		req.AddCookie(cookie)
		rec = httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
		var result importCommitResponse
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &result))
		return result
	}
	a := importRow("first.csv", "10", 1000)
	b := importRow("second.csv", "11", 1100)
	require.Equal(t, 1, a.ImportedCount)
	require.Equal(t, 1, b.ImportedCount, "different immutable destination amounts are different upstream transactions")
	require.NotEqual(t, a.Entries[0].ID, b.Entries[0].ID)
	require.Equal(t, int64(1000), a.Entries[0].TransferLegs.DestinationAmountCents)
	require.Equal(t, int64(1100), b.Entries[0].TransferLegs.DestinationAmountCents)
	both := header + "2026-07-01,transfer,72.00,CNY,\"Synthetic source:-72,Synthetic destination:+11\",,Household,synthetic same\n" + "2026-07-01,transfer,72.00,CNY,\"Synthetic source:-72,Synthetic destination:+10\",,Household,synthetic same\n"
	body, ctype := multipartImportBody(t, "overlap.csv", both)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
	req.Header.Set("Content-Type", ctype)
	req.AddCookie(cookie)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusCreated, rec.Code)
	var batch importsvc.Batch
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &batch))
	req = httptest.NewRequest(http.MethodPost, "/api/v1/books/book-household/imports/"+batch.ID+"/apply", bytes.NewBufferString(`{"sourceHash":"`+batch.SourceHash+`"}`))
	req.AddCookie(cookie)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	var overlap importCommitResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &overlap))
	require.Zero(t, overlap.ImportedCount)
	require.Equal(t, 2, overlap.SkippedCount)
}

func TestWacaiLegacyOccurrenceFamilyRequiresExplicitReconciliation(t *testing.T) {
	service := ledger.NewService()
	router, cfg := testEntryRouter(t, service, "user-owner")
	cookie := loginSeededUser(t, router, cfg, "user-owner")
	csv := "date,type,amount,currency,account,category,book,note\n2026-07-01,transfer,72.00,CNY,\"Synthetic source:-72,Synthetic destination:+10\",,Household,synthetic transfer\n"
	body, ctype := multipartImportBody(t, "synthetic-legacy.csv", csv)
	req := httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
	req.Header.Set("Content-Type", ctype)
	req.AddCookie(cookie)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusCreated, rec.Code)
	var batch importsvc.Batch
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &batch))
	legacy := importsvc.WacaiRowIdentities(batch.Rows)[2]
	prefix := legacy[:strings.LastIndex(legacy, ":")]
	actor := ledger.Actor{UserID: "user-owner"}
	accounts, err := service.ListAccounts(context.Background(), ledger.ListAccountsRequest{Actor: actor})
	require.NoError(t, err)
	require.NotEmpty(t, accounts.Items)
	subject, err := service.CreateBookSubject(context.Background(), ledger.CreateBookSubjectRequest{Actor: actor, BookID: "book-household", Name: "Legacy source fixture"})
	require.NoError(t, err)
	old, err := service.CreateEntry(context.Background(), ledger.CreateEntryRequest{Actor: actor, BookID: "book-household", SubjectID: subject.ID, AccountID: accounts.Items[0].ID, Type: ledger.EntryTypeExpense, AmountCents: 100, TransactionCurrency: accounts.Items[0].Currency, OccurredAt: time.Now().UTC(), ImportIdentity: prefix + ":2"})
	require.NoError(t, err)
	require.NotEmpty(t, old.ID)
	req = httptest.NewRequest(http.MethodPost, "/api/v1/books/book-household/imports/"+batch.ID+"/account-plan", bytes.NewBufferString(`{"sourceHash":"`+batch.SourceHash+`"}`))
	req.AddCookie(cookie)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusOK, rec.Code, rec.Body.String())
	var plan wacaiAccountPlan
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &plan))
	require.Equal(t, []int{2}, plan.MonetaryReviewRows)
	require.Equal(t, "legacy_identity_conflict", plan.MonetaryReviewReasons[2])
	require.Empty(t, plan.TransferReviews)
	before, err := service.ListEntries(context.Background(), ledger.ListEntriesRequest{Actor: actor, BookID: "book-household"})
	require.NoError(t, err)
	req = httptest.NewRequest(http.MethodPost, "/api/v1/books/book-household/imports/"+batch.ID+"/apply", bytes.NewBufferString(`{"sourceHash":"`+batch.SourceHash+`"}`))
	req.AddCookie(cookie)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusBadRequest, rec.Code)
	after, err := service.ListEntries(context.Background(), ledger.ListEntriesRequest{Actor: actor, BookID: "book-household"})
	require.NoError(t, err)
	require.Equal(t, before.Total, after.Total)
}
