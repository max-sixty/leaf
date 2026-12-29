/* Compiled from source-nodes.ts by build/typescript.mjs; edit that file. */ /* Pure tree-walking helpers for authored `Source` nodes (`SourceNode` / `SourceElement`).
 *
 * Keeps no page state and imports nothing of Leaf's runtime; callers pass their own
 * `SourceElement` type, which satisfies the structural shape read here (`import-layers`
 * keeps `lib/` below `state/page-source.js`). Walking skips `<template>` and `opaque`
 * custom-element interiors, matching `indexSource` (`state/page-source.js`). */









/** The direct element children in `nodes` (or `[]` when omitted). */
export const elementChildren =                   (
  nodes                                     ,
)      => (nodes ?? []).filter((node)            => typeof node !== "string");

/** Whether `node` is an element marked as a view member (`node.view`). */
export const isViewElement =                     (node            )            =>
  typeof node !== "string" && Boolean(node.view);

/** Direct element children in `nodes` that are view members (`node.view`), or `[]` when omitted. */
export const viewChildren =                     (
  nodes                                     ,
)      => (nodes ?? []).filter((node)            => isViewElement(node));

/** Direct element children of `node`, skipping `<template>` and `opaque` interiors. */
export const childElements =                          (node   )      =>
  node.tag === "template" || node.opaque ? [] : elementChildren(node.children);

/** Depth-first walk over elements in `nodes`, skipping `<template>` and `opaque`
 *  interiors. When `stop(element)` returns true, `element` is still yielded and its
 *  children are not walked. */
export function* walkSourceElements                         (
  nodes                                     ,
  stop                          ,
)               {
  for (const node of elementChildren(nodes)) {
    yield node;
    if (!stop?.(node)) yield* walkSourceElements(childElements(node), stop);
  }
}
