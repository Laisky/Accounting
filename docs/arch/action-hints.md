# Action hints

The web application provides one delegated action-hint layer in `main.tsx`. It applies to native buttons,
button roles, button inputs, action links and disclosure summaries on public, authenticated and portal views.
The default hint is the localized accessible label or visible action text. Icon-only controls must always
have a localized accessible name; do not supply a tooltip as the sole label. Use `data-action-hint` with a
translated value when a composite row, dynamic selection or operator benefits from shorter explanatory
copy. Keep action names and descriptions separate, and do not add a parallel browser-native `title` to the
same action. Exact timestamp titles on nested timestamp elements or static fields remain independent.

Mouse/pen hover shows the hint after a short delay, while keyboard focus shows it without delay. Hints can
be hovered, are dismissed on Escape or activation, and never move focus or consume keyboard events.
Touch does not invoke hover hints; controls retain their ordinary native and accessible semantics. A
custom hint that contributes information beyond the accessible name is exposed as an accessible description
unless the control already has one.

The distinction between hover content, keyboard focus, accessibility naming and native title behavior
follows [WCAG 2.2 SC 1.4.13](https://www.w3.org/WAI/WCAG22/Understanding/content-on-hover-or-focus.html)
and the [WAI-ARIA tooltip pattern](https://www.w3.org/WAI/ARIA/apg/patterns/tooltip/).
The Playwright regression in `web/e2e/action-hints.spec.ts` exercises public and authenticated action
controls, keyboard focus, pointer persistence, locale change, touch activation, Escape and calculator controls.
