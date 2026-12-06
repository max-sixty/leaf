# Page behavior

Write page scripts as on any web page: inline `<script>`, a file under `page/` referenced
as `/page/…`, or an external `http(s)://` URL. Leaf runs scripts once in document order
after drawing the page and its widgets, so `document.write` is a no-op, scripts see
upgraded widgets, `DOMContentLoaded` and `load` listeners fire right after scripts run,
and inline HTML handlers like `onload` can race definitions (attach listeners from script
instead). Because widget chrome sits between a widget and its authored children, query
children with descendant selectors (`#transport lf-option`) rather than `>`.

A module script (`type="module"`) imports Leaf helpers from `/runtime/widget-api.js`,
Floating UI from `/vendor/floating-ui.esm.js`, or relative files inside `page/`. Every
non-hidden file under `page/` is captured with each revision; fetch them relative to a
module under `page/` (`fetch(new URL("./data.json", import.meta.url))`), noting that
static exports cannot serve fetched files.

Content- and style-only revisions update the open page in place (preserving untouched DOM
nodes and control state); JavaScript or registry changes reload the page (preserving
reading position, drafts, focus, and state on elements that keep their `id` and tag, while
resetting module memory).

## A page script

A page script is ordinary DOM/Canvas/CSS/WAAPI JavaScript with four Leaf conventions:

- **Persist user answers through widgets**: send anything the agent must receive via a
  playground contributor/action, `lf-options`, `lf-draft`, or a page widget calling
  `RecordAction` (`extending-leaf.md`, "Verbs, `state`, obligations, and bound data").
  Memory and `localStorage` stay local to the tab.
- **Coordinate keyboard shortcuts**: Leaf listens after page elements, so calling
  `preventDefault()` on a focused element (or `body`) blocks Leaf's binding, while
  `document`/`window` listeners hear only keys Leaf leaves unhandled. Leaf leaves letters
  and digits to focused inputs, `select`, ARIA menu/tree/listbox/combobox roles, and
  `role="application"`, and stops keys typed inside Leaf's own comment/draft/search
  boxes. Declare widget/page keys via `lfCommands` so they appear in Leaf's command
  reference (`extending-leaf.md`, "Commands and keyboard routes").
- **Survive in-place revisions**: attach listeners on `body` or re-bind on
  `lf-page-interface` (`extending-leaf.md`, "Connection and Effect lifetimes"). Mutate
  authored elements via attributes, classes, and styles or append new nodes rather than
  replacing/moving authored elements, which forces a reload on the next revision.
- **Respect reduced motion**: animate in JS with `motion()` and curb page CSS animations
  under `@media (prefers-reduced-motion: reduce)`.

Avoid depending on Leaf's runtime attributes on page elements in page CSS or scripts. If a
page script defines shadow-DOM custom elements, slot quotable text from light DOM (or
author a light-DOM widget per `extending-leaf.md`, "Connection and Effect lifetimes") so
comments can quote it. Use `whileInterfaceConnected` for widget methods, see
`page-layout.md`, "Space for changing text" for dynamic labels, and read Leaf obligations
or issue `Navigate` from a page module when building custom obligation views.

`leaf page check` opens the page in Chrome whenever it has page scripts, page widgets, or
browser-drawn widgets (charts, screenshot pairs), failing on uncaught exceptions, rejected
promises, or draw failures. Exercise gesture- and timer-triggered paths yourself across
desktop and narrow widths to confirm controls and content don't shift.

Override or extend declarations per page in `page/registry.json` and widget modules in
`page/widgets/<tag>.js`; promote behaviour, styling, or vocabulary to a package only when
reused across pages. External `http(s)://` assets work online only; copy static assets
under `page/` and store live-updating structured values in `data/` sources
(`extending-leaf.md`, "State, data, and coordination"). Read typed data and media through
Leaf or browser APIs without turning their contents into source code or markup.
