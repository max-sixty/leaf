# Page layout

## Layouts

A Layout is a class that arranges the box it is on. Put one on `main`, on a child of a
Layout-less `main`, or on a child inside each view of a page-level view switcher ("Top-level views"):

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
its grid track; to widen or remove prose capping, set `--lf-measure` in page CSS.

The page's CSS comes after the Layout, so ordinary rules can change a track share,
gap, or order. Use a Layout where one fits; otherwise leave `main` without one and write
your own grid, flex, sticky or scrolling rules, as on any page: a checklist that stays
beside a log is a grid with a sticky `aside`. Without a Layout, Leaf sets no page
geometry: the body keeps the browser's margin and its own background, nothing caps
the prose or hands blocks room past `main`, and Leaf's floating panel starts folded in the
bottom-right corner. Under a page tab strip, `--lf-top` is the
height of the headers stuck at the window's top: add it to a sticky box's `top` and take
it off the box's height.

## Top-level views

When a page's views need different Layouts — such as a workspace beside a reading
column — omit the Layout class on `main`, put one view switcher (such as `lf-tabs`) directly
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

When every view is a reading column under a top bar, put a `flow` view switcher (such as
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

## A workspace

`<main class="layout-workspace">` fills `calc(100dvh - var(--lf-top))` whenever its
container is at least `44rem` wide and the viewport is at least `30rem` tall, so the
reader works in its regions rather than scrolling the page. Below either threshold the
workspace flows with the document and its `header` sticks at `--lf-top`. Leaf's floating
panel starts folded in the bottom-right corner and may sit over the regions' feet unless
the page places an `<lf-icon>` seat. `header` and `footer` keep their content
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
splitting window height, make the body an unframed view switcher (such as `lf-tabs flow="page"`)
with the regions in its first view and the secondary material in another. When the body
is an asking widget such as a playground, make its question's `reading-role: group`
element (such as `lf-group`; `authoring-questions.md`, "On the page") the body.

Keep each region's primary evidence and active decision visible on a ~720px-tall laptop
window (`authoring-questions.md`, "On the page"). While the workspace is full-height, a
workspace or pane `<footer>` stays pinned as long bodies scroll, a non-pane body scrolls
as a whole (`overflow: auto`), stacked pane rows share the remaining height
(`grid-auto-rows: minmax(0, 1fr)`), and each pane's body scrolls independently. A pane
too short for its footer and a line of its body scrolls as a whole too. When the
workspace flows, panes grow with content.

For a queue of items decided one at a time, make the body a side-list view switcher (such as
`lf-tabs list="side"` with an `lf-tab` per item; see their registry entries for summaries
and grouping) and place a tally widget (such as `lf-tally`) in the header so Leaf tracks
open questions and remaining counts automatically. Where the user prefers taking one
item at a time without a list, use a column page holding a card deck.

## Bounds and widths

Share one page scroll by default; add bounded regions only when independent scroll
positions help the task, preserving reading place and input as content grows.

Give a scrolling box whose contents the user comments on, or that you revise,
`data-scrollable` rather than plain CSS overflow. Leaf then keeps the reader's place in it
across revisions, keeps margin marks inside it, and scrolls it to reveal a linked
passage. `data-scrollable="start"` opens at the top, for a long list, feed or excerpt;
`data-scrollable="end"` opens at the newest entry and follows it while the reader is at the
end, for a log or live stream. Set its height with `max-block-size` or `--lf-scroll-height`
(default `28rem`). Plain `max-block-size` and `overflow: auto` suit overflow nobody
comments on.

`data-width` widens a block on a column page, overriding its widget default; put it on
the block itself (`table`, `lf-options`). Leaf widens the block through its own width and
inline margins, so set neither in page CSS (even `inline-size: 100%` holds it to the
column's width), and space it with `margin-block`:

- `data-width="wide"` starts at the prose's start edge and extends toward the end edge to
  `--lf-wide` (good for 3 option cards).
- `data-width="available"` spans both margins to the width chrome leaves free (good for
  boards or playgrounds with `controls`). A picture, alone or in a `<figure>` or
  `.lf-scroll`, grows no wider than its `width` (for an SVG without one, its `viewBox`
  width), and starts at the prose's start edge while it fits. `width="100%"` on an SVG
  takes the full width.

Leave `data-width` off a `<figure>`, `<section>`, `<article>`, or `<details>` wrapping an
`available`-width widget. Putting `data-width` on the wrapper stops breakout pass-through,
so `data-width="wide"` caps the child at `wide` and `data-width="available"` stretches
even a small widget to the full width.

Without a `data-width`, a `table` in the column or a flow widens to what its columns
need, and a `pre` or `lf-code` to its longest line, up to `wide`, so none needs
`data-width="wide"`. `data-width="available"` lets a table keep the prose's start edge
and widen toward the end edge past `wide`, up to the full available margin.

## The rail and the margin

Leave `data-rail` off `body` by default. On a custom-layout `main` (no Layout class),
comment, suggestion, and change markers sit as pins on their blocks when content reaches
the right edge, leaving the full viewport width to the page. On `layout-column`, margin
rows — including delivery receipts — sit in the free right margin. A workspace or narrow
viewport has no rail: it pins interactive rows on their blocks, and leaves delivery status
to the floating panel and widgets. On every layout, a question waiting on the user has a
green bar beside it, or its widget's own controls, such as a suggestion's Accept.

Reserve `data-rail="right"` on `body` for custom-layout prose or review pages that
intentionally give up ~120px of viewport width for a dedicated right margin strip. Set
`data-rail="none"` on `body` to give a column page's right margin to the page's own
content instead.
