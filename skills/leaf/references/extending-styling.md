# Styling widgets, themes, and Leaf's chrome

Rules for widget sizing, scrolling, sticky headers, motion, themes, tokens, and Leaf's
chrome. See [`extending-leaf.md`](extending-leaf.md) for packages, declarations, widget
components, state, data, and keyboard commands.

## Scrolling, sizing, and motion

- **A log or feed** declares `"scrollable": "end"`. Leaf caps its height at `--lf-scroll-height`, or
  `28rem` where that is unset, so give it none in your CSS. To keep a heading outside the
  part that scrolls, put `data-lf-scroll-box` on that part.
- **Width**: set `container-type: inline-size` on the widget, so that its `@container`
  rules measure its own box rather than the window.
- **Height**: fill it only inside `@container style(--lf-full-height: 1)`. The property
  isn't inherited, so set `--lf-full-height: inherit` on the widget and on each wrapper
  down to the part that fills, and `--lf-holds-height: 1` on a column that scrolls.
- **Room before the module loads**: size `lf-tag[inert][aria-busy]`, which matches only
  the placeholder, inside `@media screen`. The reader sees the page this way before
  Leaf's own code has loaded, so a placeholder as tall as what the widget draws keeps the
  words under it still. Where an attribute of the widget names a picture from `leaf page
  media`, `data-lf-media-width` and `data-lf-media-height` on the widget give the
  picture's size in pixels, or the greatest width and height of several.
- **Dragging or scrubbing**: call `hold` from `/runtime/lib/widget-events.js` on the
  element as it starts, and what that returns as it ends, so that no revision replaces
  what the user is holding.

### Reading regions, sticky headers, motion, and notices

- **A box that scrolls** is `h.div.pipe(asReadingRegion({ name }))`, so that Leaf keeps
  the user's place in it across revisions. `name` is unique within the nearest `id`. A
  box that only scrolls sideways takes `name: ""`, which fades its cut edges. To adjust
  that fade, set `data-lf-scroll-fade="end"` (no fade over a sticky start column) or
  `"soft"` (wider partial fade for drawings). For an
  authored child, pass `{ attrs: { "data-lf-scroll": name } }` to `renderSource`. Where
  the box has a mount already, use `ReadingRegions`. Leave `overscroll-behavior` alone,
  so that the page scrolls on from the box's edge.
- **A sticky header** stands at `top: var(--lf-top)`, below what already sticks there.
  Raise `--lf-top` by its height for the content under it. Comment marks and Copy then
  pass beneath the header, and an element that a script scrolls to with the browser's own
  `scrollIntoView` stops below it:

  ```css
  lf-x {
    display: block;
    --top-outer: var(--lf-top);
  }
  lf-x > .head {
    position: sticky;
    top: var(--lf-top);
    --lf-head-inset: 0px;
    z-index: 1;
    block-size: 2.5rem;
    background: var(--lf-surface);
  }
  lf-x > .body {
    --lf-top: calc(var(--top-outer) + 2.5rem);
    isolation: isolate;
  }
  ```

  The body's `isolation` holds the author's own `z-index` below the header.
  `--lf-head-inset` stops the page from creeping at each Tab within the header. To clip
  a box that holds a sticky header, use `overflow: clip`, since `hidden` stops the
  header from sticking.

  Where a box sticks or is fixed at the foot, as a phone's sheet is, set `--lf-bottom`
  to its height on the content it stands over, which keeps comment marks from drawing
  over the box.

- **Folded content** that find-in-page should reach is `hidden="until-found"`, opened on
  `beforematch`.
- **Motion** is a CSS transition or `motion()` from `/runtime/leaf.js`, which stops for a
  user who asked for less. Where the chosen one of a set wears a ground or a border,
  such as the open tab in a row of them, `data-lf-one-mark` on the set slides that mark to
  the choice the user presses. Its value selects the mark, as in
  `data-lf-one-mark='[aria-selected="true"]'`. That element's whole ground and border
  slide, in its `::before`, so draw anything else it shows in another box. `radioGroup`
  sets it already. The attribute is experimental, so a later Leaf may change or drop it.
- **A change the user didn't make** is said with `Announce`, to a screen reader, and in
  the panel too with `shown: true`.

## Themes, styling, and Leaf's chrome

### Cascade layers, sheets, and tokens

A theme sets role tokens on `:root`, and Leaf derives others from them, such as
`--lf-card` and `--lf-muted`. The roles are `color-scheme`, `--lf-paper` and `--lf-ink`,
with `--lf-accent` for links and what is current, and `--lf-ok` for what is the user's:
what they picked, what waits on them, and the focus ring. Write each color as
`light-dark(…)` where the theme has a dark version. `body` needs
`background: var(--lf-surface)`, `color: var(--lf-ink)` and a font. `--lf-sans`,
`--lf-serif`, `--lf-mono` and `--lf-r` set faces and corners. Style code, tables and
quotations unless the page lists `reading` or `ui` first (copy from
`packages/reading/theme.css`).

Four things keep Leaf's own colors until a theme sets them, so look at each in both of
the schemes that `leaf page check --render` draws:

- **Words the user commented on** are violet, from the mark tokens in
  `browser/styles/tokens.css`, which a Leaf update may rename.
- **A picked option** takes `--lf-ok` for its mark and `--lf-ok-tint` for its ground.
  Raise the tint where the pick is hard to see.
- **Charts** take `--lf-series-1` to `--lf-series-5`. Each needs to stand out from the
  paper.
- **Code** stands on the page's surfaces (`--lf-card`, `--lf-paper`, `--lf-rule`,
  `--lf-ink`, `--lf-muted`) and takes the `--lf-syn-*` syntax tokens.
  `--lf-code-scheme: dark` keeps it dark on a light page when `--lf-paper` and
  `--lf-ink` are set as `light-dark()` pairs.

Otherwise use only the names `$public-styling`, `$marks`, and the idioms in
`browser/registry.json` list, since no check reports the others. Name a widget's own
attributes `data-lf-signoff-*`, after its tag, so they don't collide with Leaf's.

A package's `theme.css` styles what the author wrote, inside widgets too. It stops at
what Leaf draws: its chrome, the controls in widgets, and rendered Markdown. So a rule
there can name a bare element, such as `h2`, `button` or `table`. Rules in
`defaults.css` and `overrides.css` reach the whole page. In a widget's rule, name the
widget's tag and its own parts, or it restyles what the author wrote there.

- A box with a background of its own sets `--lf-surface` to that color, so that
  Leaf's controls in it match.
- `--lf-block-frame: 1` on a box with a border or a ground drops the outer margins of
  the first and last blocks in it. The author's first block keeps its top margin where a
  part of yours stands above it, so drop that one yourself.
- A block widget that stands among paragraphs takes `margin: var(--lf-block-gap) 0` on its
  tag, the gap Leaf gives a table, a figure and its own widgets.
- Give a box its `anchor-name` in a rule that always matches. To place a comment by a
  box, Leaf sets the box's names in its `style`, so one that comes later, as under
  `:hover`, is lost. Let `anchor-scope` come and go instead.
- Leaf draws focus rings. To put one round a frame instead of the field in it, set
  `data-lf-focus-face=""` on the frame, or `"over"` where its content would cover the
  ring, and `data-lf-focus-face="control"` on the field.
- Turn hover and pressed looks off under `[data-lf-readonly]`.

### Leaf's chrome

The floating panel, thread cards, the comment box and Leaf's dialogs stand on Leaf's
paper and ink and use its fonts, whatever the page's are. They take the other role tokens,
the color scheme and the text direction from `:root` or `body`, and what Leaf draws on the
page, such as a margin pin, takes the page's paper, ink and fonts too. To make one of the
first three differ, set tokens on its `part` in a package's `chrome.css` or in the page's
own `<style>`:

| Part          | Surface                                             |
| ------------- | --------------------------------------------------- |
| `panel`       | the floating panel at the window's foot             |
| `card`        | a thread card                                       |
| `comment-box` | the comment box, and the choices a selection offers |

Leaf derives other tokens, such as `--lf-card` or `--lf-ok-tint`, again on each part, so
set one there as well as on `:root`.

To give all of them a color of your own, set `--lf-box-paper` on `:root`. The three parts
and Leaf's dialogs take it as their `--lf-paper`, and the fields that widgets draw stand
on it too. Leaf's ink has to read on it, near black in the light scheme and near white
in the dark. `--lf-box-paper: var(--lf-paper)` gives them the page's color.

Any other rule for Leaf's chrome goes in `chrome.css`, which Leaf scopes to its chrome.
Reach the page around it as `html.dark & [part~="panel"]`. One-answer marks, outlined
dots, the contents map's marks and thin indicator bars don't follow `--lf-r`, so a theme
with square corners everywhere sets `border-radius: 0` there and in `overrides.css`.

The cards that `ThreadCards` draws stand in the page, so neither `part` nor `chrome.css`
reaches them.
