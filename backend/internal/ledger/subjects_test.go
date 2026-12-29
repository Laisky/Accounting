package ledger_test

import (
	"context"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/stretchr/testify/require"

	"github.com/Laisky/Accounting/backend/internal/ledger"
	"github.com/Laisky/Accounting/backend/internal/storage"
)

// TestBookSubjectLifecycle verifies identity, attribution and ACL independence in all available stores.
func TestBookSubjectLifecycle(t *testing.T) {
	t.Run("memory", func(t *testing.T) {
		exerciseBookSubjects(t, ledger.NewMemoryStore(ledger.SeedData{}), "owner", "member", "stranger", "viewer")
	})
	t.Run("sqlite", func(t *testing.T) {
		db, err := storage.Open(context.Background(), "sqlite", "", t.TempDir())
		require.NoError(t, err)
		defer func() { require.NoError(t, db.Close()) }()
		require.NoError(t, db.Migrate(context.Background()))
		repo, err := ledger.NewSQLRepository(db)
		require.NoError(t, err)
		seedSubjectUsers(t, db, "owner", "member", "stranger", "viewer")
		exerciseBookSubjects(t, repo, "owner", "member", "stranger", "viewer")
	})
	t.Run("postgres", func(t *testing.T) {
		url := os.Getenv("DATABASE_URL")
		if url == "" {
			t.Skip("DATABASE_URL not configured")
		}
		db, err := storage.Open(context.Background(), "postgres", url, "")
		require.NoError(t, err)
		defer func() { require.NoError(t, db.Close()) }()
		require.NoError(t, db.Migrate(context.Background()))
		repo, err := ledger.NewSQLRepository(db)
		require.NoError(t, err)
		suffix := uuid.NewString()
		ids := []string{"owner-" + suffix, "member-" + suffix, "stranger-" + suffix, "viewer-" + suffix}
		seedSubjectUsers(t, db, ids...)
		exerciseBookSubjects(t, repo, ids[0], ids[1], ids[2], ids[3])
	})
}

func exerciseBookSubjects(t *testing.T, store ledger.Store, ownerID, memberID, strangerID, viewerID string) {
	t.Helper()
	ctx := context.Background()
	svc := ledger.NewServiceWithStore(store)
	owner := ledger.Actor{UserID: ownerID}
	member := ledger.Actor{UserID: memberID}
	stranger := ledger.Actor{UserID: strangerID}
	viewer := ledger.Actor{UserID: viewerID}
	book, err := svc.CreateBook(ctx, ledger.CreateBookRequest{Actor: owner, Name: "Household", ReportingCurrency: "USD"})
	require.NoError(t, err)
	other, err := svc.CreateBook(ctx, ledger.CreateBookRequest{Actor: owner, Name: "Other", ReportingCurrency: "USD"})
	require.NoError(t, err)
	_, err = svc.AddBookMember(ctx, ledger.AddBookMemberRequest{Actor: owner, BookID: book.ID, UserID: memberID, Role: ledger.RoleMember, DisplayName: "Member"})
	require.NoError(t, err)
	_, err = svc.AddBookMember(ctx, ledger.AddBookMemberRequest{Actor: owner, BookID: book.ID, UserID: viewerID, Role: ledger.RoleViewer, DisplayName: "Viewer"})
	require.NoError(t, err)
	_, err = svc.ListBookSubjects(ctx, ledger.ListBookSubjectsRequest{Actor: stranger, BookID: book.ID})
	require.ErrorIs(t, err, ledger.ErrAccessDenied)
	initial, err := svc.ListBookSubjects(ctx, ledger.ListBookSubjectsRequest{Actor: viewer, BookID: book.ID})
	require.NoError(t, err)
	require.Len(t, initial.Items, 1)
	require.Equal(t, ownerID, initial.Items[0].LinkedMemberUserID)
	require.Equal(t, "Me", initial.Items[0].Name)
	require.Equal(t, "creator:"+ownerID, initial.Items[0].ID)
	// Existing explicit member display names are meaningful subject labels, but account IDs/emails are not.
	seedTime := time.Now().UTC()
	for label, expected := range map[string]string{"Chosen owner": "Chosen owner", ownerID: "Me", "owner@example.test": "Me"} {
		id := uuid.NewString()
		b := ledger.Book{ID: id, OwnerUserID: ownerID, Name: "Seed name", ReportingCurrency: "USD", CreatedAt: seedTime, UpdatedAt: seedTime}
		m := ledger.BookMember{BookID: id, UserID: ownerID, Role: ledger.RoleOwner, DisplayName: label, CreatedAt: seedTime, UpdatedAt: seedTime}
		_, _, err := store.CreateBook(ctx, b, m, nil)
		require.NoError(t, err)
		got, err := store.BookSubjects(ctx, id)
		require.NoError(t, err)
		require.Len(t, got, 1)
		require.Equal(t, expected, got[0].Name)
		require.Equal(t, "creator:"+ownerID, got[0].ID)
	}
	subject, err := svc.CreateBookSubject(ctx, ledger.CreateBookSubjectRequest{Actor: owner, BookID: book.ID, Name: "Household common"})
	require.NoError(t, err)
	require.Empty(t, subject.LinkedMemberUserID)
	_, err = svc.CreateBookSubject(ctx, ledger.CreateBookSubjectRequest{Actor: member, BookID: book.ID, Name: "Unauthorized"})
	require.ErrorIs(t, err, ledger.ErrAccessDenied)
	_, err = svc.CreateBookSubject(ctx, ledger.CreateBookSubjectRequest{Actor: owner, BookID: book.ID, Name: "Invalid", LinkedMemberUserID: strangerID})
	require.ErrorIs(t, err, ledger.ErrInvalidInput)
	foreign, err := svc.CreateBookSubject(ctx, ledger.CreateBookSubjectRequest{Actor: owner, BookID: other.ID, Name: "Foreign"})
	require.NoError(t, err)
	_, err = svc.UpdateBookSubject(ctx, ledger.UpdateBookSubjectRequest{Actor: owner, BookID: book.ID, SubjectID: foreign.ID, LinkedMemberUserID: &memberID})
	require.ErrorIs(t, err, ledger.ErrNotFound)
	linked, err := svc.UpdateBookSubject(ctx, ledger.UpdateBookSubjectRequest{Actor: owner, BookID: book.ID, SubjectID: subject.ID, LinkedMemberUserID: &memberID})
	require.NoError(t, err)
	require.Equal(t, memberID, linked.LinkedMemberUserID)
	require.Equal(t, subject.ID, linked.ID)

	now := time.Now().UTC()
	group, err := store.CreateAccountGroup(ctx, ledger.AccountGroup{ID: uuid.NewString(), UserID: ownerID, Name: "Cash", CreatedAt: now, UpdatedAt: now})
	require.NoError(t, err)
	account, err := store.CreateAccount(ctx, ledger.Account{ID: uuid.NewString(), UserID: ownerID, GroupID: group.ID, Name: "Wallet", Currency: "USD", Type: ledger.AccountTypeCash, SharedBookIDs: []string{book.ID}, CreatedAt: now, UpdatedAt: now})
	require.NoError(t, err)
	request := ledger.CreateEntryRequest{Actor: owner, BookID: book.ID, Type: ledger.EntryTypeExpense, AccountID: account.ID, AmountCents: 1500, TransactionCurrency: "USD", OccurredAt: now}
	_, err = svc.CreateEntry(ctx, request)
	require.ErrorIs(t, err, ledger.ErrInvalidInput)
	request.SubjectID = foreign.ID
	_, err = svc.CreateEntry(ctx, request)
	require.ErrorIs(t, err, ledger.ErrNotFound)
	request.SubjectID = subject.ID
	request.CreatorUserID = memberID
	_, err = svc.CreateEntry(ctx, request)
	require.ErrorIs(t, err, ledger.ErrAccessDenied)
	request.CreatorUserID = ""
	entry, err := svc.CreateEntry(ctx, request)
	require.NoError(t, err)
	require.Equal(t, ownerID, entry.CreatorUserID)
	require.Equal(t, subject.ID, entry.SubjectID)
	policy, err := svc.EntryMutationPolicy(ctx, member, book.ID, entry.ID)
	require.NoError(t, err)
	require.False(t, policy.CanUpdate)
	require.False(t, policy.CanDelete)
	archived := true
	_, err = svc.UpdateBookSubject(ctx, ledger.UpdateBookSubjectRequest{Actor: owner, BookID: book.ID, SubjectID: subject.ID, Archived: &archived})
	require.NoError(t, err)
	_, err = svc.CreateEntry(ctx, request)
	require.ErrorIs(t, err, ledger.ErrInvalidInput)
	note := "non-attribution edit"
	updated, err := svc.UpdateEntry(ctx, ledger.UpdateEntryRequest{Actor: owner, BookID: book.ID, EntryID: entry.ID, Note: &note})
	require.NoError(t, err)
	require.Equal(t, subject.ID, updated.SubjectID)
	archived = false
	_, err = svc.UpdateBookSubject(ctx, ledger.UpdateBookSubjectRequest{Actor: owner, BookID: book.ID, SubjectID: subject.ID, Archived: &archived})
	require.NoError(t, err)
	empty := ""
	_, err = svc.UpdateBookSubject(ctx, ledger.UpdateBookSubjectRequest{Actor: owner, BookID: book.ID, SubjectID: subject.ID, LinkedMemberUserID: &empty})
	require.NoError(t, err)
	_, err = svc.UpdateBookSubject(ctx, ledger.UpdateBookSubjectRequest{Actor: owner, BookID: book.ID, SubjectID: subject.ID, LinkedMemberUserID: &memberID})
	require.NoError(t, err)
	require.NoError(t, svc.RemoveBookMember(ctx, ledger.RemoveBookMemberRequest{Actor: owner, BookID: book.ID, UserID: memberID}))
	linked, err = store.BookSubject(ctx, book.ID, subject.ID)
	require.NoError(t, err)
	require.Empty(t, linked.LinkedMemberUserID)
	old, err := store.Entry(ctx, book.ID, entry.ID)
	require.NoError(t, err)
	require.Equal(t, subject.ID, old.SubjectID)
	require.Equal(t, ownerID, old.CreatorUserID)
	_, err = svc.ListBookSubjects(ctx, ledger.ListBookSubjectsRequest{Actor: member, BookID: book.ID})
	require.ErrorIs(t, err, ledger.ErrAccessDenied)

	// Source identity is separate from display and access identity.
	req := ledger.ResolveImportSubjectRequest{Actor: owner, BookID: book.ID, Source: "wacai", SourceKey: "book-a/Member", Name: "Member"}
	imported, err := svc.ResolveImportSubject(ctx, req)
	require.NoError(t, err)
	require.Empty(t, imported.LinkedMemberUserID)
	again, err := svc.ResolveImportSubject(ctx, req)
	require.NoError(t, err)
	require.Equal(t, imported.ID, again.ID)
	req.SourceKey = "book-b/Member"
	distinct, err := svc.ResolveImportSubject(ctx, req)
	require.NoError(t, err)
	require.NotEqual(t, imported.ID, distinct.ID)
	req.SubjectID = subject.ID
	_, err = svc.ResolveImportSubject(ctx, req)
	require.ErrorIs(t, err, ledger.ErrInvalidInput)
	req.SourceKey = "book-c/household"
	mapped, err := svc.ResolveImportSubject(ctx, req)
	require.NoError(t, err)
	require.Equal(t, subject.ID, mapped.ID)
	req.SourceKey = "foreign"
	req.SubjectID = foreign.ID
	_, err = svc.ResolveImportSubject(ctx, req)
	require.ErrorIs(t, err, ledger.ErrNotFound)
	req.SourceKey = "viewer"
	req.SubjectID = ""
	req.Actor = viewer
	_, err = svc.ResolveImportSubject(ctx, req)
	require.ErrorIs(t, err, ledger.ErrAccessDenied)

	request.SubjectID = imported.ID
	request.ImportIdentity = "test-subject-import-1"
	results, err := svc.CreateImportedEntries(ctx, []ledger.CreateEntryRequest{request})
	require.NoError(t, err)
	require.Len(t, results, 1)
	require.False(t, results[0].Duplicate)
	require.Equal(t, imported.ID, results[0].Entry.SubjectID)
	require.Equal(t, ownerID, results[0].Entry.CreatorUserID)
	results, err = svc.CreateImportedEntries(ctx, []ledger.CreateEntryRequest{request})
	require.NoError(t, err)
	require.True(t, results[0].Duplicate)
	request.ImportIdentity = "test-subject-import-2"
	request.SubjectID = distinct.ID
	single, err := svc.CreateEntry(ctx, request)
	require.NoError(t, err)
	require.Equal(t, distinct.ID, single.SubjectID)
	entries, err := store.Entries(ctx, book.ID)
	require.NoError(t, err)
	require.Len(t, entries, 3)
	ids := map[string]int{}
	for _, e := range entries {
		ids[e.SubjectID]++
	}
	require.Equal(t, map[string]int{subject.ID: 1, imported.ID: 1, distinct.ID: 1}, ids)
	members, err := store.BookMembers(ctx, book.ID)
	require.NoError(t, err)
	require.Len(t, members, 2)
	// A foreign attribution in the repository must roll back the whole claimed import group.
	valid := entry
	valid.ID = uuid.NewString()
	valid.SubjectID = subject.ID
	invalid := entry
	invalid.ID = uuid.NewString()
	invalid.SubjectID = foreign.ID
	_, err = store.CreateImportedEntries(ctx, []ledger.ImportEntry{{Entry: valid, Identity: "subject-atomic-valid"}, {Entry: invalid, Identity: "subject-atomic-invalid"}})
	require.Error(t, err)
	keys, err := store.ExistingImportKeys(ctx, book.ID, []string{"subject-atomic-valid", "subject-atomic-invalid"})
	require.NoError(t, err)
	require.Empty(t, keys)
	_, err = store.Entry(ctx, book.ID, valid.ID)
	require.ErrorIs(t, err, ledger.ErrNotFound)

	// Concurrent identical source resolution must converge on one subject.
	concurrent := ledger.ResolveImportSubjectRequest{Actor: owner, BookID: book.ID, Source: "wacai", SourceKey: "concurrent-source", Name: "Concurrent"}
	const workers = 8
	got := make([]ledger.BookSubject, workers)
	failures := make([]error, workers)
	var wg sync.WaitGroup
	for i := range workers {
		wg.Add(1)
		go func() { defer wg.Done(); got[i], failures[i] = svc.ResolveImportSubject(ctx, concurrent) }()
	}
	wg.Wait()
	for i := range workers {
		require.NoError(t, failures[i])
		require.Equal(t, got[0].ID, got[i].ID)
	}
}

func seedSubjectUsers(t *testing.T, db *storage.DB, users ...string) {
	t.Helper()
	for _, id := range users {
		_, err := db.SQLDB().ExecContext(context.Background(), storage.Rebind(db.Dialect(), `INSERT INTO users(id,email,status,password_hash) VALUES(?,?,?,?)`), id, id+"@example.test", "active", "hash")
		require.NoError(t, err)
	}
}
