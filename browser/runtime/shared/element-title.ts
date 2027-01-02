/* Internal markup-caption helpers shared by the browser runtime, the server, and
   `lib/element-title.js`. Public caption rules imported by packages (`SECTION_TAGS`,
   `openingTitle`) live in `lib/element-title.js`. */

export const HEADING_TAGS: ReadonlySet<string> = new Set([
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
]);

/** How one form of markup is read: an element's tag, and its children in order, a run of
 * text as its words. */
export type MarkupReader<E extends object> = {
  readonly tagOf: (node: E) => string;
  readonly childrenOf: (node: E) => Iterable<E | string>;
};

/** The first child of `node` whose tag is in `wanted`, or null. */
export function childOf<E extends object>(
  { tagOf, childrenOf }: MarkupReader<E>,
  node: E,
  wanted: ReadonlySet<string>,
): E | null {
  for (const child of childrenOf(node))
    if (typeof child !== "string" && wanted.has(tagOf(child))) return child;
  return null;
}

/** The words of a title as a name reads them, less a popover's, a tag chip's and those of
 * the elements in `silent` (the kernel registry's `$passages.silent`). */
export const titleWords = <E extends object>(
  reader: MarkupReader<E> & {
    readonly attrsOf: (node: E) => Readonly<Record<string, string>>;
    readonly silent: ReadonlySet<string>;
  },
  title: E,
): string =>
  [...reader.childrenOf(title)]
    .map((child) => {
      if (typeof child === "string") return child;
      const attrs = reader.attrsOf(child);
      return reader.silent.has(reader.tagOf(child)) ||
        Object.hasOwn(attrs, "popover") ||
        (attrs.class ?? "").split(/\s+/).includes("lf-tag")
        ? ""
        : titleWords(reader, child);
    })
    .join("");
