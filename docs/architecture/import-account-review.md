# Import account review semantics

Import never guesses a real bank account. Exact scoped matching is allowed,
including an explicitly remembered mapping. Ambiguous physical accounts
require a decision. Missing labels on ordinary transactions and on a transfer
with exactly one valid signed original leg matching its headline principal
are automatically preserved under the separate ledger/currency/side-scoped
nonphysical unassigned account. Missing or contradictory monetary evidence
does not authorize inferring currency, fees, or a different principal.

The required checklist uses actual unresolved decisions, not parser warning
counts. Source warnings are informational diagnostics. Automated unassigned
sides are shown separately from required actions. Users may inspect optional
groups and override the deterministic placeholder without being forced to
choose a physical account. The native posting remains in account balance
totals; ordinary income/expenses contribute to reports; transfers are not
income/expense. An unassigned balance is not a verified bank balance.

Group selection is an explicit two-step choice and Apply action. Per-row
choices take priority over the group. Required groups appear before any
optional groups, and each row states whether it requires a decision. The
account-plan API's optional group/page request returns at most 20 selected
staged source row projections (date, native amount, original currency, type,
category, merchant, note and original account labels), not raw source payload
or ledger transactions. It uses the existing uploader ownership, destination
ledger writer and source fingerprint validation; foreign/unknown groups and
invalid pages are rejected.

Acceptance uses synthetic native browser fixtures with separate competing
physical accounts, exact one-sided transfers, automatically unassigned
ordinary transactions, English and Chinese blocking/neutral views, 20/5
page boundary, explicit bulk and individual overrides, unchanged historical
native values and replay semantics. Actual source-file qualifications use
authorized immutable staging snapshots and aggregate-only output; never
apply the user's actual source file during acceptance.

### Missing values and selector affordances

A required receiving currency uses a localized, accessible question mark and a
theme-aware error-colored outline on the currency selector only. The original
native amounts and known currency remain neutral. Selecting a currency clears
the missing indicator immediately; only explicit confirmation resolves the
decision. Optional fee/valuation details remain available after selection.

Audit: all SearchSelect call sites were checked for coherent option labels,
including account, currency, category, ledger, subject, member, language and
report filters. The shared widget differentiates an empty selection from an
unavailable selection, prioritizes exact typed option labels over fuzzy matches,
and retains legitimate blank choices. An unselectable placeholder cannot be
confirmed as a required currency. Import account rows distinguish an absent
source label from a real account and do not imply an incoming account for
ordinary income/expense; optional missing source labels remain neutral. Source
correction groups indicate required action without coloring every known field.
The checklist's pending aggregate dash is not a missing recorded amount.

Synthetic desktop and mobile Chrome: unknown currency marker, red-only problem
affordance, English/Chinese labels, keyboard EUR selection, review confirmation,
and existing required/optional account workflow. All five locale keysets align.

Regression scope: full frontend unit suite (166 tests, 30 files) and 70 native
desktop/mobile cases covering SearchSelect, full import workflows, account
settings/tabs, subjects, reports, ledger tabs, localization, IME, workspace
menus and household roles. The localized checklist fixture includes a genuinely
ambiguous duplicate account alongside the automatically unassigned absent
transfer side; it asserts the review jump, disabled import and unchanged
ledger until confirmation. The localized account scope fixture asserts both
personal accounts and the current-ledger filter.

### Optional ready-only import

A receiving-currency review may show the single enabled native currency
of one exact, actor-owned account exclusively associated with the destination
ledger. This is a suggestion, not a source fact: it never selects currency,
assigns a fee, or authorizes import. Ambiguous or multi-currency matches do
not yield a suggestion.

Full import remains the default. An explicit secondary action is available
only when all remaining blockers are confirmable transfer-currency reviews
and at least one other row is ready. The API checks the expected ready count
and exact pending row numbers against a fresh locked plan. It re-plans only
the ready candidates before materializing references, writes only those
entries with original source identities, then releases the application claim
to preview. Pending rows stay immutable and receive no import identity or
entry. They can be resolved in the same preview or by restaging the exact
file; per-ledger source identities prevent duplicate writes. A later normal
full apply closes the application using the existing terminal receipt; already
imported rows are counted as skipped. No new schema or lifecycle state is
required. Invalid source, ambiguous account, history conflicts, and stale
ready-only requests remain blocked. The existing per-book claim and writer
authorization continue to govern each request.

Tests use synthetic two-row batches to prove the default blocks, stale plan
fails, optional ready-only posts one row, unknown currency stays unset,
restaging resumes, exact original two native amounts survive confirmation,
and full replay creates no duplicate. Actual staged-source planning is
read-only; no user import is executed during acceptance.
