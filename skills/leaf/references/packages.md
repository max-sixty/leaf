# Packages

A package is a directory Leaf composes onto a page—holding themes, widgets, helper modules,
vendored libraries, or external-data contracts. `page init` records selected packages and
checks composition; whichever Leaf serves, checks, or exports the page composes its layer
from that selection ("Package reach"). Packages need no build step or npm: write plain
browser ES modules importing `/runtime/widget-api.js`. See
[Rendering](module-authoring.md#rendering) for the widget lifecycle,
[package-themes.md](package-themes.md) for themes, [package-data.md](package-data.md) for
user state, inter-widget references, and external data, and
[module-authoring.md, "The interface"](module-authoring.md#the-interface) for the full
capability map.

## Package reach

Leaf's bundled `default` package is always active; other packages apply only to pages that
select them. Keep single-page styles and scripts inside the page (`<style>`, scripts,
`page/`); put reusable pieces in a package:

```bash
leaf package init packages/signoff --widget lf-signoff
leaf package check packages/signoff
leaf page init --package reading --package packages/signoff PAGE
leaf package install packages/signoff
leaf package list
leaf package run NAME SCRIPT [ARGS]...
```

`package init` scaffolds `registry.json` and `defaults.css` (sufficient for a CSS-only
widget or a theme). Each `--widget TAG` adds a starter choice widget—declaration,
`widgets/<tag>.js`, and `defaults.css` rule (`module-widgets.md`)—to adapt or trim.

`--package` accepts a bare name (`[a-z0-9-]+`, selecting a bundled or installed package) or
a relative/`~` path (`./pkg`, `pkg/`, `'~/.config/leaf'`). Absolute paths are refused
because a page's registry is public. Path-selected packages are copied into the page's
`packages/` directory for portability; re-run `page init --package` to pick up edits.

`leaf package install SOURCE` validates and copies a package into
`~/.local/state/leaf/packages/<dir-name>` (only files in the package layout below—READMEs
and tests stay behind) so `--package NAME` selects it anywhere on the machine and overrides
any bundled package of the same name. Name-selected pages compose from the serving host's
catalogue, so other machines need the package installed too.

`leaf package list` shows bundled and installed packages with their descriptions and
declared entries. Packages declare no dependencies on one another; each page lists every
package it needs.

## Package contract

Every file in a package is optional:

```text
package/
├── registry.json       element declarations and shared $ declarations
├── theme.css           theme rules for page content
├── defaults.css        defaults for Leaf-drawn elements and widgets
├── widget-shadow.css   widget defaults also loaded into declared shadow trees
├── overrides.css       page-wide rules outranking every package's defaults
├── chrome.css          rules restyling Leaf's panel, thread cards, and comment box
├── instructions/       Markdown instructions named by audience
├── widgets/            widget entry modules and private helpers
├── vendor/             third-party libraries or data files
├── scripts/            CLI tools run via `leaf package run` (never vendored)
```

### Widget interface

Show only the evidence and actions the reader needs; gate optional controls so page authors
opt in. Prefer theme tokens and shared control styles over custom CSS: construct buttons
and controls by role (`module-controls.md`), apply Leaf's part classes
(`module-controls.md`, "Faces for a widget's parts"), and reuse Leaf's thread symbol,
comment box, and key badges (`module-input.md`, "Commands and keyboard routes";
`module-annotations.md`, "Widget-local Thread placement").

### Styles and composition

| Sheet               | Document                           | Declared shadow trees                   | Off Leaf (`portable.css`) |
| ------------------- | ---------------------------------- | --------------------------------------- | ------------------------- |
| `theme.css`         | `lf-theme`                         | Thread transcripts only, in `lf-shadow` | —                         |
| `defaults.css`      | `lf-base`                          | Thread transcripts only, in `lf-shadow` | `lf-base`                 |
| `widget-shadow.css` | `lf-base`                          | `lf-shadow`                             | `lf-base`                 |
| `overrides.css`     | Page-wide in `lf-overrides`        | —                                       | —                         |
| `chrome.css`        | Leaf's chrome, above its own rules | —                                       | —                         |

Declared shadow trees load `theme.css` and `defaults.css` scoped to the threads seated
there, in `lf-shadow` after `widget-shadow.css`, so seated threads match document
styling without leaking into widget internals.

Off-Leaf hosts link `portable.css` beside `/widgets/` (`module-authoring.md`, "A widget
that also runs off Leaf"): it ships theme tokens, Web Awesome tokens, widget control faces,
and widget packages' `defaults.css`/`widget-shadow.css` in `lf-base` (no `theme.css`).
Unlayered host CSS outranks it and restyles widgets via tokens like `--lf-accent`,
`color-scheme`, `--lf-paper`, and `--lf-ink` (`package-themes.md`, "Theme tokens").

Cascade layer order:

- **Document**: page `reset`, `lf-reset`, `lf-theme`, page `base`, `lf-base`, `lf-layouts`,
  `lf-overrides`, `lf-state`, then page layers and unlayered rules (`page-layout.md`, "Page
  CSS and Leaf's controls").
- **Shadow trees**: `lf-reset`, `lf-base`, `lf-layouts`, `lf-shadow`, `lf-overrides`,
  `lf-state` (Layouts don't reach inside).

Within a tier, shared shadow sheets precede document sheets and later-selected packages win
ties. Because `defaults.css` and `overrides.css` also reach Leaf's panel and thread cards,
scope every rule (`lf-tag .part` in document, `:host(lf-tag) .part` or
`:host(lf-tag.ready)` in shadow; use child combinators or package classes so rules don't
bleed into nested foreign widgets). Avoid `!important` and inline styles. Split large
sheets with `@import "./styles/tabs.css";` (optionally `layer(name)`)—composition inlines
local imports with no build step.

A view that places its children with `authored` holds them in an element marked
`data-lf-authored`, wherever the view draws it. Scope each rule for such a widget to what
it styles, so the rule holds however deep the view stands its nodes and misses a
nested widget's:

```css
/* The view's own nodes: the scope stops at the author's children. */
@scope (lf-tag) to ([data-lf-authored]) {
  :scope [part~="mark"] { … }
}
/* The author's children, in the widget before its view draws and in the outlet after.
   The scope stops at the children of a widget nested in them, drawn or not. */
@scope (lf-tag) to (:scope > :not([data-lf-gen]) [data-lf-authored],
    :scope [data-lf-authored] [data-lf-authored]) {
  :where(lf-tag):scope > strong,
  :scope :where([data-lf-authored]) > strong { … }
}
```

Write the two selectors separately rather than joined in `:is()`, and write a rule for
their children out in full rather than nesting it under them with `&`. Where the parent
of a rule such as `:last-child` is a list of selectors, as `:is()` and `&` under two
selectors make it, Chromium restyles every child of any element a child is added to.

`hidden` is always `display: none` (except `hidden="until-found"`); use a custom state if a
hidden box must stay laid out. Leaf's chrome and comment marks are unlayered—restyle them
through theme tokens or `chrome.css` (`package-themes.md`, "Leaf's chrome"). Wrap
third-party defaults in `@layer lf-base { … }` (`module-authoring.md`, "Shadow stages and
styles"). Replacing a widget's declaration or module does not drop its package's styles.
Document selectors cannot pierce shadow roots: declared `shadow` roots get the composed
shadow sheet on `lf-connect` (or via `shadowStage`); use tokens across trees,
`widget-shadow.css` for internals, and `::part` for public controls. A widget that
draws in the document names its public controls with the same `part` attribute, which a
theme reaches as `lf-tag [part~="name"]`.

Custom properties come in four kinds:

| Kind                 | Owner and use                                                                                                                                                                           |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Theme tokens         | Set by themes/pages on root or subtrees; read by rules (`package-themes.md`, "Theme tokens"; `--lf-reading-face: 1` for reading markup). Root-stepped tokens don't re-step on subtrees. |
| Facts about a box    | Set by enclosing boxes/Layouts (`--lf-full-height`, `--lf-density` in `package-themes.md`, "A theme change"; measured anchor geometry; Layout facts below). Read only.                  |
| Declarations to Leaf | Set by rules on their own box for Leaf to read (`--lf-block-frame`, `--lf-holds-edge` in `package-themes.md`, "A theme change").                                                        |
| Vendor bridges       | Adapter mappings to dependency properties (`--diffs-*`, `--plot-background`). Override the Leaf token instead.                                                                          |

Layout box facts (read via style queries or `var()`; `--lf-layout-box` does not inherit;
`body` is size container `lf-shell`, queried with `@container lf-shell (width < 640px)`):

| Declaration            | Set on                                           | Meaning                                   |
| ---------------------- | ------------------------------------------------ | ----------------------------------------- |
| `--lf-layout-box: 1`   | the box a Layout arranges                        | box carries a Layout                      |
| `--lf-wide-page: 1`    | sidebar page (`0` on a reading column inside it) | box spans full window width               |
| `--lf-track-beside: 1` | sidebar's `layout-track`                         | track sits beside body (`0` once wrapped) |

Set widget text with Leaf's `font` shorthand tokens (`browser/styles/tokens.css`, e.g.
`font: var(--lf-font-small)`, `font: var(--lf-font-widget)`) rather than ad-hoc sizes or
families; single-line UI fonts (`--lf-font-ui`, `--lf-font-compact`, `--lf-font-small`)
share line-height `--lf-ui-lh`. Only `--lf-*` properties named in these references are
public API; never shrink controls below touch-target or focus clearance.

Files in `widgets/` and `vendor/` override earlier packages at the same path,
and a `vendor/` file also replaces the runtime's own module at that path. Import Leaf APIs
from `/runtime/widget-api.js` (or `/runtime/portable-api.js`) and shared
helpers from `/runtime/lib/` (served from the active install's `browser/runtime/` and
`browser/vendor/` under `leaf --root`). Because the serving Leaf supplies its runtime,
`widget-api.js` may evolve across updates—`package check --render` and `page check
--render` catch broken imports.

Registries merge in order: kernel, `default`, then selected packages (later wins). Element
entries replace whole and cannot be deleted; `$` entries merge by member and map
members one level further (`null` deletes if valid). `page init` records packages in
`$layer.packages` (plain re-init keeps them; passing `--package` replaces the list;
`--no-packages` clears it). Themes are ordinary packages
([package-themes.md, "A page's theme"](package-themes.md#a-pages-theme)).

Place audience docs directly under `instructions/<audience>.md` (`[a-z][a-z0-9-]*\.md`),
omitting a top heading (Leaf adds the package heading). `author.md`'s opening paragraph is
the package description in `leaf package list`. Audience files concatenate in package
order; data contracts hold per-audience `instructions` maps; element entries hold a single
`instructions` string for authors. Query composed instructions before writing markup with:

```bash
leaf page instructions PAGE --contract unified-diff | jq -er '.producer'
```

`leaf page vocabulary` exposes the packages' shared `{audience: text}` map under
`$instructions`. `leaf page instructions` returns `{audience: text}` for the selected
entries and contracts: each `--use ENTRY` merges that entry's `instructions` plus those
of elements in its `example` and contracts in its `inputs`/`outputs`
(`page-authoring.md`, "Read the registry").

## A widget

A registry key other than a `$` fact declares a widget, and must match `lf-` +
hyphen-separated lowercase words and digits (e.g. `lf-merge-film`). The selector keys in
the vocabulary, such as `.lf-callout`, are Leaf's own; a package describes the classes it
styles in `instructions/author.md`.

An element declaration holds an `attributes` JSON Schema alongside Leaf facts (`content`,
`verbs`, `awaits`, `owners`, `inputs`, etc.) that the server and `page check` read without
running JavaScript:

```json
"lf-merge-film": {
  "description": "A merge replayed frame by frame.",
  "attributes": { "required": ["id"] },
  "content": "members",
  "example": "<lf-merge-film id=\"film\">…</lf-merge-film>"
}
```

Inspect every supported key in the composed registry:
`leaf page vocabulary PAGE | jq '."$keys"'` (`$verbs` for verbs, `$awaits` for obligations).
Every declaration requires `description` (what it's for and when to use it) and a valid
`example`; optional `instructions` covers widget-specific choices and markup (shared
package guidance goes in `instructions/author.md`; general workflow guidance stays in the
owning reference). Runtime-only checks and element-dependent naming (`lfWord()`) stay in
the module, reporting breaches with an `error` event
([module-authoring.md, "Upgrade"](module-authoring.md#upgrade)).

Attribute and child rules:

- **Attribute types**: `boolean` attributes follow HTML semantics (absent = default, e.g.
  `lf-diff collapsed`). Other attributes are strings (use `pattern` for numbers).
- **Schema defaults**: declare element attributes in `properties` and constraints in
  `required`, etc.; `page check` refuses undeclared attributes. Composition injects
  `"type": "object"` and `"additionalProperties": false` into `attributes` and every verb's
  `detail` schema ([package-data.md, "User state"](package-data.md#user-state))—omit both
  (you may set `"additionalProperties": true` on `attributes` for pass-through wrappers;
  other overrides on `detail` are refused). Omit `attributes` entirely if the tag adds no
  custom attributes. Standard global attributes (`class`, `style`, `title`, `lang`, `dir`,
  `aria-*`, page `data-*`) are always allowed unless constrained.
- **Built-in attribute injection**: composition injects optional `id` (only list `id` in
  `required` if mandatory) and any `inputs` binding attributes (`$keys.inputs`). Leaf owns
  the identifier `pattern` on `id`, input `source` attributes, and verb `contract`
  attributes (declare `contract` as `{"type": "string"}`). `refers` attributes need no
  pattern (`page check` verifies the target element exists).
- **Owned children**: child tags valid only inside a holder (like `lf-option` in
  `lf-options`) declare `owners: ["lf-options"]`, the holder declares `content: "members"`,
  and the child's `example` shows it inside a holder.

**CSS-only widgets vs. upgraded modules (and `verbatim`):**

A CSS-only widget needs only its `registry.json` entry and CSS rules—no JavaScript file.
Adding `widgets/<tag>.js` ([module-authoring.md](module-authoring.md)) upgrades the tag
(Leaf loads it automatically where used and records it in `$modules`; put private helpers
beside it under non-tag names and third-party files in `vendor/`; stray `lf-*` files with
no matching tag or importer are refused).

**`verbatim: true` requires a custom-element module (`widgets/<tag>.js`)**—as do `verbs`,
`shadow`, `draws-preview`, object `visual`, and `inputs` with `property`.
Declaring any of those keys without `widgets/<tag>.js` fails `leaf package check` with
`needs-module`.

- **CSS-only elements (no JS module)**: **omit `verbatim`**. Leaf already treats an
  un-upgraded element's authored words as ordinary prose that comments can quote across.
- **Upgraded wrapper widgets (with `widgets/<tag>.js`)**: set `"verbatim": true` when the
  module keeps authored prose in place so comments can quote across it; omit it if the
  module rewrites or reorders children (keeping quotes inside individual children so moves
  preserve them). Anything a verbatim widget adds must live inside library-built controls
  (`module-controls.md`) with no `data-lf-said` words (`module-widgets.md`, "Words it
  writes").

Shipped examples of role-changing keys:

| Fact            | Shipped example                              |
| --------------- | -------------------------------------------- |
| `reading-role`  | `lf-pane`                                    |
| `visual`        | `lf-shot` (`whole`), `lf-chart` (`prefixes`) |
| `bound`         | `lf-activity`                                |
| `height`        | `lf-chart`                                   |
| `views`         | `lf-tabs`                                    |
| `draws-preview` | `lf-dial`                                    |

User-state declarations are in [package-data.md, "User state"](package-data.md#user-state).

## Seeing it

`leaf package check PACKAGE --render` renders every declared widget's `example` in both a
reading column and a workspace pane (with no bound data set) and fails if checks fail,
examples fail to draw, or an output violates its
[data contract](package-data.md#widget-outputs). Presentation findings are advisory; to
test with bound data or a theme, run `leaf page check PAGE --render` on a page selecting the
package.

Presentation checks:

- `example`: missing worked example for the tag.
- `keeps-first-box`: element size shifted between first paint and presentation
  (`module-authoring.md`, "First paint"). Set `display` on the custom element in
  `defaults.css` and reserve module-added space with tokens (e.g.
  `lf-rating:not(:defined)::before { display: block; block-size: var(--lf-line); }`). When
  markup can't size a drawing, declare `height` (a fixed CSS-pixel number, or `true` to
  reserve each occurrence's `data-height` without declaring `data-height` in `attributes`;
  document how authors compute `data-height` in `instructions` when it follows data).
  Advice may stand when size depends purely on bound data.
- `grows-with-content`: a box in normal flow has a fixed scrolling height
  (`page-layout.md`, "Bounds and widths"; also tested while empty by injecting a tall
  block). Declare `--lf-holds-height: 1` on boxes that intentionally scroll internally
  (such as an inspector or workspace pane).
- `shows-context-keys`: a command declares `contextKeys` without a `bindingBadge`. Attach a
  badge element or set `bindingBadge: null` for a corner badge (`module-input.md`,
  "Commands and keyboard routes"). Provide an example in the state where the command is
  active.

After adding a package with `leaf page init --package`, run `leaf page check <page>
--render` and note the package change in the stamped version's changelog. Served pages pick
up edits to installed packages on server restart. Review widgets in place on the page where
they are used.
