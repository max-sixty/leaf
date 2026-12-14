/* Which drawn blocks carry a control Leaf stands over them (records/block-controls.js),
   and what each such block's view draws for its control: the attribute the control finds
   it by and the name it anchors to, and for a code block the Enter that copies it and a
   Tab stop. */
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { inBaseLayer } from "../base/base-layer.js";
import { HEADING } from "./passages.js";
import type { SourceElement } from "../state/page-source.js";

export type BlockKind = "code" | "heading";

/** The attribute a block's view draws with its block's id, which its control finds it by. */
export const BLOCK = PAGE_PAINT_ATTRIBUTE.block;
// A block's id, from its Source key, spelled so it can stand in an anchor's name.
export const blockId = (key: string) =>
  key.replace(/[^a-zA-Z0-9-]/g, (char) => `_${char.charCodeAt(0).toString(36)}`);
export const anchorOf = (id: string) => `--lf-block-${id}`;
const HEADING_TAGS = new Set(HEADING.split(",").map((tag) => tag.trim()));

// The control `node` carries, if any: Copy for a `pre` holding `code`, a link for a
// heading.
export function kindOf(node: SourceElement): BlockKind | null {
  if (node.ns || node.opaque) return null;
  if (node.tag === "pre") return /<code[\s>]/i.test(node.markup ?? "") ? "code" : null;
  return HEADING_TAGS.has(node.tag) ? "heading" : null;
}

/** What a block's view adds to its element's attributes `attrs`: the attribute its
 *  control finds it by, and for a code block the Enter that copies it, named for
 *  assistive technology, and a Tab stop where the author gave it none (marked as Leaf's,
 *  dom/focus.js). Nothing for any other element. */
export function blockAttributes(
  node: SourceElement,
  attrs: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  const kind = kindOf(node);
  if (!kind) return attrs;
  const id = blockId(node.key);
  return kind === "code" ? codeAttributes(id, attrs) : { ...attrs, [BLOCK]: id };
}

/** What the view drawing code block `id` adds to its `pre`'s attributes `attrs`. */
export const codeAttributes = (
  id: string,
  attrs: Readonly<Record<string, string>> = {},
): Readonly<Record<string, string>> => ({
  ...attrs,
  [BLOCK]: id,
  "aria-keyshortcuts": attrs["aria-keyshortcuts"] ?? "Enter",
  ...(attrs.tabindex === undefined && {
    tabindex: "0",
    [PAGE_PAINT_ATTRIBUTE.lentReachStop]: "",
  }),
});

/** The rules that name each block of `ids` for its control to anchor to, which the view
 *  drawing the controls draws in a `<style>`. They stand in `lf-base`, so a name the
 *  page gives a block, in its markup or its stylesheet, outranks Leaf's and the control
 *  anchors to the page's (records/block-controls.js, `anchorIn`). A rule rather than
 *  the block's own style, which would override the page's stylesheet, and which the
 *  margin would hear as a restyle each time a control first showed. */
export const anchorRules = (ids: Iterable<string>) =>
  inBaseLayer(
    [...ids].map((id) => `[${BLOCK}="${id}"]{anchor-name:${anchorOf(id)}}`).join("\n"),
  );
