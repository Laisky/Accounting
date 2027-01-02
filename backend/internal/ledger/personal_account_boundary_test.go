package ledger

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/Laisky/Accounting/backend/internal/storage"
	"github.com/stretchr/testify/require"
)

func TestPersonalAccountBoundaryMemory(t *testing.T) {
	testPersonalAccountBoundary(t, NewMemoryStore(SeedData{}))
}

func TestPersonalAccountBoundarySQLite(t *testing.T) {
	ctx := context.Background()
	db, err := storage.Open(ctx, "sqlite", "", t.TempDir())
	require.NoError(t, err)
	t.Cleanup(func() { require.NoError(t, db.Close()) })
	require.NoError(t, db.Migrate(ctx))
	seedLedgerUsers(t, db, "owner", "member", "viewer")
	repo, err := NewSQLRepository(db)
	require.NoError(t, err)
	testPersonalAccountBoundary(t, repo)
}

func testPersonalAccountBoundary(t *testing.T, store Store) {
	ctx := context.Background()
	svc := NewServiceWithStore(store)
	a, b, viewer := Actor{UserID: "owner"}, Actor{UserID: "member"}, Actor{UserID: "viewer"}
	shared, err := svc.CreateBook(ctx, CreateBookRequest{Actor: a, Name: "Shared fixture", ReportingCurrency: "USD"})
	require.NoError(t, err)
	private, err := svc.CreateBook(ctx, CreateBookRequest{Actor: a, Name: "Private fixture", ReportingCurrency: "USD"})
	require.NoError(t, err)
	otherPrivate, err := svc.CreateBook(ctx, CreateBookRequest{Actor: b, Name: "Member private fixture", ReportingCurrency: "USD"})
	require.NoError(t, err)
	_, err = svc.AddBookMember(ctx, AddBookMemberRequest{Actor: a, BookID: shared.ID, UserID: viewer.UserID, Role: RoleViewer})
	require.NoError(t, err)
	createAccount := func(actor Actor, name string, books ...string) Account {
		group, err := svc.CreateAccountGroup(ctx, CreateAccountGroupRequest{Actor: actor, Name: name + " group"})
		require.NoError(t, err)
		account, err := svc.CreateAccount(ctx, CreateAccountRequest{Actor: actor, GroupID: group.ID, Name: name, Type: AccountTypeCash, Currency: "USD", Currencies: []string{"CAD"}, OpeningBalance: 10000, SharedBookIDs: books})
		require.NoError(t, err)
		return account
	}
	walletA := createAccount(a, "PrivateNameAlpha", shared.ID, private.ID)
	walletB := createAccount(b, "PrivateNameBeta", otherPrivate.ID)
	privateA := createAccount(a, "UnrelatedOwnWallet", private.ID)
	_, err = svc.AddBookMember(ctx, AddBookMemberRequest{Actor: a, BookID: shared.ID, UserID: b.UserID, Role: RoleMember})
	require.NoError(t, err)
	subjects, err := store.BookSubjects(ctx, shared.ID)
	require.NoError(t, err)
	require.NotEmpty(t, subjects)
	subject := subjects[0].ID
	categories, err := store.Categories(ctx, shared.ID)
	require.NoError(t, err)
	category := ""
	for _, c := range categories {
		if c.Direction == CategoryDirectionExpense && c.ParentID != "" {
			category = c.ID
			break
		}
	}
	require.NotEmpty(t, category)

	privateSubjects, err := store.BookSubjects(ctx, private.ID)
	require.NoError(t, err)
	at := time.Date(2026, 7, 1, 12, 0, 0, 0, time.UTC)
	request := func(actor Actor, account, note string) CreateEntryRequest {
		return CreateEntryRequest{Actor: actor, BookID: shared.ID, SubjectID: subject, CategoryID: category, Type: EntryTypeExpense, AccountID: account, AmountCents: 1000, TransactionCurrency: "USD", OccurredAt: at, Note: note}
	}
	txA, err := svc.CreateEntry(ctx, request(a, walletA.ID, "Shared expense Alpha"))
	require.NoError(t, err)
	txB, err := svc.CreateEntry(ctx, request(b, walletB.ID, "Shared expense Beta"))
	require.NoError(t, err)
	associated, err := svc.accountByID(ctx, walletB.ID)
	require.NoError(t, err)
	require.ElementsMatch(t, []string{otherPrivate.ID, shared.ID}, associated.SharedBookIDs)

	privateRequest := request(a, privateA.ID, "Private only")
	privateRequest.BookID, privateRequest.SubjectID = private.ID, privateSubjects[0].ID
	privateRequest.CategoryID = ""
	privateTx, err := svc.CreateEntry(ctx, privateRequest)
	require.NoError(t, err)
	for _, actor := range []Actor{a, b, viewer} {
		page, err := svc.ListEntries(ctx, ListEntriesRequest{Actor: actor, BookID: shared.ID, Page: 1, PageSize: 50})
		require.NoError(t, err)
		require.Equal(t, 2, page.Total)
		feed, err := svc.ListEntryFeed(ctx, actor, shared.ID, "", 50)
		require.NoError(t, err)
		require.Len(t, feed.Entries, 2)
		report, err := svc.Report(ctx, ReportRequest{Actor: actor, BookID: shared.ID, From: at.Add(-time.Hour), Before: at.Add(time.Hour), Dimension: "account", Currency: "USD", Page: 1})
		require.NoError(t, err)
		require.Equal(t, 2, report.HistoryCount)
	}
	_, err = svc.GetEntry(ctx, b, private.ID, privateTx.ID)
	require.ErrorIs(t, err, ErrAccessDenied)
	_, err = svc.ListEntries(ctx, ListEntriesRequest{Actor: b, BookID: private.ID, Page: 1, PageSize: 50})
	require.ErrorIs(t, err, ErrAccessDenied)
	for _, test := range []struct {
		actor  Actor
		wallet Account
		count  int
	}{{a, walletA, 2}, {b, walletB, 1}, {viewer, Account{}, 0}} {
		p, err := svc.ListAccounts(ctx, ListAccountsRequest{Actor: test.actor, Page: 1, PageSize: 50})
		require.NoError(t, err)
		require.Len(t, p.Items, test.count)
		for _, account := range p.Items {
			require.Equal(t, test.actor.UserID, account.UserID)
		}
		summary, err := svc.BookSummary(ctx, SummaryRequest{Actor: test.actor, BookID: shared.ID})
		require.NoError(t, err)
		require.Len(t, summary.Accounts, test.count)
	}
	// Search on owned account labels only; all shared transaction metadata remains searchable.
	page, err := svc.ListEntries(ctx, ListEntriesRequest{Actor: b, BookID: shared.ID, Query: "PrivateNameAlpha"})
	require.NoError(t, err)
	require.Zero(t, page.Total)
	page, err = svc.ListEntries(ctx, ListEntriesRequest{Actor: b, BookID: shared.ID, Query: "Shared expense Alpha"})
	require.NoError(t, err)
	require.Equal(t, 1, page.Total)
	page, err = svc.ListEntries(ctx, ListEntriesRequest{Actor: b, BookID: shared.ID, Query: "PrivateNameBeta"})
	require.NoError(t, err)
	require.Equal(t, 1, page.Total)
	usage, err := svc.CategoryAccountUsage(ctx, b, shared.ID, category)
	require.NoError(t, err)
	require.Equal(t, []AccountUsage{{AccountID: walletB.ID, Count: 1}}, usage)
	// Ledger association does not confer account selection or settings authority.
	_, err = svc.CreateEntry(ctx, request(b, walletA.ID, "Denied personal wallet"))
	require.ErrorIs(t, err, ErrAccessDenied)
	transfer := request(b, walletB.ID, "Denied foreign destination")
	transfer.Type, transfer.DestinationAccountID = EntryTypeTransfer, walletA.ID
	_, err = svc.CreateEntry(ctx, transfer)
	require.ErrorIs(t, err, ErrAccessDenied)
	_, err = svc.CreateEntry(ctx, request(viewer, walletB.ID, "Viewer"))
	require.ErrorIs(t, err, ErrAccessDenied)
	name := "Renamed"
	_, err = svc.UpdateAccountSettings(ctx, AccountSettingsRequest{Actor: a, AccountID: walletB.ID, Name: &name})
	require.ErrorIs(t, err, ErrAccessDenied)
	_, err = svc.UnshareAccount(ctx, UnshareAccountRequest{Actor: a, BookID: shared.ID, AccountID: walletB.ID})
	require.ErrorIs(t, err, ErrAccessDenied)
	_, err = svc.AccountHistory(ctx, AccountHistoryRequest{Actor: a, BookID: shared.ID, AccountID: walletB.ID, Currency: "USD", MonthPage: 1, RowPage: 1})
	require.ErrorIs(t, err, ErrAccessDenied)
	// Existing ledger moderation: owner may edit metadata, not foreign monetary facts.
	note := "Moderated metadata"
	updated, err := svc.UpdateEntry(ctx, UpdateEntryRequest{Actor: a, BookID: shared.ID, EntryID: txB.ID, Note: &note})
	require.NoError(t, err)
	require.Equal(t, b.UserID, updated.CreatorUserID)
	amount := int64(999)
	_, err = svc.UpdateEntry(ctx, UpdateEntryRequest{Actor: a, BookID: shared.ID, EntryID: txB.ID, AmountCents: &amount})
	require.ErrorIs(t, err, ErrAccessDenied)
	_, err = svc.UpdateEntry(ctx, UpdateEntryRequest{Actor: b, BookID: shared.ID, EntryID: txA.ID, Note: &note})
	require.ErrorIs(t, err, ErrAccessDenied)
	// Import mapping keys may coincide between users; they remain personal.
	key := "account:" + strings.Repeat("a", 64)
	require.NoError(t, svc.SaveImportAccountMappings(ctx, a, shared.ID, map[string]string{key: walletA.ID}))
	require.NoError(t, svc.SaveImportAccountMappings(ctx, b, shared.ID, map[string]string{key: walletB.ID}))
	for _, pair := range []struct {
		actor  Actor
		wallet Account
	}{{a, walletA}, {b, walletB}} {
		m, err := svc.ImportAccountMappings(ctx, pair.actor, shared.ID)
		require.NoError(t, err)
		require.Equal(t, map[string]string{key: pair.wallet.ID}, m)
	}
	require.ErrorIs(t, svc.SaveImportAccountMappings(ctx, b, shared.ID, map[string]string{key: walletA.ID}), ErrAccessDenied)
	// Removing ledger membership must never erase own balance or ledger history.
	balance, err := svc.AccountBalances(ctx, b)
	require.NoError(t, err)
	require.NoError(t, svc.RemoveBookMember(ctx, RemoveBookMemberRequest{Actor: a, BookID: shared.ID, UserID: b.UserID}))
	after, err := svc.AccountBalances(ctx, b)
	require.NoError(t, err)
	require.ElementsMatch(t, balance, after)
	_, err = svc.GetEntry(ctx, b, shared.ID, txB.ID)
	require.ErrorIs(t, err, ErrAccessDenied)
	_, err = svc.AccountHistory(ctx, AccountHistoryRequest{Actor: b, BookID: shared.ID, AccountID: walletB.ID, Currency: "USD", MonthPage: 1, RowPage: 1})
	require.ErrorIs(t, err, ErrAccessDenied)
	_, err = svc.Report(ctx, ReportRequest{Actor: b, BookID: shared.ID, From: at.Add(-time.Hour), Before: at.Add(time.Hour), Dimension: "account", Currency: "USD", Page: 1})
	require.ErrorIs(t, err, ErrAccessDenied)
	entry, err := svc.GetEntry(ctx, a, shared.ID, txB.ID)
	require.NoError(t, err)
	require.Equal(t, b.UserID, entry.CreatorUserID)
	// Explicit ledger moderation deletion is retained; the removed user's own balance reflects the removed posting.
	require.NoError(t, svc.DeleteEntry(ctx, a, shared.ID, txB.ID))
	deleted, err := svc.AccountBalances(ctx, b)
	require.NoError(t, err)
	require.NotEqual(t, after, deleted)
	_, err = svc.UnshareAccount(ctx, UnshareAccountRequest{Actor: b, BookID: shared.ID, AccountID: walletB.ID})
	require.NoError(t, err)
}
