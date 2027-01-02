/* Markdown on a Leaf page: how the page writes the links and pictures the library's
   dialect renders (lib/markdown.js), and a reading of Markdown, such as a Markdown
   body's (`content: markdown`), as the page's own Source data (`markdownSource`), which
   the authored tree draws as it draws what the author wrote. The dialect itself reads
   nothing of the page's. */
import { opensElsewhere } from "../base/links.js";
import { offerContentElement } from "../base/element-markers.js";
import { walkSource } from "../readings/authored-tree.js";
import { ATTACHED_IMAGE_ALT, isCanonicalMediaUrl, scopedMediaUrl } from "./media.js";
import { PAGE_ROOT, pageUrl } from "../state/context.js";
import { reviseSource } from "./source-revision.js";
import { BOUND_FILE_RE } from "../shared/bound-file.js";
import { markdownBodyFragment, type MarkdownLinks } from "../shared/markdown.js";
import type { SourceNode } from "../state/page-source.js";

/** The page's links and pictures (`MarkdownLinks` in shared/markdown.js), which every
 * rendering on a Leaf page applies. The page's own media answers at the page's address
 * (media.js, `scopedMediaUrl`), and its picture is a press that opens the media viewer.
 * Markdown can't say where a link opens, so a link that leaves the page opens in a new
 * tab, and the page, and the thread the reader followed the link from, stay open where
 * they were. */
export const pageLinks = {
  link: (href: string) =>
    isCanonicalMediaUrl(href)
      ? { href: scopedMediaUrl(href) }
      : BOUND_FILE_RE.test(href) && PAGE_ROOT !== null
        ? { href: new URL(pageUrl(href.slice(1))).pathname }
        : opensElsewhere(href)
          ? { target: "_blank" }
          : undefined,
  picture: (image: HTMLImageElement) => {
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
} satisfies MarkdownLinks;

const applyPageLinks = (fragment: DocumentFragment) => {
  for (const link of fragment.querySelectorAll("a[href]"))
    for (const [name, value] of Object.entries(
      pageLinks.link(link.getAttribute("href") as string) ?? {},
    ))
      link.setAttribute(name, value);
  // An image of an HTML `<picture>` stays its own, since its sources choose among
  // themselves only while it stands in the `<picture>`.
  for (const image of fragment.querySelectorAll("img")) {
    if (image.parentElement?.localName === "picture") continue;
    // `picture` may move the image into what it returns, so that takes its place.
    const place = image.ownerDocument.createTextNode("");
    image.before(place);
    place.replaceWith(pageLinks.picture(image));
  }
};

// A reading's URLs are its own, with no delivery roots to read past.
const WITHOUT_ROOTS = { held: null, arriving: null } as const;

/** A Markdown reading's elements as Source, walked as the author's markup is
 * (`walkSource`), so a view draws them as the page draws what the author wrote,
 * dressing their code as it dresses the author's and applying the page's link and media
 * rules (`pageLinks`). `reading` is either Markdown text — parsed as a Markdown body
 * (`markdownBodyFragment`), matching server passage reading (`renderMarkdownBody` in
 * `server/source/passages.ts`) — or an inert fragment such as a Markdown file's with its
 * HTML (`/widgets/markdown-file.js`, `markdownFileFragment`).
 *
 * `from` is a first reading's key, after which each element is keyed by its place, or
 * the reading this one replaces. Then each element the new reading keeps takes the key
 * of the one it stands for, as the page's own revisions match (`reviseSource`), and each
 * other a key no element has held. */
export function markdownSource(
  reading: string | DocumentFragment,
  from: string | readonly SourceNode[],
): readonly SourceNode[] {
  const fragment =
    typeof reading === "string" ? markdownBodyFragment(reading) : reading;
  applyPageLinks(fragment);
  if (typeof from !== "string")
    return reviseSource(from, walkSource(fragment), WITHOUT_ROOTS);
  let at = 0;
  return walkSource(fragment, { keyOf: () => `${from}/${at++}` });
}
