package auth

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/stretchr/testify/require"
)

// TestExternalSSOStableSubjectLogin preserves an existing bound account when
// an issuer changes its display username, without treating that username as
// proof of a different local email or identity.
func TestExternalSSOStableSubjectLogin(t *testing.T) {
	ctx := context.Background()
	ordinarySubject := "0194d5f8-19f7-7f7b-a8d3-421a60f8d8ad"
	for name, factory := range map[string]func(*testing.T) Store{
		"memory": func(*testing.T) Store { return NewMemoryStore() },
		"sqlite": func(t *testing.T) Store { return newAuthSQLRepository(t) },
	} {
		t.Run(name, func(t *testing.T) {
			seed := func(t *testing.T, store Store, id, email, subject string) {
				t.Helper()
				now := time.Now().UTC()
				_, err := store.CreateUser(ctx, UserRecord{User: User{ID: id, Email: email,
					Status: UserStatusActive, EmailVerified: true, CreatedAt: now, UpdatedAt: now, PreferredDisplayCurrencies: []string{"CAD", "JPY"}},
					ExternalSSOSubject: subject})
				require.NoError(t, err)
			}
			login := func(store Store, subject, username string) (AuthResult, error) {
				service := NewService(Config{ExternalSSOEnabled: true, ExternalSSOAutoProvision: true, SessionTTL: time.Hour},
					store, NoopTurnstileVerifier{}).WithExternalSSOValidator(fakeExternalSSOValidator{
					identity: ExternalSSOIdentity{Subject: subject, Username: username}})
				return service.LoginWithExternalSSO(ctx, ExternalSSOLoginRequest{Token: "synthetic"})
			}
			t.Run("bound legacy local ID preserves email through issuer rename", func(t *testing.T) {
				store := factory(t)
				seed(t, store, "legacy-local-id", "legacy@example.test", testExternalSSOUID)
				for _, username := range []string{"root", "root@example.test"} {
					result, err := login(store, testExternalSSOUID, username)
					require.NoError(t, err)
					require.Equal(t, "legacy-local-id", result.Session.UserID)
					require.Equal(t, "legacy@example.test", result.User.Email)
				}
				person, err := store.UserByExternalSSOSubject(ctx, testExternalSSOUID)
				require.NoError(t, err)
				require.Equal(t, "legacy-local-id", person.ID)
				require.Equal(t, "legacy@example.test", person.Email)
				require.Equal(t, []string{"CAD", "JPY"}, person.PreferredDisplayCurrencies)
				_, err = store.UserByID(ctx, testExternalSSOUID)
				require.ErrorIs(t, err, ErrUserNotFound)
				_, err = store.UserByEmail(ctx, "root@example.test")
				require.ErrorIs(t, err, ErrUserNotFound)
				_, err = login(store, ordinarySubject, "legacy@example.test")
				require.ErrorIs(t, err, ErrInvalidCredentials)
			})
			t.Run("bound canonical local ID accepts nonemail username", func(t *testing.T) {
				store := factory(t)
				seed(t, store, testExternalSSOUID, "legacy@example.test", testExternalSSOUID)
				got, err := login(store, testExternalSSOUID, "root")
				require.NoError(t, err)
				require.Equal(t, testExternalSSOUID, got.Session.UserID)
				require.Equal(t, "legacy@example.test", got.User.Email)
			})
			t.Run("unbound nonemail username cannot provision", func(t *testing.T) {
				store := factory(t)
				_, err := login(store, testExternalSSOUID, "root")
				require.Error(t, err)
				require.ErrorContains(t, err, "normalize external sso username")
				_, err = store.UserByID(ctx, testExternalSSOUID)
				require.ErrorIs(t, err, ErrUserNotFound)
			})
			t.Run("unbound local ID with different email cannot bind", func(t *testing.T) {
				store := factory(t)
				seed(t, store, testExternalSSOUID, "legacy@example.test", "")
				_, err := login(store, testExternalSSOUID, "root@example.test")
				require.ErrorIs(t, err, ErrInvalidCredentials)
				user, err := store.UserByID(ctx, testExternalSSOUID)
				require.NoError(t, err)
				require.Empty(t, user.ExternalSSOSubject)
				require.Equal(t, "legacy@example.test", user.Email)
			})
			t.Run("unique binding enforced in both stores", func(t *testing.T) {
				store := factory(t)
				seed(t, store, "person-a", "a@example.test", testExternalSSOUID)
				now := time.Now().UTC()
				_, err := store.CreateUser(ctx, UserRecord{User: User{ID: "person-b", Email: "b@example.test", Status: UserStatusActive, CreatedAt: now, UpdatedAt: now}, ExternalSSOSubject: testExternalSSOUID})
				require.Error(t, err)
				a, err := store.UserByID(ctx, "person-a")
				require.NoError(t, err)
				for _, subject := range []string{ordinarySubject, ""} {
					a.ExternalSSOSubject = subject
					_, err = store.UpdateUser(ctx, a)
					require.Error(t, err)
				}
				unchangedA, err := store.UserByID(ctx, "person-a")
				require.NoError(t, err)
				require.Equal(t, testExternalSSOUID, unchangedA.ExternalSSOSubject)
				seed(t, store, "person-c", "c@example.test", "")
				c, err := store.UserByID(ctx, "person-c")
				require.NoError(t, err)
				c.ExternalSSOSubject = testExternalSSOUID
				_, err = store.UpdateUser(ctx, c)
				require.Error(t, err)
				unchanged, err := store.UserByID(ctx, "person-c")
				require.NoError(t, err)
				require.Empty(t, unchanged.ExternalSSOSubject)
			})
			t.Run("subject lookup failure never falls back", func(t *testing.T) {
				store := factory(t)
				seed(t, store, testExternalSSOUID, "legacy@example.test", testExternalSSOUID)
				_, err := login(subjectLookupFailureStore{Store: store}, testExternalSSOUID, "legacy@example.test")
				require.ErrorContains(t, err, "load bound external sso user")
			})
		})
	}
}

type subjectLookupFailureStore struct{ Store }

// UserByExternalSSOSubject simulated persistence error must fail closed.
func (s subjectLookupFailureStore) UserByExternalSSOSubject(context.Context, string) (UserRecord, error) {
	return UserRecord{}, errors.New("synthetic authority store unavailable")
}
