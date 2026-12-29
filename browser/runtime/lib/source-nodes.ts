/* Pure tree-walking helpers for authored `Source` nodes (`SourceNode` / `SourceElement`).
 *
 * Keeps no page state and imports nothing of Leaf's runtime; callers pass their own
 * `SourceElement` type, which satisfies the structural shape read here (`import-layers`
 * keeps `lib/` below `state/page-source.js`). Walking skips `<template>` and `opaque`
 * custom-element interiors, matching `indexSource` (`state/page-source.js`). */

type SourceLike<E extends object> = Readonly<{
  tag: string;
  children: readonly (E | string)[];
  opaque?: boolean | undefined;
}>;

type ViewLike = Readonly<{ view?: boolean | undefined }>;

/** The direct element children in `nodes` (or `[]` when omitted). */
export const elementChildren = <E extends object>(
  nodes: readonly (E | string)[] | undefined,
): E[] => (nodes ?? []).filter((node): node is E => typeof node !== "string");

/** Whether `node` is an element marked as a view member (`node.view`). */
export const isViewElement = <E extends ViewLike>(node: E | string): node is E =>
  typeof node !== "string" && Boolean(node.view);

/** Direct element children in `nodes` that are view members (`node.view`), or `[]` when omitted. */
export const viewChildren = <E extends ViewLike>(
  nodes: readonly (E | string)[] | undefined,
): E[] => (nodes ?? []).filter((node): node is E => isViewElement(node));

/** Direct element children of `node`, skipping `<template>` and `opaque` interiors. */
export const childElements = <E extends SourceLike<E>>(node: E): E[] =>
  node.tag === "template" || node.opaque ? [] : elementChildren(node.children);

/** Depth-first walk over elements in `nodes`, skipping `<template>` and `opaque`
 *  interiors. When `stop(element)` returns true, `element` is still yielded and its
 *  children are not walked. */
export function* walkSourceElements<E extends SourceLike<E>>(
  nodes: readonly (E | string)[] | undefined,
  stop?: (element: E) => boolean,
): Generator<E> {
  for (const node of elementChildren(nodes)) {
    yield node;
    if (!stop?.(node)) yield* walkSourceElements(childElements(node), stop);
  }
}
