/* Pure tree-walking helpers for authored `Source` nodes (`SourceNode` / `SourceElement`).
 *
 * Keeps no page state and imports nothing of Leaf's runtime; callers pass their own
 * `SourceElement` type, which satisfies the structural shape read here. Walking skips
 * `<template>` and `opaque` custom-element interiors, matching `indexSource`
 * (`state/page-source.js`). */

type SourceLike<E extends object> = Readonly<{
  tag: string;
  children: readonly (E | string)[];
  opaque?: boolean | undefined;
  view?: boolean | undefined;
}>;

const isInert = (
  node: Readonly<{ tag: string; opaque?: boolean | undefined }>,
): boolean => node.tag === "template" || Boolean(node.opaque);

/** Whether a `SourceNode` is a `SourceElement` rather than text. */
export const isSourceElement = <E extends object>(node: E | string): node is E =>
  typeof node !== "string";

/** The direct element children in `nodes` (or `[]` when omitted). */
export const sourceElements = <E extends object>(
  nodes: readonly (E | string)[] | undefined,
): E[] => (nodes ?? []).filter(isSourceElement);

/** Direct element children of `node`, skipping `<template>` and `opaque` interiors. */
export const childElements = <E extends SourceLike<E>>(node: E): E[] =>
  isInert(node) ? [] : sourceElements(node.children);

/** The direct element children declared as views (`node.view`). */
export const viewChildren = <E extends SourceLike<E>>(
  nodes: readonly (E | string)[] | undefined,
): E[] => sourceElements(nodes).filter((node) => Boolean(node.view));

/** Depth-first walk over elements in `nodes`, skipping `<template>` and `opaque`
 *  interiors. When `stop(element)` returns true, `element` is still yielded and its
 *  children are not walked. */
export function* walkSource<E extends SourceLike<E>>(
  nodes: readonly (E | string)[] | undefined,
  stop?: (element: E) => boolean,
): Generator<E> {
  if (!nodes) return;
  for (const node of nodes) {
    if (!isSourceElement(node)) continue;
    yield node;
    if (isInert(node) || stop?.(node)) continue;
    yield* walkSource(node.children, stop);
  }
}
