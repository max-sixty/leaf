# Page margins, annotations, and CSS layers

Specialized layout and styling rules that build on `page-layout.md` and
`page-authoring.md` ("Style the page").

## Margin notes and sticky asides

Where notes or an aside fill the margin, set `data-rail="none"` on `body`
(`page-layout.md`, "The rail and the margin") so comment markers sit on their passages
instead. Add `var(--lf-top)` to a sticky aside's `top`. Links, Tab and Leaf's keys land clear of
a sticky or fixed bar, but comment marks and Copy draw over it unless `--lf-top` is raised
for the content that scrolls under it. `extending-styling.md` ("Reading regions, sticky
headers, motion, and notices") has the CSS.

## Page-owned annotations

By default Leaf draws comment markers and threads over the page. `data-annotations="page"`
on `body` turns these off for a page that shows comments in its own layout; comments,
questions, Undo, and live revisions still work, and pointing at commented words still
previews and opens their thread. To show conversations in the page's own layout, mount
`PrimaryThreadView` and draw `ThreadPart` (`extending-leaf.md`, "Threads and visual
parts") rather than rebuilding the event log.

## Page CSS and Leaf's controls

Unlayered page CSS outranks Leaf's stylesheets, except where a light rule meets a control
Leaf draws: a page rule for a bare control, disclosure or code block (`button`, `details`,
`pre`) stops at Leaf's panel and thread cards, and in a widget at the elements that wear a
class of Leaf's. It still reaches a widget's few plain links, labels and inline `code`. A
rule for your drawings, such as `svg` or `.story svg`, leaves Leaf's own symbols as they are.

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

Map a framework's design tokens onto Leaf's three colors so the page's widgets and
controls follow it:

```css
:root {
  --lf-paper: var(--background);
  --lf-ink: var(--foreground);
  --lf-accent: var(--primary);
}
```

Where the framework turns dark by a class, set `color-scheme: dark` under that class too,
since Leaf's panel, thread cards and dialogs follow the color scheme rather than `--lf-paper`.

Every Leaf custom property starts with `--lf-`, so framework variables such as `--accent`
or `--muted` do not collide. Set tokens on `[part~="card"]` to restyle one chrome surface
(`extending-styling.md`, "Leaf's chrome"). For a page-specific inset, set `--lf-block-frame: 1`
on the box so Leaf trims its edge margins; on any flex or grid container laying blocks
side by side at the edge of a framed or Layout box (any `--lf-block-frame` container), set
`--lf-holds-edge: 1` so edge-margin trimming stops at the container and sibling top margins
stay level.

On themed pages, plain HTML controls (`button`, `input`, `select`) and labels take
Leaf's faces. Any page rule that selects them overrides those faces, but a font set on a
container doesn't reach them. Put an
`opacity`, `filter`, `transform` or `zoom` for the whole page on `main`, since on `body` it
changes Leaf's panel too, and can move it to the page's foot. Leaf's panel,
thread cards, and markers draw above everything else on the page: open page modals/menus in the
top layer (`<dialog>` with `showModal()`, or `[popover]`), and call `requestFullscreen()`
on `document.documentElement` so Leaf's panel stays visible.
