# Incremental Wacai import

Import previews retain file-content hashing and the existing explicit destination
ledger. Applying distinct exports to the same destination records only source
transactions that have not already been imported. It reports new entries and
skipped source rows separately. Re-applying exactly the same completed batch to the same destination ledger
returns that ledger's stored summary without another write. The immutable uploaded preview can also be applied independently to a different explicitly authorized ledger. The apply response explicitly marks replayed and newlyImportedCount=0; the plan reports candidateCount and alreadyImportedCount so clients can show Already imported without a redundant action.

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

## Accounting subjects

A source explicit member label describes the primary bookkeeping subject, not the
authenticated creator and not a login account. If the export omits an explicit member field, exactly one participant label is the primary accounting subject; multiple participants are retained as original context without inferring one or allocating amounts. A household common fund can be
an unlinked subject. The selected destination book owns subject identities and
reuses a durable source mapping keyed by the original source book namespace and exact trimmed label across overlapping uploads. Case and punctuation are preserved; the blank source identity is distinct from a literal Unspecified label. Explicit
`subjectMappings` can select an existing subject in that same book; otherwise
a new label creates a distinct unlinked subject. A missing primary label has a
deterministic Unspecified subject. A matching member name does not infer an
association, and an import never adds a book member. The original participant list and payer/payee labels remain source metadata independently; payer/payee never becomes the accounting subject. Associations can be managed
separately after import, without changing ledger access or historical totals.

## Automatic monetary treatment

Valid Wacai negative expenses are refunds: the original expense category is
retained and net expense decreases. Explicit zero source rows remain
informational entry history and are idempotently recorded without changing
balances. Complete opposite-signed transfer legs preserve both exact native
amounts. Explicit unambiguous account-label currency markers can establish
destination currency; observed differences are unclassified, not assumed
fees or exchange rates. An unestablished reporting valuation is null and
counted separately rather than treated as zero money. Named accounts are
resolved deterministically; a missing source account uses an explicitly
unassigned book/currency account, not a guessed original account.

The plan summarizes automatic refund/zero/transfer counts and presents only
genuine unresolved monetary evidence with source context and actionable next
steps. See [Wacai source account and monetary review](../architecture/wacai-source-review.md).

## Older imported data

The additive migration reconstructs source identities from durable successful
legacy import batches (excluding skipped rows), not from current entry values.
It never edits or removes existing ledger entries, including older duplicates.
If an older applied batch's metadata is inconsistent, the affected ledger's
future imports fail closed until reconciliation, while other ledgers and
ordinary application use remain available.

A whole import uses a claim/finalize protocol scoped by uploader-owned batch
and destination ledger. Each authorized ledger has its own application receipt,
status and committed entry ids. A claim token protects against stale same-ledger
finalization or compensation; it is never exposed to clients. The per-row
source claim prevents duplicate entries on a recoverable retry after partial
failure; this is not a claim that the entire batch is one transaction. A
process crash leaving an application in applying state still requires the
existing recovery workflow. The uploaded preview is not a global application:
the same file can be used independently in another authorized ledger, without
sharing receipts or automatically reusing physical accounts from another ledger.

## Expected acceptance

Import one fixture row, manually edit that entry, then import a distinct
chronological overlap with the original and one additional row. The second
apply must report one imported, one skipped. The edited entry stays unchanged,
and an all-duplicate distinct batch applies as a successful no-op. Test
identical-row multiplicity, deleted-row tombstones, simultaneous source claims,
atomic rollback of a failed entry, immutable historical data backfill and real
browser CSV/XLSX upload on isolated databases only.
