package config

import (
	"net/url"
	"regexp"

	"github.com/Laisky/errors/v2"
)

var (
	sentryKey     = regexp.MustCompile(`^[a-f0-9]{32}$`)
	sentryHost    = regexp.MustCompile(`^o[0-9]+\.ingest(?:\.[a-z]+)?\.sentry\.io$`)
	sentryProject = regexp.MustCompile(`^/[0-9]{1,20}$`)
)

// ValidateSentryDSN permits the same public Sentry ingest DSN shape as the
// existing Laisky browser integrations. Empty configuration disables reporting.
// Never include the input in errors, as operators might paste a secret.
func ValidateSentryDSN(raw string) error {
	if raw == "" {
		return nil
	}
	invalid := errors.New("invalid ACCOUNTING_SENTRY_DSN: expected an Accounting-specific HTTPS Sentry ingest DSN")
	if len(raw) > 256 {
		return invalid
	}
	dsn, err := url.Parse(raw)
	if err != nil || dsn == nil || dsn.User == nil {
		return invalid
	}
	_, password := dsn.User.Password()
	if dsn.Scheme != "https" || password || dsn.Port() != "" ||
		dsn.RawQuery != "" || dsn.ForceQuery || dsn.Fragment != "" || dsn.RawFragment != "" || dsn.RawPath != "" ||
		!sentryKey.MatchString(dsn.User.Username()) || !sentryHost.MatchString(dsn.Host) || !sentryProject.MatchString(dsn.Path) ||
		dsn.String() != raw {
		return invalid
	}
	return nil
}
