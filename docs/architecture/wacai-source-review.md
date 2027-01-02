# Wacai source account and monetary review

## Source preservation and release sequence

The complete source batch and versioned source identity remain the authoritative
input. Preview sampling does not alter persisted rows or identity multiplicity.
Source account labels, payer/payee and participants have separate meanings;
never infer an account from a counterparty, or infer a household user from a
payer/payee label.

Apply migration 00004 (durable source claims) and 00005 (explicit native
transfer legs) before 00006 (remembered account choices). Do not deploy an
older writer after explicit transfer rows are present. Downgrade 00005/00006
is refused while records would be discarded.

## Deterministic mappings

The immutable group key uses source book, currency, source/destination side,
trimmed original account label and ambiguity status. Preserve case/punctuation
because distinct accounts may have similar names. Destination ledger is a
separate database key; account deletion removes its mapping via foreign key.
Only deliberate bulk mapping choices made during an authorized, validated
apply are stored. A per-row override is intentionally temporary. Never
persist a guessed default or uncertain transfer-label decision.

Resolution order: explicit row override, explicit current group choice,
remembered eligible target, unambiguous default. A previously approved target
that is no longer visible or in scope returns to review; do not silently
choose another account. Account mapping reads are permission checked and the
read-only planning endpoint never writes.

## Source-faithful automatic monetary handling

Wacai records refunds as the opposite sign of the original transaction type.
A negative expense therefore becomes a positive refund with the same expense
category and an exact credit to the source account; it reduces net expense,
not generic income. Explicit zero-valued records remain visible informational
entries with source identity and metadata but no monetary postings. An
absent account on a zero record remains absent rather than creating fictitious
movement.

Wacai transfer records can contain independently entered native amounts on
each side. A complete opposite-sign pair whose debit equals the headline is
preserved exactly. Only an unambiguous explicit source currency marker in the destination
account label can automatically establish a different native currency; multiple/conflicting markers require targeted confirmation. Equal-side unmarked transfers retain the original single source currency. Unequal unmarked sides require deliberate review. A same-name account created by an earlier partial import must never change native interpretation; account identities remain distinct by scope and currency. The original
source amount, account labels and row identity remain immutable. Unequal
automatic native transfers are unclassified, not guessed fees or exchange
rates. A known matching native reporting currency provides exact valuation
where unambiguous; otherwise reporting amount is null with explicit unknown
status, excluded from valuation totals without changing native balances.

Where an ordinary source account is blank, use an explicitly named unassigned
destination account scoped to book and currency. It is not a claim to have
identified the original account. Legitimate named accounts are matched or
created deterministically within the exclusive destination-book scope. Visible
unshared or multi-book accounts are selectable only by explicit user choice; unresolved ambiguous matches
require an explicit choice. No account/money or user identity is invented.

Genuinely missing or contradictory native evidence retains actionable
per-record context and supported next action; do not silently omit it or
mark a batch complete while unresolved. Complete materialization, source claim,
entry and journal postings are committed atomically at the established row
boundary; an informational record makes no monetary postings. Concurrent
claim keys retain deterministic ordering. No live FX rate is used to infer
historical transfer principal.

Source documentation:
- [Wacai refund recording](https://jz.wacaijizhang.com/guide/record/record_turnback.html)
- [Wacai multi-currency recording](https://jz.wacaijizhang.com/guide/record/bill_currency.html)

## Distinct source identity compatibility

Ordinary rows and explicit upstream transaction IDs retain the exact v1
identity algorithm. For complete, opposite-sign unequal transfer rows without
an upstream ID, a v2 transfer fingerprint includes the corrected native account
labels and both exact source amounts, with independent occurrence counting.
Otherwise, equal debit amounts but different actual credits could be falsely
deduplicated between overlapping files. A prior v1 occurrence family may
represent ambiguous previously equalized history; any matching old occurrence
requires explicit reconciliation, rather than assuming duplicate or inventing
a new entry. Existing v1 claims and historic entries are not rewritten.

## Acceptance

Synthetic red: first explicit placeholder apply followed by an overlapping
file still required the same mapping in the previous implementation. The
regression verifies reuse, deduplication, replay, and different-ledger
isolation. Explicit native transfer acceptance checks independent source and destination native amounts, unknown versus known reporting valuation, no-fee versus unclassified treatment, zero records, signed refunds, and atomic source claim/posting persistence. Altered immutable evidence is rejected. No actual personal
financial data is used by these tests.
