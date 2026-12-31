/* The copy of the page's source that stands while the runtime loads (prepaint.js,
   `showSource`), as the document's root replaces it (document-root.js,
   `mountDocument`): what the reader selected in the copy is selected on the nodes the
   root drew from the same source (`carrySelection`).

   The copy is a clone of `<template id="lf-source">`'s content less its scripts, and the
   root draws the Source walked from that content (readings/authored-tree.js,
   `walkSource`), so the two correspond child by child once the copy's comments and the
   Source's scripts are left out. The root draws an element's Source children in order,
   each text as a text node or as the span that holds it (`drawText`). Where the two
   differ, as inside a widget or a block whose markup the walk holds whole, a boundary
   moves to the edge of the nearest element both have. */
import { drawnFrom } from "../base/ui-marks.js";
import type { SourceElement, SourceNode } from "../state/page-source.js";

/** What a copy node was cloned from: a Source element, or the `index`th child of one. */
type Origin =
  | { readonly element: SourceElement }
  | { readonly parent: SourceElement; readonly index: number };

type Place = readonly [node: Node, offset: number];

const pairs = (node: Node) =>
  node.nodeType === Node.TEXT_NODE || node.nodeType === Node.ELEMENT_NODE;

const pairAll = (
  copies: readonly Node[],
  sources: readonly SourceNode[],
  parent: SourceElement | null,
  origins: Map<Node, Origin>,
) => {
  const nodes = copies.filter(pairs);
  const indexes = sources.flatMap((source, index) =>
    typeof source !== "string" && source.tag === "script" ? [] : [index],
  );
  if (nodes.length !== indexes.length) return;
  nodes.forEach((node, at) => {
    const index = indexes[at]!;
    const source = sources[index]!;
    if (typeof source === "string") {
      if (node.nodeType === Node.TEXT_NODE && parent)
        origins.set(node, { parent, index });
    } else if ((node as Element).localName === source.tag) {
      origins.set(node, { element: source });
      pairAll([...node.childNodes], source.children, source, origins);
    }
  });
};

/** Select on the root's drawing what the reader selected in the copy of `template`
 *  that follows it, which stands for `source`. Runs while both stand, before the copy
 *  goes. */
export const carrySelection = (
  template: HTMLTemplateElement,
  source: readonly SourceNode[],
) => {
  const selection = document.getSelection();
  if (!selection?.anchorNode || !selection.focusNode) return;
  let count = [...template.content.childNodes].filter(
    (node) => (node as Partial<Element>).localName !== "script",
  ).length;
  const copies: Node[] = [];
  for (let node = template.nextSibling; node && count-- > 0; node = node.nextSibling)
    copies.push(node);
  const inCopy = (node: Node) => copies.some((top) => top.contains(node));
  if (!inCopy(selection.anchorNode) && !inCopy(selection.focusNode)) return;
  const origins = new Map<Node, Origin>();
  pairAll(copies, source, null, origins);
  const drawn = new Map<string, Element>();
  for (const element of document.body.querySelectorAll("*")) {
    const from = drawnFrom(element);
    if (from && !drawn.has(from.key)) drawn.set(from.key, element);
  }
  const drawnOf = (node: Node) => {
    const origin = origins.get(node);
    return origin && "element" in origin ? drawn.get(origin.element.key) : undefined;
  };
  const textOf = (node: Node): Text | null => {
    const origin = origins.get(node);
    if (!origin || !("parent" in origin)) return null;
    const child = [...(drawn.get(origin.parent.key)?.childNodes ?? [])].filter(pairs)[
      origin.index
    ];
    const text = child instanceof Element ? child.firstChild : child;
    return text instanceof Text ? text : null;
  };
  // Before or after the element the copy and the drawing share nearest `node`.
  const edge = (node: Node, after: boolean): Place | null => {
    for (let at: Node | null = node; at && inCopy(at); at = at.parentNode) {
      const element = drawnOf(at);
      if (!element?.parentNode) continue;
      const index = [...element.parentNode.childNodes].indexOf(element);
      return [element.parentNode, after ? index + 1 : index];
    }
    return null;
  };
  const place = (node: Node, offset: number, after: boolean): Place | null => {
    if (!inCopy(node)) return [node, offset];
    if (node instanceof Text) {
      const text = textOf(node);
      return text ? [text, Math.min(offset, text.length)] : edge(node, after);
    }
    const child = node.childNodes[offset];
    if (!child) {
      const element = drawnOf(node);
      return element ? [element, element.childNodes.length] : edge(node, after);
    }
    if (child instanceof Text) {
      const text = textOf(child);
      if (text) return [text, 0];
    }
    return edge(child, false) ?? edge(node, after);
  };
  const range = selection.getRangeAt(0);
  const backward =
    selection.anchorNode === range.endContainer &&
    selection.anchorOffset === range.endOffset &&
    !range.collapsed;
  const start = place(range.startContainer, range.startOffset, false);
  const end = place(range.endContainer, range.endOffset, true);
  if (!start || !end) return;
  const [anchor, focus] = backward ? [end, start] : [start, end];
  selection.setBaseAndExtent(anchor[0], anchor[1], focus[0], focus[1]);
};
