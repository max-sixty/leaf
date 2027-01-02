/* Import-free vocabulary of runtime-painted attributes and sideways-scroll tags, safe to
   import without a DOM lib. Readiness-stamp DOM readers live in `base/page-readiness.ts`. */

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
  inQuestion: "data-lf-in-question",
  invalidated: "data-lf-invalidated",
  retired: "data-lf-retired",
  settlement: "data-lf-state",
  reading: "data-lf-reading",
  source: "data-lf-source",
  sourceRevision: "data-lf-source-revision",
  drawnValue: "data-lf-value",
  userOverride: "data-lf-user-override",
  presented: "data-lf-presented",
  upgraded: "data-lf-upgraded",
  // A box the runtime or a module opts into scroll reach (dom/reach.js), as the page's
  // `scroll` class does for its own boxes. A value names the box a reading region,
  // and the frame around one names the region it holds (readings/reading-regions.js).
  scrollSurface: "data-lf-scroll",
  scrollHost: "data-lf-scroll-host",
  scrolls: "data-lf-scrolls",
  // On a scrollable block whose scrolling is delegated to an inner `[data-lf-scroll-box]`
  // element (readings/bounds.js; base.css stops bounding the host while set).
  scrollInner: "data-lf-scroll-inner",
  // While the page prints, a box that scrolls on screen, one that grows with it, and the
  // scale that fits what a box holds to its room (dom/printing.js; state.css, "Paper can't
  // scroll").
  opensOnPaper: "data-lf-opens-on-paper",
  growsOnPaper: "data-lf-grows-on-paper",
  scaleOnPaper: "data-lf-scale-on-paper",
  // While the page prints, a large dark ground, whose ink is `saved`, and any other the
  // author drew, whose color is `kept` (dom/paper-marks.js; state.css, "A browser leaves grounds").
  groundOnPaper: "data-lf-ground-on-paper",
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
  // element-marks.css): the aim, the trace a margin entry draws on what it concerns, and
  // the proxy ring. Attributes rather than classes, so an observer of the page's classes,
  // such as the margin's (margin-layout.js), hears none of them.
  aimed: "data-lf-aimed",
  traced: "data-lf-traced",
  proxied: "data-lf-proxied",
  // The box that carries a control's focus ring (`""` outline, `"over"` inset overlay,
  // `"control"` delegated inner control; dom/focus-box.js, element-marks.css, surfaces.css).
  focusFace: "data-lf-focus-face",
  // On a marked box whose marks reach over a list marker (dom/geometry.js, `markerReach`),
  // and on one whose marks have no room at their kind's gap (`flushAt`), which
  // element-marks.css reads to draw them.
  besideMarker: "data-lf-beside-marker",
  flush: "data-lf-flush",
  // The cursor's paint, on the element under the pointer, which the margin likewise does
  // not hear: the hand over a thread's mark (annotations/comment-marks.js,
  // annotation-chrome.css), and the aim's hand where it has an item and the crosshair of
  // Draw mode and Capture area (annotations/composing/aim.js).
  overMark: "data-lf-over-mark",
  overItem: "data-lf-over-item",
  crosshair: "data-lf-crosshair",
  // On a change whose words open its controls on a phone, `waiting` or `settled` while
  // those wait out of sight (annotations/annotation-overlay/margin-layout.js, `pinWaits`;
  // elements.css).
  carries: "data-lf-carries",
  // The block a control stands over (readings/block-anchors.js), which its control finds
  // it by and the margin likewise does not hear.
  block: "data-lf-block",
  // A typeset formula's `<code>`, `inline` or `display`, whose rules stop drawing
  // code's face round it and round a display formula's `<pre>` (shared/formulas.js).
  formula: "data-lf-formula",
  // The language a code block's `<code>` is colored as (readings/syntax.js).
  syntax: "data-lf-syntax",
  // An element holding words a passage highlight paints, which the highlights' rules
  // name (annotations/comment-marks.js, `paintHolders`; marks.css).
  markedWords: "data-lf-marked-words",
  // A typeset formula a comment's words are in: `strong` where a passage's highlight
  // would be lit, and the ground `markedWords` names (annotations/comment-marks.js;
  // shared/formulas.js).
  markedDrawing: "data-lf-marked-drawing",
  // An element holding words a page search highlight paints, which the search highlight
  // rules name (shared/dom-diff.js, `syncAttrMap`; marks.css).
  searchWords: "data-lf-search-words",
  // On a disclosure whose fold Leaf restored, until the frame after the one that first
  // draws it, so no transition answers the restore (records/native-content.js,
  // `keepFold`; base.css).
  restoring: "data-lf-restoring",
  // An image `isZoomableImage` accepts (records/media.js).
  mediaZoom: "data-lf-media-zoom",
  // The size a picture's address states (readings/declared-marks.js), on it and on a
  // widget that names it, and on the picture once it has loaded (document-root.js), when
  // its own size takes over (base.css).
  mediaWidth: "data-lf-media-width",
  mediaHeight: "data-lf-media-height",
  mediaDone: "data-lf-media-done",
  // The keyboard stop a document code block's view draws (readings/block-anchors.js), or a
  // zoomable image or an arrival claims (`claimReachStop`, dom/focus-targets.js), so the
  // stop's owner takes back only what it claimed and a reader of authored working regions
  // passes over it (dom/control-selectors.js).
  lentReachStop: "data-lf-lent-reach-stop",
  // The anchor name a scroller of words gives its `::before`, so a mark can stand at the
  // start of those words (dom/css-anchors.js, `contentStart`; marks.css).
  contentStart: "data-lf-content-start",
  // The element marks (annotations/comment-marks.js, element-marks.css): the states
  // a box draws for the targets whose surfaces stand on it, and the mark each such
  // target wears.
  elementMark: "data-lf-mark",
  projectedMark: "data-lf-projected-mark",
  // WidgetHost arrival and failure marks set on declared widget tag elements (host/widget-host.ts).
  rendered: "data-lf-rendered",
  failed: "data-lf-failed",
});

// The authored blocks the theme scrolls sideways whatever their class says, which hold
// `scrollSurface` as the tree draws them (readings/authored-tree.js) and as they arrive
// otherwise (dom/reach.js): a `pre`, and a table that lays data out. `tag` is a lowercase
// HTML tag, read with its attributes through `attribute`, so an element and a Source node
// each answer; `SIDEWAYS_BLOCK_TAGS` lists every tag of one.
export const SIDEWAYS_BLOCK_TAGS = ["pre", "table"] as const;
export const sidewaysBlock = (
  tag: string,
  attribute: (name: string) => string | null | undefined,
): boolean =>
  tag === "pre" || (tag === "table" && attribute("role") !== "presentation");

// The platform's attributes the runtime projects onto an element the page owns where its
// author wrote none, each writer spelling its attribute here: the notes a details shelf
// names (features/aria-details-host.js), and the keyboard stop focus lends an arrival
// (dom/focus.js) or a code block or zoomable image claims (`lentReachStop`), and the new tab a link that leaves the
// page opens in (readings/authored-tree.js). An author may write each of these too, so
// unlike the paint above no reading removes them from authored markup.
export const RUNTIME_PROJECTED_ATTRIBUTE = Object.freeze({
  details: "aria-details",
  tabIndex: "tabindex",
  target: "target",
});

export const PAGE_PAINT_ATTRIBUTE = Object.freeze({
  class: "class",
  viewMembers: "data-lf-view-members",
  // On a flow holding a block that can be wider than the prose, whose style holds that
  // width (`readings/flow-reach.ts`; layouts.css).
  reach: "data-lf-reach",
  // Which of a box's children are panes, painted from them
  // (`readings/declared-marks.ts`; layouts.css).
  panes: "data-lf-panes",
  // The page's Layout boxes and shell (`readings/declared-marks.ts`).
  layoutBox: "data-lf-layout-box",
  layoutShell: "data-lf-layout-shell",
  // On a non-interactive `<lf-sample>` (`readings/declared-marks.ts`), whose descendants
  // are quoted material and take no input.
  readonly: "data-lf-readonly",
  ...RUNTIME_PAINT_ATTRIBUTE,
});
