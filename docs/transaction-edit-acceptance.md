# Transaction detail and dedicated edit acceptance

Design A: detail is a read-only transaction, with linked scoped entities and permitted edit/delete actions. Editing uses the shared Record composer instead of an independent grid. The entry's book and ID remain in `/entries/:entryId/edit?book=...`; a direct legacy `?edit=1` link redirects to the new route. Cancel and successful Save return to the detail route. A dirty route transition or browser Back requires discard confirmation; picker and calculator transitions stay in the draft.

## Data and authorization

- One exact detail query; cached accounts, subjects, categories and bounded category ranking/usage references. No raw ledger list is loaded by editing.
- Expense, income and other recognized transaction types retain their original type; reimbursement is an entry type, not a separate mutable backend field.
- Original date/time is shown with full precise UTC hover; metadata-only updates do not replace the original timestamp or monetary facts.
- Transfer source/destination accounts, currencies and amounts are independent; explicit FX fee confirmation is required when changing those amounts. Same-account FX is supported and same-account same-currency is not. Known same-currency legacy transfers remain editable; source-qualified informational/unresolved historical monetary fields are protected while metadata may be corrected.
- Original archived subject remains selectable; other archived subjects are excluded. No implicit category creation or book change during edit.
- Save uses one existing PATCH, atomically, with only changed fields. No write before Save; failed save preserves draft. Owner/administrator and member who recorded the entry have edit/delete controls; viewer and non-creator member cannot edit. The backend remains the authorization authority.
- Existing Record calculator and selectors, localizations, IME and action hints are reused. No backend/schema change and no production release.

## Regression evidence

Focused native Chrome and mobile Chrome:
- `entry-edit.spec.ts`: expense/income prefill, dirty Back/cancel, explicit discard, calculator, exact atomic save, no raw full-ledger read and timestamp/metadata preservation.
- `account-currency-details.spec.ts`: independent FX legs, no change to monetary facts on metadata-only save, exact balance changes and same-account currency swap.
- `timestamps.spec.ts`, `url-navigation.spec.ts`, `record-a.spec.ts`: canonical timestamp, direct/refresh/history, unchanged create calculator/transfer behavior.
- `household.spec.ts`: viewer direct edit denied, backend rejects a viewer PATCH, member cannot edit another user's entry.
- `app.workspace.test.tsx`: archived attribution/reassignment, metadata-only informational record, and detail→edit→save→detail route.
- Full native matrix and unit/lint validation recorded at local-preview handoff.

### Local qualification (2026-12-31)

- Full unit: 160 passed (28 files); affected workspace rerun including two restored historical regression cases: 28/28, for 162 distinct passing units.
- Full browser: 169 passed plus 2 designed skips and one mobile edit interrupted by HMR while the source was being finalized. Stable edit/URL/FX rerun 12/12. Final responsive/entity/visual/edit run 27/28 with one desktop test locator racing a closing confirmation modal; corrected test waits for modal closure and scopes Cancel to transaction details. Stable dedicated edit rerun 2/2. Thus 170 distinct native browser cases passed, 2 intentional skips; all 28 distinct final visual regression cases passed including targeted rerun.
- Desktop/mobile synthetic screenshots reviewed: detail has read-only facts and actions, desktop edit no empty sidebar, categories/metadata and amount/keypad separate, mobile shows three full category rows with independent scrolling and the longer composer can scroll to Save.
- App and E2E TypeScript, ESLint (0 errors, 12 inherited warnings), CSS, locale alignment (en/es/fr/ja/zh), design tokens (316 references) passed.
- Pre-activation read-only SQLite integrity OK, foreign-key violations 0, database inode 5414840; aggregate 11,370 entries / 42 accounts / 1 book. No backend or database changes; disk errors 0/0.
