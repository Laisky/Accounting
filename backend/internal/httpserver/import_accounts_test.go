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
	require.Equal(t, []string{"Self"}, batch.Detected.Members)
	require.Len(t, batch.Rows, 2)
	require.Empty(t, batch.Rows[0].Member)
	require.Equal(t, "Synthetic payer A", batch.Rows[0].PayerPayee)
	require.Equal(t, "Synthetic merchant", batch.Rows[0].Merchant)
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
