/* Compiled from source-nodes.ts by build/typescript.mjs; edit that file. */ /* Pure tree-walking helpers for authored `Source` nodes (`SourceNode` / `SourceElement`).
 *
 * Keeps no page state and imports nothing of Leaf's runtime; callers pass their own
 * `SourceElement` type, which satisfies the structural shape read here. Walking skips
 * `<template>` and `opaque` custom-element interiors, matching `indexSource`
 * (`state/page-source.js`). */








const isInert = (
  node                                                         ,
)          => node.tag === "template" || Boolean(node.opaque);

/** Whether a `SourceNode` is a `SourceElement` rather than text. */
export const isSourceElement =                   (node            )            =>
  typeof node !== "string";

/** The direct element children in `nodes` (or `[]` when omitted). */
export const sourceElements =                   (
  nodes                                     ,
)      => (nodes ?? []).filter(isSourceElement);

/** Direct element children of `node`, skipping `<template>` and `opaque` interiors. */
export const childElements =                          (node   )      =>
  isInert(node) ? [] : sourceElements(node.children);

/** The direct element children declared as views (`node.view`). */
export const viewChildren =                          (
  nodes                                     ,
)      => sourceElements(nodes).filter((node) => Boolean(node.view));

/** Depth-first walk over elements in `nodes`, skipping `<template>` and `opaque`
 *  interiors. When `stop(element)` returns true, `element` is still yielded and its
 *  children are not walked. */
export function* walkSource                         (
  nodes                                     ,
  stop                          ,
)               {
  if (!nodes) return;
  for (const node of nodes) {
    if (!isSourceElement(node)) continue;
    yield node;
    if (isInert(node) || stop?.(node)) continue;
    yield* walkSource(node.children, stop);
  }
}
