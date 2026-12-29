# Accounting dependency audit — 2026-12-29

Baseline: main 376b8c7bbab4f069893c7fc11edf0ece9c410621 (after #25). This changes dependency resolution and explicitly coordinated toolchain pins, not ledger schemas, import semantics, permissions or production data.

## Method

- Enumerate the actual compiled backend closure, complete Go module graph including tools/test dependencies, separate CLI module, and all packages locked in the pnpm frontend graph.
- Resolve each exact Go module path at the official [Go module proxy](https://proxy.golang.org), inspect version .mod minimum toolchain, and identify newer pinned pseudoversions before selecting stable tags. Resolve each npm package from its official [registry metadata](https://registry.npmjs.org). Baseline 594 distinct Go module/version pairs and 468 unique npm names; no registry errors. Re-resolved Go graph contained 580 module paths (22 newly introduced paths queried independently, zero errors).
- Apply compatible latest module versions to actual runtime imports and direct test/analyzer roots, let minimum version selection resolve tool and shared transitives; do not independently force every indirect analyzer package outside its parent graph. Compile and test before release. A later security advisory should create a focused, qualified change rather than static overrides.
- For npm, run ordinary compatible update and a completely fresh lockfile resolution using the exact declared ranges. Retain lockfile integrity and review the resulting package delta, not a blanket override.

## Backend and CLI

| Direct dependency | Previous | Qualified candidate |
|---|---|---|
| kin-openapi | 0.149.0 | 0.154.0 |
| gin | 1.12.0 | 1.13.0 |
| webauthn | 0.17.4 | 0.18.2 |
| golang-jwt/v5 | 5.3.1 | 5.4.0 |
| pgx/v5 | 5.10.0 | 5.14.1 |
| go-sqlite3 | 1.14.47 | 1.14.55 |
| goose/v3 | 3.27.2 | 3.30.2 |
| Prometheus client | 1.24.1 | 1.25.0 |
| OpenTelemetry stable APIs, SDK and exporters | 1.47.0 | 1.48.0 |
| otelgin | 0.69.0 | 0.73.0 |
| OTLP HTTP log exporter | 0.23.0 | 0.24.0 |
| Prometheus exporter | 0.67.0 | 0.70.0 |
| OTLP proto + slim proto | 1.11.0 + absent | 1.12.0 + 1.12.0 |
| x/crypto | 0.60.0 | 0.62.0 |
| golangci-lint/v2 | 2.12.2 | 2.16.0 |
| x/vuln | 1.5.0 | 1.11.0 |
| CLI testify | 1.11.1 | 1.12.1 |

Other direct dependencies are unchanged because latest stable within their module paths is already selected, or the existing pseudoversion is newer than its most recent release. In particular, Laisky go-utils/v6 and gin-middlewares/v7 already select newer pinned pseudoversions than their stable tags; v7.1.0 and v8.1.0 respectively require Go 1.27.0 and are separate module-path/runtime migrations, not drop-in upgrades. The project's supported Go 1.26.12 is the current patched 1.26 release according to [official Go downloads](https://go.dev/dl/); Go 1.27.5 is newer series and remains a deliberate separate migration. All runtime upgrade selections retained the Go 1.26.12 floor.

The Wacai parser uses Go's own CSV/XML/ZIP/SHA-256 functionality; database driver and migration updates are relevant to import persistence, not a new spreadsheet library. The [pgx release history](https://github.com/jackc/pgx/blob/v5.14.1/CHANGELOG.md) reports upstream security/reliability fixes, without implying a proven exploitable condition in Accounting. Updated goose removes go-retry from its importer closure. Existing storage and authentication behavior must pass native tests.

## Frontend and build

All previously declared frontend direct dependency ranges resolved to their latest compatible nonbreaking selections. A new lockfile resolved two updates: @testing-library/dom 10.4.2 and @testing-library/jest-dom 6.10.0. The publisher explicitly deprecates [jest-dom 6.10.0](https://registry.npmjs.org/@testing-library%2Fjest-dom/6.10.0) for accidentally shipping breaking changes and recommends 6.9.1 for the 6.x series. Pin 6.9.1 exactly; update the compatible DOM transitive 10.4.1 → 10.4.2. The later jest-dom 8.0.0 requires Vitest 5, not the current Vitest 4.1.12. Other incompatible major updates observed include i18next 27 and react-i18next 18 (coupled peer range), TypeScript 7, Vitest 5, Stylelint 18/standard config 41, jsdom 31, web-vitals 6, and tool-native binding releases beyond their paired version. They need separate coordinated migration tests. Keep the existing explicit native OXC binding pairing. Do not force a parent-incompatible transitive major merely to match a latest tag.

The current OpenAPI generator 7.13.0 has an existing upstream TypeScript ^5 peer declaration while the application uses TypeScript 6.0.3. The generated contract is byte-identical on the actual pinned build and the app's TypeScript build passes; retain this verified existing compatibility pending an officially aligned generator/compiler release rather than downgrading all application types.

Update pnpm coherently from 10.33.0 to 10.34.10, the latest stable 10.x release (pnpm 12.31.0 is a newer major). Docker, all CI jobs, package metadata, docs and frozen lock are synchronized. Production uses Node24, not Node22: official Node24.24.0 is the current patch of that supported series; latest supported Node22 is 22.24.0 and current LTS/newer major is 26.15.1. Verify current production 24 on the official distribution, SHA256-checked, and retain separately tested Node22 compatibility; do not change the application runtime major without qualification.

## Acceptance

The original pre-expanded importer-only audit passed storage, ledger, imports and HTTP server race tests against disposable PostgreSQL/SQLite, build, vulnerability scan and lint (zero issues). This broader candidate must independently pass complete exact-head qualification; narrower prior results do not replace it. No actual historical files or real financial records are used in this dependency audit.

Upgraded analysis identified a redundant nil guard around the upstream middleware's always-non-nil logger contract; simplify the guard retaining nil-context process fallback and request-scoped identity. The new G703 path finding points to operator startup-only SQLite configuration (server openStorage reads environment config; no HTTP route supplies this path). Document the single explicit trust-boundary suppression and verify an operator-configured absolute SQLite location remains supported independently of the default data directory. New logger and storage race regressions passed; upgraded lint reports zero issues. The upgraded vulnerability scanner reports no vulnerabilities. Native CLI race and module integrity verification passed.

The first native Node24 unit run under shared host contention passed 85/87 with two five-second timeout-only results; unchanged baseline #25 independently reproduced the Wacai timeout. Candidate retry passed the Wacai assertion unchanged and targeted retry passed the other assertion; a later complete run reached 86/87 with another timeout. These are not a claimed full-suite pass. No timeout was increased. Official npm full + production audits report zero findings (496 and 68 dependencies respectively) and generated API contract remains byte-identical. Full browser/native CI without contention must still be green before release.

Expanded backend full native Go 1.26.12 race suite passed all 11 test packages (audit/auth/config/keyring/diagnostics/httpserver/imports/ledger/logger/storage/telemetry) on disposable PostgreSQL 17.12 and SQLite. This suite began before the two narrow analyzer cleanups; both changed packages' new exact-source race regressions independently passed afterward. Final exact frontend Node24 production build also passed. Hosted checks must qualify the complete final tree before release, including the timeout-affected browser suite.
