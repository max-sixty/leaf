/* Compiled from page-source.ts by build/typescript.mjs; edit that file. */ /* Canonical page-source atom and its derived `SourceElement` index.

   `pageSourceAtom` is the single source of truth for the page's authored `SourceNode[]`
   tree; `pageSourceIndexAtom` derives the `"page"` scope's id/parent/key lookup map
   from it without a separate manual index write. */
import { Atom, Equal } from "/vendor/effect-ui.js";













export const PAGE_OUTPUT_SCOPE              = Object.freeze({ kind: "page" });
























/** Freeze `value` with reference-identity `Equal.equals` so unchanged subtrees skip diffing. */
export const sealed =                   (value   )    => {
  Equal.byReferenceUnsafe(value);
  return Object.freeze(value);
};

export const EMPTY_SOURCE                        = sealed([]);

const indexParents = new WeakMap


 ();
const indexKeys = new WeakMap


 ();

/** Index every authored element carrying an `id` in `nodes` (skipping `<template>` and
 *  opaque custom-element interiors) and record each element's parent `SourceElement`
 *  and stable Seat key (`node.key`) for O(1) lookups without extra tree scans. */
export function indexSourceById(
  nodes                       ,
)                             {
  const map = new Map                       ();
  const parents = new Map                              ();
  const byKey = new Map                       ();
  const visit = (node               , parent                      ) => {
    if (parent) parents.set(node, parent);
    if (node.attrs.id) map.set(node.attrs.id, node);
    byKey.set(node.key, node);
    if (node.tag === "template" || node.opaque) return;
    for (const child of node.children)
      if (typeof child !== "string") visit(child, node);
  };
  for (const node of nodes) if (typeof node !== "string") visit(node, null);
  indexParents.set(map, parents);
  indexKeys.set(map, byKey);
  return map;
}

const NO_PARENTS                                            = new Map();
const NO_KEYS                                     = new Map();

export const sourceParentsOf = (
  index                              ,
)                                            => indexParents.get(index) ?? NO_PARENTS;

export const sourceKeysOf = (
  index                              ,
)                                     => indexKeys.get(index) ?? NO_KEYS;

/** Per-tree `SourceNode[]` atom family (`"page"` kept alive for the document's life). */
export const treeSourceAtom = Atom.family((tree        ) => {
  const atom = Atom.make                       (EMPTY_SOURCE);
  return tree === "page" ? atom.pipe(Atom.keepAlive) : atom;
});

export const pageSourceAtom = treeSourceAtom("page");

/** The attributes the author wrote on `<body>`, which the document's root draws on the
 *  body it draws (`document-root.ts`). */
export const pageBodyAttributesAtom = Atom.make                                  (
  Object.freeze({}),
).pipe(Atom.keepAlive);

/** Active `"page"` `SourceElement` index map derived directly from `pageSourceAtom`. */
export const pageSourceIndexAtom                                                =
  Atom.map(pageSourceAtom, indexSourceById).pipe(Atom.keepAlive);

/** The current page's live `SourceNode[]` tree, read reactively through `get`. */
export const readPageSource = (get          )                        =>
  get(pageSourceAtom);
