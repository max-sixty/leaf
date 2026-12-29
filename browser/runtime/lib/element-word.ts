/* The word for an element's kind, as a reader would call it: a paragraph, a table, a
   figure, or a widget's word for its own kind. It reads the element alone; the runtime
   adds the word a widget's module gives its kind (readings/addressable-names.js,
   `kindWord`), which every surface of Leaf's that names a kind of element reads. */

const HTML_WORDS: Record<string, string> = {
  input: "control",
  select: "control",
  button: "control",
  p: "paragraph",
  li: "item",
  tr: "row",
  td: "cell",
  th: "cell",
  figure: "figure",
  blockquote: "quote",
  pre: "block",
  section: "section",
  article: "section",
  aside: "aside",
  ul: "list",
  ol: "list",
  dl: "list",
  table: "table",
  details: "note",
  h1: "heading",
  h2: "heading",
  h3: "heading",
  h4: "heading",
  h5: "heading",
  h6: "heading",
  svg: "figure",
  img: "image",
  picture: "image",
};

// A drawing the page holds inline, and each part of it an author gave an id, is a
// figure to the reader, as a diagram's box is its diagram: SVG's element names, `g`,
// `path` and `text`, name nothing the reader sees.
const SVG = "http://www.w3.org/2000/svg";

type SourceLike = Readonly<{
  tag: string;
  attrs: Readonly<Record<string, string>>;
  children: readonly (SourceLike | string)[];
  ns?: string | undefined;
  code?: boolean | undefined;
}>;

/** The word for `addressable`'s kind: a widget's own word (`widgetWord`), else the
 * word for its HTML element, a `<pre>` holding a `<code>` being code, else its tag;
 * "" for no element. Accepts either a live `Element` or an immutable `SourceElement`. */
export function addressableWord(addressable: Element | SourceLike | null | undefined) {
  if (!addressable) return "";
  if ("tag" in addressable) {
    if (addressable.ns === SVG) return "figure";
    const tag = addressable.tag;
    const role = addressable.attrs["aria-roledescription"]?.trim();
    if (role) return role;
    const word = widgetWord(tag);
    if (word) return word;
    if (tag === "pre")
      return addressable.code ||
        addressable.children.some(
          (child) => typeof child !== "string" && child.tag === "code",
        )
        ? "code"
        : "block";
    return tagWord(tag);
  }
  if (addressable.namespaceURI === SVG) return "figure";
  const tag = addressable.tagName.toLowerCase();
  const word = widgetWord(tag, addressable);
  if (word) return word;
  if (tag === "pre")
    return addressable.querySelector(":scope > code") ? "code" : "block";
  return tagWord(tag);
}

/** The word for the kind of element `tag` names, from the tag alone, as for an element
 * no revision the page shows holds: a widget's tag without its `lf-` prefix, else the
 * word for the HTML element, else the tag. */
export const tagWord = (tag: string) => widgetWord(tag) || (HTML_WORDS[tag] ?? tag);

// A widget's word for its kind: the `aria-roledescription` its element carries, which
// its author writes in markup or the widget that owns it writes as it builds, as a
// playground does on each preset; else its tag without the `lf-` prefix and hyphens.
// The word a widget's module gives its kind from its Source is the runtime's to add
// (readings/addressable-names.js, `kindWord`).
export function widgetWord(tag: string, element: Element | null = null) {
  return (
    element?.getAttribute("aria-roledescription")?.trim() ||
    (tag.startsWith("lf-") ? tag.slice(3).replaceAll("-", " ") : "")
  );
}
