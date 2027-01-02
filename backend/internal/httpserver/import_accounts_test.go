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

func TestWacaiAccountPlanAutomaticallyResolvesExactUnassignedSides(t *testing.T) {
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
	code, _ := call("account-plan", nil)
	require.Equal(t, http.StatusOK, code)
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
	require.Zero(t, plan.UnresolvedCount)
	require.Equal(t, 3, plan.AutomaticUnassignedCount)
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
	code, raw = call("apply", nil)
	require.Equal(t, http.StatusCreated, code, string(raw))
	var result importCommitResponse
	require.NoError(t, json.Unmarshal(raw, &result))
	require.Equal(t, 4, result.ImportedCount)
	require.Zero(t, result.SkippedCount)
	accounts, err := service.ListAccounts(context.Background(), ledger.ListAccountsRequest{Actor: actor, Page: 1, PageSize: 100})
	require.NoError(t, err)
	source := accountIDByNameCurrency(accounts.Items, "Wacai Unspecified source (USD)", "USD")
	destination := accountIDByNameCurrency(accounts.Items, "Wacai Unspecified destination (USD)", "USD")
	require.NotEmpty(t, source)
	require.NotEmpty(t, destination)
	require.NotEqual(t, source, destination)
	require.Equal(t, source, result.Entries[1].AccountID)
	require.Equal(t, destination, result.Entries[2].DestinationAccountID)
	require.Equal(t, source, result.Entries[3].AccountID)
	require.EqualValues(t, 800, result.Entries[2].AmountCents)
	require.EqualValues(t, 300, result.Entries[3].AmountCents)
	require.Equal(t, "USD", result.Entries[2].TransactionCurrency)
	require.Equal(t, "USD", result.Entries[3].TransactionCurrency)
	require.NotEqual(t, result.Entries[2].AccountID, result.Entries[2].DestinationAccountID)
	code, raw = call("apply", mappings)
	require.Equal(t, http.StatusOK, code, string(raw))
	require.NoError(t, json.Unmarshal(raw, &result))
	require.Equal(t, 4, result.ImportedCount)
	require.Zero(t, result.SkippedCount)
}

func TestWacaiAccountPlanRequiresExplicitCrossLedgerAndCurrency(t *testing.T) {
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
	// Two equally eligible exact local USD accounts are genuinely ambiguous;
	// a different currency or foreign ledger is not an automatic match.
	for range 2 {
		_, err := service.CreateAccount(context.Background(), ledger.CreateAccountRequest{Actor: actor, GroupID: group.ID, Name: "Synthetic collision", Type: ledger.AccountTypeCash, Currency: "USD", SharedBookIDs: []string{"book-household"}})
		require.NoError(t, err)
	}

	row := importsvc.PreviewRow{RowNumber: 2, Type: "expense", Account: "Synthetic collision", Currency: "USD", Amount: "5", OccurredAt: "2026-07-01"}
	batch := importsvc.Batch{Rows: []importsvc.PreviewRow{row}}
	plan, err := planWacaiAccounts(context.Background(), service, actor, "book-household", batch, batch.Rows, nil)
	require.NoError(t, err)
	require.Equal(t, 1, plan.UnresolvedCount)
	require.Equal(t, "ambiguous_account", plan.Requirements[0].Reason)
	key := plan.Requirements[0].Key
	explicit, err := planWacaiAccounts(context.Background(), service, actor, "book-household", batch, batch.Rows, map[string]string{key: first.ID})
	require.NoError(t, err)
	require.Zero(t, explicit.UnresolvedCount)
	require.Equal(t, first.ID, explicit.rows[2].source.id)
	require.NoError(t, service.SaveImportAccountMappings(context.Background(), actor, "book-household", map[string]string{key: first.ID}))
	// The explicit prior decision is allowed; an unrelated automatic source name still cannot pool a foreign-book wallet.
	otherRow := row
	otherRow.Account = "Only in other ledger"
	onlyOther, err := service.CreateAccount(context.Background(), ledger.CreateAccountRequest{Actor: actor, GroupID: group.ID, Name: otherRow.Account, Type: ledger.AccountTypeCash, Currency: "USD", SharedBookIDs: []string{foreign.ID}})
	require.NoError(t, err)
	otherBatch := importsvc.Batch{Rows: []importsvc.PreviewRow{otherRow}}
	automatic, err := planWacaiAccounts(context.Background(), service, actor, "book-household", otherBatch, otherBatch.Rows, nil)
	require.NoError(t, err)
	require.NotEqual(t, onlyOther.ID, automatic.rows[2].source.id)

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
	require.Equal(t, "Self", batch.Rows[0].Member)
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
	var sourceMeta wacaiEntrySourceMetadata
	require.NoError(t, json.Unmarshal([]byte(result.Entries[0].RawSource), &sourceMeta))
	require.Equal(t, "Self", sourceMeta.SourceSubject)
	require.Empty(t, sourceMeta.Member)
	require.Equal(t, []string{"Self"}, sourceMeta.Participants)

	list, err := service.ListBookSubjects(context.Background(), ledger.ListBookSubjectsRequest{Actor: ledger.Actor{UserID: "user-owner"}, BookID: "book-household", PageSize: 100})
	require.NoError(t, err)
	subject := findFixtureSubject(t, list.Items, result.Entries[0].SubjectID)
	require.Equal(t, "Self", subject.Name)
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
	require.Equal(t, []int{3, 4}, plan.MonetaryReviewRows)
	require.Equal(t, map[int]string{3: "invalid_amount", 4: "invalid_amount"}, plan.MonetaryReviewReasons)
	require.Equal(t, 2, plan.UnresolvedCount)
	require.Equal(t, 1, plan.InformationalZeroCount)
	require.Equal(t, 4, plan.CandidateCount)
	require.Len(t, plan.rows, 2)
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
	require.Zero(t, plan.UnresolvedCount)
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
	require.Zero(t, plan.UnresolvedCount)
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
	legs := ledger.TransferLegs{SourceAmountCents: 7200, SourceCurrency: "CNY", DestinationAmountCents: 1000, DestinationCurrency: "USD", ReportingAmountCents: ledger.ReportingAmount(1000), ReportingCurrency: "USD", FeeTreatment: "none", ValuationStatus: "known"}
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
		legs := ledger.TransferLegs{SourceAmountCents: 7200, SourceCurrency: "CNY", DestinationAmountCents: creditCents, DestinationCurrency: "USD", ReportingAmountCents: ledger.ReportingAmount(creditCents), ReportingCurrency: "USD", FeeTreatment: "none", ValuationStatus: "known"}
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

// TestWacaiAutomaticSourceEvidencePlan reproduces exact signed native legs,
// source refunds, and zero history which previously required manual review.
func TestWacaiAutomaticSourceEvidencePlan(t *testing.T) {
	service := ledger.NewService()
	actor := ledger.Actor{UserID: "user-owner"}
	schema := importsvc.DetectedSchema{Columns: map[string]string{"account": "account", "currency": "currency", "amount": "amount", "type": "type"}}
	rows := []importsvc.PreviewRow{
		{RowNumber: 2, Type: "transfer", Amount: "72.00", Currency: "CNY", OccurredAt: "2026-07-01", Raw: map[string]string{"account": "Source:-72,Destination USD:+10", "currency": "CNY"}},
		{RowNumber: 3, Type: "expense", Amount: "-12.30", Currency: "USD", OccurredAt: "2026-07-02", Account: "Cash"},
		{RowNumber: 4, Type: "expense", Amount: "0.00", Currency: "USD", OccurredAt: "2026-07-03"},
		{RowNumber: 5, Type: "transfer", Amount: "0", Currency: "USD", OccurredAt: "2026-07-04"},
		{RowNumber: 6, Type: "expense", Amount: "1.00", Currency: "USD", OccurredAt: "2026-07-05"},
	}
	plan, err := planWacaiAccounts(context.Background(), service, actor, "book-household", importsvc.Batch{DetectedSchema: schema, Rows: rows}, rows, nil)
	require.NoError(t, err)
	require.Zero(t, plan.UnresolvedCount)
	require.Empty(t, plan.MonetaryReviewRows)
	require.Len(t, plan.rows, 5)
}

// TestWacaiAutomaticMonetarySourceApply exercises the actual preview/plan/apply
// HTTP boundary with only synthetic values and verifies no silent source loss.
func TestWacaiAutomaticMonetarySourceApply(t *testing.T) {
	service := ledger.NewService()
	actor := ledger.Actor{UserID: "user-owner"}
	router, cfg := testEntryRouter(t, service, "user-owner")
	cookie := loginSeededUser(t, router, cfg, "user-owner")
	const header = "date,type,amount,currency,account,category,book,note\n"
	const native = "2026-07-01,transfer,72.00,CNY,\"Source CNY:-72,Destination USD:+10\",,Household,known destination\n"
	const refund = "2026-07-05,expense,-12.30,USD,Cash,Groceries,Household,refund\n"
	const informational = "2026-07-06,expense,0.00,USD,,Groceries,Household,zero expense\n"
	const blank = "2026-07-09,expense,1.00,USD,,Groceries,Household,ordinary unspecified\n"
	preview := func(csv string) importsvc.Batch {
		t.Helper()
		body, ctype := multipartImportBody(t, "synthetic-monetary.csv", csv)
		req := httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
		req.Header.Set("Content-Type", ctype)
		req.AddCookie(cookie)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
		var batch importsvc.Batch
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &batch))
		require.Zero(t, batch.ErrorCount)
		return batch
	}
	call := func(batch importsvc.Batch, route string, expected int) []byte {
		t.Helper()
		payload, err := json.Marshal(wacaiAccountPlanRequest{SourceHash: batch.SourceHash})
		require.NoError(t, err)
		req := httptest.NewRequest(http.MethodPost, "/api/v1/books/book-household/imports/"+batch.ID+"/"+route, bytes.NewReader(payload))
		req.AddCookie(cookie)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		require.Equal(t, expected, rec.Code, rec.Body.String())
		return rec.Body.Bytes()
	}
	full := header + native +
		"2026-07-02,transfer,10.00,USD,\"Source USD:-10,Destination CAD:+13\",,Household,known source\n" +
		"2026-07-03,transfer,10.00,CAD,\"Source CAD:-10,Destination CNY:+50\",,Household,unknown fx\n" +
		"2026-07-04,transfer,10.00,CNY,\"Source CNY:-10,Other CNY:+8\",,Household,unknown same-currency\n" +
		refund + informational +
		"2026-07-07,income,0.00,USD,Cash,Salary,Household,zero income\n" +
		"2026-07-08,transfer,0.00,USD,Cash:-0,,Household,zero transfer\n" +
		blank
	batch := preview(full)
	var plan wacaiAccountPlan
	require.NoError(t, json.Unmarshal(call(batch, "account-plan", http.StatusOK), &plan))
	require.Zero(t, plan.UnresolvedCount)
	require.Empty(t, plan.MonetaryIssues)
	require.Equal(t, 4, plan.AutomaticTransferCount)
	require.Equal(t, 1, plan.AutomaticRefundCount)
	require.Equal(t, 3, plan.InformationalZeroCount)
	var result importCommitResponse
	require.NoError(t, json.Unmarshal(call(batch, "apply", http.StatusCreated), &result))
	require.Equal(t, 9, result.ImportedCount)
	require.Zero(t, result.SkippedCount)
	require.Equal(t, 4, result.AutomaticTransferCount)
	require.Equal(t, 1, result.AutomaticRefundCount)
	require.Equal(t, 3, result.InformationalZeroCount)
	byNote := map[string]ledger.Entry{}
	for _, entry := range result.Entries {
		byNote[entry.Note] = entry
		require.Equal(t, actor.UserID, entry.CreatorUserID)
		require.NotEmpty(t, entry.SubjectID)
	}
	for _, name := range []string{"known destination", "known source"} {
		entry := byNote[name]
		require.NotNil(t, entry.TransferLegs)
		require.Equal(t, "known", entry.TransferLegs.ValuationStatus)
		require.Equal(t, int64(1000), *entry.TransferLegs.ReportingAmountCents)
		require.Equal(t, "unclassified", entry.TransferLegs.FeeTreatment)
	}
	require.Equal(t, int64(7200), byNote["known destination"].TransferLegs.SourceAmountCents)
	require.Equal(t, int64(1000), byNote["known destination"].TransferLegs.DestinationAmountCents)
	for _, name := range []string{"unknown fx", "unknown same-currency"} {
		entry := byNote[name]
		require.NotNil(t, entry.TransferLegs)
		require.Equal(t, "unknown", entry.TransferLegs.ValuationStatus)
		require.Nil(t, entry.TransferLegs.ReportingAmountCents)
		require.Equal(t, "unclassified", entry.TransferLegs.FeeTreatment)
	}
	r := byNote["refund"]
	require.Equal(t, ledger.EntryTypeRefund, r.Type)
	require.Equal(t, int64(1230), r.AmountCents)
	categories, err := service.ListCategories(context.Background(), ledger.ListCategoriesRequest{Actor: actor, BookID: "book-household", PageSize: 100})
	require.NoError(t, err)
	require.Equal(t, categoryIDByPathDirection(categories.Items, "Food & Dining/Groceries", ledger.CategoryDirectionExpense), r.CategoryID)
	var meta wacaiEntrySourceMetadata
	require.NoError(t, json.Unmarshal([]byte(r.RawSource), &meta))
	require.Equal(t, "expense", meta.SourceType)
	require.Equal(t, "-12.30", meta.SourceAmount)
	for _, name := range []string{"zero expense", "zero income", "zero transfer"} {
		entry := byNote[name]
		require.True(t, entry.Informational)
		require.Zero(t, entry.AmountCents)
		require.Nil(t, entry.TransferLegs)
	}
	require.Empty(t, byNote["zero expense"].AccountID)
	require.Empty(t, byNote["zero transfer"].DestinationAccountID)
	ordinary := byNote["ordinary unspecified"]
	require.NotEmpty(t, ordinary.AccountID)
	require.NoError(t, json.Unmarshal([]byte(ordinary.RawSource), &meta))
	require.Empty(t, meta.SourceAccount)
	accounts, err := service.ListAccounts(context.Background(), ledger.ListAccountsRequest{Actor: actor, PageSize: 100})
	require.NoError(t, err)
	require.Equal(t, ordinary.AccountID, accountIDByNameCurrency(accounts.Items, "Wacai Unspecified source (USD)", "USD"))
	// Reordered overlap retains all previously applied identities, imports one
	// new exact transfer and no duplicate informational or refund record.
	overlap := preview(header + refund + native + informational + blank + "2026-07-10,transfer,80.00,CNY,\"Source CNY:-80,Destination USD:+11\",,Household,new native\n")
	plan = wacaiAccountPlan{}
	require.NoError(t, json.Unmarshal(call(overlap, "account-plan", http.StatusOK), &plan))
	require.Equal(t, 1, plan.CandidateCount)
	require.Equal(t, 1, plan.AutomaticTransferCount)
	result = importCommitResponse{}
	require.NoError(t, json.Unmarshal(call(overlap, "apply", http.StatusCreated), &result))
	require.Equal(t, 1, result.ImportedCount)
	require.Equal(t, 4, result.SkippedCount)
	require.Equal(t, 1, result.AutomaticTransferCount)
	require.Zero(t, result.AutomaticRefundCount)
	require.Zero(t, result.InformationalZeroCount)
	result = importCommitResponse{}
	require.NoError(t, json.Unmarshal(call(batch, "apply", http.StatusOK), &result))
	require.Equal(t, 9, result.ImportedCount)
	require.Equal(t, 3, result.InformationalZeroCount)
}

func TestWacaiCurrencyMarkersAndUnresolvedEvidence(t *testing.T) {
	for _, test := range []struct {
		label, currency string
		conflict        bool
	}{
		{"Wallet CAD", "CAD", false}, {"CADENCE", "", false}, {"USD123", "", false}, {"Wallet (RMB)", "CNY", false},
		{"加拿大元钱包", "CAD", false}, {"加币(CAD)", "CAD", false}, {"人民币钱包", "CNY", false}, {"美元钱包", "USD", false}, {"欧元账户", "EUR", false},
		{"USD/CAD", "", true}, {"美元 CAD", "", true},
	} {
		currency, conflict := wacaiCurrencyMarker(test.label)
		require.Equal(t, test.currency, currency, test.label)
		require.Equal(t, test.conflict, conflict, test.label)
	}
	service := ledger.NewService()
	actor := ledger.Actor{UserID: "user-owner"}
	schema := importsvc.DetectedSchema{Columns: map[string]string{"account": "account", "currency": "currency", "type": "type", "amount": "amount"}}
	rows := []importsvc.PreviewRow{
		{RowNumber: 2, Type: "transfer", Amount: "10", Currency: "USD", OccurredAt: "2026-07-01", Raw: map[string]string{"account": "Source:-10,Destination CAD USD:+8", "currency": "USD", "type": "转账", "amount": "10.00"}, Note: "conflicting marker"},
		{RowNumber: 3, Type: "transfer", Amount: "0", Currency: "USD", OccurredAt: "2026-07-02", Raw: map[string]string{"account": "Source:-10,Destination:+10", "currency": "USD"}},
		{RowNumber: 4, Type: "transfer", Amount: "10", Currency: "USD", OccurredAt: "2026-07-03", Raw: map[string]string{"account": "Source CNY:-10,Destination USD:+10", "currency": "USD"}},
		{RowNumber: 5, Type: "transfer", Amount: "10", Currency: "USD", OccurredAt: "2026-07-04", Raw: map[string]string{"account": "Source:-11,Destination CAD:+8", "currency": "USD"}},
	}
	plan, err := planWacaiAccounts(context.Background(), service, actor, "book-household", importsvc.Batch{DetectedSchema: schema, Rows: rows}, rows, nil)
	require.NoError(t, err)
	require.Equal(t, 4, plan.UnresolvedCount)
	require.Len(t, plan.MonetaryIssues, 4)
	require.Empty(t, plan.rows)
	require.Equal(t, "转账", plan.MonetaryIssues[0].SourceType)
	require.Equal(t, "10.00", plan.MonetaryIssues[0].SourceAmount)
	require.Equal(t, "conflicting marker", plan.MonetaryIssues[0].Note)
	require.Equal(t, "manual_review", plan.MonetaryIssues[0].Action)
	require.Equal(t, "zero_conflicts_with_native_legs", plan.MonetaryReviewReasons[3])
	require.Zero(t, plan.InformationalZeroCount)
	// Existing exact scope-local account currency is NOT immutable Wacai evidence.
	group, err := service.CreateAccountGroup(context.Background(), ledger.CreateAccountGroupRequest{Actor: actor, Name: "Synthetic test accounts"})
	require.NoError(t, err)
	wallet, err := service.CreateAccount(context.Background(), ledger.CreateAccountRequest{Actor: actor, GroupID: group.ID, Name: "Known destination", Currency: "CAD", Type: ledger.AccountTypeCash, SharedBookIDs: []string{"book-household"}})
	require.NoError(t, err)
	row := importsvc.PreviewRow{RowNumber: 2, Type: "transfer", Amount: "10", Currency: "USD", OccurredAt: "2026-07-01", Raw: map[string]string{"account": "Cash:-10,Known destination:+8", "currency": "USD"}}
	plan, err = planWacaiAccounts(context.Background(), service, actor, "book-household", importsvc.Batch{DetectedSchema: schema, Rows: []importsvc.PreviewRow{row}}, []importsvc.PreviewRow{row}, nil)
	require.NoError(t, err)
	require.Equal(t, 1, plan.UnresolvedCount)
	require.Zero(t, plan.AutomaticTransferCount)
	require.Len(t, plan.TransferReviews, 1)
	require.Empty(t, plan.rows)
	// Explicit operator selection remains available. No implicit use of a
	// mutable existing account to interpret unequal source amounts.
	legs := ledger.TransferLegs{SourceAmountCents: 1000, SourceCurrency: "USD", DestinationAmountCents: 800, DestinationCurrency: "CAD", ReportingCurrency: "USD", ReportingAmountCents: ledger.ReportingAmount(1000), ValuationStatus: "known", FeeTreatment: "unclassified"}
	plan, err = planWacaiAccounts(context.Background(), service, actor, "book-household", importsvc.Batch{DetectedSchema: schema, Rows: []importsvc.PreviewRow{row}}, []importsvc.PreviewRow{row}, nil, map[int]ledger.TransferLegs{2: legs})
	require.NoError(t, err)
	require.Zero(t, plan.UnresolvedCount)
	require.Zero(t, plan.AutomaticTransferCount)
	require.Equal(t, wallet.ID, plan.rows[2].destination.id)
	require.Equal(t, "CAD", plan.rows[2].transferLegs.DestinationCurrency)
	// An explicit USD marker does not infer a posting from the default CAD currency.
	// The existing exact physical account gains its USD native subbalance.
	wrong, err := service.CreateAccount(context.Background(), ledger.CreateAccountRequest{Actor: actor, GroupID: group.ID, Name: "Marked USD", Currency: "CAD", Type: ledger.AccountTypeCash, SharedBookIDs: []string{"book-household"}})
	require.NoError(t, err)
	marked := importsvc.PreviewRow{RowNumber: 2, Type: "transfer", Amount: "72", Currency: "CNY", OccurredAt: "2026-07-01", Raw: map[string]string{"account": "Source CNY:-72,Marked USD:+10", "currency": "CNY"}}
	plan, err = planWacaiAccounts(context.Background(), service, actor, "book-household", importsvc.Batch{DetectedSchema: schema, Rows: []importsvc.PreviewRow{marked}}, []importsvc.PreviewRow{marked}, nil)
	require.NoError(t, err)
	require.Zero(t, plan.UnresolvedCount)
	require.Equal(t, 1, plan.AutomaticTransferCount)
	require.Equal(t, wrong.ID, plan.rows[2].destination.id)
	require.Equal(t, "USD", plan.rows[2].destination.currency)
	created, err := materializeWacaiAccounts(context.Background(), service, actor, "book-household", plan)
	require.NoError(t, err)
	require.Equal(t, wrong.ID, created[2].destination.id)
	accounts, err := service.ListAccounts(context.Background(), ledger.ListAccountsRequest{Actor: actor, PageSize: 100})
	require.NoError(t, err)
	require.Equal(t, wrong.ID, accountIDByNameCurrency(accounts.Items, "Marked USD", "USD"))
}

func TestWacaiSingletonParticipantsExplicitPrecedenceAndOverlap(t *testing.T) {
	service := ledger.NewService()
	actor := ledger.Actor{UserID: "user-owner"}
	router, cfg := testEntryRouter(t, service, "user-owner")
	cookie := loginSeededUser(t, router, cfg, "user-owner")
	const header = "date,type,amount,currency,account,category,book,participants,note\n"
	const singleton = "2026-07-01,expense,1.00,USD,Cash,Groceries,Fixture,Family common,singleton\n"
	apply := func(csv string) importCommitResponse {
		t.Helper()
		body, ctype := multipartImportBody(t, "synthetic-participants.csv", csv)
		req := httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
		req.Header.Set("Content-Type", ctype)
		req.AddCookie(cookie)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
		var batch importsvc.Batch
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &batch))
		payload, err := json.Marshal(importCommitRequest{SourceHash: batch.SourceHash})
		require.NoError(t, err)
		req = httptest.NewRequest(http.MethodPost, "/api/v1/books/book-household/imports/"+batch.ID+"/apply", bytes.NewReader(payload))
		req.AddCookie(cookie)
		rec = httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
		var response importCommitResponse
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &response))
		return response
	}
	first := apply(header + singleton + "2026-07-02,expense,2,USD,Cash,Groceries,Fixture,Person A|Person B,multi\n")
	require.Equal(t, 2, first.ImportedCount)
	singletonID, multiID := first.Entries[0].SubjectID, first.Entries[1].SubjectID
	require.NotEqual(t, singletonID, multiID)
	overlap := apply(header + singleton + "2026-07-03,expense,3,USD,Cash,Groceries,Fixture,Family common,new singleton\n")
	require.Equal(t, 1, overlap.ImportedCount)
	require.Equal(t, 1, overlap.SkippedCount)
	require.Equal(t, singletonID, overlap.Entries[0].SubjectID)
	explicit := apply("date,type,amount,currency,account,category,book,member,participants,note\n" +
		"2026-07-04,expense,4,USD,Cash,Groceries,Fixture,Explicit subject,Family common,explicit\n" +
		"2026-07-05,expense,5,USD,Cash,Groceries,Fixture,,Family common,explicit blank\n")
	require.Equal(t, 2, explicit.ImportedCount)
	require.NotEqual(t, singletonID, explicit.Entries[0].SubjectID)
	require.Equal(t, multiID, explicit.Entries[1].SubjectID)
	subjects, err := service.ListBookSubjects(context.Background(), ledger.ListBookSubjectsRequest{Actor: actor, BookID: "book-household", PageSize: 100})
	require.NoError(t, err)
	for id, name := range map[string]string{singletonID: "Family common", multiID: "Unspecified", explicit.Entries[0].SubjectID: "Explicit subject"} {
		subject := findFixtureSubject(t, subjects.Items, id)
		require.Equal(t, name, subject.Name)
		require.Empty(t, subject.LinkedMemberUserID)
	}
	var meta wacaiEntrySourceMetadata
	require.NoError(t, json.Unmarshal([]byte(first.Entries[1].RawSource), &meta))
	require.Equal(t, []string{"Person A", "Person B"}, meta.Participants)
	require.Empty(t, meta.SourceSubject)
}

// TestWacaiTransferPlanIndependentOfExistingAccountCurrencies reproduces
// account-inventory-dependent native attribution in overlapping exports.
func TestWacaiTransferPlanIndependentOfExistingAccountCurrencies(t *testing.T) {
	ctx := context.Background()
	service := ledger.NewService()
	actor := ledger.Actor{UserID: "user-owner"}
	schema := importsvc.DetectedSchema{Columns: map[string]string{"account": "account", "currency": "currency"}}
	equal := importsvc.PreviewRow{RowNumber: 2, Type: "transfer", Amount: "10", Currency: "USD", OccurredAt: "2026-07-01", Raw: map[string]string{"account": "Cash:-10,Unmarked destination:+10", "currency": "USD"}}
	plan := func(row importsvc.PreviewRow) wacaiAccountPlan {
		t.Helper()
		p, err := planWacaiAccounts(ctx, service, actor, "book-household", importsvc.Batch{DetectedSchema: schema, Rows: []importsvc.PreviewRow{row}}, []importsvc.PreviewRow{row}, nil)
		require.NoError(t, err)
		return p
	}
	before := plan(equal)
	require.Zero(t, before.UnresolvedCount)
	require.Nil(t, before.rows[2].transferLegs)
	require.Equal(t, "USD", before.rows[2].destination.currency)
	group, err := service.CreateAccountGroup(ctx, ledger.CreateAccountGroupRequest{Actor: actor, Name: "Earlier overlapping import"})
	require.NoError(t, err)
	wallet, err := service.CreateAccount(ctx, ledger.CreateAccountRequest{Actor: actor, GroupID: group.ID, Name: "Unmarked destination", Currency: "CAD", Type: ledger.AccountTypeCash, SharedBookIDs: []string{"book-household"}})
	require.NoError(t, err)
	require.NotEmpty(t, wallet.ID)
	after := plan(equal)
	require.Zero(t, after.UnresolvedCount)
	require.Zero(t, after.AutomaticTransferCount)
	require.Nil(t, after.rows[2].transferLegs, "unmarked equal legs use only headline currency, unaffected by inventory")
	require.Equal(t, "USD", after.rows[2].destination.currency)
	require.Equal(t, wallet.ID, after.rows[2].destination.id)
	unequal := equal
	unequal.Raw = map[string]string{"account": "Cash:-10,Unmarked destination:+8", "currency": "USD"}
	review := plan(unequal)
	require.Equal(t, 1, review.UnresolvedCount)
	require.Zero(t, review.AutomaticTransferCount)
	require.Len(t, review.TransferReviews, 1)
	require.Empty(t, review.rows)
}

// TestWacaiTransferAttributionFullAndOverlappingOrders executes the same
// source history whole, then ordered and reverse overlapping slices. Inventory
// differences must not convert an ordinary equal transfer to explicit FX.
func TestWacaiTransferAttributionFullAndOverlappingOrders(t *testing.T) {
	const header = "date,type,amount,currency,account,category,book,note\n"
	const cad = "2026-07-01,expense,1.00,CAD,Unmarked destination,Groceries,Fixture,prior account\n"
	const equal = "2026-07-02,transfer,10.00,USD,\"Cash:-10,Unmarked destination:+10\",,Fixture,equal native\n"
	for _, mode := range []string{"full", "forward", "reverse"} {
		t.Run(mode, func(t *testing.T) {
			service := ledger.NewService()
			actor := ledger.Actor{UserID: "user-owner"}
			router, cfg := testEntryRouter(t, service, "user-owner")
			cookie := loginSeededUser(t, router, cfg, "user-owner")
			preview := func(csv string) importsvc.Batch {
				t.Helper()
				body, ctype := multipartImportBody(t, "synthetic-order.csv", csv)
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
			call := func(batch importsvc.Batch, route string, expected int) []byte {
				t.Helper()
				payload, err := json.Marshal(wacaiAccountPlanRequest{SourceHash: batch.SourceHash})
				require.NoError(t, err)
				req := httptest.NewRequest(http.MethodPost, "/api/v1/books/book-household/imports/"+batch.ID+"/"+route, bytes.NewReader(payload))
				req.AddCookie(cookie)
				rec := httptest.NewRecorder()
				router.ServeHTTP(rec, req)
				require.Equal(t, expected, rec.Code, rec.Body.String())
				return rec.Body.Bytes()
			}
			getPlan := func(batch importsvc.Batch, candidates, already int) {
				t.Helper()
				var plan wacaiAccountPlan
				require.NoError(t, json.Unmarshal(call(batch, "account-plan", http.StatusOK), &plan))
				require.Equal(t, candidates, plan.CandidateCount)
				require.Equal(t, already, plan.AlreadyImportedCount)
				require.Zero(t, plan.AutomaticTransferCount)
				require.Zero(t, plan.UnresolvedCount)
			}
			apply := func(batch importsvc.Batch, expected, imported, skipped, newly int, replayed bool) {
				t.Helper()
				var result importCommitResponse
				require.NoError(t, json.Unmarshal(call(batch, "apply", expected), &result))
				require.Equal(t, imported, result.ImportedCount)
				require.Equal(t, skipped, result.SkippedCount)
				require.Equal(t, newly, result.NewlyImportedCount)
				require.Equal(t, replayed, result.Replayed)
				require.Zero(t, result.AutomaticTransferCount)
			}
			var initial, complete importsvc.Batch
			switch mode {
			case "full":
				complete = preview(header + cad + equal)
				getPlan(complete, 2, 0)
				apply(complete, http.StatusCreated, 2, 0, 2, false)
			case "forward":
				initial = preview(header + cad)
				getPlan(initial, 1, 0)
				apply(initial, http.StatusCreated, 1, 0, 1, false)
				complete = preview(header + cad + equal)
				getPlan(complete, 1, 1)
				apply(complete, http.StatusCreated, 1, 1, 1, false)
			case "reverse":
				initial = preview(header + equal)
				getPlan(initial, 1, 0)
				apply(initial, http.StatusCreated, 1, 0, 1, false)
				complete = preview(header + equal + cad)
				getPlan(complete, 1, 1)
				apply(complete, http.StatusCreated, 1, 1, 1, false)
			}
			getPlan(complete, 0, 2)
			if mode == "full" {
				apply(complete, http.StatusOK, 2, 0, 0, true)
			} else {
				apply(complete, http.StatusOK, 1, 1, 0, true)
			}
			// Distinct all-overlap file has a new batch ID but no new source rows.
			allDuplicate := preview(header + strings.ReplaceAll(equal, "2026-07-02", "2026/07/02") + strings.ReplaceAll(cad, "2026-07-01", "2026/07/01"))
			require.NotEqual(t, complete.ID, allDuplicate.ID)
			getPlan(allDuplicate, 0, 2)
			apply(allDuplicate, http.StatusCreated, 0, 2, 0, false)
			apply(allDuplicate, http.StatusOK, 0, 2, 0, true)
			entries, err := service.ListEntries(context.Background(), ledger.ListEntriesRequest{Actor: actor, BookID: "book-household", PageSize: 100})
			require.NoError(t, err)
			var transfer ledger.Entry
			var prior ledger.Entry
			for _, entry := range entries.Entries {
				if entry.Note == "equal native" {
					require.Empty(t, transfer.ID)
					transfer = entry
				}
				if entry.Note == "prior account" {
					require.Empty(t, prior.ID)
					prior = entry
				}
			}
			require.NotEmpty(t, transfer.ID)
			require.NotEmpty(t, prior.ID)
			require.Nil(t, transfer.TransferLegs)
			require.Equal(t, "USD", transfer.TransactionCurrency)
			require.Equal(t, int64(1000), transfer.AmountCents)
			require.Equal(t, prior.AccountID, transfer.DestinationAccountID)
			require.Equal(t, "CAD", prior.AccountCurrency)
			require.Equal(t, "USD", transfer.AccountCurrency)
			accounts, err := service.ListAccounts(context.Background(), ledger.ListAccountsRequest{Actor: actor, PageSize: 100})
			require.NoError(t, err)
			require.Equal(t, transfer.DestinationAccountID, accountIDByNameCurrency(accounts.Items, "Unmarked destination", "USD"))
			require.Equal(t, prior.AccountID, accountIDByNameCurrency(accounts.Items, "Unmarked destination", "CAD"))
		})
	}
}

func TestWacaiHeaderOnlyPreviewAndPlanNoAction(t *testing.T) {
	service := ledger.NewService()
	actor := ledger.Actor{UserID: "user-owner"}
	router, cfg := testEntryRouter(t, service, "user-owner")
	cookie := loginSeededUser(t, router, cfg, "user-owner")
	body, ctype := multipartImportBody(t, "empty.csv", "date,type,amount,currency,account,category,book,note\n")
	req := httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
	req.Header.Set("Content-Type", ctype)
	req.AddCookie(cookie)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	var preview struct {
		importsvc.Batch
		TotalRows int `json:"totalRows"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &preview))
	require.Empty(t, preview.Rows)
	require.Zero(t, preview.TotalRows)
	require.Zero(t, preview.ErrorCount)
	call := func(route string, expected int) []byte {
		t.Helper()
		payload, err := json.Marshal(wacaiAccountPlanRequest{SourceHash: preview.SourceHash})
		require.NoError(t, err)
		req := httptest.NewRequest(http.MethodPost, "/api/v1/books/book-household/imports/"+preview.ID+"/"+route, bytes.NewReader(payload))
		req.AddCookie(cookie)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		require.Equal(t, expected, rec.Code, rec.Body.String())
		return rec.Body.Bytes()
	}
	var plan wacaiAccountPlan
	require.NoError(t, json.Unmarshal(call("account-plan", http.StatusOK), &plan))
	require.Zero(t, plan.CandidateCount)
	require.Zero(t, plan.AlreadyImportedCount)
	before, err := service.ListEntries(context.Background(), ledger.ListEntriesRequest{Actor: actor, BookID: "book-household"})
	require.NoError(t, err)
	call("apply", http.StatusBadRequest)
	after, err := service.ListEntries(context.Background(), ledger.ListEntriesRequest{Actor: actor, BookID: "book-household"})
	require.NoError(t, err)
	require.Equal(t, before, after)
	body, ctype = multipartImportBody(t, "empty.csv", "date,type,amount,currency,account,category,book,note\n")
	req = httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
	req.Header.Set("Content-Type", ctype)
	req.AddCookie(cookie)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusCreated, rec.Code)
	var replay importsvc.Batch
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &replay))
	require.Equal(t, preview.ID, replay.ID)
	require.Equal(t, importsvc.BatchStatusPreview, replay.Status)
	require.Equal(t, preview.UpdatedAt, replay.UpdatedAt)
}

// TestWacaiIndependentDestinationPlansShareOnlyAccountGroup reproduces the
// interleaving of two concurrent destination plans which both precede any
// uploader-level group creation. Their accounts must remain distinct while
// their reusable presentation group is created once.
func TestWacaiIndependentDestinationPlansShareOnlyAccountGroup(t *testing.T) {
	ctx := context.Background()
	actor := ledger.Actor{UserID: "user-owner"}
	service := ledger.NewService()
	a, err := service.CreateBook(ctx, ledger.CreateBookRequest{Actor: actor, Name: "Synthetic A", ReportingCurrency: "USD"})
	require.NoError(t, err)
	b, err := service.CreateBook(ctx, ledger.CreateBookRequest{Actor: actor, Name: "Synthetic B", ReportingCurrency: "USD"})
	require.NoError(t, err)
	rows := []importsvc.PreviewRow{{RowNumber: 2, Type: "expense", Amount: "1", Currency: "USD", OccurredAt: "2026-07-01", Book: "Source ledger"}}
	batch := importsvc.Batch{Rows: rows}
	planA, err := planWacaiAccounts(ctx, service, actor, a.ID, batch, rows, nil)
	require.NoError(t, err)
	require.Zero(t, planA.UnresolvedCount)
	planB, err := planWacaiAccounts(ctx, service, actor, b.ID, batch, rows, nil)
	require.NoError(t, err)
	require.Zero(t, planB.UnresolvedCount)
	// Both immutable source plans now have the same old account-group snapshot.
	// Materialize concurrently or sequentially with that snapshot: scope
	// separation must not leave duplicate global presentation groups.
	first, err := materializeWacaiAccounts(ctx, service, actor, a.ID, planA)
	require.NoError(t, err)
	second, err := materializeWacaiAccounts(ctx, service, actor, b.ID, planB)
	require.NoError(t, err)
	require.NotEqual(t, first[2].source.id, second[2].source.id)
	groups, err := service.ListAccountGroups(ctx, ledger.ListAccountGroupsRequest{Actor: actor, PageSize: 100})
	require.NoError(t, err)
	count := 0
	for _, group := range groups.Items {
		if group.Name == wacaiPlaceholderGroupName {
			count++
		}
	}
	require.Equal(t, 1, count, "stale per-ledger plans must not duplicate uploader-level group")
}
