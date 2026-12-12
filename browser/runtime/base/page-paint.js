/* Compiled from page-paint.ts by build/typescript.mjs; edit that file. */ /* Import-free vocabulary of runtime-painted attributes, and the readers of the
   readiness stamps. Readers of a paint name do not start presentation, import widgets
   or reach transport through its writers. */

// Attributes the runtime may paint onto elements the page owns: the source each runtime
// writer uses, and with the declared marks (`$marks`) the vocabulary `isPagePaint` reads,
// which the replay signature leaves out of authored markup, so a new kind of paint has
// one place to join. The rest of data-lf-* is not implicitly ours — a widget can carry
// real state there, and replay must see it.
// Attributes whose values belong entirely to runtime presentation. Source snapshots
// remove these, while retaining authored classes and delivery/module declarations.
export const RUNTIME_PAINT_ATTRIBUTE = Object.freeze({
  external: "data-lf-external",
  viewMember: "data-lf-view",
  obligation: "data-lf-obligation",
  restated: "data-lf-restated",
  retired: "data-lf-retired",
  settlement: "data-lf-state",
  applied: "data-lf-applied",
  reading: "data-lf-reading",
  dataVersion: "data-lf-data-version",
  source: "data-lf-source",
  sourceRevision: "data-lf-source-revision",
  drawnValue: "data-lf-value",
  userOverride: "data-lf-user-override",
  presented: "data-lf-presented",
  reported: "data-lf-reported",
  upgraded: "data-lf-upgraded",
  // A box the runtime or a module opts into scroll reach (dom/reach.js), as the page's
  // `scroll` class does for its own boxes. A value names the box a reading region,
  // and the frame around one names the region it holds (readings/reading-regions.js).
  scrollSurface: "data-lf-scroll",
  scrollHost: "data-lf-scroll-host",
  scrolls: "data-lf-scrolls",
  // On a bounded block whose scrolling is delegated to an inner `[data-lf-bound-box]`
  // element (readings/bounds.js; base.css stops bounding the host while set).
  boundInner: "data-lf-bound-inner",
  moreBefore: "data-lf-more-before",
  moreAfter: "data-lf-more-after",
  scrollDirection: "data-lf-scroll-direction",
  moreAbove: "data-lf-more-above",
  moreBelow: "data-lf-more-below",
  goto: "data-lf-go-to-active",
  // On the root while the user is in an editor a floating surface holds
  // (annotations/annotation-overlay/floating.js).
  floatingEditor: "data-lf-floating-editor",
  traffic: "data-lf-traffic",
  // The marks the runtime draws round a box as its outline (readings/target-paint.js,
  // surfaces.css): the aim, the trace a margin entry draws on what it concerns, the proxy
  // ring and the location ring. Attributes rather than classes, so an observer of the
  // page's classes, such as the margin's (margin-layout.js), hears none of them.
  aimed: "data-lf-aimed",
  traced: "data-lf-traced",
  proxied: "data-lf-proxied",
  location: "data-lf-projected-location",
  // On a marked box whose marks reach over a list marker (dom/geometry.js, `markerReach`),
  // and on one whose marks a clip round it would cut outside it (`clipsMarks`), which
  // element-marks.css reads to draw them.
  besideMarker: "data-lf-beside-marker",
  flush: "data-lf-flush",
  // The cursor's paint, on the element under the pointer, which the margin likewise does
  // not hear: the hand over a thread's mark (annotations/anchor-paint.js,
  // annotation-chrome.css), and the aim's hand where it has an item and the crosshair of
  // Draw mode and Capture area (annotations/composing/aim.js).
  overMark: "data-lf-over-mark",
  overItem: "data-lf-over-item",
  crosshair: "data-lf-crosshair",
  // The element a finger holds while the preview the hold opened stands
  // (annotations/preview.js).
  touchHeld: "data-lf-touch-held",
  // The anchor name a heading holds while its link shows (records/heading-links.js, marks.css),
  // which the margin likewise does not hear.
  headingLink: "data-lf-heading-link",
  // A typeset formula's `<code>`, `inline` or `display`, whose rules stop drawing
  // code's face round it and round a display formula's `<pre>` (readings/formulas.js).
  formula: "data-lf-formula",
  // The language a code block's `<code>` is coloured as (readings/syntax.js).
  syntax: "data-lf-syntax",
  // An element holding words a passage highlight paints, which the highlights' rules
  // name (lib/keeps.js, `holdWords`; marks.css).
  markedWords: "data-lf-marked-words",
  // An element holding words a page search highlight paints, which the search highlight
  // rules name (lib/keeps.js, `holdWords`; marks.css).
  searchWords: "data-lf-search-words",
  // On a disclosure whose fold Leaf restored, until the frame after the one that first
  // draws it, so no transition answers the restore (records/native-content.js,
  // `keepFold`; base.css).
  restoring: "data-lf-restoring",
  // A standalone `/media/…` image that opens the media viewer (records/media.js).
  mediaZoom: "data-lf-media-zoom",
  // The keyboard stop a document code block or a zoomable image claims (`claimReachStop`,
  // dom/focus.js), so the stop's owner takes back only what it claimed and a reader of
  // authored working regions passes over it (dom/control-selectors.js).
  lentReachStop: "data-lf-lent-reach-stop",
  // Where focus is, as keyboard routing reads it, the boxes around it, and the box a
  // focused control names to show its focus (dom/focus-paint.js), which rules read in
  // place of `:focus` and `:focus-within`.
  focus: "data-lf-focus",
  focusVisible: "data-lf-focus-visible",
  focusWithin: "data-lf-focus-within",
  focusVisibleWithin: "data-lf-focus-visible-within",
  controlFocus: "data-lf-control-focus",
  controlFocusVisible: "data-lf-control-focus-visible",
  // The anchor name a scroller of words gives its `::before`, so a mark can stand at the
  // start of those words (dom/css-anchors.js, `contentStart`; marks.css).
  contentStart: "data-lf-content-start",
  // Anchor, draft, hover, current-location and comparison marks on page elements
  // (annotations/anchor-paint.js, features/version.js, marks.css). Attributes rather
  // than classes so authored `class` revisions never collide with runtime marks and
  // `readings/passages.js` hears none of them.
  marked: "data-lf-marked",
  pending: "data-lf-pending",
  actionTarget: "data-lf-action-target",
  markHover: "data-lf-mark-hover",
  markHere: "data-lf-mark-here",
  insBlock: "data-lf-ins-block",
  // The element marks (annotations/visual-mark-paint.js, element-marks.css): the states
  // a box draws for the targets whose surfaces stand on it, and the mark each such
  // target wears.
  elementMark: "data-lf-mark",
  projectedMark: "data-lf-projected-mark",
  // Seat arrival and failure marks set on declared widget host elements (host/widget-seat.ts).
  rendered: "data-lf-rendered",
  failed: "data-lf-failed",
});

// The authored blocks the theme scrolls sideways whatever their class says, which hold
// `scrollSurface` as the tree draws them (readings/authored-tree.js) and as they arrive
// otherwise (dom/reach.js): a `pre`, and a table that lays data out. `tag` is a lowercase
// HTML tag, read with its attributes through `attribute`, so an element and a Source node
// each answer; `SIDEWAYS_BLOCK_TAGS` lists every tag of one.
export const SIDEWAYS_BLOCK_TAGS = ["pre", "table"]         ;
export const sidewaysBlock = (
  tag        ,
  attribute                                             ,
)          =>
  tag === "pre" || (tag === "table" && attribute("role") !== "presentation");

// The platform's attributes the runtime projects onto an element the page owns where its
// author wrote none, each writer spelling its attribute here: the notes a details shelf
// names (features/details-shelf.js), the keys that reach the element
// (dom/keyboard/scopes.js), and the keyboard stop focus lends an arrival or a code
// block or zoomable image claims (dom/focus.js). An author may write each of these too,
// so unlike the paint above no reading removes them from authored markup.
export const RUNTIME_PROJECTED_ATTRIBUTE = Object.freeze({
  details: "aria-details",
  keyShortcuts: "aria-keyshortcuts",
  tabIndex: "tabindex",
});

export const PAGE_PAINT_ATTRIBUTE = Object.freeze({
  class: "class",
  viewMembers: "data-lf-view-members",
  // A flow's reach, painted from the blocks breaking out of it
  // (`readings/declared-marks.ts`; layouts.css).
  reach: "data-lf-reach",
  // Which of a box's children are panes, painted from them
  // (`readings/declared-marks.ts`; layouts.css).
  panes: "data-lf-panes",
  // The page's Layout boxes and shell (`readings/declared-marks.ts`).
  layoutBox: "data-lf-layout-box",
  layoutShell: "data-lf-layout-shell",
  ...RUNTIME_PAINT_ATTRIBUTE,
  // A module's, not a runtime writer's: the quiet word it declares on a part, which the
  // runtime writes there (records/native-content.js, `watchQuietWords`). Paint even on an
  // authored element, a suggestion's slot, since the word follows the slot's state.
  quiet: "data-lf-quiet",
});

// Whether the page has presented: the stamp readings/presentation.js writes once on `body` and
// never takes back.
export const pagePresented = () =>
  document.body.hasAttribute(PAGE_PAINT_ATTRIBUTE.presented);

// Whether widgets and anchor preparation have finished, independently of state.
export const pageUpgraded = () =>
  document.body.hasAttribute(PAGE_PAINT_ATTRIBUTE.upgraded);
