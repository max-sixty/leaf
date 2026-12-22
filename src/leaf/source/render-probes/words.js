import { canvas2D } from "/runtime/lib/canvas.js";
import { clippingAxes } from "/runtime/lib/rect.js";
import { userScrollport } from "/runtime/lib/scroll-range.js";
import { closedOver, holdingElement, upFrom } from "/runtime/lib/shadow-tree.js";
import { contentsRects } from "/runtime/lib/shown-box.js";
import { labelWords } from "/runtime/lib/words.js";
import { at, place, unique } from "./locate.js";
import { drawnPage, memo, openRoots } from "./open-roots.js";

// Words the page draws in the same place as other words, such as a settled group's
// cards laid across the heading above them, which the user sees in the first second
// while every other assertion passes: the words are all present, all shown, and all of
// a usable size. They are in the same place, and nothing else asks about place.
//
// Boxes rather than a hit test, which is the other way to ask: a press landing on the
// wrong element is a different fault with its own test, and the medium this has to hold
// up in is the copy, where there is nothing left to press. Text against text, because
// text over a background, a border, or a picture is how a page is built.
//
// What floats over the document on purpose is answered for, and that is one exemption
// rather than two. It reads as the runtime's; the sentence is about the float and not
// about the owner. A sidenote hangs out of the flow level with the block it annotates,
// pinned by what it belongs to, and a page's own absolutely placed furniture does the
// same; covering a word there is the page's composition, not a fault. A control in the
// flow covering a word is a fault this still reports. Leaf's margin rows stand in its
// own layer over the page, which the chrome skip below takes whole.
//
// A sticky box with a solid ground hides the words it stands over rather than drawing on
// them, and scrolling moves them out from under it, as a header or a totals row does by
// design. So its pairs are no fault until it hides more of the box it scrolls in than it
// leaves, where a reader sees the bar instead of what it stands beside. That is one
// finding of its own, saying how much it hides and leaves (`bar-over-words`). The gate
// reads each box at the top of its scroll, where a header hides nothing yet, so this
// finds a bar held to the foot.
//
// A pair where one element contains the other is skipped: a paragraph and the <em>
// inside it are one run of words that the flow lays out together, and their boxes
// overlap by construction. Two pixels of slack, since a line box carries its leading and
// adjacent blocks can round into each other by a hair. The runtime's layer is skipped
// too: it floats over the document on purpose, and where that costs the user a press
// it is the hit test that says so.
//
// The same fact one element over: an SVG <text> lays out its own lines, a tspan each,
// every one of them a sibling of the last. Where a chart's date axis names the month a
// week begins — the tick reading 1 over Dec — the two lines are offset by the dy the
// drawing asked for and each reports a line box carrying the font's own leading, which
// is a couple of pixels taller than that step. So the pair overlapped by construction on
// a drawing where no glyph comes near another. A wrapped paragraph is the identical
// shape and never reported, because its lines are boxes of one text node and the
// same-element skip takes them; two lines of one label are two nodes only because SVG
// spells a line break as an element. The <text> is the label, so a pair inside one of
// them is one word of the page's, and this asks about two.
//
// The layer is in two places and the float rule reaches both, which is why only one of
// them is named. Beside the chrome, a widget hangs some of its own controls out of flow
// over the page, clipped or transparent at rest. checkVisibility answers for display,
// visibility and opacity and knows nothing of clip-path, so such a control reads as
// drawn, and its text lays out past the box holding it. A control the runtime hangs
// absolutely is the whole of what `floating` asks, so no float needs a name here: two
// skips over one element is a guarantee kept twice, and the weaker of them is the one
// that has to be remembered when the next float is written.
//
// checkVisibility knows nothing of content-visibility either, which is what a collapse
// wears: a settled group's cards are hidden="until-found" so that find-in-page still
// reaches inside, and the text in one reports the boxes it
// last laid out in — every sibling's at the same place. So a page with a collapsed
// group on it could fail some runs and pass the rest, which is the worst way for a gate
// to be wrong: the page that goes out is whichever one the coin is kind to. A collapse
// is asked for, and words nobody can see are not drawn over anything, so [hidden] is
// held out here the way the size check holds it out. The coin comes down the same side
// every time on a group that has been opened and closed, which is where the test pins
// it.
//
// Words set behind words as decoration, such as a faint numeral behind a label, are
// the page's to draw as CSS generated content (`::before` or `::after` with
// `content`), which is how the platform declares text that isn't the document's: it
// lays out no text node, so the text walk below never meets it.

export function coveredWords({
  holdFloating = true,
  holdHidden = true,
  holdLabelLines = true,
} = {}) {
  const runs = paintedRuns(document.body, { holdFloating, holdHidden });
  /** @type {Record<string, unknown>[]} */
  const found = [];
  const shown = runs.map((run, order) => ({ ...run, order }));
  // Two runs can cover each other only if their boxes overlap by more than the 2px of
  // slack in height. So the runs are taken from the top of the page down, and each is
  // compared only with the earlier ones whose boxes reach more than 2px below its top:
  // on a page of text, the other runs on its line. Comparing every pair cost the square
  // of the page's words, at every width of the gate's sweep.
  /** @type {typeof shown} */
  let open = [];
  /** @type {[typeof shown[number], typeof shown[number]][]} */
  const pairs = [];
  for (const run of [...shown].sort((a, b) => a.box.top - b.box.top)) {
    open = open.filter((other) => other.box.bottom - run.box.top > 2);
    for (const other of open)
      pairs.push(other.order < run.order ? [other, run] : [run, other]);
    open.push(run);
  }
  // The nearest sticky box with a solid ground that `el` stands in. A computed color with
  // any transparency spells its alpha, as `rgba()` or after a slash.
  /** @type {(el: Element) => Element | null} */
  const barOf = memo((el) => {
    const { position, backgroundColor } = getComputedStyle(el);
    if (position === "sticky" && !/^rgba|\//.test(backgroundColor)) return el;
    return el.parentElement && barOf(el.parentElement);
  });
  // Whether the bar `run` stands in hides `other` where the two meet. Words that spill
  // out of the bar, as a header's that wrap past its height, meet the page's bare.
  /** @param {typeof shown[number]} run @param {typeof shown[number]} other */
  const barOver = (run, other) => {
    const bar = barOf(run.el);
    if (!bar || bar.contains(other.el)) return false;
    const ground = bar.getBoundingClientRect();
    return (
      Math.max(run.box.top, other.box.top) >= ground.top - 2 &&
      Math.min(run.box.bottom, other.box.bottom) <= ground.bottom + 2
    );
  };
  // Each pair in the page's order, so a finding names first what the page says first.
  pairs.sort(([a, b], [c, d]) => a.order - c.order || b.order - d.order);
  for (const [a, b] of pairs) {
    if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
    if (holdLabelLines && a.label && a.label === b.label) continue;
    // SVG renderers can draw a stroked copy directly behind a filled label
    // to make its letters legible. They are one painted word, not two words
    // covering each other; keep comparing either copy with every other run.
    if (
      a.label &&
      b.label &&
      a.label !== b.label &&
      a.label.parentElement === b.label.parentElement &&
      a.label.textContent === b.label.textContent &&
      (getComputedStyle(a.label).fill === "none" ||
        getComputedStyle(b.label).fill === "none") &&
      Math.abs(a.box.left - b.box.left) < 1 &&
      Math.abs(a.box.top - b.box.top) < 1 &&
      Math.abs(a.box.width - b.box.width) < 1 &&
      Math.abs(a.box.height - b.box.height) < 1
    )
      continue;
    if (!overlaps(a.box, b.box)) continue;
    if (barOver(a, b) || barOver(b, a)) continue;
    found.push({
      code: "covered-words",
      at: at(a.el),
      // Both elements' places (locate.js), so the gate's sweep meets the same pair
      // again at another width and tells it from another pair sharing a name.
      place: [place(a.el), place(b.el)],
      words: a.text,
      under: at(b.el),
      covered: b.text,
    });
  }
  for (const bar of new Set(runs.map((run) => barOf(run.el))))
    if (bar) found.push(...barOverWords(bar, runs));
  return unique(found);
}

// What `bar` hides of the page's words, `runs`, where it hides more of the box they scroll
// in than it leaves, wherever on the page that box stands. A bar held only to a side, as
// a table's action column is, leaves the reader every line. Runs level with each other
// are one line.
/** @param {Element} bar @param {ReturnType<typeof paintedRuns>} runs */
function barOverWords(bar, runs) {
  const { top, bottom } = getComputedStyle(bar);
  if (top === "auto" && bottom === "auto") return [];
  const box = bar.getBoundingClientRect();
  let port = bar.parentElement;
  while (port && !userScrollport(getComputedStyle(port).overflowY))
    port = port.parentElement;
  const height = Math.min(port ? port.clientHeight : innerHeight, innerHeight);
  const room = Math.max(0, height - box.height);
  if (room >= height / 2) return [];
  const hidden = runs.filter((run) => !bar.contains(run.el) && overlaps(run.box, box));
  const [first] = hidden;
  if (!first) return [];
  let lines = 0;
  let foot = -Infinity;
  for (const run of [...hidden].sort((a, b) => a.box.top - b.box.top)) {
    if (run.box.top < foot - 2) continue;
    lines += 1;
    foot = run.box.bottom;
  }
  return [
    {
      code: "bar-over-words",
      at: at(bar),
      place: place(bar),
      lines,
      words: first.text,
      room: Math.round(room),
      height: Math.round(height),
    },
  ];
}

// Two boxes share more than the two pixels a line's leading or a rounding can account
// for, across and down (`coveredWords`'s header).
/** @param {import("/runtime/base/box.js").Box} a @param {import("/runtime/base/box.js").Box} b */
const overlaps = (a, b) =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 &&
  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2;

// Where the words under the element `selector` names are painted, one box per run:
// the reading `coveredWords` compares, for a suite test asking what a box hides. It
// sees what the user is shown, so a word said only to a screen reader (`.lf-quiet`),
// whose text still lays out a line box past the pixel clipping it, hides nothing.
/** @param {string} selector */
export const paintedWords = (selector) =>
  paintedRuns(document.querySelector(selector)).map(({ box, text }) => ({
    left: box.left,
    top: box.top,
    right: box.right,
    bottom: box.bottom,
    text,
  }));

// Each run of words under `root` that shows, with the box it paints (`box`).
/** @param {Element | null} root */
function paintedRuns(root, { holdFloating = true, holdHidden = true } = {}) {
  /** @type {{el: Element, label: Element | null, text: string, box: DOMRect}[]} */
  const runs = [];
  const styleOf = memo((el) => getComputedStyle(el));
  const outOfFlow = (/** @type {CSSStyleDeclaration} */ style) =>
    style.position === "absolute" || style.position === "fixed";
  const floating = (/** @type {Element} */ el) => {
    // The offer may be only one contribution inside a shared positioned host. Walk
    // its actual ancestry rather than jumping from offer to offer, so the geometry
    // owner can remain a generated container without making its children's words
    // look like ordinary in-flow prose.
    for (let ancestor = el.closest("[data-lf-offer]"); ancestor;) {
      if (outOfFlow(styleOf(ancestor))) return true;
      ancestor = ancestor.parentElement;
    }
    return false;
  };
  // What a run paints, which is not the whole of its rect. A box that clips its overflow
  // shows only the part inside it, so a name ellipsised in a narrow column reads as
  // covering whatever stands beside it while the user sees the ellipsis and nothing
  // else. Every content ancestor is intersected in, so the reading is the one the
  // user is given. The document scrollport is the page's route to the rest of those
  // words, not a content clip; stop before body just as the control reachability probe
  // does. The walk below stays in the light DOM, so the climb does too. The climb is
  // read once for each element, however many lines it lays out.
  /** @param {DOMRect | null} box @param {DOMRect} bounds */
  const within = (box, bounds) => {
    if (!box) return null;
    const left = Math.max(box.left, bounds.left);
    const right = Math.min(box.right, bounds.right);
    const top = Math.max(box.top, bounds.top);
    const bottom = Math.min(box.bottom, bounds.bottom);
    return right > left && bottom > top
      ? new DOMRect(left, top, right - left, bottom - top)
      : null;
  };
  /** @type {Map<Element, DOMRect[] | null>} */
  const climbs = new Map();
  /** @type {(ancestor: Element | null) => DOMRect[] | null} */
  const climb = (ancestor) => {
    if (!ancestor || ancestor === document.body) return [];
    if (climbs.has(ancestor)) return climbs.get(ancestor) ?? null;
    const style = styleOf(ancestor);
    // SVG text ranges retain geometry below display:none groups, and Chromium's
    // checkVisibility still returns true for them. Their ancestry paints no words.
    if (style.display === "none") {
      climbs.set(ancestor, null);
      return null;
    }
    // A `display: contents` element generates no box, so neither overflow nor position
    // applies to it; climb straight through to its parent.
    if (style.display === "contents") {
      const rest = climb(ancestor.parentElement);
      climbs.set(ancestor, rest);
      return rest;
    }
    const { x, y } = clippingAxes(style);
    const own = x || y ? ancestor.getBoundingClientRect() : null;
    // An out-of-flow box is laid out against its containing block rather than against
    // the ancestry: an overflow between the two does not clip it, and one at or above
    // the containing block does, so the climb goes on from there. A board column's
    // count hangs absolutely in its column, and the board that scrolls the column out
    // of view hides the count with it. `offsetParent` is the containing block only
    // when it is positioned: a static table or cell it may name instead stands below
    // the real one, so there the climb stops and keeps the rect whole, over-reporting
    // a cover being this reading's safe direction. A fixed box answers to the
    // viewport alone.
    /** @type {DOMRect[] | null} */
    let rest;
    if (style.position === "fixed") {
      rest = [];
    } else if (style.position === "absolute") {
      /** @type {Element | null} */
      const holder = ancestor instanceof HTMLElement ? ancestor.offsetParent : null;
      rest = !holder || styleOf(holder).position === "static" ? [] : climb(holder);
    } else {
      rest = climb(ancestor.parentElement);
    }
    const clips = rest === null ? null : own ? [own, ...rest] : rest;
    climbs.set(ancestor, clips);
    return clips;
  };
  /** @param {Element} el @param {DOMRect} drawn */
  const painted = (el, drawn) => {
    const clips = climb(el);
    if (!clips) return null;
    /** @type {DOMRect | null} */
    let box = drawn;
    for (const bounds of clips) box = within(box, bounds);
    return box;
  };
  // The part of a run's rect its letters can reach. A text range's rect spans its font's
  // ascent to descent, taller than any letter, so display type set solid overlaps the
  // next line's rect with no letter near another. The font's own metrics place the
  // baseline and the tallest ascender and deepest descender among the node's letters,
  // measured in every case text-transform may draw. Only untransformed horizontal HTML
  // text, whose rect is the font's own span, is trimmed; SVG, a transform or vertical
  // writing can lay the text's length along the rect's height, and an untrimmed rect
  // over-reports, the safe side.
  const metrics = canvas2D(document.createElement("canvas"));
  /** @type {(el: Element) => boolean} */
  const transformed = memo((el) => {
    const { transform, rotate, scale } = styleOf(el);
    return (
      transform !== "none" ||
      rotate !== "none" ||
      scale !== "none" ||
      Boolean(el.parentElement && transformed(el.parentElement))
    );
  });
  let lastFont = "";
  /** @param {Element} el @param {string} data */
  const measureInk = (el, data) => {
    if (el.closest("svg")) return null;
    const style = styleOf(el);
    if (!style.writingMode.startsWith("horizontal") || transformed(el)) return null;
    const font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    if (font !== lastFont) {
      metrics.font = font;
      lastFont = font;
    }
    const text = labelWords(data);
    return metrics.measureText(`${text}${text.toUpperCase()}${text.toLowerCase()}`);
  };
  /** @param {TextMetrics | null} m @param {DOMRect} drawn */
  const ink = (m, drawn) => {
    if (!m) return drawn;
    const span = m.fontBoundingBoxAscent + m.fontBoundingBoxDescent;
    // A fallback font's span differs from the first family's; keep that rect whole.
    if (!(span > 0) || Math.abs(drawn.height / span - 1) > 0.2) return drawn;
    const baseline = drawn.top + m.fontBoundingBoxAscent;
    const top = Math.max(drawn.top, baseline - m.actualBoundingBoxAscent);
    const bottom = Math.min(drawn.bottom, baseline + m.actualBoundingBoxDescent);
    return bottom > top
      ? new DOMRect(drawn.left, top, drawn.width, bottom - top)
      : drawn;
  };
  if (!root) throw new Error("The text reading has no document element");
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  // A light-DOM range can have geometry inside a slot in a closed shadow
  // disclosure. On screen, use the same rendered ancestry as fragment reveal.
  const hideClosed = holdHidden && !matchMedia("print").matches;
  // A text walk visits text nodes.
  for (
    let node = /** @type {Text} */ (walk.nextNode());
    node;
    node = /** @type {Text} */ (walk.nextNode())
  ) {
    const el = node.parentElement;
    if (
      !node.data.trim() ||
      !el ||
      el.closest(".lf-chrome, .lf-quiet") ||
      (holdHidden && el.closest("[hidden]")) ||
      (hideClosed && closedOver(node))
    )
      continue;
    if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
      continue;
    if (holdFloating && floating(el)) continue;
    const rects = contentsRects(node);
    if (!rects.length) continue;
    const label = el.closest("text");
    const text = node.data.trim().slice(0, 40);
    const measured = measureInk(el, node.data);
    /** @param {DOMRect | null} box */
    const shows = (box) => (box && box.width > 1 && box.height > 1 ? box : null);
    for (const drawn of rects) {
      const box = shows(painted(el, ink(measured, drawn)));
      if (box) runs.push({ el, label, text, box });
    }
  }
  return runs;
}

// Inspect the theme's actual token paint, including declared widget shadow roots.
// Shiki supplies styles; page CSS resolves their variables. A theme may intentionally
// give a token the surrounding ink, so the suite checks legibility rather than requiring
// every syntax category to look different. Group identical styles by painted surface.
//
// What a colour is comes back from the browser painting it, not from a parse of how it
// wrote it down — getComputedStyle serializes a hex as rgb() in 0–255 and a color-mix as
// color(srgb …) in 0–1, and a probe reading one as the other reports a ratio against a
// colour nothing on the page is. Painting the backgrounds in order composites the
// translucent ones the way the page does, over the white the browser paints under
// everything, so a tint over a tint is the colour the user actually has behind the
// glyphs. A marked passage is not among them: the highlight registry styles glyphs and
// not boxes, so a mark is no element's background, and it is the user's own paint over a
// page that had to be legible before they put it there.
//
// 4.5:1 is WCAG AA for body text, and body text is the threshold that applies — code is
// 13px. Axe runs over this corpus too and passes it, which is not the same guarantee:
// asked for colour-contrast alone on an example with a beige comment, it passed the
// page without checking one of its spans.
//
// Which shadow roots it crosses into is openRoots' answer (that module says why it
// crosses at all), which is the choice everything else here makes — colour is
// asked of what the browser painted, so where it painted is too, and a root a widget
// attached without declaring one still holds code the user has to read.
export function unreadSyntax() {
  const cx = canvas2D(document.createElement("canvas"), { willReadFrequently: true });
  /** @param {...string} layers @returns {[number, number, number]} */
  const paint = (...layers) => {
    cx.clearRect(0, 0, 1, 1);
    for (const c of ["white", ...layers]) {
      cx.fillStyle = c;
      cx.fillRect(0, 0, 1, 1);
    }
    const data = cx.getImageData(0, 0, 1, 1).data;
    const pixel = new DataView(data.buffer, data.byteOffset, data.byteLength);
    return [pixel.getUint8(0), pixel.getUint8(1), pixel.getUint8(2)];
  };
  const chan = (/** @type {number} */ v) =>
    (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  const lum = (/** @type {[number, number, number]} */ [r, g, b]) =>
    0.2126 * chan(r) + 0.7152 * chan(g) + 0.0722 * chan(b);
  /** @param {[number, number, number]} a @param {[number, number, number]} b */
  const ratio = (a, b) => {
    const left = lum(a),
      right = lum(b);
    return (Math.max(left, right) + 0.05) / (Math.min(left, right) + 0.05);
  };
  const under = (/** @type {Element} */ el) => {
    const layers = [];
    /** @type {Element | null} */
    let a = el;
    for (; a; a = upFrom(a)) layers.unshift(getComputedStyle(a).backgroundColor);
    return layers;
  };
  const seen = new Set(),
    found = new Map();
  /** @param {Element} el @param {string} style @param {string} colour */
  const check = (el, style, colour) => {
    if (found.has(style)) return;
    if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
      return;
    const layers = under(el);
    const on = paint(...layers);
    const ink = paint(...layers, colour);
    const surface = `${style} ink ${ink} on ${on}`;
    if (seen.has(surface)) return;
    seen.add(surface);
    const read = ratio(ink, on);
    if (read < 4.5)
      found.set(style, {
        code: "unread-syntax",
        style,
        ratio: Math.round(read * 10) / 10,
      });
  };
  for (const span of openRoots(document).flatMap((r) => {
    /** @type {NodeListOf<HTMLElement>} */
    const tokens = r.querySelectorAll("[data-lf-syn]");
    return [...tokens];
  })) {
    const style = span.style.cssText;
    if (found.has(style) || !span.textContent.trim()) continue;
    check(span, style, getComputedStyle(span).color);
  }
  /** @param {AbstractRange} range */
  const rangeText = (range) => {
    const { startContainer, startOffset, endContainer, endOffset } = range;
    if (startContainer === endContainer && startContainer instanceof Text)
      return startContainer.data.slice(startOffset, endOffset);
    const live = document.createRange();
    live.setStart(startContainer, startOffset);
    live.setEnd(endContainer, endOffset);
    return live.toString();
  };
  for (const [name, highlight] of CSS.highlights) {
    const match = name.match(/^lf-(?:token|syntax)-([\w-]+)$/);
    if (!match) continue;
    const style = `color: var(--lf-${match[1]});`;
    if (found.has(style)) continue;
    const checked = new Set();
    for (const range of highlight) {
      if (found.has(style)) break;
      const el = holdingElement(range.startContainer);
      if (!el || !el.isConnected || checked.has(el)) continue;
      if (!rangeText(range).trim()) continue;
      checked.add(el);
      check(el, style, getComputedStyle(el, `::highlight(${name})`).color);
    }
  }
  return [...found.values()];
}

// The smallest size the drawing idiom sets its labels at, in viewBox units
// (`--lf-drawing-small-size`). Both the live reading and the gate use this heuristic, and a
// reading carries the threshold so its consumer can distinguish it from a failure.
const SHRUNK_LABEL_THRESHOLD_PX = 10;
// A label counts as shrunk only when scaled below 85% of its authored font-size.
const SHRUNK_LABEL_MAX_SCALE = 0.85;

/** @param {Element[]} [drawn] what the browser draws of the page (`drawnPage`) */
export function shrunkLabelReading(drawn = drawnPage()) {
  return {
    threshold_px: SHRUNK_LABEL_THRESHOLD_PX,
    drawings: shrunkLabels(SHRUNK_LABEL_THRESHOLD_PX, drawn),
  };
}

// Labels a drawing shrank past reading. An inline <svg> states its size in its own
// units and Leaf fits it to its box (`svg.lf-drawing` takes the figure's width), so
// what the author wrote as an 11px label is drawn at 11px times whatever the box made
// of the viewBox. Nothing in the source says what that is: the page is correct, the
// labels are all there, and every other reading passes it. So the size is asked of the
// drawing as drawn: the font-size each run of words was set at, times the vertical
// scale of the transform from its element to the screen, which is the viewBox fit and
// any transform inside or around it.
//
// A label counts when the drawing scaled it below `SHRUNK_LABEL_MAX_SCALE` of what
// it was set at and smaller than `floor`. Drawn size is what decides, since halving a
// 28px heading leaves it legible and a fifth off an 11px label does not. The scale check
// keeps small labels drawn near their set size out of the advice (a page's own step
// glyph at 9px, or an 8.2px label fitted to 7.8px), and a widget that keeps its
// renderer's natural size — a diagram scrolls rather than shrink, a chart draws at the
// width it measured — never scales one at all.
//
// One entry per drawing, the outermost <svg>, because the fix is the drawing's: its
// labels, its layout, or the room it is given. Every open root, since a drawing a module
// makes on a project's page is that page's too; the runtime's own layer is skipped. Only
// a drawing the browser draws (`drawnPage`): one in a tab not chosen or an
// off-screen `content-visibility: auto` box is skipped content, which asking about would
// make the browser lay out.
//
// A run of words counts only where it is painted, which is asked of the element holding
// it — the <text>, or the <tspan> inside one — since that is what the browser lays out
// and paints, and a visible <text> can hold runs that are not. The element needs a box
// and must be visible. Nothing in <defs> or another unrendered subtree has a box, nor
// does a run under display: none, though the page's own checkVisibility passes one in
// <defs>; a run laid out under visibility or opacity has a box and paints nothing. The
// `hidden` attribute is no separate case: on an HTML ancestor it is display: none, and on
// an SVG element Chrome draws the words anyway.
/** @param {number} floor @param {Element[]} drawn */
function shrunkLabels(floor, drawn) {
  const chrome = (/** @type {Element} */ el) => {
    /** @type {Element | null} */
    let node = el;
    for (; node;) {
      if (node.closest(".lf-chrome")) return true;
      const root = node.getRootNode();
      node = root instanceof ShadowRoot ? root.host : null;
    }
    return false;
  };
  /** @typedef {{at: string, place: import("./locate.js").Place, labels: number, drawn?: number, set?: number, words?: string}} ShrunkDrawing */
  /** @type {Map<SVGSVGElement, ShrunkDrawing>} */
  const drawings = new Map();
  for (const svg of drawn) {
    if (!(svg instanceof SVGSVGElement) || svg.ownerSVGElement) continue;
    for (const text of svg.querySelectorAll("text")) {
      // A local-name selector also matches HTML templates mounted inside SVG.
      // Only native SVG text has the geometry this reading measures.
      if (!(text instanceof SVGTextElement) || chrome(text)) continue;
      const walk = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
      for (
        let node = /** @type {Text} */ (walk.nextNode());
        node;
        node = /** @type {Text} */ (walk.nextNode())
      ) {
        const words = node.data.trim();
        // Inside an SVG `text`, so an SVG element.
        const holder = node.parentElement;
        // Visibility first: it answers for a run in skipped content, such as a tab not
        // chosen, without making the browser lay that content out to find its box.
        if (
          !words ||
          !(holder instanceof SVGGraphicsElement) ||
          !holder.checkVisibility({
            visibilityProperty: true,
            opacityProperty: true,
          }) ||
          !holder.getClientRects().length
        )
          continue;
        const ctm = holder.getScreenCTM();
        if (!ctm) continue;
        const set = parseFloat(getComputedStyle(holder).fontSize);
        const drawn = set * Math.hypot(ctm.c, ctm.d);
        if (drawn >= floor || drawn >= set * SHRUNK_LABEL_MAX_SCALE) continue;
        /** @type {ShrunkDrawing} */
        const found = drawings.get(svg) ?? {
          at: at(svg),
          place: place(svg),
          labels: 0,
        };
        found.labels += 1;
        if (found.drawn === undefined || !(found.drawn <= drawn))
          Object.assign(found, {
            drawn: Math.round(drawn * 10) / 10,
            set: Math.round(set * 10) / 10,
            words: words.slice(0, 40),
          });
        drawings.set(svg, found);
      }
    }
  }
  return [...drawings.values()];
}
