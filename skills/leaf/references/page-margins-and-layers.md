# Page margins, annotations, and CSS layers

Specialized layout and styling rules that build on `page-layout.md` and
`page-authoring.md` ("Style the page").

## Margin notes and sticky asides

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

Where sidenotes or an aside fill the margin, set `data-rail="none"` on `body`
(`page-layout.md`, "The rail and the margin") so comment markers sit on their passages
instead.

## Page-owned annotations

By default Leaf draws comment markers and threads over the page. `data-annotations="page"`
on `body` turns these off for a page that shows comments in its own layout; comments, On
Me questions, Undo, and live revisions still work, and pointing at commented words still
previews and opens their thread. To show conversations in the page's own layout, mount
`PrimaryReader` and draw `ThreadPart` (`extending-leaf.md`, "Threads, visual parts, and
margin contributions") rather than rebuilding the event log.

## Page CSS and Leaf's controls

Unlayered page CSS outranks Leaf's stylesheets (`page-authoring.md`, "Style the page",
covers scoping selectors to your own classes or widget ids).

Two layer names rank among Leaf's own: `@layer reset` sits below both Leaf and the page
theme (preserving list bullets and theme code frames), while `@layer base` (Tailwind's
reset/element layer) outranks the page theme and sits below Leaf's widgets, idioms,
controls, panel, and threads. Any other named layer or unlayered CSS outranks Leaf's
rules (so utilities like `mt-0` restyle a widget's own element). Wrap universal resets in `@layer reset`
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
(`extending-leaf.md`, "Leaf's chrome"). For a page-specific inset, set `--lf-block-frame: 1`
on the box so Leaf trims its edge margins and keeps wide content inside; on any flex or
grid container laying blocks side by side at the edge of a framed or Layout box (any
`--lf-block-frame` container), set `--lf-holds-edge: 1` so edge-margin trimming stops at
the container and sibling top margins stay level.

On themed pages, plain HTML controls (`button`, `input`, `select`) and labels take
Leaf's faces. Any page rule that selects them overrides those faces, but a font set on a
container doesn't reach them (`page-authoring.md`, "Style the page"). Put an
`opacity`, `filter`, `transform` or `zoom` for the whole page on `main`, since on `body` it
changes Leaf's panel too, and can move it to the page's foot. Leaf's panel,
thread cards, and markers draw above everything else on the page: open page modals/menus in the
top layer (`<dialog>` with `showModal()`, or `[popover]`), and call `requestFullscreen()`
on `document.documentElement` so Leaf's panel stays visible.

## Space for changing text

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
