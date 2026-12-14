/* Which drawn blocks carry a control Leaf stands over them (records/block-controls.js),
   and what the view drawing such a block draws for its control: the attribute the
   control finds it by, and in its own style the name the control anchors to, beside any
   name the page gives the block in its style; and for a code block the Enter that
   copies it and a Tab stop. A name the page's stylesheet gives the block gives way to
   Leaf's, so a control always stands by its own block, and an element of the page's
   anchored to such a block by a stylesheet name loses that anchor. */
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { inSample } from "../base/sample-port.js";
import { HEADING_TAGS } from "./addressable-names.js";
import type { SourceElement } from "../state/page-source.js";

export type BlockKind = "code" | "heading";

/** The attribute a block's view draws with the block's anchor name, which its control
 *  finds it by. */
export const BLOCK = PAGE_PAINT_ATTRIBUTE.block;
/** A block's anchor name, from `key`, which the view drawing the block keeps unique to
 *  it, as a Source's keys are (readings/authored-tree.js, `freshKey`). */
export const blockAnchor = (key: string) =>
  `--lf-block-${key.replace(/[^a-zA-Z0-9-]/g, (char) => `_${char.charCodeAt(0).toString(36)}`)}`;

/** The code a `pre` holds: a `code` among its children, which Copy copies. A `pre`
 *  holding none is no code block. */
export const codeOf = (pre: Element) => pre.querySelector(":scope > code");

/** The control the block `node` carries, if any: Copy for a `pre` holding code, as the
 *  element its Source was walked from did (`code`), and a link for a heading outside a
 *  live sample, whose address would open another page. */
export function blockKind(node: SourceElement): BlockKind | null {
  if (node.ns || node.opaque) return null;
  if (node.tag === "pre") return node.code ? "code" : null;
  return HEADING_TAGS.has(node.tag) && !inSample ? "heading" : null;
}

// The authored `style` naming `anchor` too, after the names it gives already, as the
// browser reads them: the declaration that wins, whatever its case or priority. One
// declaration is added after the author's text, which keeps everything the author
// wrote, as a round trip through the browser's serializer would not: it drops what the
// engine doesn't know. It is built from the authored style on every draw, so redraws
// add nothing more.
function namedIn(style: string, anchor: string) {
  const declared = document.createElement("div").style;
  declared.cssText = style;
  const names = declared.getPropertyValue("anchor-name").trim();
  const priority = declared.getPropertyPriority("anchor-name");
  const value =
    !names || names.toLowerCase() === "none" ? anchor : `${names}, ${anchor}`;
  return `${style.trim() ? `${style};` : ""}anchor-name: ${value}${priority ? ` !${priority}` : ""}`;
}

/** What a block's view adds to its element's attributes `attrs`: what `anchored` adds,
 *  and for a code block what `codeAttributes` adds. Nothing for any other element. */
export function blockAttributes(
  node: SourceElement,
  attrs: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  const kind = blockKind(node);
  if (!kind) return attrs;
  const anchor = blockAnchor(node.key);
  return kind === "code" ? codeAttributes(anchor, attrs) : anchored(anchor, attrs);
}

// The attribute the control finds the block by, and the anchor name in its style.
const anchored = (anchor: string, attrs: Readonly<Record<string, string>>) => ({
  ...attrs,
  [BLOCK]: anchor,
  style: namedIn(attrs.style ?? "", anchor),
});

/** What the view drawing the code block named `anchor` adds to its `pre`'s attributes
 *  `attrs`: what `anchored` adds, the Enter that copies it, named for assistive
 *  technology, and a Tab stop where the author gave it none (marked as Leaf's,
 *  dom/focus.js). */
export const codeAttributes = (
  anchor: string,
  attrs: Readonly<Record<string, string>> = {},
): Readonly<Record<string, string>> => ({
  ...anchored(anchor, attrs),
  "aria-keyshortcuts": attrs["aria-keyshortcuts"] ?? "Enter",
  ...(attrs.tabindex === undefined && {
    tabindex: "0",
    [PAGE_PAINT_ATTRIBUTE.lentReachStop]: "",
  }),
});
