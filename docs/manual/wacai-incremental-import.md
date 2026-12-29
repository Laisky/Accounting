# Incremental Wacai import

Import previews retain file-content hashing and the existing explicit destination
ledger. Applying distinct exports to the same destination records only source
transactions that have not already been imported. It reports new entries and
skipped source rows separately. Re-applying exactly the same completed batch
returns its stored summary without another write.

## Source identity

- An explicitly named transaction ID column (`transaction id`, `transaction_id`,
  `transactionid`, `交易ID`, `交易编号`) is combined with the exported source
  book name, when present. ID values are opaque strings, never converted to
  numbers. An inconsistent set of ID columns is treated as no trusted ID.
- If no supported ID exists, the v1 identity uses normalized date/time, amount,
  transaction type, ISO currency, source book/account/destination account,
  category, member/participants, merchant, attribute, note and tags. Tags and
  participants are order-independent. File names, file hashes, row number,
  local account mapping and transaction edits are excluded.
- Identical source rows in a file receive occurrence numbers within their
  fingerprint. This preserves multiplicity in complete/overlapping exports:
  if the first export contains two truly identical transactions and the second
  contains three, the third is inserted once. Separate exports with identical
  content and no stable source ID cannot distinguish an additional unrelated
  transaction from overlap. An unchanged source book namespace and stable source
  identifiers are preferable. A changed source row without an ID is ambiguous;
  it is not automatically merged with a prior row.
- Every identity is scoped to the destination ledger. Neither duplicates nor
  updated source IDs overwrite a user-edited ledger entry. A source claim
  remains even after manual deletion, to avoid resurrecting intentionally
  deleted transactions. Source claims and entry/postings are written in a
  single database transaction.

## Older imported data

The additive migration reconstructs source identities from durable successful
legacy import batches (excluding skipped rows), not from current entry values.
It never edits or removes existing ledger entries, including older duplicates.
If an older applied batch's metadata is inconsistent, the affected ledger's
future imports fail closed until reconciliation, while other ledgers and
ordinary application use remain available.

A whole import continues to use the existing batch claim/finalize protocol.
The per-row source claim prevents duplicate entries on a recoverable retry
after partial failure; this is not a claim that the entire batch is a single
database transaction. A process crash leaving a batch in applying state still
requires the application's existing recovery workflow. The current exact-file
batch binding remains with its original destination for the same uploader; an
import into a different destination must be a separate supported source batch.

## Expected acceptance

Import one fixture row, manually edit that entry, then import a distinct
chronological overlap with the original and one additional row. The second
apply must report one imported, one skipped. The edited entry stays unchanged,
and an all-duplicate distinct batch applies as a successful no-op. Test
identical-row multiplicity, deleted-row tombstones, simultaneous source claims,
atomic rollback of a failed entry, immutable historical data backfill and real
browser CSV/XLSX upload on isolated databases only.
