/* Compiled from links.ts by build/typescript.mjs; edit that file. */ /* External link classification and marking (`data-lf-external`).
   CSS draws the mark; no generated child can change a link's line breaks. */
import { RUNTIME_PAINT_ATTRIBUTE } from "./page-paint.js";

export const opensElsewhere = (href               )          => {
  const url = href === null ? null : URL.parse(href, document.baseURI);
  return (
    url !== null &&
    ["http:", "https:"].includes(url.protocol) &&
    url.origin !== location.origin
  );
};

export const markExternalLink = (link         )       => {
  if (link instanceof HTMLAnchorElement)
    link.toggleAttribute(
      RUNTIME_PAINT_ATTRIBUTE.external,
      opensElsewhere(link.getAttribute("href")),
    );
};
