/* Markdown on a Leaf page: how the page writes the links and pictures the library's
   dialect renders (lib/markdown.js), and a Markdown body (`content: markdown`) as the
   page's own Source data (`markdownSource`), which the authored tree draws as it draws
   what the author wrote. The dialect itself reads nothing of the page's. */
import { hasExternalMarkContent, opensElsewhere } from "../base/links.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { offerContentElement } from "../base/element-markers.js";
import { markdownFileFragment, renderMarkdown } from "../lib/markdown.js";
import { walkSource } from "../readings/authored-tree.js";
import { ATTACHED_IMAGE_ALT, isCanonicalMediaUrl, scopedMediaUrl } from "./media.js";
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

/** A Markdown body's words as the page's Source: the elements the dialect's reading of
 * a file writes (`renderMarkdown`), walked as the author's markup is (`walkSource`), so
 * the authored tree draws them, dressing their code as it dresses the author's. Python
 * reads the same markup for passages (`leaf.source.passages.markdown_markup`), so the
 * words drawn are the words it reads. With `html`, the words are a Markdown file read
 * with the HTML its author wrote, as a file's preview reads it (`markdownFileFragment`),
 * which Python doesn't read. Each element is keyed by its place after `key`, so the
 * same words drawn again keep every element, and edited words keep those before the
 * edit. */
export function markdownSource(
  words: string,
  key: string,
  { html = false }: { readonly html?: boolean } = {},
): readonly SourceNode[] {
  let at = 0;
  const keyOf = () => `${key}/${at++}`;
  if (html) return walkSource(markdownFileFragment(words, pageLinks), { keyOf });
  const parsed = document.createElement("template");
  parsed.innerHTML = renderMarkdown(words, pageLinks, false);
  return walkSource(parsed.content, { keyOf });
}
