# Native monetary facts and display-time FX

Entries amount/currency are original input facts; selected account currency is
metadata, not a converted amount. Explicit transfer legs carry independently
observed native movements. Legacy reporting valuation/rate metadata is retained
unchanged but does not feed native balances or display conversion. Fixed
hundredths-of-major-unit representation preserves fractional imported values,
including currencies conventionally displayed with zero decimals such as JPY.
Manual transfers need no reporting valuation.

Migration 00012 rebuilds derived posting rows from original entries and
explicit legs, retaining identities and timestamps, removes reporting_cents,
and expands currency constraints to HKD/JPY while retaining existing currencies.
Count guards run inside the migration transaction. Legacy missing account
principal is flagged unresolved rather than invented.

Before upgrading an existing preview database:
1. Quiesce scoped writers and take a verified SQLite backup including WAL via
   the backup API; retain it on non-system storage. Restore a disposable copy.
2. Compare before/after aggregate counts and canonical SHA-256 of original
   entries, transfer legs, subjects, opening balances and source/rate metadata.
   Report only counts and hash equality, no record values.
3. Migrate the copy and validate count/hash equality, absence of reporting_cents,
   zero native reconciliation mismatches and foreign key violations. Compare
   independent native account subtotals; changes from old converted values may
   occur only where historical account currency differs.
4. Synthetic browser acceptance on disposable server: exact native input,
   independent transfer amounts and display-currency switching. Verify original
   monetary rows do not change during FX refresh/display.
5. Only after acceptance migrate the intended preview DB with backup retained;
   repeat integrity, aggregate and reconciliation checks. Downgrade cannot
   reconstruct discarded derived FX; restore the verified backup instead.

Summary and account balance reads return grouped native facts by currency, not
full transaction histories. UI uses nativeAmounts directly, not a second
conversion of a book-currency subtotal. Missing display rates do not discard
or change native values.
