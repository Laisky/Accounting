# Interaction feedback and clickable boundaries

Interactive semantics, not arbitrary containers, determine the shared visual
feedback. The existing semantic action stylesheet provides a fine-pointer
hover outline and restrained inset fill, active feedback, keyboard-visible
focus and a disabled cursor. Form input/textarea/select hover and focus are
covered too. Hover does not apply on touch pointers; native focus, selection,
press and touch behavior remain. Feedback does not alter the element's
dimensions or expand its hitbox. Existing meaningful selected states and
specialized feature colors remain.

Text-sized entity links keep their existing underline and fitted clickable
extent, with thicker hover decoration and a visible keyboard outline. Static
cards and articles do not falsely show action hover; navigation cards are
actual buttons or links. Existing feature hover selectors exclude disabled
actions; a busy SSO anchor prevents activation if aria-disabled. The account
edit action has a subtle idle border, visible hover contour/fill, 44px minimum
target height and width fitted to icon/text. No redundant tooltip was added.

Source inventory at the implementation base: 132 native button JSX elements,
12 shared Button uses, 41 links/anchors, 11 summary disclosures, 65 explicit
input/select/textarea/SearchSelect uses (static source counts, not DOM counts).
The shared stylesheet covers semantic native buttons, links, summaries, role
buttons/tabs/menuitemradio/options/comboboxes, native form controls and disabled
states; existing bespoke hover selectors were guarded. This avoids individually
patching every screen and protects new controls that use native semantics.

Acceptance through synthetic native Chrome desktop and mobile:
- Account list + account history detail: idle/hover/focus screenshots, cursor,
  calculated styles, unchanged element bounds, fitted action relative to row,
  44px touch target, keyboard Enter and mobile tap open exact account edit.
- Landing: static article does not change on hover; real sign-in link does.
- Home: navigation, transaction row button, entity link and header icon.
- Workspace menu: theme trigger, menuitem hover, native End-key focus and
  activation; dark theme remains usable.
- Record: type tab, category search, disclosure summary, disabled Save no hover
  change; existing calculator and category/input behavior preserved.
- Search input, Reports tab, profile combobox/open option selection.
- Existing action hints: no redundant hints, localized labels and touch,
  icon-only keyboard hints and small-screen calculator.
- Existing account edit workflow: historical native balances unchanged.

Exact browser matrix: 14/14 passed. Local CSS/TypeScript/test results recorded
in the implementation handoff; no backend/schema/financial changes.
