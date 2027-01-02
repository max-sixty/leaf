import { stuckBox, clippingAxes, closedOver, isText } from "/runtime/check-api.js";
import { canvas2D } from "/runtime/lib/canvas.js";
import { contentsRects } from "/runtime/lib/shown-box.js";
import { labelWords } from "/runtime/lib/text-format.js";
import { at, atItem, AUTHORED_PANE, place, type Place, unique } from "./locate.js";
import { drawnPage, memo } from "./open-roots.js";

/** The page's words drawn in the browser's default font family. A page with such words
 *  usually leaves its tables and spacing unset too. */
export function defaultFont() {
  const unset = document.createElement("i");
  unset.style.setProperty("font-family", "initial", "important");
  document.head.append(unset);
  const initial = getComputedStyle(unset).fontFamily;
  unset.remove();
  const found = drawnPage().filter(
    (el) =>
      [...el.childNodes].some((node) => isText(node) && node.data.trim()) &&
      getComputedStyle(el).fontFamily === initial,
  );
  return found.length
    ? [{ code: "default-font", at: at(found[0]!), others: found.length - 1 }]
    : [];
}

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
// A pair where one element contains the other is skipped: a paragraph and the <em>
// inside it are one run of words that the flow lays out together, and their boxes
// overlap by construction. Two pixels of slack, since a line box carries its leading and
// adjacent blocks can round into each other by a hair. The runtime's layer is skipped
// too: it floats over the document on purpose, and where that costs the user a press
// it is the hit test that says so.
//
// Rows scroll under a heading while it is stuck, so words in a stuck box and words
// outside it are skipped as well.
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
  const { runs, painted } = wordRuns(document.body, { holdFloating, holdHidden });
  const found: Record<string, unknown>[] = [];
  const shown = runs.map((run, order) => ({ ...run, order }));
  type ShownRun = (typeof shown)[number];
  // Two runs can cover each other only if their boxes overlap by more than the 2px of
  // slack in height. So the runs are taken from the top of the page down, and each is
  // compared only with the earlier ones whose boxes reach more than 2px below its top:
  // on a page of text, the other runs on its line. Comparing every pair cost the square
  // of the page's words, at every width of the gate's sweep.
  //
  // What a run paints lies within the box it is laid out in, so only a pair whose laid
  // out boxes overlap is asked what each paints: on most pages, none.
  let open: ShownRun[] = [];
  const pairs: [ShownRun, ShownRun][] = [];
  for (const run of [...shown].sort((a, b) => a.laid.top - b.laid.top)) {
    open = open.filter((other) => other.laid.bottom - run.laid.top > 2);
    for (const other of open)
      if (overlaps(other.laid, run.laid))
        pairs.push(other.order < run.order ? [other, run] : [run, other]);
    open.push(run);
  }
  // Each pair in the page's order, so a finding names first what the page says first.
  pairs.sort(([a, b], [c, d]) => a.order - c.order || b.order - d.order);
  for (const [a, b] of pairs) {
    if (a.el === b.el || a.el.contains(b.el) || b.el.contains(a.el)) continue;
    if (holdLabelLines && a.label && a.label === b.label) continue;
    const over = painted(a);
    const under = painted(b);
    if (!over || !under || !overlaps(over, under)) continue;
    if (stuckBox(a.el) !== stuckBox(b.el)) continue;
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
      Math.abs(over.left - under.left) < 1 &&
      Math.abs(over.top - under.top) < 1 &&
      Math.abs(over.width - under.width) < 1 &&
      Math.abs(over.height - under.height) < 1
    )
      continue;
    found.push({
      code: "covered-words",
      at: atItem(a.el),
      // Both elements' places (locate.ts), so the gate's sweep meets the same pair
      // again at another width and tells it from another pair sharing a name.
      place: [place(a.el), place(b.el)],
      words: a.text,
      under: atItem(b.el),
      covered: b.text,
      ...(inOnePane(a.el, b.el) && { pane: true }),
    });
  }
  return unique(found);
}

// Whether two elements stand in different body blocks of one pane the page wrote, which
// draws every body block in one grid cell.
const inOnePane = (a: Element, b: Element): boolean => {
  const pane = a.closest(AUTHORED_PANE);
  const blockOf = (el: Element) =>
    [...(pane?.children ?? [])].find(
      (child) => child.contains(el) && !child.matches("header, footer"),
    );
  const [over, under] = [blockOf(a), blockOf(b)];
  return Boolean(over && under && over !== under);
};

// Two boxes share more than the two pixels a line's leading or a rounding can account
// for, across and down (`coveredWords`'s header).
const overlaps = (a: DOMRectReadOnly, b: DOMRectReadOnly): boolean =>
  Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 &&
  Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2;

export interface WordRun {
  el: Element;
  label: Element | null;
  text: string;
  node: Text;
  laid: DOMRect;
}

// Each run of words under `root` that shows, with the box it is laid out in (`laid`),
// and `painted`, which reads the part of that box a run paints, or null for none.
// `tests/in_page/rendered_words.ts` reads the same runs.
export function wordRuns(
  root: Element | null,
  { holdFloating = true, holdHidden = true } = {},
) {
  const runs: WordRun[] = [];
  const styleOf = memo((el) => getComputedStyle(el));
  const outOfFlow = (style: CSSStyleDeclaration): boolean =>
    style.position === "absolute" || style.position === "fixed";
  const floating = (el: Element): boolean => {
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
  const within = (box: DOMRect | null, bounds: DOMRect): DOMRect | null => {
    if (!box) return null;
    const left = Math.max(box.left, bounds.left);
    const right = Math.min(box.right, bounds.right);
    const top = Math.max(box.top, bounds.top);
    const bottom = Math.min(box.bottom, bounds.bottom);
    return right > left && bottom > top
      ? new DOMRect(left, top, right - left, bottom - top)
      : null;
  };
  const climbs = new Map<Element, DOMRect[] | null>();
  const climb = (ancestor: Element | null): DOMRect[] | null => {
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
    let rest: DOMRect[] | null;
    if (style.position === "fixed") {
      rest = [];
    } else if (style.position === "absolute") {
      const holder: Element | null =
        ancestor instanceof HTMLElement ? ancestor.offsetParent : null;
      rest = !holder || styleOf(holder).position === "static" ? [] : climb(holder);
    } else {
      rest = climb(ancestor.parentElement);
    }
    const clips = rest === null ? null : own ? [own, ...rest] : rest;
    climbs.set(ancestor, clips);
    return clips;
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
  const transformed: (el: Element) => boolean = memo((el) => {
    const { transform, rotate, scale } = styleOf(el);
    return (
      transform !== "none" ||
      rotate !== "none" ||
      scale !== "none" ||
      Boolean(el.parentElement && transformed(el.parentElement))
    );
  });
  let lastFont = "";
  const measureInk = (el: Element, data: string): TextMetrics | null => {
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
  const ink = ({ el, node, laid: drawn }: WordRun): DOMRect => {
    const m = measureInk(el, node.data);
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
  // A light-DOM range can have geometry inside a slot in a closed shadow
  // disclosure. On screen, use the same rendered ancestry as fragment reveal.
  const hideClosed = holdHidden && !matchMedia("print").matches;
  const painted = (run: WordRun): DOMRect | null => {
    if (hideClosed && closedOver(run.node)) return null;
    const clips = climb(run.el);
    if (!clips) return null;
    let box: DOMRect | null = ink(run);
    for (const bounds of clips) box = within(box, bounds);
    return box;
  };
  if (!root) throw new Error("The text reading has no document element");
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); isText(node); node = walk.nextNode()) {
    const el = node.parentElement;
    if (
      !node.data.trim() ||
      !el ||
      el.closest(".lf-chrome, .lf-quiet") ||
      (holdHidden && el.closest("[hidden]"))
    )
      continue;
    if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
      continue;
    if (holdFloating && floating(el)) continue;
    const rects = contentsRects(node);
    if (!rects.length) continue;
    const label = el.closest("text");
    const text = node.data.trim().slice(0, 40);
    for (const laid of rects) runs.push({ el, label, text, node, laid });
  }
  return { runs, painted };
}

// The smallest size, in viewBox units, that a figure sets words meant to be read at. A
// reading carries the threshold, which its finding states.
const SHRUNK_LABEL_THRESHOLD_PX = 10;
// A label counts as shrunk only when scaled below 85% of its authored font-size.
const SHRUNK_LABEL_MAX_SCALE = 0.85;

/** What the browser draws of the page (`drawnPage`). */
export function shrunkLabelReading(drawn: Element[] = drawnPage()) {
  return {
    threshold_px: SHRUNK_LABEL_THRESHOLD_PX,
    drawings: shrunkLabels(SHRUNK_LABEL_THRESHOLD_PX, drawn),
  };
}

interface ShrunkDrawing {
  at: string;
  place: Place;
  labels: number;
  drawn?: number;
  set?: number;
  words?: string;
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
function shrunkLabels(floor: number, drawn: Element[]): ShrunkDrawing[] {
  const chrome = (el: Element): boolean => {
    let node: Element | null = el;
    for (; node;) {
      if (node.closest(".lf-chrome")) return true;
      const root = node.getRootNode();
      node = root instanceof ShadowRoot ? root.host : null;
    }
    return false;
  };
  const drawings = new Map<SVGSVGElement, ShrunkDrawing>();
  for (const svg of drawn) {
    if (!(svg instanceof SVGSVGElement) || svg.ownerSVGElement) continue;
    for (const text of svg.querySelectorAll("text")) {
      // A local-name selector also matches HTML templates mounted inside SVG.
      // Only native SVG text has the geometry this reading measures.
      if (!(text instanceof SVGTextElement) || chrome(text)) continue;
      const walk = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode(); isText(node); node = walk.nextNode()) {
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
        const found: ShrunkDrawing = drawings.get(svg) ?? {
          at: at(svg),
          place: place(svg),
          labels: 0,
        };
        found.labels += 1;
        const shown = Math.round(drawn * 10) / 10;
        if (found.drawn === undefined || shown < found.drawn)
          Object.assign(found, {
            drawn: shown,
            set: Math.round(set * 10) / 10,
            words: words.slice(0, 40),
          });
        drawings.set(svg, found);
      }
    }
  }
  return [...drawings.values()];
}
