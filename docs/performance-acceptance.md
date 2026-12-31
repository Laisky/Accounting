# Accounting data-flow and performance acceptance

## Required principles

- **Export is the only operation that may retrieve the raw complete ledger transaction set.** No route, hidden header observer, summary, chart, edit, or import receipt may enumerate all transaction objects. Backend grouped/numeric projections, bounded row pages, and identifier-specific import receipt retrieval are distinct from raw transaction enumeration.
- Complete small reference catalogs (accounts, account groups, ledgers, categories, membership, subjects) use one cancellable in-memory cache per authenticated actor and ledger where applicable. Filter/select immediately in memory; search must not create network requests. Fetch every reference page, reject incomplete responses, invalidate affected keys after writes and discard the entire private workspace cache on actor change or logout. A runtime/public/session cache is separate.
- Transaction Search uses a draft text input, explicit Submit/Enter (not an IME candidate-confirming Enter), server literal substring filtering, 50-row pages, server totals, cancellation and scope-specific URL state including browser Back/Forward and reload. Editing draft text produces no request. No stale response may overwrite another scope.
- Home uses 20-row newest-first keyset feed, incremental scrolling, and an exact date-scoped monetary projection for month summary. Record uses one 20-row page for preferences (independent of expanded Home), exact category/account shortcuts, complete cached reference data. Entry detail and its header share one exact authorized GET; mutation policy resolves only the target.
- Account view reads exact native-currency totals and running balances via DB window/group projections, chart at most 240 sampled extrema/endpoints (all points for small histories), month summaries at most 24, and at most 50 selected-month transaction details. Paging repeats no chart aggregation. Explicit transfers retain both independent native legs, legacy unknown valuations remain unknown, and sampled charts are labeled.
- Reports use grouped backend projections, bounded cache with 5-minute TTL and revision-aware invalidation, authorization before cache lookup, actor/book/period/filter/currency semantic identity, concurrency and hit/miss/expiry acceptance. No client consumes a raw period ledger to calculate reports. Cache misses must not silently broaden scope.
- Import planning is intent-driven, receipt replay fetches only stored IDs in bounded parameter chunks, preserves original receipt order and omitted missing rows, and retains idempotency. Summary conversion uses exact per-entry rational rounding before multiplying grouped multiplicities.
- Linked entities in transaction details and elsewhere navigate to their exact scoped account, subject, category, merchant, tag, or From/To transfer destination, using structured server filters rather than approximate free-text search; book context and URL history are retained. No placeholder links.
- All controls support IME; tooltip hints only for icon-only, ambiguous, or otherwise unexplained controls. Never repeat self-explanatory visible labels (e.g. Home → HOME); hover/focus localized hints must not interfere with touch, disabled controls, keyboard, or timestamp display.
- Server authorization is enforced for every book-scoped request; actor identity is never trusted from query input. Private query state must not cross authenticated workspaces.

## Acceptance inventory

| Surface | Expected network/data behavior |
|---|---|
| Auth / logout / actor switch | Fresh actor workspace cache; old requests and late responses cannot populate new actor. |
| Home | One initial 20-row cursor page, further pages on scroll; month summary grouped projection. |
| Record / Transfer / selectors | One bounded recent preference request, cached small reference lists, category/account ranking; no full transaction reads. |
| Entry detail / edit / deletion | One exact row shared with header, target-only mutation lookup, invalidation and correct history navigation. |
| Accounts / account history | Owner/book/currency scope; exact aggregates, bounded chart/month/transaction pages, explicit currency changes. |
| Reports | Server group/chart projection and keyed revision-aware five-minute cache; no raw period pages. |
| Categories / Books / members / subjects | Complete small cached catalog, local immediate filtering, IME-safe edits, post-write invalidation. |
| Search | No requests on keystrokes/composition, explicit submit, bounded server paging, safe URL and history. |
| Import | Explicit upload/plan/apply; receipt-specific IDs only, no raw ledger enumeration. |
| Menus, navigation and tooltips | No hidden data observers, no duplicate visible-label tooltips, native keyboard/touch behavior. |

## Evidence and rollout

Interim local WIP [2c8caa3](https://github.com/Laisky/Accounting/commit/2c8caa317d8aec4cae0494411ab4635f371ab7f1) accepted for Search/reference/Record/entry-detail only: 55 focused unit tests, 16 native Chrome/mobile browser tests, 12,000 synthetic-row search (desktop 40–74ms per input; mobile 36–87ms; no browser long tasks >50ms; result 188 / 195ms), real SQLite 12k server search tests. Source full-ledger client helper and shell observer removed. The interim account and report views still retrieved scoped complete histories, so this is **not final site-wide acceptance**.

Final acceptance is pending combined integration and full source audit. Record exact final revision, tests, request bounds, SQL and native browser benchmarks, auth/FX/invalidation and database-integrity verification here before declaring acceptance. Use synthetic fixtures only. Existing imported local preview database must retain its inode, integrity, foreign-key checks and aggregate counts across backend restart; no private transactions read. No production publication or draft merge/Ready without separate authorization.
