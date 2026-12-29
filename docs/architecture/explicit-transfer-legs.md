# Explicit transfer principal

An explicit transfer records the source and destination account's independent
native minor-unit amounts, and an established common reporting-currency
valuation when one is known. Both native amounts are authoritative. The source
principal is mirrored in the ordinary entry amount and currency.

Ordinary manual entries require positive amounts, account-native currencies, the
book reporting currency at creation, and a known, explicitly no-fee valuation.
Imported source evidence may instead preserve unequal exact native legs with
`feeTreatment: unclassified`; this is not a fee, income, or expense assertion.
A reporting valuation that cannot be established exactly is represented by a
null amount and explicit `valuationStatus: unknown`, not zero, guessed rates,
or a fabricated third-currency amount. Native account movements remain exact.
Known valuation uses direct matching native currency evidence when consistent.
A same-currency mismatch does not establish one common valuation. Unknown
valuations are excluded from reported conversion totals and separately counted.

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
and journal. Source-qualified unclassified or informational entries allow metadata-only
edits; native amounts and source provenance cannot be silently rewritten or
recreated through ordinary manual entry. Missing or contradictory native
currency/amount evidence remains explicitly staged with actionable context.
An exact zero source record is recorded as informational (visible history,
durable identity, no monetary postings), distinct from unknown valuation.
