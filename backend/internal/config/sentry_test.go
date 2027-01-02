package config

import (
	"testing"

	"github.com/stretchr/testify/require"
)

func TestSentryDSNValidation(t *testing.T) {
	const valid = "https://00000000000000000000000000000000@o123.ingest.us.sentry.io/456"
	require.NoError(t, ValidateSentryDSN(""))
	require.NoError(t, ValidateSentryDSN(valid))
	for _, raw := range []string{
		"http://00000000000000000000000000000000@o123.ingest.us.sentry.io/456",
		"https://00000000000000000000000000000000@o123.ingest.us.sentry.io.evil.invalid/456",
		"https://00000000000000000000000000000000:private-fixture-secret@o123.ingest.us.sentry.io/456",
		valid + "?secret=private-fixture-secret",
		"https://00000000000000000000000000000000@o123.ingest.us.sentry.io:8443/456",
		"https://00000000000000000000000000000000@o123.ingest.us.sentry.io/456/other",
		"private-fixture-secret",
	} {
		err := ValidateSentryDSN(raw)
		require.Error(t, err)
		require.NotContains(t, err.Error(), "private-fixture-secret")
	}
	t.Setenv("ACCOUNTING_SENTRY_DSN", valid)
	cfg, err := LoadFromEnv()
	require.NoError(t, err)
	require.Equal(t, valid, cfg.Telemetry.SentryDSN)
}
