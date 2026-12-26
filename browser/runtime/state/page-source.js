/* Compiled from page-source.ts by build/typescript.mjs; edit that file. */ /* Canonical page-source atom and its derived `SourceElement` index.

   `pageSourceAtom` is the single source of truth for the page's authored `SourceNode[]`
   tree; `pageSourceIndexAtom` derives the `"page"` scope's id/parent/key lookup map
   from it without a separate manual index write. */
import { Atom, Equal } from "/vendor/effect-ui.js";
import { createStateAtom,               } from "../base/state-atom.js";
import { labelWords } from "../lib/words.js";












export const PAGE_OUTPUT_SCOPE              = Object.freeze({ kind: "page" });





























/** Freeze `value` with reference-identity `Equal.equals` so unchanged subtrees skip diffing. */
export const sealed =                   (value   )    => {
  Equal.byReferenceUnsafe(value);
  return Object.freeze(value);
};

/** Appends `nodes` to `parent` as elements of its document, hearing each `made`, less
 *  those `omit` names, given the element holding each. */
export function sourceElements(
  nodes                       ,
  parent      ,
  each


    = {},
  holder                       = null,
) {
  const doc = parent.ownerDocument ;
  for (const node of nodes) {
    if (typeof node === "string") {
      parent.appendChild(doc.createTextNode(node));
      continue;
    }
    if (each.omit?.(node, holder)) continue;
    const element = node.ns
      ? doc.createElementNS(node.ns, node.tag)
      : doc.createElement(node.tag);
    for (const [name, value] of Object.entries(node.attrs)) {
      try {
        element.setAttribute(name, value);
      } catch {
        // The parser admits names in authored source that this refuses.
      }
    }
    each.made?.(element, node);
    if (node.markup !== undefined) element.innerHTML = node.markup;
    else sourceElements(node.children, element, each, node);
    parent.appendChild(element);
  }
}

export const EMPTY_SOURCE                        = sealed([]);

const indexParents = new WeakMap


 ();
const indexKeys = new WeakMap


 ();
const indexLabels = new WeakMap


 ();

/** Index every authored element carrying an `id` in `nodes` (skipping `<template>` and
 *  opaque custom-element interiors) and record each element's parent `SourceElement`,
 *  its stable Seat key (`node.key`) and, for each id a `<label for>` names, the first
 *  such label, for O(1) lookups without extra tree scans. */
export function indexSourceById(
  nodes                       ,
)                             {
  const map = new Map                       ();
  const parents = new Map                              ();
  const byKey = new Map                       ();
  const labels = new Map                       ();
  const visit = (node               , parent                      ) => {
    if (parent) parents.set(node, parent);
    if (node.attrs.id) map.set(node.attrs.id, node);
    byKey.set(node.key, node);
    const named = node.tag === "label" ? node.attrs.for : undefined;
    if (named && !labels.has(named)) labels.set(named, node);
    if (node.tag === "template" || node.opaque) return;
    for (const child of node.children)
      if (typeof child !== "string") visit(child, node);
  };
  for (const node of nodes) if (typeof node !== "string") visit(node, null);
  indexParents.set(map, parents);
  indexKeys.set(map, byKey);
  indexLabels.set(map, labels);
  return map;
}

const NO_PARENTS                                            = new Map();
const NO_KEYS                                     = new Map();

export const sourceParentsOf = (
  index                              ,
)                                            => indexParents.get(index) ?? NO_PARENTS;

/** Whether `holder`, an element or an id, is `node` (or the element of its id) or holds it
 *  in the page or message `index` reads. */
export function sourceHolds(
  index                              ,
  holder                        ,
  node                                           ,
)          {
  const parents = sourceParentsOf(index);
  let at = (typeof node === "string" ? index.get(node) : node)


               ;
  for (; at; at = parents.get(at))
    if (typeof holder === "string" ? at.attrs.id === holder : at === holder)
      return true;
  return false;
}

export const sourceKeysOf = (
  index                              ,
)                                     => indexKeys.get(index) ?? NO_KEYS;

/** The first `<label>` whose `for` names each id. */
export const sourceLabelsOf = (
  index                              ,
)                                     => indexLabels.get(index) ?? NO_KEYS;

/** The live page's `SourceNode[]` tree, kept alive for the document's life. */
export const pageSourceAtom = Atom.make                       (EMPTY_SOURCE).pipe(
  Atom.keepAlive,
);

/** The page's source as the document's root has drawn it: `pageSourceAtom`'s value once
 *  the draw that shows it has committed, and null before the root's first draw. The root's flush is its one writer
 *  (records/leaf-root.js, `SourceDrawn`). A reader that reads the live page beside the
 *  source, as a comparison of versions does, follows this rather than `pageSourceAtom`,
 *  and so does a wait for a revision's draw (features/version.js). */
export const pageSourceDrawn = createStateAtom                              (null);

/** Whether the page's scripts have run over the page Leaf drew, each through its
 *  synchronous prefix, or on a page with none, whether that page stands drawn: from then
 *  on the page's words are its author's to change, and every route that names some may
 *  start (readings/anchor-resolution.js, `anchoringIsReady`). The page's script runner
 *  alone sets it, once (records/leaf-root.js, `runHeadScripts`). */
export const pageScriptsRan = createStateAtom(false);

/** The `lang` and `dir` the author wrote on `<html>`, as written, null where absent,
 *  and the title the author wrote in its document's `<title>`. */






/** What `root`, an authored `<html>`, says of its `lang` and `dir`, and its document of
 *  its title. */
export const authoredRootOf = (root         )               => ({
  lang: root.getAttribute("lang"),
  dir: root.getAttribute("dir"),
  title: labelWords(root.ownerDocument.title),
});

/** What the document delivery wrote says of its `lang`, `dir` and title, read as this
 *  module loads, before the root draws anything into them (document-root.js). */
export const deliveredRoot = authoredRootOf(document.documentElement);
/** The `<html>` `lang` and `dir` and the title of the revision shown, which the
 *  document root's head writes (document-root.js): as delivery wrote them, as a
 *  revision since said them, or with the title a page's own script wrote into
 *  `document.title` (document-root.js, `TitleWrites`). */
export const authoredRootAtom = Atom.make              (deliveredRoot).pipe(
  Atom.keepAlive,
);
/** The page's title as its author last set it (`authoredRootAtom`): what every reader of
 *  "this page's title" reads, whatever the tab shows in front of it. */
export const authoredTitleAtom = Atom.map(authoredRootAtom, ({ title }) => title);

/** Active `"page"` `SourceElement` index map derived directly from `pageSourceAtom`. */
export const pageSourceIndexAtom                                                =
  Atom.map(pageSourceAtom, indexSourceById).pipe(Atom.keepAlive);

/** The current page's live `SourceNode[]` tree, read reactively through `get`. */
export const readPageSource = (get          )                        =>
  get(pageSourceAtom);
