/* The caption that titles an element by its place in the markup, by one rule over every
   form Leaf reads markup in: the page's DOM, an authored Source and the server's parse.
   Each reader says what counts as a child, so the DOM's leaves out the chrome Leaf
   draws. Internal tag/word helpers stay in `shared/element-title.js`. */
import {
  childOf,
  HEADING_TAGS,
  type MarkupReader,
} from "../shared/element-title.js";

export type { MarkupReader };

export const SECTION_TAGS: ReadonlySet<string> = new Set(["section", "article"]);
const SUMMARY_TAGS: ReadonlySet<string> = new Set(["summary"]);

/** The caption that titles `node`, or null: a disclosure's first <summary>, an hgroup's
 * heading, or the heading a section, article or `group` opens with, alone or in an
 * <hgroup>. */
export function openingTitle<E extends object>(
  reader: MarkupReader<E>,
  node: E,
  group: boolean,
): E | null {
  const tag = reader.tagOf(node);
  if (tag === "details") return childOf(reader, node, SUMMARY_TAGS);
  if (tag === "hgroup") return childOf(reader, node, HEADING_TAGS);
  if (!SECTION_TAGS.has(tag) && !group) return null;
  for (const child of reader.childrenOf(node)) {
    if (typeof child === "string") {
      if (child.trim()) return null;
      continue;
    }
    const opening = reader.tagOf(child);
    if (opening === "hgroup") return openingTitle(reader, child, false);
    return HEADING_TAGS.has(opening) ? child : null;
  }
  return null;
}
