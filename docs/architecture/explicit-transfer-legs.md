# Explicit transfer principal

An explicit transfer records the source and destination account's independent
native minor-unit principal amounts and one frozen, mutually consistent book
reporting-currency valuation. Both amounts are authoritative; the reporting
valuation balances the journal, not an inferred conversion from today's rate.
The legacy amount/currency mirror the source leg for read compatibility.

The API requires positive amounts, account-native currencies, the book reporting
currency at creation, and an explicit no-fee assertion. If the reporting currency
equals one of the native currencies, the valuation must equal that leg. A
same-currency principal mismatch or unresolved fee must remain in review; a
separately identified fee is an expense, not an inferred smaller credit.
Fee-linked atomic expense support is future work, and the v2 no-fee interface
rejects fee-bearing/unclassified transfers rather than creating a fictional entry.

## Rollout and legacy

Migration 00005 adds only a nullable-by-absence one-to-one entry_transfer_legs
record. Existing entries and postings are unchanged. Old same-currency requests
retain their legacy behavior. A legacy cross-currency destination posting whose
currency contradicts its account remains unknown; there is no historical backfill
without evidence. New FX composer requests supply both native amounts and require
a no-fee assertion; a third reporting currency requires an explicit valuation.

Migration 00004 from Accounting #26 must first be merged and deployed. Deploy all
readers/writers supporting the new record before accepting any new explicit
transfer. An older binary can read the legacy source projection but may rebuild
postings from a single amount on mutation; do not roll back to an older writer
after v2 acceptance. The migration down refuses to delete existing native leg
evidence. Rollback after v2 data exists requires a v2-compatible writer or
explicit verified recovery, not destructive database downgrade.

Entry and explicit legs and postings are committed in one transaction. A
metadata-only update preserves the native principal and frozen reporting amount;
monetary edits need complete explicit replacement legs. Import bulk paths must
persist the same leg record atomically with each successful new identity claim
and journal. Source data whose fee or native-currency mapping cannot be resolved
remains unapplied and retained for review.
