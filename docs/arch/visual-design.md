# Accounting interface design and browser acceptance

Reviewed 2026-12-29. This is a working personal-finance interface, not a marketing dashboard. Prioritize the actual money, ledger, and operations over decoration. Retain the shared Laisky cool slate/blue brand and explicit System, Light, and Dark preference. Do not adopt a commercial template or copy a third-party product's assets.

## Design references and decisions

- [IBM Carbon data-table guidance](https://www.carbondesignsystem.com/building-blocks/core/components/data-table/guidelines): consistent row and control geometry, deliberate data hierarchy, quiet surfaces, and scannable rows inform the shared account list, transaction list, and settings.
- [USWDS table guidance](https://designsystem.digital.gov/components/table/): right-align monetary data for comparison and avoid using table semantics for page layout. Workspaces use CSS grid and tabular figures for money.
- [CMS Design System form guidance](https://design.cms.gov/v/7.0.7/patterns/Forms/forms/): native labels, DOM reading order matching the visual order, sufficient field spacing, and simple inputs. Keep adjacent fields on the same vertical baseline even when one label wraps.
- [CFPB design system tables](https://cfpb.github.io/design-system/components/tables): financial values and full row context stay accessible at narrow widths; stack groups rather than squeeze controls.
- [WCAG 2.2 target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum) and [enhanced target size](https://www.w3.org/WAI/WCAG21/Understanding/target-size): 24 CSS px minimum (with exceptions), 44 px enhanced. Use the project's 44 px tap-target token for primary form and header controls. Preserve visual keyboard focus.
- [USWDS data visualization guidance](https://designsystem.digital.gov/components/data-visualizations/): charts retain legible labels, captions, signed figures and keyboard-interactive alternatives.

The implementation shares existing semantic surfaces, ink, borders, accent and spacing instead of introducing a second component library; it preserves the existing explicit financial status hues and the backend API. One quiet account summary and grouped accounts list precede administrative forms; a named content-container breakpoint enables the wider two-column layout. Header and sidebar icons are separate from visible labels; avoid overbroad descendant selectors. Labels, controls, and amounts use consistent type and alignment. Do not use decorative icons that masquerade as controls.

## Browser acceptance

- Synthetic test accounts only, with local isolated backend; never use production ledger data or private import exports for visual capture.
- Capture 320, 390, 840, 1024 and 1440 CSS px widths; inspect the browser itself, not a static markup render. Check document/content horizontal overflow, reachable controls, labels, shared alignment and focus.
- Account defects reproduced in native Chromium: broad nav span selector overlapped desktop brand icon/text; 30 px header targets and 36 px fields failed enhanced target sizing across five widths. Regression verifies at least 44 px and no overlap.
- Desktop Record composer originally stretched to the category manager's full grid-row height (8,913 px; calculator ended at 9,006 px on a 900 px viewport). Composer now follows its own content height (638 px; keypad ends at 731 px); regression verifies visible keypad with the long categories list and calculator interaction. Existing narrow phone viewport contract remains.
- At 320 CSS px, narrow record type tabs previously scrolled 61 px horizontally and partly hid Borrow/Lend at 390 px. The corrected four-column track retains 44 px targets and all four tabs are visible and selectable, with no horizontal scrolling.\n- Retain browser tests for signed-out landing/auth, external SSO fixture, passkeys, account/balance workflows, book membership, record/calculator/category controls, report dimensions, import staging/overlap/review, and theme. Keep WCAG axe checks and inspect any new genuine visual or accessibility failure before fixing rather than increasing timeouts or altering the underlying behavior.
