package httpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	importsvc "github.com/Laisky/Accounting/backend/internal/imports"
	"github.com/Laisky/Accounting/backend/internal/ledger"
	"github.com/google/uuid"
	"github.com/stretchr/testify/require"
)

// TestRegisterRoutesImportPreviewRequiresSession verifies import preview requires authentication.
func TestRegisterRoutesImportPreviewRequiresSession(t *testing.T) {
	router, _ := testEntryRouter(t, ledger.NewService(), "user-owner")
	body, contentType := multipartImportBody(t, "wacai.csv", "date,type,amount\n2026-07-01,expense,12.30\n")

	req := httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
	req.Header.Set("Content-Type", contentType)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)

	require.Equal(t, http.StatusUnauthorized, rec.Code)
	require.Contains(t, rec.Body.String(), "authentication required")
}

// TestRegisterRoutesImportPreviewParsesCSV verifies Wacai CSV preview returns detected values and rows.
func TestRegisterRoutesImportPreviewParsesCSV(t *testing.T) {
	router, cfg := testEntryRouter(t, ledger.NewService(), "user-owner")
	body, contentType := multipartImportBody(t, "wacai.csv", "date,type,amount,currency,account,category,book,tags\n2026-07-01,expense,12.30,cny,Cash,Dining,Household,food|work\n")

	req := httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
	req.Header.Set("Content-Type", contentType)
	req.AddCookie(loginSeededUser(t, router, cfg, "user-owner"))
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)

	require.Equal(t, http.StatusCreated, rec.Code)

	var response importsvc.Batch
	err := json.Unmarshal(rec.Body.Bytes(), &response)
	require.NoError(t, err)
	require.NotEmpty(t, response.ID)
	require.Equal(t, "user-owner", response.UserID)
	require.Equal(t, "wacai", response.Source)
	require.Len(t, response.Rows, 1)
	require.Equal(t, "Cash", response.Rows[0].Account)
	require.Equal(t, []string{"Cash"}, response.Detected.Accounts)
	require.Equal(t, []string{"Dining"}, response.Detected.Categories)
	require.Equal(t, []string{"CNY"}, response.Detected.Currencies)
	require.Equal(t, []string{"food", "work"}, response.Detected.Tags)

	body, contentType = multipartImportBody(t, "wacai.csv", "date,type,amount,currency,account,category,book,tags\n2026-07-01,expense,12.30,cny,Cash,Dining,Household,food|work\n")
	req = httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
	req.Header.Set("Content-Type", contentType)
	req.AddCookie(loginSeededUser(t, router, cfg, "user-owner"))
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusCreated, rec.Code)

	var duplicate importsvc.Batch
	err = json.Unmarshal(rec.Body.Bytes(), &duplicate)
	require.NoError(t, err)
	require.Equal(t, response.ID, duplicate.ID)
	require.Equal(t, response.SourceHash, duplicate.SourceHash)
}

// TestRegisterRoutesImportPreviewRejectsInvalidInput verifies malformed uploads map to stable errors.
func TestRegisterRoutesImportPreviewRejectsInvalidInput(t *testing.T) {
	router, cfg := testEntryRouter(t, ledger.NewService(), "user-owner")
	sessionCookie := loginSeededUser(t, router, cfg, "user-owner")

	req := httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", bytes.NewBufferString(""))
	req.Header.Set("Content-Type", "multipart/form-data; boundary=missing")
	req.AddCookie(sessionCookie)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusBadRequest, rec.Code)

	body, contentType := multipartImportBody(t, "wacai.xlsx", "not csv")
	req = httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
	req.Header.Set("Content-Type", contentType)
	req.AddCookie(sessionCookie)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusBadRequest, rec.Code)
	require.Contains(t, rec.Body.String(), "invalid import input")
}

// TestRegisterRoutesImportApplyCreatesEntries verifies a preview batch can be applied into ledger entries.
func TestRegisterRoutesImportApplyCreatesEntries(t *testing.T) {
	service := ledger.NewService()
	router, cfg := testEntryRouter(t, service, "user-owner")
	sessionCookie := loginSeededUser(t, router, cfg, "user-owner")
	body, contentType := multipartImportBody(t, "wacai.csv", "date,type,amount,currency,account,category,book,merchant,note,tags\n2026-07-01,expense,12.30,usd,Cash,Groceries,Household,Market,Import lunch,food|work\n")

	req := httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
	req.Header.Set("Content-Type", contentType)
	req.AddCookie(sessionCookie)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusCreated, rec.Code)

	var batch importsvc.Batch
	err := json.Unmarshal(rec.Body.Bytes(), &batch)
	require.NoError(t, err)

	applyBody := bytes.NewBufferString(`{"sourceHash":"` + batch.SourceHash + `"}`)
	req = httptest.NewRequest(http.MethodPost, "/api/v1/books/book-household/imports/"+batch.ID+"/apply", applyBody)
	req.AddCookie(sessionCookie)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusCreated, rec.Code)

	var response struct {
		BatchID       string         `json:"batchId"`
		BookID        string         `json:"bookId"`
		Status        string         `json:"status"`
		ImportedCount int            `json:"importedCount"`
		SkippedCount  int            `json:"skippedCount"`
		Entries       []ledger.Entry `json:"entries"`
	}
	err = json.Unmarshal(rec.Body.Bytes(), &response)
	require.NoError(t, err)
	require.Equal(t, batch.ID, response.BatchID)
	require.Equal(t, "book-household", response.BookID)
	require.Equal(t, "applied", response.Status)
	require.Equal(t, 1, response.ImportedCount)
	require.Equal(t, 0, response.SkippedCount)
	require.Len(t, response.Entries, 1)
	importedID, err := uuid.Parse(response.Entries[0].ID)
	require.NoError(t, err)
	require.NotEqual(t, uuid.Nil, importedID)
	require.Equal(t, uuid.Version(7), importedID.Version())
	require.Equal(t, int64(1230), response.Entries[0].AmountCents)
	require.Equal(t, "USD", response.Entries[0].TransactionCurrency)
	require.Equal(t, "Market", response.Entries[0].Merchant)
	require.Equal(t, "Import lunch", response.Entries[0].Note)
	require.Equal(t, []string{"food", "work"}, response.Entries[0].Tags)

	entries, err := service.ListEntries(context.Background(), ledger.ListEntriesRequest{
		Actor:    ledger.Actor{UserID: "user-owner"},
		BookID:   "book-household",
		Page:     1,
		PageSize: 20,
	})
	require.NoError(t, err)
	require.Equal(t, 2, entries.Total)

	applyBody = bytes.NewBufferString(`{"sourceHash":"` + batch.SourceHash + `"}`)
	req = httptest.NewRequest(http.MethodPost, "/api/v1/books/book-household/imports/"+batch.ID+"/apply", applyBody)
	req.AddCookie(sessionCookie)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusOK, rec.Code)

	var replayed struct {
		BatchID       string         `json:"batchId"`
		BookID        string         `json:"bookId"`
		Status        string         `json:"status"`
		ImportedCount int            `json:"importedCount"`
		Entries       []ledger.Entry `json:"entries"`
	}
	err = json.Unmarshal(rec.Body.Bytes(), &replayed)
	require.NoError(t, err)
	require.Equal(t, batch.ID, replayed.BatchID)
	require.Equal(t, "book-household", replayed.BookID)
	require.Equal(t, "applied", replayed.Status)
	require.Equal(t, 1, replayed.ImportedCount)
	require.Len(t, replayed.Entries, 1)
	require.Equal(t, response.Entries[0].ID, replayed.Entries[0].ID)

	entries, err = service.ListEntries(context.Background(), ledger.ListEntriesRequest{
		Actor:    ledger.Actor{UserID: "user-owner"},
		BookID:   "book-household",
		Page:     1,
		PageSize: 20,
	})
	require.NoError(t, err)
	require.Equal(t, 2, entries.Total)
}

// TestRegisterRoutesImportApplyCreatesMissingReferences verifies Wacai apply supplements accounts and category trees.
func TestRegisterRoutesImportApplyCreatesMissingReferences(t *testing.T) {
	service := ledger.NewService()
	router, cfg := testEntryRouter(t, service, "user-owner")
	sessionCookie := loginSeededUser(t, router, cfg, "user-owner")
	body, contentType := multipartImportBody(t, "wacai.csv", strings.Join([]string{
		"date,type,amount,currency,account,category,book,note",
		"2026-07-01,expense,12.30,cad,New Wallet,Travel/Food,Household,Auto refs",
		"2026-07-02,transfer,5.00,cad,Source Wallet:-5.00，Target Wallet:+5.00,Transfer,Household,Move funds",
	}, "\n")+"\n")

	req := httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
	req.Header.Set("Content-Type", contentType)
	req.AddCookie(sessionCookie)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusCreated, rec.Code)

	var batch importsvc.Batch
	err := json.Unmarshal(rec.Body.Bytes(), &batch)
	require.NoError(t, err)
	require.Equal(t, []string{"New Wallet", "Source Wallet", "Target Wallet"}, batch.Detected.Accounts)

	applyBody := bytes.NewBufferString(`{"sourceHash":"` + batch.SourceHash + `"}`)
	req = httptest.NewRequest(http.MethodPost, "/api/v1/books/book-household/imports/"+batch.ID+"/apply", applyBody)
	req.AddCookie(sessionCookie)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusCreated, rec.Code)

	var response struct {
		ImportedCount int            `json:"importedCount"`
		SkippedCount  int            `json:"skippedCount"`
		Entries       []ledger.Entry `json:"entries"`
	}
	err = json.Unmarshal(rec.Body.Bytes(), &response)
	require.NoError(t, err)
	require.Equal(t, 2, response.ImportedCount)
	require.Equal(t, 0, response.SkippedCount)
	require.Len(t, response.Entries, 2)
	seenEntryIDs := map[string]struct{}{}
	for _, entry := range response.Entries {
		parsedID, parseErr := uuid.Parse(entry.ID)
		require.NoError(t, parseErr)
		require.Equal(t, uuid.Version(7), parsedID.Version())
		_, ok := seenEntryIDs[entry.ID]
		require.False(t, ok)
		seenEntryIDs[entry.ID] = struct{}{}
	}
	require.Equal(t, ledger.EntryTypeTransfer, response.Entries[1].Type)
	require.NotEmpty(t, response.Entries[1].DestinationAccountID)

	accounts, err := service.ListAccounts(context.Background(), ledger.ListAccountsRequest{
		Actor:    ledger.Actor{UserID: "user-owner"},
		Page:     1,
		PageSize: 100,
	})
	require.NoError(t, err)
	require.NotEmpty(t, accountIDByNameCurrency(accounts.Items, "New Wallet", "CAD"))
	require.NotEmpty(t, accountIDByNameCurrency(accounts.Items, "Source Wallet", "CAD"))
	require.NotEmpty(t, accountIDByNameCurrency(accounts.Items, "Target Wallet", "CAD"))

	categories, err := service.ListCategories(context.Background(), ledger.ListCategoriesRequest{
		Actor:    ledger.Actor{UserID: "user-owner"},
		BookID:   "book-household",
		Page:     1,
		PageSize: 100,
	})
	require.NoError(t, err)
	parentID := categoryIDByPathDirection(categories.Items, "Travel", ledger.CategoryDirectionExpense)
	require.NotEmpty(t, parentID)
	require.NotEmpty(t, categoryIDByPathDirection(categories.Items, "Travel/Food", ledger.CategoryDirectionExpense))
}

// TestWacaiCollectiveSubjectImportsWithoutUserMapping reproduces a source label
// that represents collective expenses rather than a registered account.
func TestWacaiCollectiveSubjectImportsWithoutUserMapping(t *testing.T) {
	service := ledger.NewService()
	router, cfg := testEntryRouter(t, service, "user-owner", "user-roommate")
	cookie := loginSeededUser(t, router, cfg, "user-owner")
	body, contentType := multipartImportBody(t, "wacai.csv", "date,type,amount,currency,account,category,book,member,note\n2026-07-01,expense,12.30,usd,Cash,Dining,Household,家庭公共,Shared lunch\n")
	req := httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
	req.Header.Set("Content-Type", contentType)
	req.AddCookie(cookie)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	var batch importsvc.Batch
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &batch))

	req = httptest.NewRequest(http.MethodPost, "/api/v1/books/book-household/imports/"+batch.ID+"/apply", bytes.NewBufferString(`{"sourceHash":"`+batch.SourceHash+`"}`))
	req.AddCookie(cookie)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())

	var response importCommitResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &response))
	require.Equal(t, 1, response.ImportedCount)
	require.Len(t, response.Entries, 1)
	require.Equal(t, "user-owner", response.Entries[0].CreatorUserID)
	require.NotEmpty(t, response.Entries[0].SubjectID)
	require.Contains(t, response.Entries[0].RawSource, "家庭公共")
	subjects, err := service.ListBookSubjects(context.Background(), ledger.ListBookSubjectsRequest{
		Actor: ledger.Actor{UserID: "user-owner"}, BookID: "book-household", Page: 1, PageSize: 100,
	})
	require.NoError(t, err)
	subject := findFixtureSubject(t, subjects.Items, response.Entries[0].SubjectID)
	require.Equal(t, "家庭公共", subject.Name)
	require.Empty(t, subject.LinkedMemberUserID)

	members, err := service.ListBookMembers(context.Background(), ledger.ListBookMembersRequest{
		Actor: ledger.Actor{UserID: "user-owner"}, BookID: "book-household", Page: 1, PageSize: 100,
	})
	require.NoError(t, err)
	require.NotContains(t, memberIDs(members.Items), "user-roommate")
}

// TestWacaiSubjectIdentityAcrossOverlapsAndSourceBooks verifies source labels
// remain independent from account membership and from each other.
func TestWacaiSubjectIdentityAcrossOverlapsAndSourceBooks(t *testing.T) {
	ctx := context.Background()
	service := ledger.NewService()
	actor := ledger.Actor{UserID: "user-owner"}
	router, cfg := testEntryRouter(t, service, "user-owner")
	cookie := loginSeededUser(t, router, cfg, "user-owner")
	bookID := "book-household"
	membersBefore, err := service.ListBookMembers(ctx, ledger.ListBookMembersRequest{Actor: actor, BookID: bookID, PageSize: 100})
	require.NoError(t, err)
	apply := func(csv string, mappings map[string]string, expectedCode int) importCommitResponse {
		t.Helper()
		body, contentType := multipartImportBody(t, "subject-fixture.csv", csv)
		req := httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
		req.Header.Set("Content-Type", contentType)
		req.AddCookie(cookie)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
		var batch importsvc.Batch
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &batch))
		request, err := json.Marshal(importCommitRequest{SourceHash: batch.SourceHash, SubjectMappings: mappings})
		require.NoError(t, err)
		req = httptest.NewRequest(http.MethodPost, "/api/v1/books/"+bookID+"/imports/"+batch.ID+"/apply", bytes.NewReader(request))
		req.AddCookie(cookie)
		rec = httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		require.Equal(t, expectedCode, rec.Code, rec.Body.String())
		var response importCommitResponse
		if expectedCode == http.StatusCreated || expectedCode == http.StatusOK {
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &response))
		}
		return response
	}
	header := "date,type,amount,currency,account,category,book,member,note\n"
	original := "2026-07-01,expense,12.30,usd,Cash,Dining,Household,Shared,original\n"
	first := apply(header+original+
		"2026-07-02,expense,12.30,usd,Cash,Dining,Household,shared,lowercase\n"+
		"2026-07-03,expense,12.30,usd,Cash,Dining,Other,Shared,other book\n"+
		"2026-07-04,expense,12.30,usd,Cash,Dining,Household,,blank\n"+
		"2026-07-05,expense,12.30,usd,Cash,Dining,Household,Unspecified,literal\n"+
		"2026-07-06,expense,12.30,usd,Cash,Dining,Household,Owner,same name as member\n", nil, http.StatusCreated)
	require.Equal(t, 6, first.ImportedCount)
	byNote := map[string]string{}
	for _, entry := range first.Entries {
		require.Equal(t, actor.UserID, entry.CreatorUserID)
		require.NotEmpty(t, entry.SubjectID)
		byNote[entry.Note] = entry.SubjectID
	}
	require.Len(t, byNote, 6)
	require.Len(t, uniqueFixtureSubjectIDs(byNote), 6)
	secondCSV := header + original + "2026-07-07,expense,20.00,USD,Cash,Dining,Household, Shared ,new overlap row\n"
	second := apply(secondCSV, nil, http.StatusCreated)
	require.Equal(t, 1, second.ImportedCount)
	require.Equal(t, 1, second.SkippedCount)
	require.Equal(t, byNote["original"], second.Entries[0].SubjectID)
	replay := apply(secondCSV, nil, http.StatusOK)
	require.Equal(t, second.ImportedCount, replay.ImportedCount)
	require.Equal(t, second.Entries[0].SubjectID, replay.Entries[0].SubjectID)

	subjects, err := service.ListBookSubjects(ctx, ledger.ListBookSubjectsRequest{Actor: actor, BookID: bookID, PageSize: 100})
	require.NoError(t, err)
	for _, id := range byNote {
		require.Empty(t, findFixtureSubject(t, subjects.Items, id).LinkedMemberUserID)
	}
	require.Equal(t, "Unspecified", findFixtureSubject(t, subjects.Items, byNote["blank"]).Name)
	require.Equal(t, "Unspecified", findFixtureSubject(t, subjects.Items, byNote["literal"]).Name)

	// Explicitly selecting an existing subject is not a membership grant.
	selected, err := service.CreateBookSubject(ctx, ledger.CreateBookSubjectRequest{Actor: actor, BookID: bookID, Name: "Mapped target"})
	require.NoError(t, err)
	mapped := apply(header+
		"2026-07-08,expense,12.30,usd,Cash,Dining,Household,Mapped,first map\n"+
		"2026-07-09,expense,12.30,usd,Cash,Dining,Other,Mapped,second source map\n", map[string]string{"Mapped": selected.ID}, http.StatusCreated)
	require.Equal(t, 2, mapped.ImportedCount)
	for _, entry := range mapped.Entries {
		require.Equal(t, selected.ID, entry.SubjectID)
		require.Equal(t, actor.UserID, entry.CreatorUserID)
	}
	later := apply(header+"2026-07-10,expense,12.30,usd,Cash,Dining,Household,Mapped,implicit reuse\n", nil, http.StatusCreated)
	require.Equal(t, selected.ID, later.Entries[0].SubjectID)

	// Repointing an existing mapping would silently alter attribution.
	conflictingCSV := header + "2026-07-11,expense,12.30,usd,Cash,Dining,Household,Mapped,conflicting map\n"
	apply(conflictingCSV, map[string]string{"Mapped": byNote["original"]}, http.StatusBadRequest)
	corrected := apply(conflictingCSV, nil, http.StatusCreated)
	require.Equal(t, selected.ID, corrected.Entries[0].SubjectID)

	other, err := service.CreateBook(ctx, ledger.CreateBookRequest{Actor: actor, Name: "Other synthetic ledger", ReportingCurrency: "USD"})
	require.NoError(t, err)
	foreign, err := service.CreateBookSubject(ctx, ledger.CreateBookSubjectRequest{Actor: actor, BookID: other.ID, Name: "Foreign target"})
	require.NoError(t, err)
	foreignCSV := header + "2026-07-12,expense,12.30,usd,Cash,Dining,Household,Foreign,foreign map\n"
	apply(foreignCSV, map[string]string{"Foreign": foreign.ID}, http.StatusNotFound)
	foreignCorrected := apply(foreignCSV, nil, http.StatusCreated)
	require.NotEqual(t, foreign.ID, foreignCorrected.Entries[0].SubjectID)

	membersAfter, err := service.ListBookMembers(ctx, ledger.ListBookMembersRequest{Actor: actor, BookID: bookID, PageSize: 100})
	require.NoError(t, err)
	require.Equal(t, membersBefore, membersAfter)
}

func uniqueFixtureSubjectIDs(byNote map[string]string) map[string]bool {
	out := make(map[string]bool, len(byNote))
	for _, id := range byNote {
		out[id] = true
	}
	return out
}

func findFixtureSubject(t *testing.T, subjects []ledger.BookSubject, id string) ledger.BookSubject {
	t.Helper()
	for _, subject := range subjects {
		if subject.ID == id {
			return subject
		}
	}
	t.Fatalf("subject not found: %s", id)
	return ledger.BookSubject{}
}

// TestRegisterRoutesImportApplyRejectsStaleHashAndUnmappedRows verifies apply fails closed for unsafe requests.
func TestRegisterRoutesImportApplyRejectsStaleHashAndUnmappedRows(t *testing.T) {
	router, cfg := testEntryRouter(t, ledger.NewService(), "user-owner")
	sessionCookie := loginSeededUser(t, router, cfg, "user-owner")
	body, contentType := multipartImportBody(t, "wacai.csv", "date,type,amount,currency,account,category,book,note\n2026-07-01,unsupported,12.30,usd,Missing,Groceries,Household,Import lunch\n")

	req := httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
	req.Header.Set("Content-Type", contentType)
	req.AddCookie(sessionCookie)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusCreated, rec.Code)

	var batch importsvc.Batch
	err := json.Unmarshal(rec.Body.Bytes(), &batch)
	require.NoError(t, err)

	req = httptest.NewRequest(http.MethodPost, "/api/v1/books/book-household/imports/"+batch.ID+"/apply", bytes.NewBufferString(`{"sourceHash":"stale"}`))
	req.AddCookie(sessionCookie)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusConflict, rec.Code)

	req = httptest.NewRequest(http.MethodPost, "/api/v1/books/book-household/imports/"+batch.ID+"/apply", bytes.NewBufferString(`{"sourceHash":"`+batch.SourceHash+`"}`))
	req.AddCookie(sessionCookie)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusBadRequest, rec.Code)
	require.Contains(t, rec.Body.String(), "invalid ledger input")
}

// memberIDs receives members and returns their user ids.
func memberIDs(members []ledger.BookMember) []string {
	ids := make([]string, 0, len(members))
	for _, member := range members {
		ids = append(ids, member.UserID)
	}

	return ids
}

// multipartImportBody receives file data and returns a multipart request body with content type.
func multipartImportBody(t *testing.T, filename string, content string) (*bytes.Buffer, string) {
	t.Helper()

	body := &bytes.Buffer{}
	writer := multipart.NewWriter(body)
	part, err := writer.CreateFormFile("file", filename)
	require.NoError(t, err)
	_, err = part.Write([]byte(content))
	require.NoError(t, err)
	err = writer.Close()
	require.NoError(t, err)

	return body, writer.FormDataContentType()
}

// TestWacaiIncrementalOverlapPreservesUserEdits reproduces an overlapping export rather than only exact-file replay.
func TestWacaiIncrementalOverlapPreservesUserEdits(t *testing.T) {
	service := ledger.NewService()
	router, cfg := testEntryRouter(t, service, "user-owner")
	cookie := loginSeededUser(t, router, cfg, "user-owner")
	apply := func(csv string) importCommitResponse {
		t.Helper()
		body, contentType := multipartImportBody(t, "wacai.csv", csv)
		req := httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
		req.Header.Set("Content-Type", contentType)
		req.AddCookie(cookie)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
		var batch importsvc.Batch
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &batch))
		req = httptest.NewRequest(http.MethodPost, "/api/v1/books/book-household/imports/"+batch.ID+"/apply", bytes.NewBufferString(`{"sourceHash":"`+batch.SourceHash+`"}`))
		req.AddCookie(cookie)
		rec = httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
		var response importCommitResponse
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &response))
		return response
	}
	header := "date,type,amount,currency,account,category,book,note\n"
	original := "2026-07-01,expense,12.30,usd,Cash,Groceries,Household,synthetic original\n"
	first := apply(header + original)
	require.Equal(t, 1, first.ImportedCount)
	note := "synthetic local correction"
	_, err := service.UpdateEntry(context.Background(), ledger.UpdateEntryRequest{
		Actor: ledger.Actor{UserID: "user-owner"}, BookID: "book-household", EntryID: first.Entries[0].ID, Note: &note,
	})
	require.NoError(t, err)
	second := apply(header + "2026-07-02,expense,20.00,USD,Cash,Groceries,Household,synthetic new\n" + original)
	require.Equal(t, 1, second.ImportedCount)
	require.Equal(t, 1, second.SkippedCount)
	// A reformatted distinct export containing only the already-recorded source row
	// is a successful no-op (including after a local deletion).
	require.NoError(t, service.DeleteEntry(context.Background(), ledger.Actor{UserID: "user-owner"}, "book-household", second.Entries[0].ID))
	noOp := apply(header + "2026/07/02,expense,20.0,USD,Cash,Groceries,Household,synthetic new\n")
	require.Equal(t, 0, noOp.ImportedCount)
	require.Equal(t, 1, noOp.SkippedCount)
	require.Equal(t, importsvc.DuplicateSourceRowReason, noOp.SkippedRows[0].Reason)
	// A user may retry a second identical source row in the same export: retain multiplicity.
	third := apply(header + original + original)
	require.Equal(t, 1, third.ImportedCount)
	require.Equal(t, 1, third.SkippedCount)
	require.NoError(t, service.DeleteEntry(context.Background(), ledger.Actor{UserID: "user-owner"}, "book-household", third.Entries[0].ID))
	entries, err := service.ListEntries(context.Background(), ledger.ListEntriesRequest{
		Actor: ledger.Actor{UserID: "user-owner"}, BookID: "book-household", Page: 1, PageSize: 100,
	})
	require.NoError(t, err)
	for _, entry := range entries.Entries {
		if entry.ID == first.Entries[0].ID {
			require.Equal(t, note, entry.Note)
		}
		require.NotEqual(t, "synthetic original", entry.Note)
	}
}

// TestFullWacaiPreviewSampleAppliesEveryStoredRow verifies the bounded HTTP
// representation never truncates the durable input or applied row count.
func TestFullWacaiPreviewSampleAppliesEveryStoredRow(t *testing.T) {
	service := ledger.NewService()
	router, cfg := testEntryRouter(t, service, "user-owner")
	cookie := loginSeededUser(t, router, cfg, "user-owner")
	const total = 801
	var csv strings.Builder
	csv.WriteString("date,type,amount,currency,account,category,book,member,note\n")
	for i := 0; i < total; i++ {
		fmt.Fprintf(&csv, "2026-07-01,expense,1.00,USD,Cash,Groceries,Household,Self,full-fixture-%d\n", i)
	}
	body, contentType := multipartImportBody(t, "full.csv", csv.String())
	req := httptest.NewRequest(http.MethodPost, "/api/v1/imports/wacai/preview", body)
	req.Header.Set("Content-Type", contentType)
	req.AddCookie(cookie)
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	var preview struct {
		importsvc.Batch
		TotalRows int `json:"totalRows"`
	}
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &preview))
	require.Equal(t, total, preview.TotalRows)
	require.Len(t, preview.Rows, maxImportPreviewResponseRows)
	req = httptest.NewRequest(http.MethodPost, "/api/v1/books/book-household/imports/"+preview.ID+"/apply", bytes.NewBufferString(`{"sourceHash":"`+preview.SourceHash+`"}`))
	req.AddCookie(cookie)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusCreated, rec.Code, rec.Body.String())
	var result importCommitResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &result))
	require.Equal(t, total, result.ImportedCount)
	require.Zero(t, result.SkippedCount)
	require.Equal(t, "full-fixture-800", result.Entries[len(result.Entries)-1].Note)
}

// accountIDByNameCurrency is a test-only fixture lookup; production must resolve explicit book-scoped mappings.
func accountIDByNameCurrency(accounts []ledger.Account, name, currency string) string {
	for _, account := range accounts {
		if account.Name == name && account.Currency == currency {
			return account.ID
		}
	}
	return ""
}
