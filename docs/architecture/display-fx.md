# Display-only FX and personal currency preferences

Accounting stores user-entered amounts in fixed hundredths of the original
major unit together with the original currency. Transfer legs retain independent
positive amounts and currencies; a third converted reporting amount is never
required for a new manual transfer. Source-provided historical rate/valuation
metadata remains unchanged. Rebuilt postings contain native amounts only.
Existing EUR facts remain readable; quick display choices are restricted to
CNY, USD, CAD, HKD and JPY. Fractional JPY values are not silently rounded on
storage or native display.

The authenticated personal profile stores an ordered nonempty subset of those
five quick currencies (default CNY, USD, CAD) and one selected display currency.
A selected currency removed from the list falls back to its first remaining
currency. Profile changes do not change book reporting currency, account
currency, transaction amount, native posting, or source import metadata.

One server process fetches USD-relative spot FX from the public fixed endpoint
https://api.exchangerate.fun/latest?base=USD on startup and every six hours.
The response must be bounded, HTTPS without redirects/credentials, contain USD
base, a fresh provider observation timestamp, positive exact decimal rates and
USD=1. One bounded retry is allowed. An atomic persistent snapshot retains
last-known-good rates; provider observation time (not fetch time) drives
staleness. A repeated snapshot does not invalidate report caches. No browser
requests the public service. Fake bootstrap estimates are excluded from
display valuations.

Native amounts are grouped by currency in bounded queries and converted
directly to the selected display currency once using decimal rational arithmetic,
with one final half-away-from-zero cent rounding per group. Reports query
server-side currency/time/dimension aggregates, not transaction rows; report
cache includes actor, ledger, selected currency and rate revision. Home queries
selected actor-authorized ledger summaries, not a default scaffold summary.
Incomplete rates never become 1:1 or a fabricated amount; native facts are
still available. Cross-currency estimates are marked with provider timestamp and
staleness. Imported historic unknown valuation caveats remain distinct from
normal native-only manual transfers.

Migration acceptance: verified disposable backup copy of actual preview had
11,370 entries, 51 transfer legs (including 18 unknown historical valuations),
42 accounts, 45 account currencies, 6 subjects and 22,726 posting identities.
All 20 immutable table hashes and stable posting identities matched before
and after schema 13 migration, integrity check passed with zero foreign-key
violations and zero old/new reconciliation mismatches. Actual live data was
not modified during copy qualification. Fresh quiesced backup and post-upgrade
checks are mandatory before local activation. SQLite and PostgreSQL 17.12
migration parity tested. See native-postings.md for rollback rules.
