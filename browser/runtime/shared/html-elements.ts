/* Pure HTML element-category and URL-origin rules shared by the browser runtime and
   server-side rendering (`server/serving/ssr.ts`), with no DOM or package imports. */

/** Embedded-content tags whose contents belong to the drawing rather than surrounding
 *  prose (`lib/shown-box.ts`, `readings/authored-tree.ts`, `server/serving/ssr.ts`). */
export const DRAWING_TAGS: readonly string[] = [
  "audio",
  "canvas",
  "embed",
  "iframe",
  "img",
  "object",
  "svg",
  "video",
];

/** Elements that load another document inside themselves, and the attributes that supply
 *  or target one (`host/widget-seat.ts`, `server/serving/ssr.ts`, `features/version.ts`). */
export const FRAME_TAGS: ReadonlySet<string> = new Set(["iframe", "object", "embed"]);
export const FRAME_LOAD_ATTRS = ["src", "srcdoc", "data", "name"] as const;
export const SSR_FRAME_ATTR_PREFIX = "data-lf-ssr-";

/** Whether `href` resolves against `base` to an HTTP(S) origin other than `origin`. */
export const opensElsewhereUrl = (
  href: string | null,
  base: string,
  origin: string = new URL(base).origin,
): boolean => {
  const url = href === null ? null : URL.parse(href, base);
  return (
    url !== null &&
    (url.protocol === "http:" || url.protocol === "https:") &&
    url.origin !== origin
  );
};
