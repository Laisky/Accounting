# Compact transaction metadata and text-only entity hitboxes

The broad descendant div selectors on Home, Search and Account History were
overriding the shared entity link flex layout, stacking every link vertically.
Scope the three grid rules to the transaction detail button's own content.
Keep independent link controls outside the button, use compact flex wrapping,
and size anchor hitboxes to their rendered text even when blockified by a grid
or flex parent. The same rule covers entry details, report rankings and subjects.
A narrow account history also wraps balance annotations instead of vertically
breaking titles and places monthly totals below the month/balance heading.

Native browser red→green (synthetic fixture): Home 6 metadata lines before,
desktop 191px → 77px (one line) and 393px mobile 221px → 120px (two lines).
Search 80/82px and account history 73/105px, no horizontal overflow. Real
coordinate clicks outside entity text remain on the same route; rendered anchor
width is within two pixels of text width, links click through to owning book,
exact account/currency, category, subject, merchant or tag, and browser Back
restores source route. Native Chrome desktop/mobile 42/42 regression cases,
including responsive layout, entity links, account history, subject management,
report dimensions, Home feed and accessibility. CSS lint, E2E TypeScript,
ESLint and token check passed. Synthetic screenshots reviewed.
