/* Markdown on a Leaf page: how the page writes the links and pictures the library's
   dialect renders (lib/markdown.js), and a reading of Markdown, such as a Markdown
   body's (`content: markdown`), as the page's own Source data (`markdownSource`), which
   the authored tree draws as it draws what the author wrote. The dialect itself reads
   nothing of the page's. */
import { hasExternalMarkContent, opensElsewhere } from "../base/links.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { offerContentElement } from "../base/element-markers.js";
import { readAtom } from "../base/state-atom.js";
import { walkSource } from "../readings/authored-tree.js";
import { ATTACHED_IMAGE_ALT, isCanonicalMediaUrl, scopedMediaUrl } from "./media.js";
import { reviseSource } from "./source-revision.js";
import type { MarkdownLinks } from "../lib/markdown.js";
import type { SourceNode } from "../state/page-source.js";

/** The page's links and pictures (`MarkdownLinks` in lib/markdown.js), which every
 * rendering on a Leaf page passes. The page's own media answers at the page's address
 * (media.js, `scopedMediaUrl`), and its picture is a press that opens the media viewer.
 * Markdown can't say where a link opens, so a link that leaves the page opens in a new
 * tab, and the page, and the thread the reader followed the link from, stay open where
 * they were. External links with non-media content (`hasExternalMarkContent`) carry
 * `data-lf-external` in the rendered HTML rather than waiting for `watchNativeContent`, so
 * Chromium shapes trailing text beside the `::after` mark on first layout instead of
 * keeping stale kerning across it. */
export const pageLinks: MarkdownLinks = {
  link: (href, children) =>
    isCanonicalMediaUrl(href)
      ? { href: scopedMediaUrl(href) }
      : opensElsewhere(href)
        ? {
            target: "_blank",
            ...(children === undefined || hasExternalMarkContent(children)
              ? { [RUNTIME_PAINT_ATTRIBUTE.external]: "" }
              : {}),
          }
        : undefined,
  picture: (image) => {
    const href = image.getAttribute("src");
    if (href === null || !isCanonicalMediaUrl(href)) return image;
    const source = scopedMediaUrl(href);
    image.setAttribute("src", source);
    const button = offerContentElement(
      image.ownerDocument.createElement("button"),
      "picture",
      "lf-media-open lf-message-media",
    );
    button.setAttribute("data-lf-said", "");
    button.setAttribute("data-lf-media-url", source);
    const alt = image.alt.trim();
    const described = alt && alt !== ATTACHED_IMAGE_ALT;
    button.setAttribute("aria-label", described ? `View image: ${alt}` : "View image");
    button.append(image);
    return button;
  },
};

// A reading's URLs are its own, with no delivery roots to read past.
const WITHOUT_ROOTS = { held: null, arriving: null } as const;

/** A Markdown reading's elements as Source, walked as the author's markup is
 * (`walkSource`), so a view draws them as the page draws what the author wrote,
 * dressing their code as it dresses the author's. The reading is an inert fragment: a
 * Markdown body's (lib/markdown.js, `markdownBodyFragment`), whose markup Python reads
 * for passages (`leaf.source.passages.markdown_markup`), or a file's with its HTML
 * (the default package's `/widgets/markdown-file.js`, `markdownFileFragment`).
 *
 * `from` is a first reading's key, after which each element is keyed by its place, or
 * the reading this one replaces. Then each element the new reading keeps takes the key
 * of the one it stands for, as the page's own revisions match (`reviseSource`) but by
 * identity alone, never by a guess, and each other a key no element has held: so an
 * element in focus stays the one it was across an insertion before its block or a copy
 * of its block, and one whose block changed is drawn anew rather than kept as another
 * that may lead elsewhere. */
export function markdownSource(
  reading: DocumentFragment,
  from: string | readonly SourceNode[],
): readonly SourceNode[] {
  if (typeof from !== "string")
    return reviseSource(from, walkSource(reading), WITHOUT_ROOTS, false, readAtom);
  let at = 0;
  return walkSource(reading, { keyOf: () => `${from}/${at++}` });
}
