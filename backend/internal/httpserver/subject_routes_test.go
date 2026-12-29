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

// TestBookSubjectsAreAttributionNotMembership exercises subject management and transaction ACLs through HTTP.
func TestBookSubjectsAreAttributionNotMembership(t *testing.T) {
	router, cfg := testEntryRouter(t, ledger.NewService(), "user-owner", "user-member", "user-viewer", "user-stranger")
	cookies := map[string]*http.Cookie{}
	for _, user := range []string{"user-owner", "user-member", "user-viewer", "user-stranger"} {
		cookies[user] = loginSeededUser(t, router, cfg, user)
	}
	call := func(user, method, path, body string, want int) map[string]any {
		t.Helper()
		req := httptest.NewRequest(method, "/api/v1"+path, bytes.NewBufferString(body))
		req.Header.Set("Content-Type", "application/json")
		if user != "" {
			req.AddCookie(cookies[user])
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		require.Equal(t, want, rec.Code, rec.Body.String())
		var out map[string]any
		if rec.Body.Len() > 0 {
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &out))
		}
		return out
	}
	subjects := "/books/book-household/subjects"
	call("", http.MethodGet, subjects, "", http.StatusUnauthorized)
	call("user-stranger", http.MethodGet, subjects, "", http.StatusForbidden)
	call("user-viewer", http.MethodPost, subjects, `{"name":"Household common"}`, http.StatusForbidden)
	call("user-member", http.MethodPost, subjects, `{"name":"Household common"}`, http.StatusForbidden)
	// Exact identifier must only resolve active existing ledger members, with indistinguishable failures.
	byEmail := call("user-owner", http.MethodPost, subjects, `{"name":"Alias by email","memberIdentifier":" USER-MEMBER@EXAMPLE.TEST "}`, http.StatusCreated)
	require.Equal(t, "user-member", byEmail["linkedMemberUserId"])
	byUID := call("user-owner", http.MethodPost, subjects, `{"name":"Alias by UID","memberIdentifier":"user-member"}`, http.StatusCreated)
	require.Equal(t, "user-member", byUID["linkedMemberUserId"])
	unknown := call("user-owner", http.MethodPost, subjects, `{"name":"Alias","memberIdentifier":"unknown@example.test"}`, http.StatusBadRequest)
	nonMember := call("user-owner", http.MethodPost, subjects, `{"name":"Alias","memberIdentifier":"user-stranger@example.test"}`, http.StatusBadRequest)
	require.Equal(t, unknown, nonMember)
	call("user-owner", http.MethodPost, subjects, `{"name":"Alias","memberIdentifier":"user-member","linkedMemberUserId":"user-owner"}`, http.StatusBadRequest)
	call("user-member", http.MethodPost, subjects, `{"name":"Alias","memberIdentifier":"user-owner"}`, http.StatusForbidden)
	call("user-stranger", http.MethodPost, subjects, `{"name":"Alias","memberIdentifier":"user-owner"}`, http.StatusForbidden)
	created := call("user-owner", http.MethodPost, subjects, `{"name":"Household common"}`, http.StatusCreated)
	subjectID, ok := created["id"].(string)
	require.True(t, ok)
	require.NotEmpty(t, subjectID)
	require.Equal(t, "Household common", created["name"])
	require.Empty(t, created["linkedMemberUserId"])
	page := call("user-viewer", http.MethodGet, subjects+"?page=1&page_size=100", "", http.StatusOK)
	require.NotEmpty(t, page["items"])

	path := subjects + "/" + subjectID
	linkedIdentifier := call("user-owner", http.MethodPatch, path, `{"memberIdentifier":"USER-MEMBER@example.test"}`, http.StatusOK)
	require.Equal(t, subjectID, linkedIdentifier["id"])
	require.Equal(t, "user-member", linkedIdentifier["linkedMemberUserId"])
	unknownPatch := call("user-owner", http.MethodPatch, subjects+"/nonexistent", `{"memberIdentifier":"unknown@example.test"}`, http.StatusBadRequest)
	foreignPatch := call("user-owner", http.MethodPatch, subjects+"/nonexistent", `{"memberIdentifier":"user-stranger"}`, http.StatusBadRequest)
	require.Equal(t, unknownPatch, foreignPatch)
	call("user-owner", http.MethodPatch, path, `{"memberIdentifier":"user-member","linkedMemberUserId":null}`, http.StatusBadRequest)
	// A link may only identify an existing ledger member, and must not grant access.
	call("user-owner", http.MethodPatch, path, `{"linkedMemberUserId":"user-stranger"}`, http.StatusBadRequest)
	call("user-stranger", http.MethodGet, subjects, "", http.StatusForbidden)
	call("user-owner", http.MethodPatch, path, `{"linkedMemberUserId":4}`, http.StatusBadRequest)
	linked := call("user-owner", http.MethodPatch, path, `{"linkedMemberUserId":"user-member"}`, http.StatusOK)
	require.Equal(t, "user-member", linked["linkedMemberUserId"])
	sameLink := call("user-owner", http.MethodPatch, path, `{"name":"Family common"}`, http.StatusOK)
	require.Equal(t, "user-member", sameLink["linkedMemberUserId"])
	unlinked := call("user-owner", http.MethodPatch, path, `{"linkedMemberUserId":null}`, http.StatusOK)
	require.Equal(t, subjectID, unlinked["id"])
	require.Empty(t, unlinked["linkedMemberUserId"])

	entries := "/books/book-household/entries"
	call("user-member", http.MethodPost, entries, `{"type":"expense","accountId":"acct-shared-card","amountCents":1200,"transactionCurrency":"USD","occurredAt":"2026-07-01T20:00:00Z"}`, http.StatusBadRequest)
	other := call("user-owner", http.MethodPost, "/books", `{"name":"Separate ledger","reportingCurrency":"USD"}`, http.StatusCreated)
	otherSubjects := "/books/" + other["id"].(string) + "/subjects"
	unrelated := call("user-owner", http.MethodPost, otherSubjects, `{"name":"Other subject"}`, http.StatusCreated)
	foreign := unrelated["id"].(string)
	call("user-owner", http.MethodPatch, subjects+"/"+foreign, `{"name":"Foreign"}`, http.StatusNotFound)
	call("user-member", http.MethodPost, entries, `{"subjectId":"`+foreign+`","type":"expense","accountId":"acct-shared-card","amountCents":1200,"transactionCurrency":"USD","occurredAt":"2026-07-01T20:00:00Z"}`, http.StatusNotFound)
	body := `{"subjectId":"` + subjectID + `","type":"expense","accountId":"acct-shared-card","amountCents":1200,"transactionCurrency":"USD","occurredAt":"2026-07-01T20:00:00Z"}`
	entry := call("user-member", http.MethodPost, entries, body, http.StatusCreated)
	require.Equal(t, "user-member", entry["creatorUserId"])
	require.Equal(t, subjectID, entry["subjectId"])
	ep := entries + "/" + entry["id"].(string)
	linked = call("user-owner", http.MethodPatch, path, `{"linkedMemberUserId":"user-owner"}`, http.StatusOK)
	require.Equal(t, "user-owner", linked["linkedMemberUserId"])
	updated := call("user-member", http.MethodPatch, ep, `{"note":"Still my entry"}`, http.StatusOK)
	require.Equal(t, subjectID, updated["subjectId"])
	require.Equal(t, "user-member", updated["creatorUserId"])
	call("user-viewer", http.MethodPatch, ep, `{"note":"Forbidden"}`, http.StatusForbidden)
	changed := call("user-member", http.MethodPatch, ep, `{"subjectId":"creator:user-owner"}`, http.StatusOK)
	require.Equal(t, "creator:user-owner", changed["subjectId"])
	require.Equal(t, "user-member", changed["creatorUserId"])
	req := httptest.NewRequest(http.MethodGet, "/api/v1/audit?page=1&page_size=100", nil)
	req.AddCookie(cookies["user-owner"])
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	require.Equal(t, http.StatusOK, rec.Code)
	require.Contains(t, rec.Body.String(), `"action":"book_subject.created"`)
	require.Contains(t, rec.Body.String(), `"action":"book_subject.updated"`)
	require.NotContains(t, rec.Body.String(), "Household common")
	require.NotContains(t, rec.Body.String(), "Family common")
}
