package httpserver

import (
	"crypto/subtle"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/Laisky/errors/v2"
	gmw "github.com/Laisky/gin-middlewares/v7"
	"github.com/Laisky/zap"
	"github.com/gin-gonic/gin"

	"github.com/Laisky/Accounting/backend/internal/audit"
	"github.com/Laisky/Accounting/backend/internal/auth"
	"github.com/Laisky/Accounting/backend/internal/config"
)

const (
	ssoCookiePath   = apiV1Prefix + "/auth/sso"
	ssoCallbackPath = ssoCookiePath + "/callback"
	ssoStartPath    = ssoCookiePath + "/start"
)

// registerExternalSSORoutes receives auth dependencies and registers external SSO entry and callback endpoints.
func registerExternalSSORoutes(api *gin.RouterGroup, cfg config.Config, authService *auth.Service, auditService *audit.Service, limiter *authRateLimiter) {
	api.GET("/auth/sso/start", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		c.Header("Referrer-Policy", "no-referrer")
		log := gmw.GetLogger(c)
		if !cfg.Auth.External.Enabled {
			respondAPIMessage(c, http.StatusNotFound, "external sso login is disabled")
			return
		}
		if !requireAuthRateLimit(c, limiter, "auth.sso.start", c.ClientIP()) {
			return
		}

		state, err := auth.NewSessionToken()
		if err != nil {
			log.Debug("external sso state creation failed", zap.Error(err))
			respondAPIMessage(c, http.StatusInternalServerError, "external sso start failed")
			return
		}
		callbackURL, err := buildSSOCallbackURL(c.Request, cfg, state)
		if cfg.Auth.External.ClientID != "" {
			callbackURL, err = registeredSSOStart(c, cfg, state)
		}
		if err != nil {
			log.Debug("external sso callback url rejected", zap.Error(err))
			respondAPIMessage(c, http.StatusBadRequest, "external sso start failed")
			return
		}
		redirectURL, err := buildSSOLoginRedirectURL(cfg.Auth.External.LoginURL, callbackURL)
		if err != nil {
			log.Debug("external sso login url rejected", zap.Error(err))
			respondAPIMessage(c, http.StatusBadRequest, "external sso start failed")
			return
		}

		setSSOStateCookie(c, cfg, state)
		c.Redirect(http.StatusFound, redirectURL)
	})

	callbackHandler := func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		c.Header("Referrer-Policy", "no-referrer")
		token := externalSSOCallbackToken(c)
		code := ssoCallbackQuery(c).Get("sso_code")
		if len(ssoCallbackQuery(c)["sso_code"]) != 1 {
			code = ""
		}
		if c.Request.URL.Query().Has("sso_code") {
			query := c.Request.URL.Query()
			query.Set("sso_code", "redacted")
			c.Request.URL.RawQuery = query.Encode()
		}
		log := gmw.GetLogger(c)
		if !cfg.Auth.External.Enabled {
			respondAPIMessage(c, http.StatusNotFound, "external sso login is disabled")
			return
		}
		clearSSOStateCookie(c, cfg)
		if cfg.Auth.External.ClientID != "" {
			setSSOVerifierCookie(c, cfg, "", -1)
		}
		if !verifySSOState(c, cfg) {
			log.Debug("external sso state rejected")
			respondAPIMessage(c, http.StatusBadRequest, "external sso callback failed")
			return
		}

		if cfg.Auth.External.ClientID != "" {
			var err error
			token, err = redeemSSOCode(c, cfg, code, token)
			if err != nil {
				log.Debug("external sso code rejected", zap.Error(err))
				respondAPIMessage(c, http.StatusBadRequest, "external sso callback failed")
				return
			}
		}

		if token == "" {
			log.Debug("external sso token missing")
			respondAPIMessage(c, http.StatusBadRequest, "external sso callback failed")
			return
		}

		result, err := authService.LoginWithExternalSSO(c.Request.Context(), auth.ExternalSSOLoginRequest{Token: token})
		if err != nil {
			log.Debug("external sso login rejected", zap.Error(err))
			recordAuditEvent(c, auditService, audit.RecordRequest{
				Action:     audit.ActionAuthLoginFailed,
				TargetType: "user",
				Metadata:   map[string]string{"method": "external_sso"},
			})
			respondAPIMessage(c, http.StatusUnauthorized, "external sso callback failed")
			return
		}

		setSessionCookie(c, cfg, authService, result.SessionToken, result.Session.ExpiresAt)
		recordAuditEvent(c, auditService, audit.RecordRequest{
			ActorID:    result.User.ID,
			ActorEmail: result.User.Email,
			Action:     audit.ActionAuthLogin,
			TargetType: "user",
			TargetID:   result.User.ID,
			Metadata:   map[string]string{"method": "external_sso"},
		})
		c.Redirect(http.StatusFound, externalSSOSuccessRedirect(cfg))
	}

	api.POST("/auth/sso/callback", callbackHandler)
	api.GET("/auth/sso/callback", callbackHandler)
}

// buildSSOCallbackURL receives request data, config, and state and returns the backend SSO callback URL.
func buildSSOCallbackURL(request *http.Request, cfg config.Config, state string) (string, error) {
	rawCallbackURL := strings.TrimSpace(cfg.Auth.External.CallbackURL)
	if rawCallbackURL == "" {
		// No explicit callback URL is configured, so we would have to derive one
		// from the request Host. The Host header is client-controlled, and this
		// URL becomes the provider's redirect_to that carries the one-time
		// sso_token, so trusting an arbitrary Host would let an attacker redirect
		// the token to a host they control. Only fall back for loopback origins
		// (development); any real deployment must set an explicit callback URL.
		if !isLoopbackRequestHost(request.Host) {
			return "", errors.WithStack(errors.New("external sso callback url must be configured for non-loopback hosts"))
		}
		rawCallbackURL = requestOrigin(request) + ssoCallbackPath
	}

	callbackURL, err := url.Parse(rawCallbackURL)
	if err != nil {
		return "", errors.Wrap(err, "parse external sso callback url")
	}
	if callbackURL.Scheme != "http" && callbackURL.Scheme != "https" {
		return "", errors.WithStack(errors.New("external sso callback url protocol is unsupported"))
	}
	if callbackURL.Host == "" {
		return "", errors.WithStack(errors.New("external sso callback url host is required"))
	}

	query := callbackURL.Query()
	query.Set("state", state)
	callbackURL.RawQuery = query.Encode()
	return callbackURL.String(), nil
}

// buildSSOLoginRedirectURL receives the SSO login URL and callback URL and returns the provider redirect URL.
func buildSSOLoginRedirectURL(rawLoginURL string, callbackURL string) (string, error) {
	loginURL, err := url.Parse(strings.TrimSpace(rawLoginURL))
	if err != nil {
		return "", errors.Wrap(err, "parse external sso login url")
	}
	if loginURL.Scheme != "http" && loginURL.Scheme != "https" {
		return "", errors.WithStack(errors.New("external sso login url protocol is unsupported"))
	}
	if loginURL.Host == "" {
		return "", errors.WithStack(errors.New("external sso login url host is required"))
	}

	query := loginURL.Query()
	query.Set("redirect_to", callbackURL)
	loginURL.RawQuery = query.Encode()
	return loginURL.String(), nil
}

// externalSSOSuccessRedirect receives config and returns the post-login clean redirect target.
func externalSSOSuccessRedirect(cfg config.Config) string {
	target := strings.TrimSpace(cfg.Auth.External.SuccessRedirectURL)
	if target == "" {
		return "/"
	}

	return target
}

// externalSSOStartPath receives config and returns the public local SSO start path when enabled.
func externalSSOStartPath(cfg config.Config) string {
	if !cfg.Auth.External.Enabled {
		return ""
	}

	return ssoStartPath
}

// isLoopbackRequestHost reports whether the request Host refers to a loopback
// address, for which deriving the SSO callback URL from the client-controlled
// Host header is not exploitable (the token would only redirect to the caller's
// own machine).
func isLoopbackRequestHost(host string) bool {
	host = strings.TrimSpace(host)
	if host == "" {
		return false
	}
	if parsed, _, err := net.SplitHostPort(host); err == nil {
		host = parsed
	}
	host = strings.Trim(host, "[]")
	if strings.EqualFold(host, "localhost") {
		return true
	}
	if ip := net.ParseIP(host); ip != nil {
		return ip.IsLoopback()
	}

	return false
}

// requestOrigin receives an HTTP request and returns the externally visible request origin.
func requestOrigin(request *http.Request) string {
	scheme := "http"
	if request.TLS != nil {
		scheme = "https"
	}
	if forwardedProto := strings.TrimSpace(request.Header.Get("X-Forwarded-Proto")); forwardedProto == "http" || forwardedProto == "https" {
		scheme = forwardedProto
	}

	return scheme + "://" + request.Host
}

// setSSOStateCookie receives state data and writes a short-lived hashed anti-CSRF cookie.
func setSSOStateCookie(c *gin.Context, cfg config.Config, state string) {
	ttl := cfg.Auth.External.StateTTL
	if ttl <= 0 {
		ttl = 5 * time.Minute
	}
	http.SetCookie(c.Writer, &http.Cookie{ //nolint:gosec // SSO CSRF cookies set Secure/HttpOnly/SameSite from runtime config.
		Name:     externalSSOStateCookieName(cfg),
		Value:    auth.HashSessionToken(state),
		Path:     ssoCookiePath,
		MaxAge:   int(ttl.Seconds()),
		Secure:   cfg.Auth.Session.CookieSecure,
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Expires:  time.Now().UTC().Add(ttl),
	})
}

// clearSSOStateCookie receives a Gin context and expires the SSO state cookie.
func clearSSOStateCookie(c *gin.Context, cfg config.Config) {
	http.SetCookie(c.Writer, &http.Cookie{ //nolint:gosec // Expiring SSO cookies preserves Secure/HttpOnly/SameSite from runtime config.
		Name:     externalSSOStateCookieName(cfg),
		Value:    "",
		Path:     ssoCookiePath,
		MaxAge:   -1,
		Secure:   cfg.Auth.Session.CookieSecure,
		HttpOnly: true,
		SameSite: http.SameSiteLaxMode,
		Expires:  time.Unix(0, 0).UTC(),
	})
}

// verifySSOState receives callback request data and reports whether the state matches the state cookie.
func verifySSOState(c *gin.Context, cfg config.Config) bool {
	state := externalSSOCallbackState(c)
	if cfg.Auth.External.ClientID != "" {
		state = ssoCallbackQuery(c).Get("sso_state")
	}
	if state == "" {
		return false
	}
	stateCookie, err := c.Request.Cookie(externalSSOStateCookieName(cfg))
	if err != nil || stateCookie.Value == "" {
		return false
	}

	expectedHash := auth.HashSessionToken(state)
	return subtle.ConstantTimeCompare([]byte(expectedHash), []byte(stateCookie.Value)) == 1
}

func externalSSOCallbackState(c *gin.Context) string {
	if c.Request.Method == http.MethodPost {
		if state := strings.TrimSpace(c.PostForm("state")); state != "" {
			return state
		}
	}

	return strings.TrimSpace(ssoCallbackQuery(c).Get("state"))
}

func externalSSOCallbackToken(c *gin.Context) string {
	if c.Request.Method == http.MethodPost {
		return strings.TrimSpace(c.PostForm("sso_token"))
	}

	token := strings.TrimSpace(ssoCallbackQuery(c).Get("sso_token"))
	if token != "" {
		query := c.Request.URL.Query()
		query.Set("sso_token", "redacted")
		c.Request.URL.RawQuery = query.Encode()
	}

	return token
}

// externalSSOStateCookieName receives config and returns the configured state cookie name.
func externalSSOStateCookieName(cfg config.Config) string {
	name := strings.TrimSpace(cfg.Auth.External.StateCookieName)
	if name == "" {
		return "accounting_sso_state"
	}

	return name
}
