# Report aggregation and cache

Reports use the authenticated book-scoped report API for a half-open UTC period no longer than 366 days.
The relational store groups only the selected dimension, UTC bucket, flow, count and conversion inputs.
Raw transaction identities, notes, raw import data, and creators are never selected by the report query.
The service consumes grouped rows incrementally, applies per-entry-equivalent historical FX conversion
and refund signs, then ranks dimension totals. Only the requested page (100 groups) and the first eight
chart groups are returned, with complete denominator and totals. Tags retain multi-tag attribution.
Memory-store development fixtures use the equivalent incremental projection. Equal ranks sort by stable ID.

The service verifies ledger membership and optional subject scope before every cache lookup.
It uses the installed go-utils bounded LRU, explicit five-minute deadlines (the installed LRU's background
expiry is not sufficiently precise), a 128-result capacity, and singleflight for concurrent identical work.
The cache key includes actor, ledger, period, dimension, currency, subject, page and server mutation revision.
Successful entry creation/update/deletion, import, category hierarchy changes and FX refresh bump the revision.
No cached response can bypass membership or subject authorization. Browser query keys include report inputs
and cancellation; charts and labels use aggregate values plus small cached reference data.
