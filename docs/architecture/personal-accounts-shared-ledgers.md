# Personal accounts, shared ledgers: interaction and lifecycle contract

**Scope:** Local pre-launch Accounting candidate based on c7f242f. This document describes the desired authorization model, source-audited existing behavior, and candidate corrections. Candidate implementation and synthetic acceptance evidence are summarized under section 4; no production data or deployment is involved. A and B are synthetic users, and all balances/transactions in the illustration are examples.

## 1. Two independent boundaries

A ledger (book) is the shared **recording and reporting** boundary. An account is the personal **ownership and balance** boundary. A membership says who can see or manage a ledger; it is not an account permission. The database field historically named `sharedBookIds` records a convenience association with books for filtering and history navigation; it does **not** mean a jointly owned account.

Example: A creates Household and adds B. Both also have private ledgers. A records $25 groceries from A's Visa, B records $40 dinner from B's cash. A and B can each see $65 of Household expenditure and both entries/subjects/recorders. A's and B's own account balances move independently; neither may browse, select, modify or transfer from the other's wallet. A's private ledger is not visible to B, and vice versa.

```mermaid
flowchart LR
  subgraph AP["A — personal scope"]
    A(("User A"))
    AA["A's accounts<br/>settings and balances"]
    LA["A's private ledger"]
    A -->|owns| AA
    A -->|owner| LA
    AA -->|personal posting| LA
  end
  subgraph S["Household — shared ledger"]
    TXA["A records $25 groceries<br/>Subject: family"]
    TXB["B records $40 dinner<br/>Subject: family"]
    R["Shared entries / search / reports<br/>$65 recorded expense"]
    TXA --> R
    TXB --> R
  end
  subgraph BP["B — personal scope"]
    B(("User B"))
    AB["B's accounts<br/>settings and balances"]
    LB["B's private ledger"]
    B -->|owns| AB
    B -->|owner| LB
    AB -->|personal posting| LB
  end
  A -->|owner / member| S
  B -->|membership| S
  AA -->|A's own account only| TXA
  AB -->|B's own account only| TXB
  R -.->|both can read| A
  R -.->|both can read| B
  A -.x|no account access| AB
  B -.x|no account access| AA
```

```mermaid
flowchart TD
  Start["Authenticated actor"]
  Start --> Scope{"Operation scope?"}
  Scope -->|Personal account| O{"Owns account?"}
  O -->|Yes| OP["Read balance / settings; create or modify own account"]
  O -->|No| Deny["Deny"]
  Scope -->|Ledger| M{"Current membership?"}
  M -->|No| Deny
  M -->|Yes| Role{"Role and operation"}
  Role -->|All roles: read| Read["Shared entries, categories, subjects, reports"]
  Role -->|Owner / administrator: ledger management| Manage["Change members / roles / settings / subjects"]
  Role -->|Writer: new expense, income or transfer| Own{"Owns every financial account?"}
  Own -->|Yes| Commit["Record actor + subject + entry; post own balance"]
  Own -->|No| Deny
  Role -->|Edit existing entry| E{"Recorder OR ledger owner/admin?"}
  E -->|No| Deny
  E -->|Yes| F{"Monetary/account change?"}
  F -->|No| Meta["Edit ledger metadata; preserve recorder"]
  F -->|Yes| EO{"Owns every original/new account?"}
  EO -->|Yes| Commit
  EO -->|No| Deny
  Role -->|Authorized delete| D["Remove ledger record and corresponding postings"]
  Role -->|Viewer: write| Deny
  Manage --> Remove["Remove member: revoke ledger access; unlink subject association"]
  Remove --> Preserve["Keep historical ledger records and all personal account balances"]
```

## 2. Lifecycle matrix

**Existing:** directly evidenced in baseline source; **Correction:** candidate intended to repair an observed mismatch; **Open:** unsupported or product decision requiring explicit confirmation. Scope default = deny.

| User action | Authorization and behavior | Source status / acceptance |
|---|---|---|
| Create ledger | Signed-in user becomes owner; ledger is a separate membership boundary. | Existing: `books.go CreateBook`; test A creates Household and private ledger, B cannot list/read A-private. |
| Join/add membership | Owner/admin adds by user UID, role member/viewer/admin. No public self-join or invitation-acceptance route identified. Re-adding existing member is idempotent. | Existing: POST book members. Check existing-user identity enforcement in persistent store; no assumption that an abstract subject creates a user. |
| List/read ledger and member list | Current members only; owner/admin/member/viewer may read the shared ledger. | Existing: book routes; test all roles, unrelated ledger denied. |
| Change ledger settings/roles | Owner/admin. Sole owner cannot be demoted or removed; backend role update supports owner and reconciles primary owner. UI role eligibility may be more restrictive. | Existing: `books.go UpdateBookMemberRole`. Product decision: should admins be allowed to promote owners, and should UI expose it? |
| Leave/remove member | Owner/admin can remove; standalone self-leave flow for an ordinary member not exposed. Removal revokes ledger read/write rights; linked subjects are detached without deleting their historical identity. | Existing: member deletion, subject unlink store/schema behavior. Test remaining actor can read historical shared entries; removed actor cannot read ledger details. |
| Create personal account or group | Authenticated actor owns account/group; separate from a ledger role. An account may be associated with one or more authorized ledgers. | Existing owner model. Candidate UI defaults My Accounts globally; current-ledger filter is an explicit option, not an authorization grant. |
| Read account list/balance/settings | Account owner only, regardless of ledger membership or role. Personal balance includes real persisted postings and starting balance, never someone else's account. | Existing list/settings/balance owner checks. **Correction:** balance aggregation no longer drops own postings when a membership is removed. |
| Account association / unshare | The owner controls personal account association; association alone never grants someone else spending or settings rights. | **Correction:** old manager-only unshare allowed a book manager to modify another member's account association. Owner-only candidate. Creation validates memberships for associated ledgers; no new ACL table or joint account feature. |
| Record expense/income | Current non-viewer member chooses one of their own accounts; subject is bookkeeping attribution, recorder is authenticated actor and not user-editable. | **Correction:** old resolver admitted ledger-associated accounts of another user. Candidate owner check on every selected financial account. UI offers all own accounts; successful posting atomically records the owner’s convenience association to the selected writer-authorized ledger. |
| Transfer | Current non-viewer; source and destination are both owned by actor. Exchange between currencies in one account supported; independent currencies and amounts, reporting conversion preserved. | **Correction:** same owner gate for both sides. A↔B account transfer is not a shared-ledger transfer; record each owner's independent transaction if appropriate. No automated cross-user settlement product. |
| Account shortcut recommendations | Category-to-account usage is a convenience for picking your own account; never an account-sharing grant. | **Correction identified:** old usage projection counted ledger-associated foreign accounts; implemented owner-only in SQL and memory. |
| Shared transaction read | Both current members see same ledger record amount, subject, category, recorder, dates, note and report contribution. | Existing membership check. **Correction:** foreign account displays generic “Other member’s account”, non-clickable; no private account settings/name/balance via summary, and foreign raw import provenance is redacted from external transaction responses. |
| Search/list/report | Current book membership, exact book filter, subject/category/date filters; bounded server pagination/aggregation. | Existing book-scoped list/feed/report; privacy correction: query matching only uses owned account names; both users receive shared entries and same report totals, private ledger denied. |
| Personal account history | Requires account ownership and current membership of the requested ledger; no permission to read another account's history. | Existing API. Candidate UI presents retained personal balance after membership revocation and explains that ledger details are unavailable. Full owner-only historical posting view across revoked ledgers is **Open**, must redact unrelated ledger data if introduced. |
| Edit entry metadata | Owner/admin may moderate any entry in their book; ordinary member only own recorded entry; viewer none. Note/category/subject updates do not alter financial facts or recorder. | Existing mutation role gate. Candidate UI disables financial editing where an existing account is foreign. |
| Edit amount, currency, type, source/destination | Existing mutation role gate **and** every non-empty original/new account belongs to actor; no admin bypass of account ownership. Imported immutable financial facts remain protected. | **Correction:** old unchanged-account path allowed monetary editing of a foreign account. Candidate gates changed financial facts and preserves metadata-only moderation. |
| Delete entry | Ledger owner/admin may remove ledger record (including another recorder); ordinary member deletes only own entry; viewer none. Delete removes corresponding postings and changes affected owner's derived balance. | Existing policy, **deliberate moderation consequence**. No silently expanded permission. Product choice: whether delete-other should require recorder consent or append-only reversal. Candidate UI suppresses recreate/undo when foreign account cannot be reselected. |
| Create/link/archive subject | Owner/admin creates named or unlinked subject; optional link only to existing ledger member; renaming/linking does not grant membership or rewrite historical entries. Archived subject cannot be selected for new recording, historical references remain. | Existing subject service. Test link/unlink and role independence. |
| Import Wacai | Current non-viewer in selected book; preview and mapping, apply with explicit account decisions; every financial account is actor-owned. Import does not create a login member by interpreting a subject. | **Correction:** mapping preferences namespaced by actor + ledger with owned-account legacy fallback, no schema migration. Replay/idempotency remains ledger-scoped, not user-specific. Distinct users importing the same source can be deduplicated by ledger identity; separate identical records need explicit product policy if desired. |
| Export ledger | No authenticated general ledger export route/UI identified in audited source. Wacai import accepts external export files; this is not Accounting export. | **Open**, not claimed supported. |
| Delete/archive ledger/account | No standalone delete/archive ledger or delete account endpoint identified. Subject/category archive is supported separately. | **Open**: design retention, posting audit, consent and restoration before adding destructive operations. |
| Cross-ledger use of own account | A may have a single personal account associated with several accessible ledgers; balances sum its own recorded movements across those ledgers. | Decided: any personal wallet is eligible in any ledger where its owner has write rights. A successful new entry or changed account reference remembers the association atomically; association only helps filtering/history. Explicit historical ledger detail remains current-membership and ownership scoped. |

## 3. Role / ownership decision matrix

| Operation in selected ledger | Owner/admin | Member | Viewer | Nonmember |
|---|---|---|---|---|
| Read ledger entries/search/reports | Yes | Yes | Yes | No |
| Create entry with own account(s) | Yes | Yes | No | No |
| Create entry with other user's account(s) | No | No | No | No |
| Edit own recorded entry with own account(s) | Yes | Yes | No | No |
| Edit another recorder's metadata | Yes | No | No | No |
| Edit monetary facts involving foreign account | No | No | No | No |
| Delete another recorder's entry | Yes (existing moderation) | No | No | No |
| Invite/add, change roles, remove, manage categories/subjects | Yes | No | No | No |
| Read and manage **personal** account/group/settings/balance | Own only | Own only | Own only | Own only, if authenticated |
| Read detailed history of personal account in this book | Own + current membership | Own + current membership | Own + current membership | No |
| Change another person's account settings/association | No | No | No | No |

## 4. Evidence and release gate

Baseline source reviewed: `backend/internal/ledger/{books,subjects,entries,service,accounts_categories,account_balances,account_history,account_settings,import_entries,import_account_mappings}.go`; service/store SQL and memory implementations; HTTP book/entry/account/subject/report/import routes; frontend Accounts, Record, EntryDetail and account history screens.

Concrete mismatches found: ledger association incorrectly authorized a foreign account for creation/import and monetary changes; managers could remove another owner's association; summary exposed foreign personal-account labels; import mapping cache had book-only ownership; account shortcut recommendations counted foreign ledger-associated wallets; free-text search matched private foreign account names; raw import provenance exposed another recorder’s source account labels; account balance aggregation discarded own historical movements when access ended; Accounts list was selected-ledger-filtered by default. Candidate fixes address each boundary. Synthetic memory and SQLite tests prove normal workflow and denial, actor-specific mappings, scope-aware search, owner/member/viewer roles and historical balance preservation after removal. Native browser acceptance covers global My Accounts, explicit current-ledger filter, shared/private transaction and report visibility, foreign account labels without links, metadata-only moderation, viewer personal wallet creation and revocation. Final synthetic acceptance: all backend Go packages passed, including memory and SQLite two-user isolation; 162/162 frontend unit tests passed; 16/16 distinct desktop/mobile browser cases passed, including a newly joined member selecting a previously private wallet and recording $20 via the actual Record UI, automatic association, viewer personal account create/edit, and access revocation with the same personal balance. Wacai automatic matching remains destination-ledger exclusive; explicit import mapping can select any actor-owned wallet, including one previously associated only with another ledger. A successful import remembers the association exactly as Record, without any account permission grant. Native explicit-import tests in both viewport projects verified automatic same-name isolation and exact selected personal-wallet posting. All verification should use two synthetic users/ledgers and no real transactions. Deployment and exact test counts are reported separately by the implementation owner.

