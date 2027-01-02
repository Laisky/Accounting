package auth

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/Laisky/Accounting/backend/internal/storage"
	"github.com/stretchr/testify/require"
)

func TestDisplayCurrencyPreferences(t *testing.T) {
	t.Run("memory", func(t *testing.T) { checkDisplayPreferences(t, NewMemoryStore()) })
	t.Run("sqlite", func(t *testing.T) { checkDisplayPreferences(t, newAuthSQLRepository(t)) })
	t.Run("postgres", func(t *testing.T) {
		url := os.Getenv("DATABASE_URL")
		if url == "" {
			t.Skip("DATABASE_URL not set")
		}
		db, err := storage.Open(context.Background(), "postgres", url, "")
		require.NoError(t, err)
		defer func() { require.NoError(t, db.Close()) }()
		require.NoError(t, db.Migrate(context.Background()))
		repo, err := NewSQLRepository(db)
		require.NoError(t, err)
		checkDisplayPreferences(t, repo)
	})
}

func checkDisplayPreferences(t *testing.T, repo Store) {
	ctx := context.Background()
	service := NewService(Config{EmailRegisterEnabled: true, EmailLoginEnabled: true}, repo, NoopTurnstileVerifier{})
	for _, id := range []string{"display-pref-a", "display-pref-b"} {
		_, err := repo.CreateUser(ctx, UserRecord{User: User{ID: id, Email: id + "@example.test", Status: UserStatusActive, CreatedAt: time.Now().UTC(), UpdatedAt: time.Now().UTC()}})
		require.NoError(t, err)
	}
	actor := Actor{UserID: "display-pref-a"}
	profile, err := service.UserProfile(ctx, actor)
	require.NoError(t, err)
	require.Equal(t, []string{"CNY", "USD", "CAD"}, profile.PreferredDisplayCurrencies)
	require.Equal(t, "USD", profile.BaseCurrency)
	list := []string{"hkd", "JPY"}
	updated, err := service.UpdateUserProfile(ctx, UpdateUserProfileRequest{Actor: actor, PreferredDisplayCurrencies: &list})
	require.NoError(t, err)
	require.Equal(t, []string{"HKD", "JPY"}, updated.PreferredDisplayCurrencies)
	require.Equal(t, "HKD", updated.BaseCurrency)
	selected := "JPY"
	updated, err = service.UpdateUserProfile(ctx, UpdateUserProfileRequest{Actor: actor, BaseCurrency: &selected})
	require.NoError(t, err)
	require.Equal(t, "JPY", updated.BaseCurrency)
	updated.PreferredDisplayCurrencies[0] = "USD"
	for _, invalid := range [][]string{{}, {"USD", "usd"}, {"EUR"}} {
		_, err = service.UpdateUserProfile(ctx, UpdateUserProfileRequest{Actor: actor, PreferredDisplayCurrencies: &invalid})
		require.Error(t, err)
	}
	other := "CAD"
	_, err = service.UpdateUserProfile(ctx, UpdateUserProfileRequest{Actor: actor, BaseCurrency: &other})
	require.Error(t, err)
	profile, err = service.UserProfile(ctx, actor)
	require.NoError(t, err)
	require.Equal(t, []string{"HKD", "JPY"}, profile.PreferredDisplayCurrencies)
	require.Equal(t, "JPY", profile.BaseCurrency)
	profile, err = service.UserProfile(ctx, Actor{UserID: "display-pref-b"})
	require.NoError(t, err)
	require.Equal(t, []string{"CNY", "USD", "CAD"}, profile.PreferredDisplayCurrencies)
	require.Equal(t, "USD", profile.BaseCurrency)
}
