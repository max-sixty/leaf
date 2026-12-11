/* Compiled from links.ts by build/typescript.mjs; edit that file. */ /* External link classification and marking (`data-lf-external`).
   CSS draws the mark after a link's words, so no generated child changes its line
   breaks. A link that shows no words, as one holding only a picture or nothing, takes
   none. Words inside a drawing (lib/shown-box.js, `DRAWING`), as an SVG's title, are the
   picture's. Each reading of a link asks this of its own text: the DOM's here, Source's
   in readings/authored-tree.js, and a Markdown field's in
   annotations/composing/field-editor-preview.js. */
import { RUNTIME_PAINT_ATTRIBUTE } from "./page-paint.js";
import { DRAWING } from "../lib/shown-box.js";
import { isElement, isText } from "../lib/shadow-tree.js";

const MEDIA_LINK_TAGS = new Set(["img", "svg", "picture"]);

export const opensElsewhere = (href               )          => {
  const url = href === null ? null : URL.parse(href, document.baseURI);
  return (
    url !== null &&
    ["http:", "https:"].includes(url.protocol) &&
    url.origin !== location.origin
  );
};

// The page's Markdown links (records/page-markdown.js, `pageLinks`) see only each
// child's tag (lib/markdown.js, `MarkdownLinks`), so they mark a link unless every child
// is blank or a picture. `markExternalLink` then reads the DOM as the link arrives and
// keeps or removes the mark.
export const hasExternalMarkContent = (
  children                                                ,
)          =>
  children.some((child) =>
    typeof child === "string" ? child.trim() !== "" : !MEDIA_LINK_TAGS.has(child.tag),
  );

const showsWords = (element         )          =>
  [...element.childNodes].some((node) =>
    isText(node)
      ? /\S/.test(node.data)
      : isElement(node) && !node.matches(DRAWING) && showsWords(node),
  );

export const markExternalLink = (link         )       => {
  if (link instanceof HTMLAnchorElement)
    link.toggleAttribute(
      RUNTIME_PAINT_ATTRIBUTE.external,
      opensElsewhere(link.getAttribute("href")) && showsWords(link),
    );
};
