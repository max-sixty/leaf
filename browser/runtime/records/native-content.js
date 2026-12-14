/* Compiled from native-content.ts by build/typescript.mjs; edit that file. */ /* Native HTML runtime watchers for widget-drawn content:
   - `watchNativeContent`: external link marks (`base/links.ts`) and `<details data-lf-open-key>`
     fold persistence in the tab's store (`folds`).
   - `watchQuietWords`: screen-reader-only `.lf-quiet` spans for widget parts declaring
     `data-lf-quiet` (`lf-code`, `lf-timeline`, `lf-suggestion`). */

import { watchArrivals } from "../dom/arrivals.js";
import { move } from "../dom/dom-move.js";
import { focused } from "../dom/focus.js";
import { holdCurrentLocation } from "../dom/focus-holds.js";
import { generatedElement } from "../dom/widget-elements.js";
import { markExternalLink } from "../base/links.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { readAtom, stateOf } from "../base/state-atom.js";
import { authoredHolder, drawingWidget } from "../base/widget-roots.js";
import { nextFrame, nextRender } from "../lib/frame-pass.js";
import { renderedUnder } from "../lib/shadow-tree.js";
import { tabValue } from "../state/storage.js";
import { widgetKey } from "../state/tab-store.js";

const quietWords = new WeakMap                  ();

function quietWord(el         , word               ) {
  const holder = authoredHolder(el);
  const seat = holder.firstChild;
  const existing = quietWords.get(el);
  if (existing) {
    if (existing === seat && existing.textContent === word) return;
    existing.remove();
    quietWords.delete(el);
  }
  if (!word) return;
  const span = Object.assign(document.createElement("span"), {
    className: "lf-ui lf-quiet",
    textContent: word,
  });
  generatedElement(span);
  move(holder, span, holder.firstChild);
  quietWords.set(el, span);
}

/** Paint `.lf-quiet` screen-reader spans for widget parts declaring `data-lf-quiet`. */
export function watchQuietWords() {
  const { quiet } = PAGE_PAINT_ATTRIBUTE;
  watchArrivals(`[${quiet}]`, [quiet], {
    arrive: (el) => quietWord(el, el.getAttribute(quiet)),
    leave: (el) => quietWord(el, ""),
  });
}

const keptFolds = new WeakSet                    ();
// Each fold the user turned from how it was drawn, by its widget's key (`widgetKey`):
// "open" or "closed".
const folds = stateOf(tabValue("lf-folds"));
const foldsKept = ()                                        => {
  const kept = folds.peek();
  return kept !== null && typeof kept === "object" && !Array.isArray(kept)
    ? (kept                                         )
    : {};
};

function keepFold(tree                    ) {
  const name = tree.dataset.lfOpenKey;
  if (!name || tree.name || keptFolds.has(tree)) return;
  const owner = drawingWidget(tree);
  const key = owner && widgetKey(owner, "fold", name);
  if (!key) return;
  keptFolds.add(tree);
  const first = tree.open;
  const keep = () => {
    const { [key]: _was, ...rest } = foldsKept();
    folds.set(
      tree.open === first ? rest : { ...rest, [key]: tree.open ? "open" : "closed" },
    );
  };
  const kept = foldsKept()[key];
  const open = kept === "open";
  if (kept !== undefined && tree.open !== open) {
    if (open || !hidesFocus(tree)) restore(tree, open);
    else keep();
  }
  tree.addEventListener("toggle", keep);
}

function restore(tree                    , open         ) {
  const { restoring } = PAGE_PAINT_ATTRIBUTE;
  tree.setAttribute(restoring, "");
  tree.open = open;
  nextRender(() => nextFrame(() => tree.removeAttribute(restoring)));
}

// Whether closing `tree` would hide where the user is: their node inside it, or, where a
// change dropped them from a keyed row, the row now keyed the same inside it, which the
// widget's hold puts them back on once its draw commits (dom/focus-holds.js, `holdFocus`).
const hidesFocus = (tree                    ) => {
  const summary = tree.querySelector(":scope > summary");
  const inside = (node                            ) =>
    Boolean(node) &&
    node !== tree &&
    renderedUnder(node, tree) &&
    !renderedUnder(node, summary);
  const at = focused(readAtom);
  if (renderedUnder(at, tree)) return inside(at);
  // A user standing elsewhere keeps their place there, whatever its key.
  if (at && at !== document.body) return false;
  const datum = holdCurrentLocation()
    ?.node.closest("[data-lf-datum]")
    ?.getAttribute("data-lf-datum");
  return (
    datum != null &&
    [...tree.querySelectorAll(`[data-lf-datum="${CSS.escape(datum)}"]`)].some(inside)
  );
};

/** Mark external links on widget-drawn `<a>` elements and persist `<details data-lf-open-key>`.
 *  The mark is watched beside the address, since a renderer that keeps a link and writes
 *  its own attributes onto it, as a message's edit does (`setRenderedChildren`), takes the
 *  mark off. */
export function watchNativeContent() {
  watchArrivals("a, details", ["href", PAGE_PAINT_ATTRIBUTE.external], {
    arrive: (element) => {
      if (element instanceof HTMLDetailsElement) keepFold(element);
      else markExternalLink(element);
    },
    leave: (element) => element.removeAttribute(PAGE_PAINT_ATTRIBUTE.external),
  });
}
