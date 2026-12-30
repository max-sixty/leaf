/* Pure block-anchor and code-block attribute rules, safe to import without a DOM lib.
   `readings/block-anchors.ts` binds these to `inSample` for the browser runtime. */
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { HEADING_TAGS } from "../shared/element-title.js";

export type BlockKind = "code" | "heading";

export type BlockSource = Readonly<{
  tag: string;
  key: string;
  ns?: string | undefined;
  opaque?: boolean | undefined;
  code?: true | undefined;
}>;

/** The attribute a block's view draws with the block's anchor name, which a rule names
 *  the block by (marks.css) and its control finds it by. */
export const BLOCK = PAGE_PAINT_ATTRIBUTE.block;

/** A block's anchor name, from `key`, which the view drawing the block keeps unique to
 *  it, as a Source's keys are (readings/authored-tree.js, `freshKey`). */
export const blockAnchor = (key: string) =>
  `--lf-block-${key.replace(/[^a-zA-Z0-9-]/g, (char) => `_${char.charCodeAt(0).toString(36)}`)}`;

/** The control the block `node` carries, if any: Copy for a `pre` holding code, as the
 *  element its Source was walked from did (`code`), and a link for a heading outside a
 *  live sample, whose address would open another page. */
export function blockKindFor(node: BlockSource, isSample: boolean): BlockKind | null {
  if (node.ns || node.opaque) return null;
  if (node.tag === "pre") return node.code ? "code" : null;
  return HEADING_TAGS.has(node.tag) && !isSample ? "heading" : null;
}

// The attribute holding the block's anchor name, which names the block (marks.css) and
// which its control finds it by.
const anchored = (anchor: string, attrs: Readonly<Record<string, string>>) => ({
  ...attrs,
  [BLOCK]: anchor,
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

/** What a block's view adds to its element's attributes `attrs`: what `anchored` adds,
 *  and for a code block what `codeAttributes` adds. Nothing for any other element. */
export function blockAttributesFor(
  node: BlockSource,
  attrs: Readonly<Record<string, string>>,
  isSample: boolean,
): Readonly<Record<string, string>> {
  const kind = blockKindFor(node, isSample);
  if (!kind) return attrs;
  const anchor = blockAnchor(node.key);
  return kind === "code" ? codeAttributes(anchor, attrs) : anchored(anchor, attrs);
}
