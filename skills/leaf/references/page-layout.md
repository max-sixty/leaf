# Page layout

## Layouts

A Layout is a class that arranges the box it is on. Put one on `main`, on a child of a
Layout-less `main`, or on a child inside each view of a page-level view set ("Page views"):

| Class              | The page                                                      |
| ------------------ | ------------------------------------------------------------- |
| `layout-column`    | the reading column, with wide blocks breaking out of it       |
| `layout-sidebar`   | a body beside its sticky `aside`, with a `header` across both |
| `layout-workspace` | a screen filling the window: `header`, one body, `footer`     |

One arranges a block's children:

| Class          | Arranges                             |
| -------------- | ------------------------------------ |
| `layout-tiles` | equal cells, as many to a row as fit |

Content standing beside `main` in `body` (such as site-wide chrome) takes no Layout,
gutter, or `data-width`; lay it out with your own CSS, and keep the page's title and a
Layout's `header` and `footer` inside `main`. A workspace's `main` still fills the
window, so anything beside it scrolls the page.

On a column page, boards, diagrams, and diffs declare their own width, and any other
block can break out with `data-width` ("Bounds and widths"). On a sidebar page, each
region fills its track (or keeps the column when the body is a `layout-column`) while
prose, callouts, and option lists keep the reading measure.

A workspace fills the window and ignores `data-width`: prose, callouts, and stacked option
lists keep the reading measure (`--lf-measure`) while tables, charts, diffs, screenshots,
and `across` option rows fill their region. Where a whole region should stay narrower,
narrow its grid track; to widen or remove prose capping, set `--lf-measure` in `<style>`.

The page's `<style>` comes after the Layout, so ordinary rules can change a track share,
gap, or order. Use a Layout where one fits; otherwise leave `main` without one and write
your own grid or flex rules. Without a Layout, Leaf sets no page geometry: the body keeps
the browser's margin, and nothing caps the prose or hands blocks room past `main`.

## Page views

When a page's views need different Layouts — such as a workspace beside a reading
column — omit the Layout class on `main`, put one view set (such as `lf-tabs`) directly
under `main`, and put each view's Layout class on a child inside its view:

```html
<main>
  <header>
    <h1>Floating comment panel</h1>
  </header>
  <lf-tabs id="views">
    <!-- default top bar, or list="side" for a side rail with summaries -->
    <lf-tab id="try" label="Try">
      <div class="layout-workspace">…</div>
    </lf-tab>
    <lf-tab id="proposal" label="Proposal">
      <article class="layout-column">…</article>
    </lf-tab>
  </lf-tabs>
</main>
```

Put the page's title and lede in `<header>` (one full-width row pinned over the views on
desktop) directly before the view set. Use the default top bar when a view itself holds a
side rail or sidebar, and `list="side"` when the views form a status rail showing
`summary` subtitles, On Me marks, or `group` headings. Give each view its own heading
(and column views their own contents outline).

Where text can't say what a list entry should show, such as a file's name in code type
over a coloured diffstat, open any tab with a `<template>` holding that markup. The list
shows it in place of the label and summary, which stay the name and description
everything else reads. Keep links and controls out of it, since the entry is itself a
control.

## Document flow

A `layout-column` is ordinary block flow at the reading measure, centered, with both
margins available to wide blocks; column blocks' margins collapse normally and floats
stand beside the prose. `section`, `article`, and `details` pass that breakout space to
descendants at any depth unless they carry a Layout such as `layout-tiles`. Other
wrappers (`div`, lists, callouts, custom grids) contain their children:

```html
<main class="layout-column">
  <h1>…</h1>
  <section id="evidence">
    <h2>…</h2>
    <p>…</p>
    <lf-diff id="changes">…</lf-diff>
  </section>
</main>
```

Because `section` passes breakout space through, a wide block inside a framed `section`
runs over the frame's border and padding: draw framed boxes on a `div` to contain wide
children, or put `data-width` on the frame itself. Placement alone does not choose a tab
set's visual flow: give it `flow="page"` to share the document's breakout space without a
frame, or omit it for a framed tab set.

To hang a short note in the margin beside the passage it qualifies, float it there
with the page's own CSS, as Tufte CSS sets sidenotes, and write it just before that
passage so their tops line up. Below the window width at which the margin holds it,
the column's width plus twice the note's room, it stands in the column instead:

```css
.sidenote {
  float: inline-end;
  clear: inline-end;
  inline-size: 12rem;
  margin-inline-end: -14rem;
}
@media (width < 75rem) {
  .sidenote {
    float: none;
    inline-size: auto;
    margin-inline-end: 0;
  }
}
```

Where sidenotes fill the margin, set `data-rail="none"` on `body` ("The rail and the
margin") so comment markers sit on their passages instead.

## A sidebar page

Use `<main class="layout-sidebar">` when the reader works through one region while
keeping another in view. The sidebar `<aside>` and body are authored siblings; `<aside>`
sticks and scrolls directly beside the body on wide screens:

```html
<main class="layout-sidebar">
  <aside id="route">
    <lf-toc id="contents"></lf-toc>
  </aside>
  <article id="evidence" class="layout-column">
    <h1>…</h1>
    <p>…</p>
    <!-- document and supporting evidence -->
  </article>
</main>
```

Use a `layout-column` body for a reading document with wider exhibits beside an
always-open sidebar column; for a margin contents spine instead, omit the sidebar
(`page-authoring.md`, "Contents navigation"). For a board or dashboard, the body can be
an ordinary `div` with the page's own layout; a `header` on the outer Layout spans both
regions, and a direct `footer` sits under the body beside `<aside>`.

The regions stack in source order on narrow windows: place `<aside>` before the body when
it should read first on narrow screens, and after it otherwise. Beside a board or dashboard
body, `<aside>` stays compact (`19rem` to `22rem`) and the body fills the rest; beside a
`layout-column`, the prose stands where a column page's would when the window has room,
with `<aside>` at the edge. Beside the body, `<aside>` sticks and scrolls when tall;
stacked, it flows whole with the page.

## A workspace

`<main class="layout-workspace">` fills the window so the reader works in its regions
rather than scrolling the page; Leaf's floating panel starts folded in the bottom-right
corner and may sit over the regions' feet. `header` and `footer` take their content's
height and the single body takes the rest. Keep shared context concise enough to leave
the working regions usable, placing region-specific explanation with its subject.

The body is one pane (such as `lf-pane`), a widget that lays out its own regions, or the
page's own grid of panes:

```html
<main class="layout-workspace">
  <header>
    <h1>…</h1>
    <p><span class="lf-tag warn">…</span></p>
  </header>
  <div id="regions">
    <lf-pane id="log" label="Log">…</lf-pane>
    <lf-pane id="chart" label="Chart">…</lf-pane>
  </div>
</main>
```

```css
#regions {
  display: grid;
  grid-template-columns: minmax(16rem, 1fr) 2fr;
}
@container (width < 44rem) {
  #regions {
    grid-template-columns: 1fr;
  }
}
```

To add secondary material (such as a report or open-items list) beside the regions without
splitting window height, make the body a `flow="page"` tab set with the regions in its
first tab and the secondary material in another tab. When the body is an asking widget
such as a playground, make its question's `lf-group` (`authoring-on-me.md`, "On the
page") the body.

Aim to keep each region's evidence and decision reachable on a ~720px-tall laptop window.
Stacked panes share the remaining height while the workspace is bounded and grow with
content when it flows; each pane's body scrolls independently when long.

For a queue of items decided one at a time, make the body one `lf-tabs list="side"` with
an `lf-tab` per item and place an `lf-tally` in the header so Leaf tracks open
obligations and remaining counts automatically. Where the user prefers taking one item at
a time without a list, use a column page holding a card deck.

Each tab's `summary` shows under its label so the user can choose without opening it: lead
with what the item is about (unless the label already says so), then what sets it apart
(such as age or suggested outcome), omitting its `group`. When items fall into kinds
worked through in turn (such as merge, close, FYI), set `group` and place each kind's
tabs contiguously so adjacent items share one heading.

## Bounds and widths

Share one page scroll by default; add bounded regions only when independent scroll
positions help the task, preserving reading place and input as content grows.

Make a box scroll vertically with `data-bound` rather than `overflow` alone so Leaf keeps
the reader's place across revisions. `data-bound="start"` opens at the top, and
`data-bound="end"` follows the newest entry while at the end; set its height with
`max-block-size` or `--lf-bound` (default `28rem`).

`data-width` widens a block on column and sidebar pages, overriding its widget default;
put it on the block itself (`table`, `lf-code`, playground) without copying its widths or
inline margins in CSS (use `margin-block` for vertical spacing on `available` blocks):

- `data-width="wide"` starts at the prose's start edge and extends toward the end edge to
  `--lf-wide` (good for 100-column code, diffs, wider tables, or 3 option cards).
- `data-width="available"` spans both margins to the width chrome leaves free (good for
  boards, large drawings, or playgrounds).

A `table` widens only to what its columns need, up to that width; breakout follows
"Document flow" above, and `page-authoring.md`, "Markup", covers sideways table
scrolling.

A widget that takes `data-height` says in its instructions what the height sets.

## The rail and the margin

`data-rail="right"` on `body` gives a sidebar page a rail, and `data-rail="none"` gives a
column page's right margin to the page's own content. A workspace has no rail; comments
there show as pins on their blocks.

## Page-owned annotations

By default Leaf draws comment markers and threads over the page. `data-annotations="page"`
on `body` turns these off for a page that shows comments in its own layout; comments, On
Me obligations, Undo, and live revisions still work, and pointing at commented words still
previews and opens their thread. To show conversations in the page's own layout, mount
`PrimaryReader` and `ThreadPart` (`extending-leaf.md`, "Threads, visual parts, and margin
contributions") rather than rebuilding the event log.

## Page CSS and Leaf's controls

Page CSS is ordinary CSS over the whole document: unlayered rules outrank Leaf's, so
scope rules to your own classes or widget ids (`#triage button`). Leaf's panel and thread
cards resist single-class selectors (`button`, `.card`), while heavier selectors
(`button:hover`, `!important`) reach them unless scoped.

Two layer names rank among Leaf's own: `@layer reset` sits below both Leaf and the page
theme (preserving list bullets and theme code frames), while `@layer base` (Tailwind's
reset/element layer) outranks the page theme and sits below Leaf's widgets, idioms,
controls, panel, and threads. Any other named layer or unlayered CSS outranks Leaf's
rules (so utilities like `mt-0` restyle widgets). Wrap universal resets in `@layer reset`
(or `@layer base`):

```css
@import "tailwindcss/theme.css" layer(theme);
@import "tailwindcss/preflight.css" layer(reset);
@import "tailwindcss/utilities.css" layer(utilities);
```

Map a framework's design tokens onto Leaf's three colours so Leaf's surfaces follow it:

```css
:root {
  --lf-paper: var(--background);
  --lf-ink: var(--foreground);
  --lf-accent: var(--primary);
}
```

Every Leaf custom property starts with `--lf-`, so framework variables such as `--accent`
or `--muted` do not collide. Set tokens on `[part~="card"]` to restyle one chrome surface
(`extending-leaf.md`, "Leaf's chrome"). For a page-specific inset, set
`--lf-block-frame: 1` on the box so Leaf trims its edge margins and keeps wide content
inside; for side-by-side blocks inside a card or playground preview, set
`--lf-holds-edge: 1` on the flex or grid container so top margins stay level.

On themed pages, plain HTML controls (`button`, `input`, `select`) take Leaf's faces,
which any page rule can override (`page-authoring.md`, "Style the page"). Leaf's panel,
thread cards, and markers draw above everything in `body`: open page modals/menus in the
top layer (`<dialog>` with `showModal()`, or `[popover]`), and call `requestFullscreen()`
on `document.documentElement` so Leaf's panel stays visible.

### Space for changing text

Keep controls and content still and the same size while text or preview states change.
When states are known ahead, stack them in one CSS Grid cell (`grid-area: 1 / 1`) with
`visibility: hidden` on inactive states so layout reserves the tallest/widest state while
keeping focus, clicks, and accessibility off hidden children:

```html
<style>
  .text-states {
    display: inline-grid;
    grid-template-columns: minmax(0, 1fr);
  }
  .text-states > * {
    grid-area: 1 / 1;
    visibility: hidden;
  }
  .text-states > .current {
    visibility: visible;
  }
</style>
<span class="text-states" role="status">
  <span class="current">Ready</span>
  <span>Saving changes…</span>
  <span>Saved. You can close this page.</span>
</span>
```

Move `current` between children (use `display: grid` for full-width messages or preview
states, and an invisible widest placeholder alongside `font-variant-numeric: tabular-nums`
for growing counters). When preview states cannot all be rendered ahead, set
`min-block-size` to the tallest expected state.

## Activity from several contributors

When several workers report to one orchestrator, write a page-owned adapter that declares
their report verbs and reads task and worker state from the public work projection. A page
several people revisit, such as a working board or long review, can show recent changes in
an `lf-activity` feed.
