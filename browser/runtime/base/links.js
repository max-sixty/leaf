/* Compiled from links.ts by build/typescript.mjs; edit that file. */ /* External link classification and marking (`data-lf-external`).
   CSS draws the mark; no generated child can change a link's line breaks.
   Links holding only media (`<img>`, `<svg>`, `<picture>`) and optional whitespace
   stay unmarked so graphical tiles and thumbnails never receive a trailing arrow. */
import { RUNTIME_PAINT_ATTRIBUTE } from "./page-paint.js";

const MEDIA_LINK_TAGS = new Set(["img", "svg", "picture"]);

export const opensElsewhere = (href               )          => {
  const url = href === null ? null : URL.parse(href, document.baseURI);
  return (
    url !== null &&
    ["http:", "https:"].includes(url.protocol) &&
    url.origin !== location.origin
  );
};

// Checked over child nodes rather than CSS `:only-child`, which ignores text nodes
// and would strip the mark from icon-and-label links (`<a href="..."><svg/> Docs</a>`).
export const isMediaOnlySource = (
  children                                                ,
)          => {
  let hasMedia = false;
  for (const child of children) {
    if (typeof child === "string") {
      if (child.trim() !== "") return false;
    } else {
      if (!MEDIA_LINK_TAGS.has(child.tag)) return false;
      hasMedia = true;
    }
  }
  return hasMedia;
};

const domChildren = (link         )                               => {
  const out                               = [];
  for (const node of link.childNodes) {
    if (node.nodeType === Node.TEXT_NODE) out.push(node.textContent ?? "");
    else if (node.nodeType === Node.ELEMENT_NODE)
      out.push({ tag: (node           ).localName });
  }
  return out;
};

export const markExternalLink = (link         )       => {
  if (link instanceof HTMLAnchorElement)
    link.toggleAttribute(
      RUNTIME_PAINT_ATTRIBUTE.external,
      opensElsewhere(link.getAttribute("href")) &&
        !isMediaOnlySource(domChildren(link)),
    );
};
