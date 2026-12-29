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

## Monetary review

Transfer review exposes direct source debit and credit evidence, in exact
minor units. To apply a no-fee cross-currency transfer, the operator must
confirm destination native currency and frozen reporting valuation. Native
source currency and both amounts must match immutable source evidence; if
reporting currency matches one native currency its valuation must equal that
native amount. Otherwise an explicit historical valuation is necessary.
Ledger and storage validate both currencies against actual target accounts.
Bulk import writes the explicit leg record, claim, entry and balanced journal
inside one transaction. Concurrent claim keys are sorted to stabilize lock order. No live exchange rate is used to interpret the
explicit historical transfer.

Unequal same-currency legs, unclassified fees, malformed direction evidence,
and nonpositive or unrepresentable source amounts remain unresolved. Do not
infer reversal, fee, destination currency, or fabricate a missing principal.
The batch remains staged rather than claiming success with skipped valid
transactions. Original rows and fingerprints survive retries. A future
explicit partial-resume workflow requires durable per-row outcomes and must
not mark the entire batch applied until its unresolved review is resolved.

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
isolation. Explicit native transfer acceptance checks source 72 CNY and
destination 10 USD, rejects altered amounts and unresolved fees, and stores
native leg amounts inside the same SQL claim transaction. No actual personal
financial data is used by these tests.
