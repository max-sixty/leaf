# Page layout

`SKILL.md`, "The document", has the three frames a page can take and how a block widens
on a column. This has what a workspace, a page of views, or a region of its own needs.

A Layout is a class that arranges the box it is on. It goes on `main`, on a child of a
`main` without one, or on the child inside each page view ("Page views"). The page's CSS
comes after it, so ordinary rules can change a track, gap or order. Content standing
beside `main` in `body`, such as site-wide chrome, takes no Layout or `data-width`.

## Page views

Where a page's views differ, leave the Layout class off `main`, put one view holder (such
as `lf-tabs`) directly under it, and give each view a child with its own Layout:

```html
<main>
  <header>
    <h1>Floating comment panel</h1>
  </header>
  <lf-tabs id="views">
    <lf-tab id="try" label="Try">
      <div class="layout-workspace">…</div>
    </lf-tab>
    <lf-tab id="proposal" label="Proposal">
      <article class="layout-column">…</article>
    </lf-tab>
  </lf-tabs>
</main>
```

The `<header>` before the views holds the page's title in one row, pinned on desktop.
The lede goes in the first view, and each view has a heading of its own. Where every
view is a reading column with nothing wider, put `lf-tabs flow="page"` inside `<main
class="layout-column">` instead, so the title, tabs and prose share one left edge. Under
the tab strip, `--lf-top` is the height of the headers stuck at the window's top: add it
to a sticky box's `top`, and take it off the box's height.

## Document flow

On a column, `section`, `article`, `details` and `figure` pass the margins' room to
descendants at any depth, even when the page styles them as a grid, unless they carry a
Layout or `data-width` of their own. So a wide child runs over the border and padding of
a frame drawn on one of them: draw a framed box on a `div`, which contains its children,
or put `data-width` on the frame itself. Boards, diffs and diagrams widen without being
asked.

`data-width="wide"` starts at the prose's edge and extends to `--lf-wide`, which suits a
code listing or three option cards. `data-width="available"` takes both margins, for a
board, a large drawing or a playground; on a table it keeps the prose's start edge. Leave
it off a wrapper round an `available` child, which `wide` on the wrapper would cap.

## A workspace

`<main class="layout-workspace">` fills the window once it is at least `44rem` wide and
`30rem` tall, so the reader works in its regions rather than scrolling the page; below
either it flows as a document and its `header` sticks. `header` and `footer` keep their
content's height and the one body fills the rest:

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

The body is one pane, a widget that lays out its own regions, the page's grid of panes, or
the `lf-group` round a widget that asks, such as a playground. A container holding only
panes draws one outer frame with hairline seams. Panes scroll on their own and any other
body scrolls whole; stacked pane rows share the height (`grid-auto-rows: minmax(0, 1fr)`).
Prose, callouts and lists keep to `--lf-measure`, while tables and visuals fill their
region. `data-width` does nothing here.

Keep the header short, and each region's main evidence and any open decision in view on
a laptop window about 720px tall. A `<footer>` of the workspace or of a pane stays in
reach as long bodies scroll, so a decision can stand there. Leaf's button may cover the
foot of the corner region; an `lf-leaf-icon` seats it elsewhere. Secondary material,
such as a report, goes in a second view (`lf-tabs flow="page"` as the body) rather than
taking height from the regions.

For a queue decided one item at a time, make the body `lf-tabs list="side"` with a tab per
item, and put an `lf-tally` in the header. Where the user would rather take one at a time
without the list, use a column page holding a card deck.

## Boxes that scroll

Share one page scroll unless independent positions help the task. A box the user
comments in, or that you revise, takes `data-bound` rather than plain CSS overflow: Leaf
then keeps the user's place across revisions, keeps margin marks inside it, and scrolls
it to a linked passage. `data-bound="start"` opens at the top, for a long list or
excerpt; `data-bound="end"` opens at the newest entry and follows it while the user is
at the end, for a log. `max-block-size` or `--lf-bound` (28rem by default) sets the
height.

## The rail and the margin

On a column, comment marks and thread rows stand in the free right margin. Elsewhere
they sit as pins on their blocks, and the page keeps the whole width, so leave
`data-rail` off `body`. `data-rail="right"` gives a prose page with its own frame that
margin, about 120px, and `data-rail="none"` gives a column's margin to the page's own
notes.
