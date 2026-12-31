/* Which drawn blocks carry a control Leaf stands over them (records/block-controls.js),
   and what the view drawing such a block draws for its control: the attribute holding
   the block's anchor name, which one rule names the block by (marks.css) and the control
   finds it by; and for a code block the Enter that copies it and a Tab stop. Where a
   block in the page doesn't take the rule's name, as where the page names the block
   itself, the block's control names it (records/block-controls.js, `nameBlock`). */
import { inSample } from "../base/sample-port.js";
import type { SourceElement } from "../state/page-source.js";
import {
  blockAttributesFor,
  blockKindFor,
  type BlockKind,
} from "./block-attributes.js";

/** The code a `pre` holds: a `code` among its children, which Copy copies. A `pre`
 *  holding none is no code block. */
export const codeOf = (pre: Element) => pre.querySelector(":scope > code");

/** The control the block `node` carries, if any: Copy for a `pre` holding code, as the
 *  element its Source was walked from did (`code`), and a link for a heading outside a
 *  live sample, whose address would open another page. */
export const blockKind = (node: SourceElement): BlockKind | null =>
  blockKindFor(node, inSample);

/** What a block's view adds to its element's attributes `attrs`: what `anchored` adds,
 *  and for a code block what `codeAttributes` adds. Nothing for any other element. */
export const blockAttributes = (
  node: SourceElement,
  attrs: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> => blockAttributesFor(node, attrs, inSample);
