/* Compiled from shown-box.ts by build/typescript.mjs; edit that file. */ /* Whether and where an element shows a box, and `measure`, which waits for one.
   Leaf's dom/geometry.js builds its readings of what the page shows on the boxes this
   module reads. */
import {
  eachRenderedChild,
  isElement,
  isText,
  leavesUndrawn,
  skipped,
} from "./shadow-tree.js";
import { sizeObserver } from "./frame-pass.js";
import { hasArea, union } from "./rect.js";
import { paper } from "./paper.js";

// What a node's contents are drawn in, read through the one range this module keeps.
// A Range a page makes stays live until a collection reclaims it, and every change to
// the document walks each live range to keep its ends in place: a range made for each
// node of a pass over the page left every later write as slow as the page was large,
// half a millisecond each at 1,024 sections of the bench's asks page. The range lets go
// of the node once read, so it holds nothing a page has removed.
const ranges = new WeakMap                 ();
function readContents   (node      , read                     )    {
  const doc = node.ownerDocument ?? document;
  let contents = ranges.get(doc);
  if (!contents) ranges.set(doc, (contents = doc.createRange()));
  contents.selectNodeContents(node);
  try {
    return read(contents);
  } finally {
    contents.setStart(doc, 0);
    contents.collapse(true);
  }
}
// The boxes of the lines `node`'s contents are drawn in.
export const contentsRects = (node      ) =>
  readContents(node, (range) => [...range.getClientRects()]);

// Each part `el` shows as, handed to `each` in tree order: `el` where its box has area,
// or is a level or upright line's, and otherwise the parts of each child it draws (`eachRenderedChild`), its runs of
// words included. An element without area can still draw what it holds, as a wrapper
// that displays as its contents does, or a box of no height round floats. It draws none
// of it where it displays nothing, and leaves undrawn what a closed disclosure or
// `content-visibility` skips (`leavesUndrawn`), such as a `hidden="until-found"` fold holds.
//
// So a walk from an element the page draws reads no box in skipped content. Asked for
// one there, the browser lays the skipped content out to answer: beside fifty panels
// skipped that way, that took a third of a second a press. A walk that starts
// inside skipped content does read it, as a mark that must stand once the content is
// drawn needs to. `leave` names a child the walk passes over with all it holds.
export function eachShownPart(
  el         ,
  each                                ,
  leave                              = () => false,
) {
  const box = el.getBoundingClientRect();
  if (box.width && box.height) return each(el);
  if ((box.width || box.height) && el instanceof SVGGeometryElement) return each(el);
  const style = getComputedStyle(el);
  if (style.display === "none") return;
  eachRenderedChild(el, (child) => {
    if (leavesUndrawn(el, child, style)) return;
    if (isText(child)) {
      if (child.data.trim()) each(child);
    } else if (isElement(child) && !leave(child)) {
      eachShownPart(child, each, leave);
    }
  });
}
// The box round the parts a boxless element shows as, each run of words by its lines.
function contentsBox(node         ) {
  const boxes            = [];
  eachShownPart(node, (part) => {
    boxes.push(
      isText(part)
        ? readContents(part, (range) => range.getBoundingClientRect())
        : part.getBoundingClientRect(),
    );
  });
  const box = union(boxes.filter(hasArea));
  return box ? new DOMRect(box.left, box.top, box.width, box.height) : new DOMRect();
}

// What draws something to see without words: HTML's embedded content, less `picture`,
// which only holds the `img` that draws, and MathML's `math`, whose formula Leaf reads
// as words (readings/formulas.js). Every reader of a native picture asks this, and the
// words inside one, as an SVG's labels or a canvas's fallback, are the picture's rather
// than the page's.
export const DRAWING_TAGS = [
  "audio",
  "canvas",
  "embed",
  "iframe",
  "img",
  "object",
  "svg",
  "video",
];
export const DRAWING = DRAWING_TAGS.join(",");
// Whether an element draws something to see: a drawing, or a widget, which is a custom
// element. Every widget counts, whether or not it declares a picture (`visual`), since
// its module draws its box and this library reads no registry. Empty boxes and spacers
// draw nothing, so no place stands on them.
export const draws = (element         ) =>
  element.matches(DRAWING) || element.localName.includes("-");

// The box an element shows as. An element that generates none of its own, a
// `display: contents` wrapper, shows as what its contents paint, so its bounds are
// theirs (`contentsBox`). Its own rect is (0,0) at the document's origin, which is not
// a degenerate box but a wrong one: it reads as a real place at the top of the page, so
// whatever measured it travelled there.
//
// Every light widget `defineWidget` draws stands in a box that displays as contents
// (runtime/effect-widget.js), and the wrong answer is the platform's rather than any
// widget's: a page or a project layer styles any wrapper this way in a line. So the
// answer is a fact about elements, kept here rather than in one reader, and every
// reader asks this one function, or dom/geometry.js's `shownBox` built on it, where an
// element is.
export function elementBox(el         ) {
  const r = el.getBoundingClientRect();
  // A zero-sized box still belongs to its element. Only a boxless wrapper takes
  // its bounds from contents, which skipped content, as a fold's, has none of.
  if (r.width || r.height || skipped(el) || getComputedStyle(el).display !== "contents")
    return r;
  return contentsBox(el);
}

// A number a widget can only read off a box the browser has laid out, such as the room
// a pick mark's word will need or the width a chart is drawn for. Each is measured
// rather than stated for the same reason — the face this page is actually set in, or
// the room it actually gives, which no constant names across two platforms — and each
// reads 0 where there is no box to read.
//
// A widget upgrades wherever the runtime connects it, and not every one of those places
// is drawn. A message body is built for every comment the log carries and connected
// whether or not the user has opened the panel, and a shut panel is `display: none`:
// every box beneath it is zero. `once` then refuses the second upgrade that would put
// it right, and the body is cached for the life of the tab and never rebuilt — so a
// zero taken there is indistinguishable from a measurement and stands for good. A pick
// column collapsed to nothing, a grip drawn over the card's own title.
//
// So a widget's module states the measurement and `measure` takes it: now, where there
// is something to read, and otherwise the first time there is. ResizeObserver is the
// browser's own answer to "this has a box now", and the one that answers it wherever
// the element sits — a message scrolled past the panel's own fold has been laid out
// just the same, which is the question an IntersectionObserver would get wrong.
//
// The observation ends at the reading it was waiting for, so what a measurement writes
// cannot return through what triggered it: after the unobserve there is no second
// delivery to the element that was just written.
//
// What a shut tab's panel or a closed disclosure holds has no box either, though asking
// for a rect in the disclosure would lay it out and answer with one (`skipped`). A widget
// there waits until the user opens the panel, whichever of its module and the panel's
// upgraded first, and a chart's bundle waits with it.
//
// Paper prints a shut panel open too, but a box laid out for a sheet is not the room
// the user will see: the screen alone holds an undrawn widget at its stated height
// (its package's stylesheet), and a measurement stands for good. So a box on paper is
// no box, and a widget paper reached is observed afresh once the page is back on
// screen, since the browser reports only a change from the size it last delivered and
// the screen may lay the box out at the size paper did.
const measurements                               = new WeakMap();
const onPaper               = new Set();
const drawn = (el         ) => {
  if (paper.matches || skipped(el)) return false;
  const box = elementBox(el);
  return Boolean(box.width || box.height);
};
const observers = new WeakMap                        ();
function unmeasuredObserver()                 {
  let observer = observers.get(window);
  if (!observer) {
    observer = sizeObserver((entries) => {
      const taking = [];
      for (const { target } of entries) {
        if (paper.matches) {
          observer .unobserve(target);
          onPaper.add(target);
          continue;
        }
        if (!drawn(target)) continue;
        observer .unobserve(target);
        const take = measurements.get(target);
        if (take) taking.push(take);
        measurements.delete(target);
      }
      // Every one released before any of them is taken: a measurement writes room its own
      // widget spends, which resizes it, and a widget still observed when that happens is a
      // second delivery inside the round that wrote it.
      for (const take of taking) take();
    });
    paper.addEventListener("change", () => {
      if (paper.matches) return;
      for (const el of onPaper) observer .observe(el);
      onPaper.clear();
    });
    observers.set(window, observer);
  }
  return observer;
}
/** Run `take` once `el` shows a box on screen: at once where it does, and otherwise the
 * first time it does. A later call for the same element replaces a `take` still waiting. */
export function measure(el         , take            ) {
  const unmeasured = unmeasuredObserver();
  // The box it shows as, not this element's own rect: a `display: contents` wrapper
  // draws no box of its own and never will, and its contents are what the measurement
  // is about. Asked the narrow way it would wait forever, holding the take and the
  // observation with it.
  if (drawn(el)) {
    // A wait already pending for this element is over: it was waiting for the box
    // this reading just found. Left pending it would deliver a second reading of
    // the same number, which is harmless and still a claim that nothing was read.
    if (measurements.delete(el)) unmeasured.unobserve(el);
    onPaper.delete(el);
    return take();
  }
  measurements.set(el, take);
  unmeasured.observe(el);
}
