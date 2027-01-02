# Adaptive ledger workspace

## Design basis

The workspace adapts to actual window/container size rather than device detection. Compact widths prioritize a single reading flow, bottom navigation and 44px interaction targets. Medium windows expose an app rail; expanded windows use a labeled sidebar and purpose-designed supporting panes. Desktop Home keeps the transaction feed and budget adjacent; account activity pairs its history with the balance chart, transaction detail pairs facts with source/audit, and import pairs source and destination while preserving a full-width review checklist. Search remains a single scan-aligned transaction list. No financial data, routing or permissions are changed by layout.

Primary design references verified December 29, 2026:

- [Apple HIG Layout](https://developer.apple.com/design/human-interface-guidelines/layout) and [Split views](https://developer.apple.com/design/human-interface-guidelines/split-views): adapt navigation to available space and use split views in regular widths.
- [Android adaptive canonical layouts](https://developer.android.com/develop/adaptive-apps/guides/canonical-layouts): supporting pane/list-detail patterns for expanded windows.
- [Carbon data-table guidelines](https://www.carbondesignsystem.com/building-blocks/core/components/data-table/guidelines) and [USWDS tables](https://designsystem.digital.gov/components/tables/): compact readable scanning, consistent placement and responsive treatment.
- [WCAG 2.2 target size (enhanced)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-enhanced.html): keep primary compact touch targets at least 44 CSS pixels.

## Native Chromium acceptance

A disposable synthetic ledger with accounts, categories and 14 transactions exercised Home, Record, Accounts, Reports, Me, Profile, Imports, Search, entry detail and account transactions across 320, 390, 640, 768, 1024, 1440 and 1920 CSS-pixel viewports. No personal financial data was used. The matrix captures viewport, shell, navigation and panel geometry and optionally records screenshots with ACCOUNTING_RESPONSIVE_CAPTURE=1.

- Before: 640px window used a centered 430px fake phone with 396px content, and 320px layouts reached 322px.
- After: 640px frame spans the window, content panel 592px; 70 route/width measurements show no frame/content/panel horizontal overflow.
- Before: desktop Home budget consumed a full-width row; activity started below it. After: at 1440px feed and budget start on the same baseline (y=93), widths 792px and 341px; at 1024px widths 502px and 260px.
- Expanded content has a 1440px readable maximum; compact layouts preserve sequential ordering. At 1440px entry detail panel height decreased from 844px to 553px.

The browser regression checks these layout invariants rather than relying on screenshot appearance alone. Existing visual alignment and workflow suites remain acceptance gates for the integrated release.
