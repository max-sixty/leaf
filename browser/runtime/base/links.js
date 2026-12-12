/* Compiled from links.ts by build/typescript.mjs; edit that file. */ /* External link classification and marking (`data-lf-external`).
   CSS draws the mark after a link's words, so no generated child changes its line
   breaks. A link that shows no words, as one holding only a picture or nothing, takes
   none. Words inside a drawing (lib/shown-box.js, `DRAWING`), as an SVG's title, are the
   picture's. Each reading of a link asks this of its own text: the DOM's here, Source's
   in readings/authored-tree.js, and a Markdown field's in
   annotations/composing/field-editor-preview.js. A link Markdown renders takes its mark
   as any link does, where Source or the DOM reads the rendering. */
import { RUNTIME_PAINT_ATTRIBUTE } from "./page-paint.js";
import { DRAWING } from "../lib/shown-box.js";
import { isElement, isText } from "../lib/shadow-tree.js";

export const opensElsewhere = (href               )          => {
  const url = href === null ? null : URL.parse(href, document.baseURI);
  return (
    url !== null &&
    ["http:", "https:"].includes(url.protocol) &&
    url.origin !== location.origin
  );
};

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
