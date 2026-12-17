# Page layout

## Layouts

A Layout is a class that arranges the box it is on. Put one on `main`, on a child of a
Layout-less `main`, or on a child inside each view of a page-level view holder ("Page views"):

| Class              | The page                                                  |
| ------------------ | --------------------------------------------------------- |
| `layout-column`    | the reading column, with wide blocks breaking out of it   |
| `layout-workspace` | a screen filling the window: `header`, one body, `footer` |

Content standing beside `main` in `body` (such as site-wide chrome) takes no Layout,
gutter, or `data-width`; lay it out with your own CSS, and keep the page's title and a
Layout's `header` and `footer` inside `main`. A workspace's `main` still fills the
window, so anything beside it scrolls the page.

On a column page, widgets declaring `space` in the registry (such as boards, diffs, and
diagrams) break out automatically, and any block can set or override its room with
`data-width` ("Bounds and widths").

A workspace fills the window and ignores `data-width`. Blocks that read as lines of text
(prose, callouts, stacked lists) keep to `--lf-measure`, while tables, visuals and
multi-column widgets fill their region. Where a whole region should stay narrower, narrow
its grid track; to widen or remove prose capping, set `--lf-measure` in `<style>`.

The page's `<style>` comes after the Layout, so ordinary rules can change a track share,
gap, or order. Use a Layout where one fits; otherwise leave `main` without one and write
your own grid, flex, sticky or scrolling rules, as on any page: a checklist that stays
beside a log is a grid with a sticky `aside`. Without a Layout, Leaf sets no page
geometry: the body keeps the browser's margin and its own background, nothing caps
the prose or hands blocks room past `main`, and Leaf's floating panel starts folded in the
bottom-right corner. Under a page tab strip, `--lf-top` is the
height of the headers stuck at the window's top: add it to a sticky box's `top` and take
it off the box's height.

## Page views

When a page's views need different Layouts — such as a workspace beside a reading
column — omit the Layout class on `main`, put one view holder (such as `lf-tabs`) directly
under `main`, and put each view's Layout class on a child inside its view:

```html
<main>
  <header>
    <h1>Floating comment panel</h1>
  </header>
  <lf-tabs id="views">
    <!-- default top bar, or list="side" for a side list with summaries -->
    <lf-tab id="try" label="Try">
      <div class="layout-workspace">…</div>
    </lf-tab>
    <lf-tab id="proposal" label="Proposal">
      <article class="layout-column">…</article>
    </lf-tab>
  </lf-tabs>
</main>
```

Put the page's title in `<header>` (one row, pinned on desktop) directly before the view
set, and the lede in the first view. Give each view its own heading.

When every view is a reading column under a top bar, put a `flow` view holder (such as
`lf-tabs flow="page"`) inside `<main class="layout-column">` so the title, tabs, and
prose share one left edge. Where views hold `wide` or `available` blocks, use a
Layout-less `<main>` as above so the title row and view bar span the window above them.
See the view widget's registry entry for list orientation (such as a side list for long
queues), entry summaries, grouping, and custom entry templates.

## Document flow

A `layout-column` is ordinary block flow at the reading measure (`--lf-col`), positioned
so its `--lf-wide` band is centered, leaving both margins available to breakouts; column
blocks' margins collapse normally and floats stand beside the prose. `section`, `article`,
`details`, and `figure` pass that breakout space to descendants at any depth unless they
carry a Layout or `data-width` of their own, even when the page styles them as a grid.
Widgets declaring `flow` do the same unless they carry a Layout. Other wrappers (`div`,
lists, callouts) contain their children, so put a grid of your own on a `div`:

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

Because these pass breakout space through, a wide child inside a framed one runs over its
border and padding: draw framed boxes on a containing wrapper such as a `div`, or put
`data-width` on the frame itself. Placement alone does not choose a view widget's visual
flow: see its registry entry for whether it offers an unframed `flow` mode.

To hang a short note in the margin beside the passage it qualifies, float it there with
the page's own CSS, as Tufte CSS sets sidenotes, and write it just before that passage
so their tops line up. Where the column's container (the page, or a page view) is
narrower than the column's width plus twice the note's room, the note stands in the
column instead:

```css
.sidenote {
  float: inline-end;
  clear: inline-end;
  inline-size: 12rem;
  margin-inline-end: -14rem;
}
@container (width < 75rem) {
  .sidenote {
    float: none;
    inline-size: auto;
    margin-inline-end: 0;
  }
}
```

To keep a longer aside in view beside a block as the block scrolls past, such as the
reasons for a prose diff's edits, put the two in a grid whose second track has no
width, and give neither a `data-width`. The block keeps the column's edges, and the
aside overflows the empty track into the margin. `position: sticky` keeps the aside in
view, and its height bound keeps its last line reachable in a short window. Where the
column's container is narrower than the column and its gutters plus twice the aside's
width and gap (45rem + 3rem + 2 × 20rem), the aside stands under the block instead:

```css
.with-aside {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 0;
  align-items: start;
}
.with-aside > aside {
  inline-size: 18rem;
  margin-inline-start: 2rem;
  position: sticky;
  top: calc(var(--lf-top) + 1rem);
  max-block-size: calc(100dvh - var(--lf-top) - 2rem);
  overflow: auto;
}
@container (width < 88rem) {
  .with-aside {
    grid-template-columns: minmax(0, 1fr);
  }
  .with-aside > aside {
    inline-size: auto;
    margin: 1.5rem 0 0;
    position: static;
    max-block-size: none;
  }
}
```

Where sidenotes or an aside fill the margin, set `data-rail="none"` on `body` ("The rail
and the margin") so comment markers sit on their passages instead.

## A workspace

`<main class="layout-workspace">` fills `calc(100dvh - var(--lf-top))` whenever its
container is at least `44rem` wide and the viewport is at least `30rem` tall, so the
reader works in its regions rather than scrolling the page. Below either threshold the
workspace flows with the document and its `header` sticks at `--lf-top`. Leaf's floating
panel starts folded in the bottom-right corner and may sit over the regions' feet unless
the page places an `<lf-panel-trigger>` seat. `header` and `footer` keep their content
height and the single body fills the rest. Keep shared context concise enough to leave
the working regions usable, placing region-specific explanation with its subject.

The body is one pane (such as `lf-pane`), a widget that lays out its own regions, or the
page's own grid of panes. A container holding only authored panes draws one `1px` outer
frame with `1px` hairline seams instead of separate pane borders:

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
splitting window height, make the body an unframed view holder (such as `lf-tabs flow="page"`)
with the regions in its first view and the secondary material in another. When the body
is an asking widget such as a playground, make its question's `reading-role: group`
element (such as `lf-group`; `authoring-on-me.md`, "On the page") the body.

Keep each region's primary evidence and active decision visible on a ~720px-tall laptop
window (`authoring-on-me.md`, "On the page"). While the workspace is full-height, a
workspace or pane `<footer>` stays pinned as long bodies scroll, a non-pane body scrolls
as a whole (`overflow: auto`), stacked pane rows share the remaining height
(`grid-auto-rows: minmax(0, 1fr)`), and each pane's body scrolls independently. When the
workspace flows, panes grow with content.

For a queue of items decided one at a time, make the body a side-list view holder (such as
`lf-tabs list="side"` with an `lf-tab` per item; see their registry entries for summaries
and grouping) and place a tally widget (such as `lf-tally`) in the header so Leaf tracks
open questions and remaining counts automatically. Where the user prefers taking one
item at a time without a list, use a column page holding a card deck.

## Bounds and widths

Share one page scroll by default; add bounded regions only when independent scroll
positions help the task, preserving reading place and input as content grows.

Give a scrolling box whose contents the user comments on, or that you revise,
`data-bound` rather than plain CSS overflow. Leaf then keeps the reader's place in it
across revisions, keeps margin marks inside it, and scrolls it to reveal a linked
passage. `data-bound="start"` opens at the top, for a long list, feed or excerpt;
`data-bound="end"` opens at the newest entry and follows it while the reader is at the
end, for a log or live stream. Set its height with `max-block-size` or `--lf-bound`
(default `28rem`). Plain `max-block-size` and `overflow: auto` suit overflow nobody
comments on.

`data-width` widens a block on a column page, overriding its widget default; put it on
the block itself (`table`, `lf-code`, playground). Leaf widens the block through its own
width and inline margins, so set neither in page CSS (even `inline-size: 100%` holds it
to the column's width), and space it with `margin-block`:

- `data-width="wide"` starts at the prose's start edge and extends toward the end edge to
  `--lf-wide` (good for an `lf-code` listing or 3 option cards).
- `data-width="available"` spans both margins to the width chrome leaves free (good for
  boards, large drawings, or playgrounds).

Leave `data-width` off a wrapping `<figure>`, `<section>`, `<article>`, or `<details>`
around an `available`-width child, because `data-width="wide"` on the wrapper stops
breakout pass-through and caps the child at `wide`.

Without a `data-width`, a `table` in the column or a flow widens to what its columns need
and a `pre` to its longest line, up to `wide`, so neither needs `data-width="wide"`.
`data-width="available"` lets a table keep the prose's start edge and widen toward the
end edge past `wide`, up to the full available margin. Breakout
follows "Document flow" above, and `page-authoring.md`, "Markup", covers sideways table
scrolling.

A widget that takes `data-height` says in its instructions what the height sets.

## The rail and the margin

Leave `data-rail` off `body` by default. On a custom-layout `main` (no Layout class),
comment and On Me markers sit as pins on their blocks when content reaches the right edge,
leaving the full viewport width to the page. On `layout-column`, markers sit in the free
right margin; a workspace has no rail and pins markers on their blocks.

Reserve `data-rail="right"` on `body` for custom-layout prose or review pages that
intentionally give up ~120px of viewport width for a dedicated right margin strip. Set
`data-rail="none"` on `body` to give a column page's right margin to the page's own
content instead.

## Page-owned annotations

By default Leaf draws comment markers and threads over the page. `data-annotations="page"`
on `body` turns these off for a page that shows comments in its own layout; comments, On
Me questions, Undo, and live revisions still work, and pointing at commented words still
previews and opens their thread. To show conversations in the page's own layout, mount
`PrimaryReader` and draw `ThreadPart` (`extending-leaf.md`, "Threads, visual parts, and
margin contributions") rather than rebuilding the event log.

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
(`extending-leaf.md`, "Leaf's chrome"). For a page-specific inset, set `--lf-block-frame: 1` on the box so Leaf trims its edge
margins and keeps wide content inside; on any flex or grid container laying blocks side
by side at the edge of a framed or Layout box (any `--lf-block-frame` container), set
`--lf-holds-edge: 1` so edge-margin trimming stops at the container and sibling top
margins stay level.

On themed pages, plain HTML controls (`button`, `input`, `select`) and labels take
Leaf's faces. Any page rule that selects them overrides those faces, but a font set on a
container doesn't reach them (`page-authoring.md`, "Style the page"). Put an
`opacity`, `filter`, `transform` or `zoom` for the whole page on `main`, since on `body` it
changes Leaf's panel too, and can move it to the page's foot. Leaf's panel,
thread cards, and markers draw above everything else on the page: open page modals/menus in the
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
