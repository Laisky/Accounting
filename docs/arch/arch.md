# Accounting Architecture

## Overview

Accounting is a single-repository web application for personal, family, and small-team bookkeeping. The backend is written in Go, the frontend is a React/Vite application, and production deployments run as one Go web server that serves both API routes and the built static frontend from `web/dist`.

The product target is a browser-first personal finance system with users, authentication, authorization, multi-book collaboration, account management, multi-currency support, a complete API surface, and an import path for data exported from Wacai.

## Goals

- Provide a browser-first bookkeeping application for entering, reviewing, reconciling, importing, exporting, and reporting financial transactions.
- Support a full user system with registration, login, session management, account recovery, authorization, and auditable identity boundaries.
- Give each user independent personal data while allowing each user to own multiple books and collaborate in books owned by other users.
- Support invite-based book membership with roles, including administrators who can manage the whole book and members who can edit only the entries they created.
- Support income and expense entries with top-level directions and configurable subcategories such as dining, groceries, household goods, salary, bonus, and reimbursements.
- Support personal financial accounts grouped by user-defined account groups such as cash, savings, credit cards, loans, investments, and payment platforms.
- Support multi-currency accounts and entries without assuming that all books use a single currency.
- Provide a stable, documented JSON API for the webapp first and for future CLI/import automation second.
- Support importing data exported from Wacai, including spreadsheet exports when available.
- Keep backend, CLI, frontend, documentation, and deployment files in one repository.
- Let `make dev` start a local Go API server and Vite frontend server for fast iteration.
- Let production builds copy `web/dist` beside the Go binary so the Go web server can serve the SPA.
- Mirror proven conventions from nearby projects: clear `docs/arch` ownership, Go domain packages under `internal`, React under `web`, structured logs, context propagation, and practical Make targets.

## Non-Goals

- This is not an enterprise accounting suite with payroll, invoicing, tax filing, procurement, or general-ledger close workflows.
- This is not a bank-connected aggregation product in the initial architecture; manual entry, file import, and user-reviewed normalization come first.
- This is not a clone of any existing bookkeeping product. The focus is familiar, general bookkeeping workflows, not reproducing another product's implementation details or proprietary UI.
- This is not a mobile-native application.
- This is not an offline-first architecture.

## Repository Layout

```text
.
├── backend/                 # Go web server module.
│   ├── cmd/accounting-server
│   └── internal/
│       ├── audit            # User-visible audit events for security and data changes.
│       ├── auth             # Users, sessions, MFA, passkeys, and external SSO.
│       ├── config           # Environment-backed runtime settings.
│       ├── httpserver       # Gin router, middleware, API handlers, SPA serving.
│       ├── imports          # Import preview parsing and import-batch staging.
│       ├── ledger           # Accounting domain use cases and double-entry postings.
│       ├── logger           # Global logger foundation and context logger fallback.
│       ├── storage          # Database pools, embedded goose migrations, transactions.
│       └── telemetry        # OpenTelemetry tracing and metrics (OTLP push + Prometheus).
├── cli/                     # Go CLI module for operator and automation workflows.
│   ├── cmd/accounting
│   └── internal/app
├── docs/
│   └── arch/                # Long-lived architecture notes.
├── web/                     # React, TypeScript, Vite frontend.
│   └── src
└── Makefile                 # Root development, build, lint, and test commands.
```

## Runtime Shape

```text
Development

Browser ──> Vite dev server :5173 ──/api proxy──> Go backend :8080

Production

Browser ───────────────> Go backend
                         ├── /api/v1/*     JSON APIs (versioned contract)
                         ├── /healthz      liveness probe
                         ├── /readyz       readiness probe (database ping)
                         ├── /metrics      Prometheus scrape endpoint
                         ├── /assets/*     built frontend assets
                         └── /*            SPA index fallback
```

Development keeps frontend reloads fast. Production keeps deployment simple by making the Go server the only public process.

The JSON API is versioned under `/api/v1`. There is no unversioned `/api` alias: retired
`/api/*` paths fall through to the JSON `404` handler, so stale clients fail loudly instead of
silently hitting an old contract. `/healthz`, `/readyz`, and `/metrics` are operational endpoints on
the root router, outside the session middleware and the OpenAPI JSON contract; restrict `/metrics`
at the ingress or reverse proxy.

## Product Requirements

The core product model is user-centered bookkeeping:

- A user owns identity, authentication credentials, personal preferences, personal accounts, import jobs, and audit history.
- A user can create multiple books.
- A book can invite other users and can represent a personal, family, shared living, trip, project, or small-business scenario.
- Book membership must be explicit. The minimum roles are owner, administrator, member, and viewer.
- Book owners and administrators can manage book settings, categories, accounting subjects, members, and all entries in the book.
- Book owner role changes must preserve at least one owner. Promoting a member to owner makes that user the book's primary `ownerUserId`; demoting or removing the primary owner chooses another remaining owner, and demoting or removing the sole owner is rejected.
- Book members can create entries and can edit or delete only entries they created.
- Book viewers can read book data but cannot create or mutate entries.
- Each entry belongs to exactly one book, has an immutable authenticated creator, and is explicitly attributed to one accounting subject in that book. A subject represents who or what the transaction concerns, such as a household common fund, a child, or a project; it need not have a login account. An optional association to an existing member conveys no access rights. Removing the member removes the association, not the subject or its historical entries. Reports aggregate by stable subject ID, not the current linked user or label. A new book seeds one stable owner subject, using a meaningful member display name or the human-readable default Me; raw UID and email are never automatic subject labels.
- Members (access control) and bookkeeping subjects (attribution) are independently navigable account sections. Subject links open the exact ledger-scoped detail route `/subjects/:subjectId?book=...`; managers edit names and optional existing-member associations on the separate `/subjects/:subjectId/edit` route. Creation is unlinked by default. Detail exposes explicit transaction and report actions pre-filtered by the stable subject ID; opening detail itself does not read transaction history. Missing/mismatched ledger or subject identity fails closed, including report filter deep links.
- Each entry has a server-generated globally unique UUIDv7 identifier. Clients, imports, and persistence drivers must not accept caller-supplied non-UUID entry ids.
- Entries must support income and expense as first-class directions. The model must also leave room for transfer, refund, reimbursement, borrow, lend, and repayment flows because imported bookkeeping data commonly contains those concepts.
- Income and expense categories are separate trees. Top-level categories group subcategories such as dining, groceries, household goods, salary, bonus, interest, and reimbursements.
- Newly created books are seeded with a broad editable default category tree so normal household bookkeeping can start without manual category setup.
- Categories must be book-configurable and importable. Imports must preserve raw source category names when a normalized category mapping is uncertain.
- The Record category manager lists the ledger’s category tree by direction, with groups initially collapsed and search revealing matching paths. Category creation and editing each use their own single form. Shareable Record URLs use `categories=select|manage|create|edit`, `categoryBook`, and `categoryId` for edit. Browser history and refresh preserve the requested route and ledger, and server authorization remains authoritative.
- The compact Record composer uses single-line, accessible book/date/account/currency/subject controls, with the ledger-wide top 30 ranked categories in a separate bounded scrolling area. On desktop the category region and numeric pad are side by side; on mobile the keypad stays reachable below the transaction details. Opening arithmetic temporarily collapses the frequent-category list without changing its selection.
- A transfer has independently selected source and destination account/currency legs and native amounts; swapping exchanges both complete legs. Same-currency transfers share the one principal. Distinct currencies require explicitly entered amounts and no-fee confirmation, plus an explicit historical reporting value when neither leg uses the ledger currency. The displayed implied rate is derived only from those entered amounts, not a market FX value. The arithmetic calculator keeps an independent bounded expression draft, evaluates decimal rational operations with normal precedence and rounds the result to cents; only an explicit Use result writes to the highlighted amount. Cancel, invalid/incomplete, negative, divide-by-zero or out-of-range arithmetic never modifies the draft.
- Accounts are personal to a user by default. A book entry can reference an account owned by the entry creator without making that account visible to every book member unless the user explicitly shares or exposes it through an aggregate view.
- Book owners and administrators can remove a book share from an account. Removing a book member does not implicitly unshare accounts owned by that user; account visibility changes must be explicit and audited.
- Accounts can be grouped by user-defined groups such as cash, savings, credit cards, loans, investments, payment platforms, stored-value cards, and receivables.
- Accounts have an immutable default currency, one or more enabled native currencies, and a separate native balance for each currency. The opening balance is denominated only in the default currency. Enabled currencies are extended without deleting historical currency balances. Entries carry transaction currency, selected enabled account currency, book reporting currency, and exchange-rate metadata when they differ. Explicit transfers preserve independent source and destination account/currency/amount legs; the same physical account may exchange between distinct enabled native currencies, but a same-account same-currency transfer is invalid. Native balances are never summed without explicit reporting valuation. Category account suggestions count non-informational entries for the exact active category in the current book, visible accounts only, capped at ten with stable account-ID tie breaking.
- The webapp is the primary interface. CLI workflows should support administration, diagnostics, import automation, and future batch operations.

## Import Compatibility

Importing existing bookkeeping data is a migration convenience, not a runtime dependency. A smooth migration needs more than a flat income/expense CSV importer.

The import system should support:

- Initial authenticated CSV and `.xlsx` preview for Wacai exports through `POST /api/v1/imports/wacai/preview`, using a multipart upload field named `file`.
- Spreadsheet imports must handle the observed Wacai workbook shape with metadata rows before the header row.
- A staging preview that shows parsed rows, detected books, accounts, categories, currencies, members, merchants, tags, and unmapped fields before writing committed ledger records.
- Idempotent preview batches keyed by user, source, and source file hash, with later committed imports also considering source row identity when present, normalized timestamp, amount, account, book, and source-specific identifiers.
- Per-row validation errors and warnings. Invalid rows must not block valid rows from being reviewed, but committed imports must remain explicit.
- Mapping tables for source book, account, category, accounting subject, merchant, tag, and currency values. Source subject names and payer/payee or participant metadata never automatically create membership or a user.
- Raw-source retention for imported rows so future parser improvements can repair or enrich historical imports.
- Rollback or compensating delete for an import batch before the user starts editing imported entries individually.

The importer should expect these bookkeeping concepts:

- Books scoped by scenario and time range.
- Bills or transactions with type, datetime, amount, category, account, book, note, and an accounting subject. Source member and participant text is evidence, not authenticated creator identity.
- Transfers with source and destination accounts.
- Refund and reimbursement states.
- Borrowing, lending, repayment, counterparty, due date, and interest metadata.
- Merchants, tags, attachments, recurring rules, quick-entry templates, budgets, and reminders.
- Account types including cash, savings/debit cards, credit cards, investment accounts, online wallets, stored-value cards, loans, receivables, and payables.

Import caveats:

- Source exports may offer CSV and Excel-style formats, but no external tool guarantees a stable export schema.
- Observed export tables and fields are useful for field discovery but must be treated as version-specific evidence.
- The first implementation should use schema detection and explicit user mapping rather than assuming one canonical export layout.
- Automated migration promises must be verified against current export behavior before release because export access and file shape may change.

## Backend Architecture

The backend uses Gin because the reference projects already use Gin, `github.com/Laisky/gin-middlewares/v7`, and request-scoped structured logging. The server is assembled in `backend/internal/httpserver.NewServer`.

Key responsibilities:

- `cmd/accounting-server`: process startup, signal handling, graceful shutdown.
- `internal/audit`: sanitized audit event recording and actor-scoped audit reads.
- `internal/config`: environment parsing with explicit defaults.
- `internal/logger`: global structured logger foundation plus `FromContext` for non-Gin business code.
- `internal/httpserver`: middleware, route registration, the single storage-driver selection point (`openStorage`), RFC 9457 problem responses, health/readiness probes, SPA fallback, and development proxy hooks.
- `internal/imports`: import preview parsing, source hashing, parser diagnostics, import-batch staging, and the apply claim/finalize/revert state machine.
- `internal/ledger`: domain use cases for books, entries, accounts, categories, reporting, double-entry postings, and periodic journal reconciliation.
- `internal/storage`: PostgreSQL and SQLite database pools, embedded goose migrations, transaction helpers, and dialect placeholder rebinding shared by every relational repository.
- `internal/telemetry`: OpenTelemetry tracing, the shared meter provider, OTLP metric push, and the Prometheus `/metrics` reader.

Request handlers must retrieve the request logger with `gmw.GetLogger(c)` once per handler and pass `c.Request.Context()` into business services. Business logic should use context-aware loggers, not package globals.

Authentication and authorization must be enforced in middleware and service-level policy checks. Handlers should authenticate the user, load book membership when the route is book-scoped, and call domain services with an actor object that contains the user id, membership role, and request context.

Sensitive values such as passwords, reset tokens, invite tokens, API keys, and session secrets must never be logged. Token and signature comparisons must use constant-time comparison. Password hashing uses Argon2id with OWASP baseline parameters (`m=19456,t=2,p=1`) for new hashes while preserving PBKDF2-SHA256 600,000-iteration legacy verification and transparent rehash after successful login.

The HTTP layer rejects unknown JSON fields and caps normal JSON request bodies at 1 MiB. Larger
multipart import uploads keep their separate import-specific limit. Browser security headers include
content type sniffing protection, frame protection, referrer policy, a restrictive application CSP,
and HSTS outside local debug mode.

## Authentication Architecture

Accounting should follow the proven `one-api` authentication shape while keeping the product focused on email-first bookkeeping:

- Email/password registration and login are first-class and independently configurable.
- Registration can be disabled globally without disabling existing-user login.
- Email verification should be required by default before a newly registered user can use the application.
- Password reset should use one-time email verification codes with expiry and single-use semantics.
- Cloudflare Turnstile must be supported on registration and login. The default product posture should bind Turnstile to both routes when enabled, while allowing an `after_failure` login mode that requires Turnstile after a recent failed login for the same email.
- Sessions should be HTTP-only, SameSite=Lax cookies. Production deployments must use Secure cookies.
- Session values should contain only stable user identity and role/status data, not secrets.
- Password reset, TOTP disable, and explicit logout-all must revoke every active session for the user; explicit logout-all records `auth.logout_all`.
- User `id` values are public stable UIDs generated as UUIDv7. APIs must never expose database-internal incrementing identifiers as user identity, and external SSO auto-provisioning must preserve the UUIDv7 UID carried in the SSO token subject (`sub`/`uid`).
- Password hashes must use OWASP-compliant parameters and must never be returned by any API.
- Auth routes must not reveal whether an email exists when credentials, reset requests, or verification requests fail.
- TOTP is an optional per-user MFA method. Setup stores the generated secret only as `enc:v1:` envelope ciphertext until the user confirms a valid code; confirmed TOTP secrets stay envelope-encrypted at rest with a configured active key and optional retired decrypt-only keys.
- TOTP verification must be rate-limited and must reject recently reused codes through a short replay cache, using PostgreSQL or Redis-compatible storage once available. The fallback in-memory cache is acceptable only for local development.
- Passkey login is an optional WebAuthn flow. Users can register multiple passkeys after login, and passkey login should support discoverable credentials.
- Passkey credentials must store raw credential id, public key, sign count, backup flags, transports, AAGUID, human label, and timestamps. Private key material is never stored by the server.
- External SSO login is optional and configuration-driven. When enabled, the backend redirects users to the configured SSO login URL, then verifies the returned `sso_token` locally as an EdDSA JWT with the configured public Ed25519 key. Deployments should configure the public key PEM directly; the SSO metadata URL (`/runtime-config.json`, also surfaced by the provider token page) is an explicit fallback for key metadata discovery. Verification checks the algorithm/type, signature, `exp`/`iat`, issuer, `jti`, and that `sub == uid`, maps the SSO username to a local active user, binds the first verified SSO subject to that user record, and can provision that local user automatically only when explicitly configured.
- Admins may disable another user's TOTP or passkeys for account recovery, but these actions must be audited.
- The webapp must show available login methods based on public runtime config, but public config must expose only non-secret values such as Turnstile site key, passkey relying-party metadata, and the local SSO start path.

Durable source reference for password storage: OWASP Password Storage Cheat Sheet,
https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html.

Initial auth API shape:

- `POST /api/v1/auth/register`: email/password registration with Turnstile and optional email verification code.
- `POST /api/v1/auth/login`: email/password login with Turnstile and optional `totp_code`.
- `POST /api/v1/auth/logout`: clears the active session.
- `POST /api/v1/auth/logout-all`: clears every active session owned by the authenticated user.
- `GET /api/v1/auth/email/verification`: sends a verification code for registration or email binding.
- `POST /api/v1/auth/password-reset/request`: sends a password reset code.
- `POST /api/v1/auth/password-reset/confirm`: verifies a reset code and updates the password.
- `GET /api/v1/auth/totp/status`: returns whether the authenticated user has TOTP enabled.
- `POST /api/v1/auth/totp/setup`: creates a temporary TOTP secret and returns an otpauth URI.
- `POST /api/v1/auth/totp/confirm`: verifies the temporary TOTP code and stores the secret.
- `POST /api/v1/auth/totp/disable`: verifies a TOTP code and disables TOTP.
- `POST /api/v1/auth/passkeys/login/begin`: starts a discoverable WebAuthn login ceremony.
- `POST /api/v1/auth/passkeys/login/finish`: completes a discoverable WebAuthn login ceremony and creates a session.
- `GET /api/v1/auth/sso/start`: creates a short-lived anti-CSRF state cookie and redirects to the configured external SSO login URL.
- `POST /api/v1/auth/sso/callback`: validates form-posted `state` and `sso_token`, creates a local session cookie, and redirects to a clean application URL. A deprecated GET compatibility route remains for providers that cannot form-post and redacts `sso_token` from the request URL before logging completes.
- `GET /api/v1/auth/passkeys`: lists the authenticated user's passkeys with bounded pagination.
- `POST /api/v1/auth/passkeys/register/begin`: starts WebAuthn registration for the authenticated user.
- `POST /api/v1/auth/passkeys/register/finish`: stores the confirmed passkey credential.
- `PUT /api/v1/auth/passkeys/{id}`: renames a passkey owned by the authenticated user.
- `DELETE /api/v1/auth/passkeys/{id}`: deletes a passkey owned by the authenticated user.

## Frontend Architecture

The frontend is a Vite React app under `web/`. The public first screen is a product landing page that explains Accounting's bookkeeping model and routes returning users through an explicit header sign-in action; authenticated users still land in the operational bookkeeping workspace.

Expected direction:

- `src/main.tsx` owns bootstrapping.
- `/` is public for signed-out visitors and presents the landing page. `/login`, `/register`, and recovery routes remain real application screens rather than embedded landing-page modals. Authenticated visits to `/` redirect to `/home`.
- Authentication screens should be real application screens: login, registration, account recovery, and invite acceptance.
- The primary authenticated layout should make book switching, account context, quick entry, transaction review, and import review immediately available.
- Shared UI should move into `src/components` once it is reused.
- Feature slices should live under `src/features/<feature>`.
- API clients should live under `src/lib/api`.
- Frontend implementation decisions for responsive layout, CSS architecture, color, focus, and touch targets should stay aligned with `docs/arch/frontend.md`.
- Build output stays in `web/dist` and is never hand-edited.
- Every authenticated page has a canonical browser route that can be opened directly: `/home`,
  `/accounts`, `/accounts/<accountID>/transactions`, `/record`, `/entries/<entryID>`,
  `/reports/<dimension>`, `/imports`, `/me`, `/me/profile`, `/me/security`, and
  `/search?query=...`. The SPA fallback must serve these routes in production.
- The Reports Trend tab summarizes income, expense, and net balance for the selected month or year, and plots their period buckets in the book reporting currency using the same entry conversion rules as other report dimensions.
- When the Reports Category or Subcategory tab uses the all-flow filter, the frontend presents expense, income, and net balance as separate sections instead of mixing opposite cashflow directions in one ranked chart.
- The Reports Member tab presents member expense, member income, and member balance separately when the all-flow filter is active. Each member section includes a generated family shared row that aggregates all visible members before the individual member rows.

Vite proxies `/api` (which covers the versioned `/api/v1` API) to the Go server during local development. The Go server serves `web/dist` in production or whenever the built directory exists locally.

## Engineering Gates

Before release, repository changes must keep the root gates passing:

- `make lint` runs Go formatting/tidy/vet for `backend/` and `cli/`, backend
  `golangci-lint` v2 with security and correctness analyzers from `backend/.golangci.yml`,
  then frontend Prettier, ESLint, Stylelint, Knip, i18n alignment, and OpenAPI
  generated-type freshness checks.
- `make test` runs backend and CLI `go test -race -cover ./...` plus frontend Vitest.
- `make backend-vuln` runs `govulncheck` against the backend module.
- `make e2e` runs the Playwright browser suite for API/UI flows.

GitHub Actions enforce these same gates for pull requests. The Go workflow starts a Postgres 17
service, sets `DATABASE_URL` for SQL-path tests, runs backend and CLI lint, verifies generated Go
lint edits are committed, builds both Go modules, runs `make backend-vuln`, and then runs the
race/coverage tests. Frontend build plus future accessibility, visual, and observability checks
remain tied to the architecture overhaul phases.

The CI floor is split across `.github/workflows/go.yml`, `.github/workflows/web.yml`,
`.github/workflows/e2e.yml`, and `.github/workflows/contract.yml`. Web jobs use Node 24 and
pnpm 10.34.10 so Vite, Knip, OpenAPI generation, and Playwright run on a supported runtime. The
contract workflow verifies that frontend generated API types are current with `docs/api/openapi.yaml`;
backend Go tests validate representative httptest responses against the same contract with
`github.com/getkin/kin-openapi`.

The contract-test dependency is pinned to kin-openapi v0.144.0 or later to include the
[authentication default fix](https://github.com/getkin/kin-openapi/security/advisories/GHSA-r277-6w6q-xmqw)
and the [schema-less parameter fix](https://github.com/getkin/kin-openapi/security/advisories/GHSA-jpcw-4wr7-c3vq).
Retained dependency regressions require protected operations to reject requests without a
verifier, allow verified credentials and public operations, and return a validation error
without panicking for a schema-less content parameter. These guard the test dependency;
Accounting's production authentication is enforced by its own middleware.

## API Contract

The first persistent API description lives in `docs/api/openapi.yaml` with shared schemas split into
`docs/api/schemas.yaml` so each manually maintained contract file stays under the repository line
limit. The document targets OpenAPI 3.1.2 because the chosen frontend generator currently supports
OpenAPI 3.0/3.1. Frontend API response and request aliases are generated into
`web/src/lib/api/generated/schema.d.ts` by:

```sh
pnpm --dir web run gen:api
```

`pnpm --dir web run check:api` regenerates that file and fails on stale tracked output. Frontend
domain API modules must import contract-backed schema aliases from the generated file, and only
`web/src/lib/apiClient.ts` may call `fetch` directly for application API requests.

The contract's single server base is `/api/v1` (`servers: - url: /api/v1`), so contract paths such as
`/books` are served at `/api/v1/books`.

API error responses are [RFC 9457](https://www.rfc-editor.org/rfc/rfc9457) problem documents served
as `application/problem+json` (`ProblemDetail` in `docs/api/schemas.yaml`):

```json
{
  "type": "about:blank",
  "title": "Stable English title",
  "status": 409,
  "detail": "Human readable detail",
  "code": "stable_machine_code",
  "requestId": "optional"
}
```

`code` is a governed extension member: `backend/internal/httpserver/problem_codes.go` registers 16
stable codes (`invalid_request_body`, `validation_failed`, `invalid_ledger_input`,
`authentication_required`, `invalid_credentials`, `totp_required`, `access_denied`,
`ledger_access_denied`, `not_found`, `ledger_not_found`, `conflict`, `payload_too_large`,
`rate_limited`, `import_failed`, `exchange_rates_unavailable`, `internal_error`), each bound to one
canonical HTTP status and title. Codes never change with message wording; unknown messages fall back
to the generic code for their status class. A single emitter (`respondProblem`) writes every error
and logs it by tier: 5xx at error, 429 at warn, other 4xx at debug.

The frontend `ApiError` preserves the status, code, optional request id, and parsed body, and uses
`detail` (falling back to `title`) as its message. User-facing copy is mapped from `ApiError.code`
through `web/src/lib/apiErrorMessage.ts` and the i18n bundles.

## API Boundary

Initial endpoints:

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/v1/health` | Process health check. |
| `GET` | `/api/v1/runtime-config` | Public runtime settings for the frontend. |
| `GET` | `/api/v1/ledger/summary` | Placeholder ledger aggregate for the first UI. |
| `POST` | `/api/v1/auth/register` | Email/password registration with optional pending email verification. |
| `POST` | `/api/v1/auth/login` | Email/password login that creates an HttpOnly session cookie. |
| `POST` | `/api/v1/auth/logout` | Session revocation and cookie clearing. |
| `GET` | `/api/v1/auth/session` | Authenticated session and actor read. |
| `GET` | `/api/v1/auth/email/verification` | Email verification code request with generic non-secret response. |
| `POST` | `/api/v1/auth/email/verification` | Email verification code confirmation that activates pending users. |
| `POST` | `/api/v1/auth/password-reset/request` | Password reset code request with generic non-secret response. |
| `POST` | `/api/v1/auth/password-reset/confirm` | Password reset code confirmation that updates the password. |
| `GET` | `/api/v1/auth/totp/status` | Authenticated TOTP enabled-state read. |
| `POST` | `/api/v1/auth/totp/setup` | Authenticated TOTP setup start with pending session-scoped secret and otpauth URI. |
| `POST` | `/api/v1/auth/totp/confirm` | Authenticated TOTP setup confirmation with one-time code validation. |
| `POST` | `/api/v1/auth/totp/disable` | Authenticated TOTP disable with one-time code validation. |
| `POST` | `/api/v1/auth/passkeys/login/begin` | Starts a discoverable WebAuthn passkey login ceremony. |
| `POST` | `/api/v1/auth/passkeys/login/finish` | Completes a discoverable WebAuthn passkey login ceremony and creates an HttpOnly session cookie. |
| `GET` | `/api/v1/auth/sso/start` | Starts configured external SSO login with a short-lived state cookie and provider redirect. |
| `POST` | `/api/v1/auth/sso/callback` | Validates the form-posted external SSO token server-side, creates a local session cookie, and redirects to a clean URL. Deprecated GET compatibility remains for providers that cannot form-post. |
| `GET` | `/api/v1/auth/passkeys` | Authenticated paginated list of public passkey metadata for the current user. |
| `POST` | `/api/v1/auth/passkeys/register/begin` | Starts an authenticated WebAuthn passkey registration ceremony. |
| `POST` | `/api/v1/auth/passkeys/register/finish` | Completes an authenticated WebAuthn passkey registration ceremony and stores the public credential. |
| `PUT` | `/api/v1/auth/passkeys/{id}` | Authenticated passkey label update for an owned passkey. |
| `DELETE` | `/api/v1/auth/passkeys/{id}` | Authenticated passkey deletion for an owned passkey. |
| `GET` | `/api/v1/audit` | Authenticated user-visible audit event list for the current actor. |
| `GET` | `/api/v1/admin/audit` | Authenticated global audit event list for configured administrators. |
| `GET` | `/api/v1/books` | Authenticated paginated list of books where the current user has explicit membership, including the current user's role. |
| `POST` | `/api/v1/books` | Authenticated book creation with server-controlled id, owner, owner membership, and timestamps. |
| `GET` | `/api/v1/books/{bookID}` | Authenticated role-aware book settings read for explicit book members. |
| `PATCH` | `/api/v1/books/{bookID}` | Authenticated book settings update for owners and administrators, currently name and reporting currency. |
| `GET` | `/api/v1/books/{bookID}/members` | Authenticated paginated explicit member list for book members. |
| `POST` | `/api/v1/books/{bookID}/members` | Authenticated member addition for owners and administrators, with server-controlled timestamps. New members can be administrators, members, or viewers. |
| `PATCH` | `/api/v1/books/{bookID}/members/{userID}` | Authenticated member role update for owners and administrators, including owner promotion and sole-owner protection. |
| `DELETE` | `/api/v1/books/{bookID}/members/{userID}` | Authenticated member removal for owners and administrators, with sole-owner protection. |
| `GET` | `/api/v1/books/{bookID}/ledger/summary` | Authenticated book-scoped summary using explicit membership policy and optional UTC `start_date` / `end_date` day filters. |
| `GET` | `/api/v1/accounts` | Authenticated paginated list of personal accounts owned by the current user. |
| `POST` | `/api/v1/accounts` | Authenticated personal account creation with server-controlled id, owner, and timestamps. |
| `PATCH` | `/api/v1/accounts/{accountID}` | Owner-only atomic account name, type, group and additive currency settings update; immutable default currency, original opening balance, shares and transactions are preserved. |
| `PATCH` | `/api/v1/accounts/{accountID}/currencies` | Extend the owning user’s enabled native currency set while retaining historical currencies. |
| `GET` | `/api/v1/accounts/balances` | Owner-scoped native balance rows, one per enabled account currency. |
| `GET` | `/api/v1/books/{bookID}/categories/{categoryID}/account-usage` | At most ten visible source accounts ranked by exact category usage. |
| `DELETE` | `/api/v1/accounts/{accountID}/shares/{bookID}` | Authenticated account unshare for book owners and administrators. |
| `GET` | `/api/v1/accounts/groups` | Authenticated paginated list of personal account groups owned by the current user. |
| `POST` | `/api/v1/accounts/groups` | Authenticated personal account group creation with server-controlled id, owner, and timestamps. |
| `PATCH` | `/api/v1/accounts/groups/{groupID}` | Authenticated personal account group update for the owning user. |
| `GET` | `/api/v1/books/{bookID}/categories` | Authenticated paginated category tree list for explicit book members. |
| `POST` | `/api/v1/books/{bookID}/categories` | Authenticated category creation for book owners and administrators. |
| `PATCH` | `/api/v1/books/{bookID}/categories/{categoryID}` | Authenticated category update and soft archive for book owners and administrators. |
| `GET` | `/api/v1/books/{bookID}/entries` | Authenticated paginated entry list for explicit book members. |
| `GET` | `/api/v1/books/{bookID}/subjects` | Paginated ledger-scoped attribution subjects; authorized book members only. |
| `POST` | `/api/v1/books/{bookID}/subjects` | Create subject with optional association to existing member; book managers only. |
| `PATCH` | `/api/v1/books/{bookID}/subjects/{subjectID}` | Rename, archive, or explicitly link/unlink subject; book managers only. |
| `POST` | `/api/v1/books/{bookID}/entries` | Authenticated entry creation for owners, administrators, and members, requiring a book-scoped `subjectId`, with server-controlled UUIDv7 id, creator, and book fields. |
| `PATCH` | `/api/v1/books/{bookID}/entries/{entryID}` | Authenticated partial entry update with owner/administrator override and member creator-only policy. |
| `DELETE` | `/api/v1/books/{bookID}/entries/{entryID}` | Authenticated entry deletion with owner/administrator override and member creator-only policy. |
| `POST` | `/api/v1/imports/wacai/preview` | Authenticated Wacai CSV or `.xlsx` import preview from multipart field `file`, returning `201` with a staged preview batch. |
| `POST` | `/api/v1/books/{bookID}/imports/{batchID}/apply` | Authenticated Wacai import commit for the selected ledger with source-hash confirmation and optional subject/account mappings. |

Future APIs stay grouped by domain under the `/api/v1` base; a breaking contract change requires a new version prefix rather than an in-place edit:

- `/api/v1/auth`: session refresh, recovery-code administration, passkey admin recovery, and invite acceptance beyond the initial email/password, verification, password-reset, TOTP, and user-owned passkey contract.
- `/api/v1/users`: profile, preferences, and identity-safe user lookup for invitations.
- `/api/v1/books`: invitations and invitation acceptance beyond explicit member management.
- `/api/v1/books/{bookID}/entries`: income, expense, transfer, refund, reimbursement, borrow, lend, and repayment entries.
- `/api/v1/books/{bookID}/categories`: category mapping and display metadata beyond the initial create/update/archive contract.
- `/api/v1/accounts`: account balances, credit-card settings, and visibility settings beyond the initial account and group create/list/update contract.
- `/api/v1/imports`: mapping, commit, rollback, durable raw-file storage, and import-batch status beyond the initial Wacai CSV and `.xlsx` preview contract.
- `/api/v1/reconciliation`: statement-period matching and lock records.
- `/api/v1/reports`: book-level and personal reports by category, account, member, merchant, tag, and time range.
- `/api/v1/audit`: membership, import commit/rollback, reconciliation, and admin recovery audit events beyond the initial auth, ledger mutation, and import-preview feed.

Initial auth, book, account, category, entry, and import request contracts:

- `POST /api/v1/auth/register` accepts `email`, `password`, and optional `turnstile_token`. The response returns public user data only. Password hashes and plaintext passwords are never returned.
- `POST /api/v1/auth/login` accepts `email`, `password`, and optional `turnstile_token`. The response returns public user and session metadata and sets the configured HttpOnly session cookie. After six consecutive failed password attempts for a normalized email address, login stores an exponential account lockout starting at one minute, doubling on later consecutive failures, and capping at one hour. While locked, even the correct password receives `429 Too Many Requests` with `Retry-After` and records `auth.login_locked`.
- `GET /api/v1/auth/email/verification` accepts `email` as a query parameter and returns a generic `202 Accepted` response with expiry metadata. The response never includes the verification code.
- `POST /api/v1/auth/email/verification` accepts `email` and `code`, consumes the one-time code, and returns public user data after activation.
- `POST /api/v1/auth/password-reset/request` accepts `email` and returns a generic `202 Accepted` response with expiry metadata. The response never includes the reset code or reveals whether the email exists.
- `POST /api/v1/auth/password-reset/confirm` accepts `email`, `code`, and `newPassword`, consumes the one-time code, and returns public user data. Plaintext passwords are never returned.
- `GET /api/v1/auth/totp/status` returns whether the authenticated user has TOTP enabled.
- `POST /api/v1/auth/totp/setup` stores a pending TOTP secret against the current session and returns an otpauth URI and expiry. The response does not expose a separate secret field.
- `POST /api/v1/auth/totp/confirm` accepts `code`, validates the pending session-scoped secret, stores the confirmed secret on the user, and clears the pending setup.
- `POST /api/v1/auth/totp/disable` accepts `code`, validates the current TOTP secret, and clears the stored secret. Login for TOTP-enabled users requires `totp_code`, rejects replayed codes, and applies per-user failed-code limits.
- Passkey begin endpoints return a server-side `flowId` plus WebAuthn public-key options. Finish endpoints accept `flowId` and a nested browser credential response. Registration requires an authenticated session and stores credential id, public key, sign count, backup flags, transports, AAGUID, label, and timestamps without private key material.
- External SSO start accepts no body, stores only a hashed state value in an HttpOnly cookie, and redirects to the configured SSO login URL with `redirect_to`. The callback accepts form-posted `state` and `sso_token`, validates state with a constant-time comparison, validates the token server-side, clears the state cookie, creates the local session cookie, and never returns the token in a response body. The GET callback remains only as compatibility fallback and redacts `sso_token` from the URL before request logging completes.
- `GET /api/v1/users/me` returns the authenticated user's public profile and preferences, including `baseCurrency`.
- `PATCH /api/v1/users/me` accepts `baseCurrency` and returns the updated public user. The supported initial profile currencies are `USD`, `EUR`, `CNY`, and `CAD`; unsupported currencies and unknown JSON fields are rejected.
- Paginated list endpoints accept optional `page` and `page_size`, reject unknown query filters, and bound `page_size` to at most `100`. New list endpoints return an envelope with `items`, `page`, `pageSize`, and `total`; the existing entry list keeps its domain-specific `entries` field with the same pagination metadata.
- `GET /api/v1/audit` accepts optional `page` and `page_size`, returns only audit events for the authenticated actor, and omits secret metadata such as passwords, tokens, secrets, and one-time codes. `GET /api/v1/admin/audit` returns the global audit feed only for authenticated users whose email is listed in `ACCOUNTING_ADMIN_EMAILS`. Audit events carry a monotonically increasing `seq` plus `prevHash`/`hash` chain fields so adjacent tampering is detectable. Failed password-login and lockout events include `metadata.subjectHash`, a SHA-256 hash of the normalized attempted email, instead of the raw guessed email. The initial feed records registration, login, logout, logout-all, login failures, verification and password-reset requests and confirmations, TOTP setup/enable/disable, passkey registration/login/rename/delete, book create/update, account group create/update, account create, category create/update, entry create/update/delete, and Wacai import-preview creation.
- `POST /api/v1/books` accepts `name` and `reportingCurrency`. The response returns the created book as a role-aware book list item with owner role for the creator.
- `PATCH /api/v1/books/{bookID}` accepts optional `name` and `reportingCurrency`. At least one field is required. The server controls book id, owner, role, and timestamps.
- `GET /api/v1/books/{bookID}/members` returns paginated explicit members for the book. `POST /api/v1/books/{bookID}/members` lets owners and administrators add explicit administrators, members, and viewers. `PATCH /api/v1/books/{bookID}/members/{userID}` updates a member role, including owner promotion, while rejecting sole-owner demotion. `DELETE /api/v1/books/{bookID}/members/{userID}` removes a member while rejecting sole-owner removal. Invitation and invite acceptance contracts remain future work until user lookup and invite contracts are defined.
- `GET /api/v1/books/{bookID}/subjects` returns a paginated list of ledger-scoped accounting subjects, including archived subjects for historical reporting. `POST /api/v1/books/{bookID}/subjects` creates a named subject; `PATCH /api/v1/books/{bookID}/subjects/{subjectID}` changes its name, archival state, or optional existing member association. A null association explicitly unlinks it. Only existing members may be linked; the ledger's ACL is unchanged by any subject operation. Existing entries retain their subject IDs when the label or association changes.
- `POST /api/v1/accounts` accepts `groupId`, `name`, `type`, `currency`, `sharedBookIds`, and `openingBalanceCents`. The supported initial account types are `cash`, `savings`, `credit_card`, `loan`, `investment`, and `payment_platform`; stored-value, receivable, and payable variants remain import/modeling targets until explicit product contracts are added.
- `DELETE /api/v1/accounts/{accountID}/shares/{bookID}` removes a book id from an account's `sharedBookIds` when the actor is an owner or administrator of that book. The response returns the updated account.
- `POST /api/v1/accounts/groups` accepts `name` and `sortOrder`; `PATCH /api/v1/accounts/groups/{groupID}` accepts optional `name` and `sortOrder`. Account groups are personal to the authenticated user, and ownership is server-controlled.
- `POST /api/v1/books/{bookID}/categories` accepts `parentId`, `name`, `direction`, `sortOrder`, and `rawSourceName`. Category direction must be `income` or `expense`.
- `PATCH /api/v1/books/{bookID}/categories/{categoryID}` accepts optional `parentId`, `name`, `direction`, `sortOrder`, `archived`, and `rawSourceName`. Category removal is archival by setting `archived=true`; hard delete is deferred to avoid breaking historical entry references.
- `PATCH /api/v1/books/{bookID}/entries/{entryID}` accepts optional `subjectId`, `type`, `accountId`, `destinationAccountId`, `categoryId`, `amountCents`, `transactionCurrency`, `exchangeRate`, `occurredAt`, `note`, `merchant`, and `tags`. At least one field is required. The server controls id, book id, creator, account currency, book reporting currency, raw source, and timestamps.
- `POST /api/v1/imports/wacai/preview` accepts authenticated `multipart/form-data` with a required `file` field. Initial support accepts CSV and `.xlsx`, including Wacai workbooks with metadata rows before the table header, and returns `201 Created` with a preview batch containing source hash, parser version, detected schema, preview rows, row-level warnings/errors, source type, transfer destination account, participants, attributes, and detected books, accounts, categories, currencies, members, merchants, and tags. Re-uploading the same file for the same user and source returns the same idempotent preview batch.
- `POST /api/v1/books/{bookID}/imports/{batchID}/apply` applies a reviewed Wacai batch to one explicit destination book. The request accepts `sourceHash` and optional `subjectMappings`, a source subject-name to existing destination subject ID map. A previously resolved source label is reused in the same book; otherwise the importer creates a distinct unlinked subject. A missing primary source subject maps to a deterministic unlinked Unspecified subject. No user lookup or membership creation occurs, even when a source label matches a person's name; the authenticated importer is the immutable entry creator. An explicit source member field takes precedence, including a blank value; when that field is absent and exactly one participant is present, that label is the primary accounting subject. Multiple participants and payer/payee text remain source context, never authorization or an inferred allocation. Original participant metadata and source identity are unchanged. During apply, the server supplements missing imported account references by creating user-owned accounts under a Wacai import account group, shares those accounts with the destination book, creates missing category trees from slash-separated Wacai category paths, and maps transfers to source and destination accounts when both endpoints are present. The uploader-owned parsed source artifact is reusable independently for each explicitly authorized destination ledger. Apply is serialized by a compare-and-swap claim on the pair (batch, destination book), with a private claim token protecting stale compensation/finalization. The handler claims an absent/preview application, finalizes its own applying claim with committed entry IDs and skipped rows, or reverts its own failed claim. A concurrent same-book loser receives the stored ledger-specific commit summary (HTTP 200) once complete, or HTTP 409 while the winner is in flight. Different authorized books have independent receipts and durable source claims. Current writer membership is checked before receipt lookup or mutation; no viewer or other ledger receives another destination's saved result. Automatic imported account resolution matches a target-book-exclusive account or creates a separate target account; global or multi-book accounts require explicit choice. Exact same-ledger replay returns original summary with zero newly imported.
- Mutating book, account, category, and entry requests reject unknown JSON fields, return `201` for creates and `200` for updates, map validation failures to `400`, policy failures to `403`, and missing referenced resources to `404`.

API design rules:

- Every mutating route must authenticate the actor and enforce role-based authorization.
- Book-scoped routes must reject access when the actor is not a member of the book.
- Entry update and delete operations must enforce creator ownership unless the actor is a book owner or administrator.
- Public auth routes must apply critical rate limits and Turnstile checks when configured.
- Request and response bodies must use explicit JSON schemas. Unknown client fields should fail closed on mutating requests after the API contract is stable.
- List routes must paginate and bound page sizes to prevent accidental memory pressure.
- Filters must be validated and normalized before they reach repository code.
- Complex reads and joins should use explicit SQL or query-builder code owned by repositories, not controller-built query fragments.

Date-range filters must use UTC and include the full final day by ending just before `00:00` of the next day.

## Data Model Direction

The durable model should support personal cashflow bookkeeping first while leaving a path toward double-entry internals for reconciliation and reporting.

Core entities:

- User: identity, authentication settings, profile, preferences including the primary summary display currency, and audit actor.
- Session: authenticated browser session with expiry, rotation, and revocation.
- Book: bookkeeping workspace with owner, settings, base reporting currency, category policy, and membership.
- Book member: user-to-book relationship with role, display name, invite status, and timestamps.
- Accounting subject: ledger-scoped stable identity, editable display name and archival state, optional association to an existing member; not a user or access grant. Source subject mappings use the destination book plus source and source label identity.
- Book invitation: invite token metadata, role, inviter, expiry, accepted user, and revocation state.
- Entry: user-facing bill or transaction with book, authenticated creator, accounting subject, type, occurred-at time in UTC, amount, currency, category, account references, note, merchant, tags, and source metadata.
- Category: book-owned income or expense tree node with parent, display metadata, sort order, and archived state.
- Account group: user-owned grouping for personal accounts.
- Account: user-owned financial account with type, group, currency, name, provider metadata, balance settings, and optional credit or statement settings.
- Exchange rate: rate source, base currency, quote currency, effective time, and precision metadata.
- Import source batch: immutable uploader-owned upload metadata, parser version, source hash, detected schema, preview rows and diagnostics. Application receipt: independently scoped batch/book lifecycle and private claim token, committed entry IDs, skipped rows and timestamp; source identities are ledger-local.
- Audit event: security-relevant and data-changing events with actor, target, action, timestamp, and sanitized metadata.

Book `reportingCurrency` remains the accounting context for the book and recorded entries. User `baseCurrency` is a profile preference for display: dashboard, account, and report summaries convert visible aggregate totals into the authenticated user's selected currency when exchange-rate data is available.

Entry types should include at least:

- `expense`: money leaves the selected account and contributes to expense reporting.
- `income`: money enters the selected account and contributes to income reporting.
- `transfer`: money moves between two accounts and does not count as income or expense.
- `refund`: reverses or offsets an expense while preserving the original spending context.
- `reimbursement`: tracks money expected from or received from another party.
- `borrow`: records money received from another party with repayment expectations.
- `lend`: records money paid to another party with collection expectations.
- `repayment`: closes or reduces borrow/lend balances.

The double-entry layer is additive and audit-only; it never feeds the external `Entry` or
`BookSummary` JSON:

- Journal entry (`journal_entries`): one row per stored entry, with occurred-at time in UTC.
- Posting (`postings`): one debit or credit leg within a journal. `amount_cents` is in the leg's own
  account/transaction currency and `reporting_cents` (migration `00003_posting_reporting`) is the same
  leg converted to the book reporting currency, so per-journal debit = credit is checkable in SQL.
- The relational ledger repository builds each entry's balanced two-leg journal
  (`buildPostings` + `assertJournalBalanced`) and writes it in the same transaction as the entry;
  entry updates replace the journal (delete-then-insert) and deletes remove it. The memory driver does
  not keep postings.
- Reconciliation: `ReconcileBook` counts journals whose reporting-currency debits and credits differ by
  more than the per-leg rounding tolerance. A shutdown-aware background task sweeps every book each
  `ACCOUNTING_LEDGER_RECONCILE_INTERVAL` (default `1h`) on SQL drivers, logs any imbalance at error
  level, and records reconciliation metrics. Statement-period matching and lock records remain future
  work.

Persistent storage is hidden behind `Store` interfaces owned by each domain package (`ledger`,
`auth`, `audit`, `imports`). `httpserver.openStorage` is the single driver-selection point:

- `memory` (default) keeps all state in process memory for local development and tests. It is not
  durable and seeds demo ledger data.
- `sqlite` and `postgres`/`postgresql` open one shared pool through `backend/internal/storage`, apply
  the embedded goose migrations at startup, and construct each domain's relational `SQLRepository`.
  Every create, update, delete, counter increment, and import-batch state transition writes SQL rows
  synchronously before returning success; reads query the relational tables directly with
  bounded, parameterized SQL.

There is no JSON-file driver: the former `file` driver (JSON snapshots under
`ACCOUNTING_PERSISTENCE_DIR`) and the interim shared `accounting_records` JSON table were removed when
the server switched to the relational schema, and `ACCOUNTING_PERSISTENCE_DRIVER=file` now fails
startup validation. Data written by those legacy stores is not migrated automatically; the legacy
`accounting_records` table, if present in an existing database, is left untouched and unused.

`backend/internal/storage` opens Postgres and SQLite database pools, exposes a domain-neutral `DBTX`
transaction surface, applies embedded goose migrations (tracked in `goose_db_version`), and owns
dialect placeholder rebinding. Migrations exist for both dialects under
`backend/internal/storage/migrations/{postgres,sqlite}` and must be added in pairs:

- `00001_core_schema`: users, sessions, books, book members, account groups, accounts,
  `account_shared_books`, categories, entries, `journal_entries`, `postings`, exchange rates, import
  batches and rows, and audit events, with foreign-key and check constraints and the entry keyset
  index.
- `00002_auth_kv`: `auth_kv` for short-lived auth residual state that does not belong in the stable
  `users` or `sessions` tables.
- `00003_posting_reporting`: additive `postings.reporting_cents` column (default `0`) for the
  reporting-currency balance invariant.
- `00004_import_row_identity` through `00006_import_account_mappings`: durable row claims, exact native transfer legs, and remembered import account choices.
- `00007_book_subjects`: ledger-scoped subjects, optional membership association, source subject mappings, and transaction attribution. The entry/subject relation is written atomically with the entry and scoped by composite foreign keys; the separate one-to-one relation avoids rebuilding the existing SQLite table and its child foreign keys.
- `00008_source_faithful_monetary`: nullable explicit reporting valuation and zero informational source records, without fabricated native amounts or fees.
- `00009_import_applications`: immutable uploader source artifact with independent destination-ledger application receipts and a per-claim generation token; prior successful global receipts are copied without deleting historical metadata.

PostgreSQL uses `database/sql` through pgx stdlib, stores JSON as `jsonb`, and sets the session time zone to UTC on startup. SQLite uses the `mattn/go-sqlite3` `database/sql` driver with WAL, foreign keys, a busy timeout, `synchronous=NORMAL`, and immediate write transactions; the SQLite pool is serialized with one open connection until a broader concurrent-write design is tested. These choices follow the current Go `database/sql` contract, pgx stdlib driver documentation, PostgreSQL timestamp/transaction guidance, and SQLite WAL/foreign-key/transaction guidance.

Durable source references for future persistence work:

- Go `database/sql`: https://pkg.go.dev/database/sql
- pgx stdlib: https://pkg.go.dev/github.com/jackc/pgx/v5/stdlib
- PostgreSQL date/time types and transaction isolation: https://www.postgresql.org/docs/current/datatype-datetime.html and https://www.postgresql.org/docs/current/transaction-iso.html
- SQLite WAL, foreign keys, pragmas, and transactions: https://sqlite.org/wal.html, https://sqlite.org/foreignkeys.html, https://sqlite.org/pragma.html, and https://sqlite.org/lang_transaction.html
- mattn SQLite driver: https://pkg.go.dev/github.com/mattn/go-sqlite3

Controllers must not build SQL directly. SQL repositories must validate untrusted inputs, bind query parameters, and avoid building queries from raw user-provided strings.

## Configuration

Current backend environment variables:

Typed boolean, integer, and duration environment variables fail startup when set to malformed
non-empty values. Startup also validates cross-field dependencies such as SQL driver database URLs,
OTLP endpoints, Turnstile keys, external SSO trust material, durable TOTP encryption keys, positive
durations, and bounded port values before telemetry or HTTP serving begins.

| Variable | Default | Purpose |
| --- | --- | --- |
| `ACCOUNTING_ADDR` | `:8080` | Go HTTP listen address. |
| `ACCOUNTING_DEBUG` | `false` | Enables debug logging and Gin debug mode. |
| `ACCOUNTING_SERVER_NAME` | `accounting` | Public server label returned in runtime config. |
| `ACCOUNTING_WEB_DIST_DIR` | `../web/dist` | Built SPA directory served by the Go process. |
| `ACCOUNTING_WEB_DEV_URL` | empty | Optional reverse proxy target for non-API frontend routes. |
| `ACCOUNTING_PERSISTENCE_DRIVER` | `memory` | Storage driver: `memory`, `sqlite`, `postgres`, or `postgresql`. The former `file` driver was removed and now fails startup validation. |
| `ACCOUNTING_PERSISTENCE_DIR` | `./var/accounting` | Directory for the default SQLite database file (`accounting.sqlite3`). |
| `ACCOUNTING_DATABASE_URL` | empty | SQL database URL. PostgreSQL requires a pgx-compatible URL. SQLite may use an empty value for `ACCOUNTING_PERSISTENCE_DIR/accounting.sqlite3`, a plain path, or `sqlite://` URL. Falls back to `DATABASE_URL`. |
| `ACCOUNTING_AUTH_EMAIL_REGISTER_ENABLED` | `true` | Enables self-service email/password registration. |
| `ACCOUNTING_AUTH_EMAIL_LOGIN_ENABLED` | `true` | Enables email/password login for existing users. |
| `ACCOUNTING_AUTH_EMAIL_VERIFICATION_REQUIRED` | `true` | Requires email verification during registration. |
| `ACCOUNTING_AUTH_EMAIL_VERIFICATION_TTL` | `10m` | Verification and reset code lifetime. |
| `ACCOUNTING_AUTH_EMAIL_ALLOWED_DOMAINS` | empty | Optional comma-separated registration email domain allowlist. |
| `ACCOUNTING_AUTH_EMAIL_SMTP_HOST` | empty | SMTP host for verification and reset emails. |
| `ACCOUNTING_AUTH_EMAIL_SMTP_PORT` | `587` | SMTP port. |
| `ACCOUNTING_AUTH_EMAIL_SMTP_USERNAME` | empty | SMTP username. |
| `ACCOUNTING_AUTH_EMAIL_SMTP_PASSWORD` | empty | SMTP password; never log or return this value. |
| `ACCOUNTING_AUTH_EMAIL_SMTP_FROM` | empty | Sender address for auth emails. |
| `ACCOUNTING_AUTH_EMAIL_FORCE_SMTP_TLS_VERIFY` | `true` | Requires SMTP STARTTLS certificate verification. |
| `ACCOUNTING_ADMIN_EMAILS` | empty | Comma-separated normalized administrator email allowlist for `/api/v1/admin/audit`. |
| `ACCOUNTING_AUTH_RATE_LIMIT_ENABLED` | `true` | Enables fixed-window limits on public authentication routes. |
| `ACCOUNTING_AUTH_RATE_LIMIT_LIMIT` | `20` | Maximum attempts per auth route, client IP, and email/flow subject within the window. |
| `ACCOUNTING_AUTH_RATE_LIMIT_WINDOW` | `1m` | Public auth route rate-limit window. |
| `ACCOUNTING_AUTH_TURNSTILE_ENABLED` | `false` | Enables Cloudflare Turnstile checks for auth flows. |
| `ACCOUNTING_AUTH_TURNSTILE_LOGIN_MODE` | `always` | Login Turnstile mode: `always` or `after_failure`. |
| `ACCOUNTING_AUTH_TURNSTILE_SITE_KEY` | empty | Public Turnstile site key for the webapp. |
| `ACCOUNTING_AUTH_TURNSTILE_SECRET_KEY` | empty | Turnstile secret key; never log or return this value. |
| `ACCOUNTING_AUTH_TURNSTILE_VERIFY_URL` | Cloudflare siteverify URL | Turnstile verification endpoint. |
| `ACCOUNTING_AUTH_TOTP_ENABLED` | `true` | Enables per-user TOTP MFA setup and login challenge. |
| `ACCOUNTING_AUTH_TOTP_ISSUER` | `Accounting` | Issuer label in otpauth URIs. |
| `ACCOUNTING_AUTH_TOTP_REPLAY_CACHE_DURATION` | `30s` | Time window used to reject reused TOTP codes. |
| `ACCOUNTING_SECRET_KEY` | empty | Active secret used to derive the key-encryption key. Any passphrase of at least 16 characters, hashed into an AES-256 key (no base64 encoding). Required when TOTP is enabled with a durable persistence driver. |
| `ACCOUNTING_SECRET_KEY_RETIRED` | empty | Optional comma-separated retired secrets (same passphrase form), used only for decrypting data written by older active keys. |
| `ACCOUNTING_AUTH_PASSKEY_ENABLED` | `true` | Enables WebAuthn passkey registration and login. |
| `ACCOUNTING_AUTH_PASSKEY_RP_DISPLAY_NAME` | `Accounting` | WebAuthn relying-party display name. |
| `ACCOUNTING_AUTH_PASSKEY_RP_ID` | `localhost` | WebAuthn relying-party id; must match the serving domain. |
| `ACCOUNTING_AUTH_PASSKEY_RP_ORIGIN` | `http://localhost:5173` | WebAuthn origin for browser ceremonies. |
| `ACCOUNTING_AUTH_SESSION_COOKIE_NAME` | `accounting_session` | Browser session cookie name. |
| `ACCOUNTING_AUTH_SESSION_COOKIE_SECURE` | `true` | Adds the Secure attribute to session cookies; keep enabled for production. |
| `ACCOUNTING_AUTH_SESSION_TTL` | `24h` | Browser session lifetime. |
| `ACCOUNTING_ENABLE_PPROF` | `false` | Enables a dedicated `net/http/pprof` listener. |
| `ACCOUNTING_PPROF_LISTEN` | `localhost:6060` | pprof bind address; keep loopback unless protected by a firewall or auth proxy. |
| `ACCOUNTING_OTEL_ENABLED` | `false` | Enables OpenTelemetry OTLP push (tracing with Gin instrumentation plus OTLP metric export). |
| `ACCOUNTING_OTEL_METRICS_ENABLED` | `true` | Enables the Prometheus metrics reader and the root `/metrics` scrape endpoint, independently of OTLP push. Restrict `/metrics` at the ingress. |
| `ACCOUNTING_OTEL_EXPORTER_OTLP_ENDPOINT` | empty | OTLP HTTP collector endpoint, without a required URL scheme. |
| `ACCOUNTING_OTEL_EXPORTER_OTLP_INSECURE` | `true` | Uses insecure OTLP transport for internal collectors. |
| `ACCOUNTING_OTEL_SERVICE_NAME` | `accounting` | Service name emitted in OpenTelemetry traces. |
| `ACCOUNTING_OTEL_ENVIRONMENT` | `debug` | Deployment environment label emitted in OpenTelemetry resources. |
| `ACCOUNTING_LOG_PUSH_API` | empty | Optional alertpusher API endpoint for error-level log notifications. |
| `ACCOUNTING_LOG_PUSH_TYPE` | empty | Optional alertpusher backend type. |
| `ACCOUNTING_LOG_PUSH_TOKEN` | empty | Optional alertpusher token; never log or return this value. |
| `ACCOUNTING_LEDGER_RECONCILE_INTERVAL` | `1h` | Interval of the background double-entry journal reconciliation sweep on SQL drivers; must be positive. |
| `ACCOUNTING_SHUTDOWN_TIMEOUT` | `10s` | Graceful shutdown deadline for HTTP, pprof, and telemetry providers. |

Secrets must not be logged or returned by runtime config endpoints.

## Production private edge

B1 uses the canonical Laisky observability edge contract. Set
`APP_LOG_OTLP_ENDPOINT=http://observability-edge:4319`,
`APP_LOG_OTLP_ALLOW_PRIVATE_HTTP=true`, `APP_LOG_OTLP_HOST=b1`,
`APP_LOG_OTLP_ENV=production` and `APP_TRACE_OTLP_ENABLED=true`.
Resolve `APP_LOG_OTLP_TOKEN` at runtime from the existing edge token in 1Password;
never store it in source or logs. Keep legacy `ACCOUNTING_OTEL_ENABLED=false`
and `ACCOUNTING_OTEL_METRICS_ENABLED=false` in this deployment: private mode
exports one bounded OTLP metric stream and does not install a Prometheus scrape
reader, avoiding duplicate collection. Other installations retain legacy defaults.

The connection accepts only the exact canonical private endpoint, validates one
RFC1918 IPv4 DNS answer then dials that literal address directly, and rejects
proxies and redirects. Native HTTP tests decode authenticated gzip/protobuf
logs, traces and metrics. Production request telemetry records only the Gin
route template (or unmatched), a finite HTTP method, numeric status/duration and
validated W3C traceparent correlation. It never forwards raw paths, queries,
baggage, tracestate, credentials, IDs from application records, or client
supplied error descriptions. Client vital labels are enumerated; arbitrary
client text is not logged. Generic application stdout logs remain local; private
OTLP access logs report completed requests and server failures.

## Observability

Accounting follows the `one-api` operational pattern for backend observability:

- The global Zap logger is initialized during process startup and then enhanced with a host field and optional alertpusher hook.
- Request handlers use `gmw.GetLogger(c)` once per handler, while business logic uses context-aware logger lookup.
- Alertpusher is opt-in through environment variables and only receives error-level logs through a rate-limited hook.
- OpenTelemetry tracing is opt-in. When enabled, the backend initializes an OTLP HTTP trace exporter and installs Gin tracing middleware before request logging.
- Metrics use one OpenTelemetry meter provider with two readers: an OTLP periodic push reader (when `ACCOUNTING_OTEL_ENABLED=true`) and a Prometheus reader served at the root `/metrics` endpoint (when `ACCOUNTING_OTEL_METRICS_ENABLED=true`, the default). Instruments cover HTTP RED metrics, active requests, database pool statistics on SQL drivers, domain counters, and ledger reconciliation outcomes.
- `/healthz` is pure liveness and never touches the database. `/readyz` pings the database with a 2-second timeout and returns `503` with a sanitized body when the ping fails; it reports the database check as `skipped` for the memory driver. The `GET /api/v1/health` JSON endpoint remains part of the API contract and is used by the CLI and the e2e harness.
- pprof is opt-in and served from a dedicated HTTP listener, not from the public API router.
- The pprof listener defaults to `localhost:6060`. Binding it to a non-loopback address emits a warning because pprof has no built-in authentication.
- Shutdown drains the API server, scheduled exchange-rate updater and ledger reconciliation task, pprof listener, and telemetry provider within the configured shutdown timeout.

## Engineering Standards

- Go code targets Go 1.26.11. Builds must use a patched toolchain; Go 1.27 requires 1.27.4 or later for [GO-2026-6859](https://pkg.go.dev/vuln/GO-2026-6859).
- Toolchain security acceptance (2026-11-12): the unchanged backend fails `govulncheck` under Go 1.26.10 for GO-2026-6859 and passes under Go 1.26.11. Keep module requirements and CI/e2e toolchain pins synchronized; the existing `backend-vuln` gate prevents silently accepting an affected compiler. This patch does not alter application data or authentication behavior.
- Manually written code files must stay under 800 lines. Go files should stay under 600 lines when feasible and should split by responsibility before they become hard to review.
- Every function and interface must have a comment that starts with its name and describes purpose, parameters, and return values in complete sentences.
- Tests should use `github.com/stretchr/testify/require` for assertions.
- Errors must be wrapped with `github.com/Laisky/errors/v2`; do not return bare errors from application code.
- Each error must be processed exactly once: either return it or log it, but do not log and return the same error.
- Debug logs should be targeted and useful for diagnosis, and must never include secrets.
- Business logic must accept and propagate `context.Context` wherever lifecycle or cancellation matters.
- Server, database, and API time handling must use UTC.

## Developer Commands

```sh
make dev
make build
make lint
make backend-vuln
make test
make e2e
```

Required final gates after code changes:

```sh
make lint
make backend-vuln
make test
make e2e
```

Equivalent separate invocations are also acceptable:

```sh
cd backend && go test -race -cover ./...
cd cli && go test -race -cover ./...
pnpm --dir web run test:e2e
```

## Operational Notes

- The Go process handles graceful shutdown on `SIGINT` and `SIGTERM`.
- Static asset misses return `404`; browser navigations fall back to `index.html`.
- API misses under `/api/` (including retired unversioned `/api/*` paths) return `application/problem+json` `404` responses instead of the SPA.
- Logs are structured Zap-style logs through the shared logger and request middleware.
- Server, database, and API times must be handled in UTC.

## Next Architecture Decisions

- Define authentication and session strategy.
- Extend double-entry postings beyond the audit-only journal (account ledgers, statement-period reconciliation, and lock records).
- Provide an operator data-migration path from legacy stores if pre-relational deployments need their data carried forward.
- Extend the initial Wacai CSV and `.xlsx` preview parser with mapping UX, commit enrichment, rollback behavior, durable raw-file retention, and broader format coverage.
- Add import/export formats for bank statements after the Wacai migration path is defined.
- Add a deployment document once Docker and CI exist.

## Observability (2026-07, implemented)

- Every response carries `X-Request-ID` (`httpserver.requestIDMiddleware`, reused from a safe
  inbound header or freshly generated); `respondProblem` surfaces it as the problem document's
  `requestId` and the web `apiClient`/error boundary expose an event id.
- `POST /api/v1/telemetry/client` ingests sanitized client telemetry. It decodes with
  `DisallowUnknownFields` against a strict 12-field allowlist (kind/eventId/requestId/routePattern/
  componentStackHash/errorName/errorMessageHash/metricName/metricValue/rating/navigationType/
  userAgentFamily/timestamp), rate-limits per IP, and logs error-kind events at error level so
  they reach the existing alertpusher. Documented in `docs/api` and covered by tests.
- Backend OTel metrics: `telemetry.NewMetrics()` + `metricsMiddleware` emit HTTP RED metrics,
  in-flight requests, and domain counters (entry writes, import preview/apply, login outcomes, client
  errors, Web Vitals); SQL drivers also register database pool statistics, and the ledger records
  postings written plus reconciliation runs and mismatches. `telemetry.Init` builds one
  `MeterProvider` with an OTLP push reader (`ACCOUNTING_OTEL_ENABLED`) and a Prometheus reader for
  the root `/metrics` endpoint (`ACCOUNTING_OTEL_METRICS_ENABLED`, default `true`).
- CI gate `pnpm --dir web run check:tokens` enforces zero raw color literals outside token files;
  `test:coverage` enforces web coverage thresholds.

### Optional Sentry error reporting

The canonical private OTLP edge remains the primary log, trace and metric
pipeline. Accounting optionally relays a tightly bounded, errors-only event
to the approved Accounting-specific Sentry project, using the official Go
SDK. Set `ACCOUNTING_SENTRY_DSN` from protected deployment configuration;
an empty value (the default) disables SDK initialization and all Sentry
traffic. The validated HTTPS ingest DSN follows the existing Laisky Sentry
hostname/key/project convention. Never reuse another application's project
or expose the DSN in runtime browser config or logs.

Only completed HTTP 5xx responses and accepted same-origin browser error
reports are classified. A process-wide budget admits at most one event per
ten seconds, the asynchronous transport holds at most 16 events, uses a
five-second timeout, refuses redirects and proxies, and drains on graceful
shutdown. The event is rebuilt from fixed messages and bounded method/status
or browser origin; a valid OpenTelemetry trace ID allows operators to locate
the correlated private trace. No browser-provided fields, raw URL, path,
request/response body, headers, cookie, source data, exception message,
stack, user/account identifiers, attachment, breadcrumb, SDK integration,
session or tracing/replay data is included. The release is retained only
when a build-derived Git revision is available. Sentry is intentionally
less detailed than private OTLP because Accounting handles financial data.

Client telemetry still terminates at the same-origin API: no direct browser
Sentry connection is enabled. Browser route templates and error names are
finite application-defined labels. Raw error messages, component stacks and
unused weak hashes are not transmitted. The API enforces a 4 KiB body limit, strict
JSON field and trailing-data validation and finite vital labels. Production
stdout logging uses JSON; debug-only console format and private request log
trace/span correlation remain available. Existing private OTLP and optional
alertpusher behavior is unchanged.

Sentry transport and envelope acceptance use synthetic local transports only;
an actual Accounting Sentry project/DSN is a separate protected deployment
prerequisite. Do not send a test production event without the approved
project and authorization. Missing DSN does not block the existing private
observability pipeline. Rollback clears the DSN and restarts Accounting
through the normal guarded release workflow.
