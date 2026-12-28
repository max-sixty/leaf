/* Compiled from element-title.ts by build/typescript.mjs; edit that file. */ /* The caption that titles an element by its place in the markup, by one rule over every
   form Leaf reads markup in: the page's DOM, an authored Source and the server's parse.
   Each reader says what counts as a child, so the DOM's leaves out the chrome Leaf
   draws. The rule and what it rejects are explained where the browser names an element
   (readings/addressable-names.js). */

export const HEADING_TAGS                      = new Set([
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
]);
export const SECTION_TAGS                      = new Set(["section", "article"]);
const SUMMARY_TAGS                      = new Set(["summary"]);

/** How one form of markup is read: an element's tag, and its children in order, a run of
 * text as its words. */





/** The first child of `node` whose tag is in `wanted`, or null. */
export function childOf                  (
  { tagOf, childrenOf }                 ,
  node   ,
  wanted                     ,
)           {
  for (const child of childrenOf(node))
    if (typeof child !== "string" && wanted.has(tagOf(child))) return child;
  return null;
}

/** The caption that titles `node`, or null: a disclosure's first <summary>, an hgroup's
 * heading, or the heading a section, article or `group` opens with, alone or in an
 * <hgroup>. */
export function openingTitle                  (
  reader                 ,
  node   ,
  group         ,
)           {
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

/** The words of a title as a name reads them, less a popover's and a tag chip's. */
export const titleWords =                   (
  reader

   ,
  title   ,
)         =>
  [...reader.childrenOf(title)]
    .map((child) => {
      if (typeof child === "string") return child;
      const attrs = reader.attrsOf(child);
      return Object.hasOwn(attrs, "popover") ||
        (attrs.class ?? "").split(/\s+/).includes("lf-tag")
        ? ""
        : titleWords(reader, child);
    })
    .join("");
