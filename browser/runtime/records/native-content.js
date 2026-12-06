/* Compiled from native-content.ts by build/typescript.mjs; edit that file. */ /* Native HTML runtime watchers for widget-drawn content:
   - `watchNativeContent`: external link marks (`base/links.ts`) and `<details data-lf-open-key>`
     fold persistence in `tabStore` (`state/tab-store.ts`).
   - `watchQuietWords`: screen-reader-only `.lf-quiet` spans for widget parts declaring
     `data-lf-quiet` (`lf-code`, `lf-timeline`, `lf-suggestion`). */
import { watchArrivals } from "../dom/arrivals.js";
import { move } from "../dom/dom-move.js";
import { focused } from "../dom/focus.js";
import { generatedElement } from "../dom/widget-elements.js";
import { markExternalLink } from "../base/links.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { readAtom } from "../base/state-atom.js";
import { authoredHolder, drawingWidget, putBox } from "../base/widget-roots.js";
import { nextFrame, nextRender } from "../lib/frame-pass.js";
import { renderedUnder } from "../lib/shadow-tree.js";
import { tabStore, widgetKey } from "../state/tab-store.js";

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
  putBox(span);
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

function keepFold(tree                    ) {
  const name = tree.dataset.lfOpenKey;
  if (!name || tree.name || keptFolds.has(tree)) return;
  const owner = drawingWidget(tree);
  const key = owner && widgetKey(owner, "fold", name);
  if (!key) return;
  keptFolds.add(tree);
  const first = tree.open;
  const keep = () =>
    tabStore.set(key, tree.open === first ? null : tree.open ? "open" : "closed");
  const kept = tabStore.get(key);
  const open = kept === "open";
  if (kept !== null && tree.open !== open) {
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

const hidesFocus = (tree                    ) => {
  const at = focused(readAtom);
  return (
    at !== tree &&
    renderedUnder(at, tree) &&
    !renderedUnder(at, tree.querySelector(":scope > summary"))
  );
};

/** Mark external links on widget-drawn `<a>` elements and persist `<details data-lf-open-key>`. */
export function watchNativeContent() {
  watchArrivals("a, details", ["href"], {
    arrive: (element) => {
      if (element instanceof HTMLDetailsElement) keepFold(element);
      else markExternalLink(element);
    },
    leave: (element) => element.removeAttribute(PAGE_PAINT_ATTRIBUTE.external),
  });
}
