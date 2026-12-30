/* Whether this document can be seen, and how a page reads a frame it holds.

   A frame cannot tell from inside whether it shows, so the page that holds the frame
   element reads it (`watchFrame`). The frame shows when it is drawn and visible
   (`checkVisibility`), does not skip its own contents, and intersects every containing
   viewport. `content-visibility: hidden` on the iframe itself skips its document,
   which Chrome then stops rendering, yet `checkVisibility` counts only an ancestor's.
   An implicit-root IntersectionObserver of the frame element answers the last part,
   clipping through every containing scroller and viewport, cross-origin ones
   included, whatever the frame's document does with its own styles.

   Reading from inside fails in both browsers: an observer of a box fixed over the
   frame's own viewport reads that box scrolling away once the document's styles
   transform `html` (the root becomes the box's containing block, and a live page's
   root is one viewport tall), and Firefox reports such a box on screen in an owner
   under `content-visibility: hidden`.

   Who reads depends on the boundary between the two documents:

   - A sample's host reads its frame and adds admission: tab visibility, inertness,
     modal reach and `aria-hidden` (host/sample.js, `admitted`). It posts the answer across
     the sample's port, and the child's root hears it and publishes it here
     (`hearFrameNotice`). Exact message exposure asks each containing geometry owner
     for a fresh band (`readSampleVisibility`).
   - Any other framed Leaf document watches its own `frameElement` and every frame
     element above it that it can reach, and shows when all of them do. A live page
     admits same-origin parents and other Leaf servers under its key (validation.md,
     "Delivery policy"); a Leaf parent at another port keeps its frame element from the
     page, and says whether it shows it (`hearHostShows`), as Fleet does for each page it
     keeps loaded. Until it has said, the page reads as shown whenever its tab is.
     Firefox reports a frame inside
     an outer iframe under `content-visibility: hidden` as intersecting, and tells the
     inner frame nothing when that changes.
   - A top-level document has no frame to read, and `frameVisibility` is null.

   `pageShows` adds the tab's own visibility (`document.visibilityState === "visible"`).

   A document out of sight wears `data-lf-unshown` on its root, where the sheen stops
   (styles/components/surfaces.css): neither browser stops an animation in a hidden
   frame.

   The shift watch (tests/shift_watch.js) keeps an observer of a box fixed over each
   frame's viewport instead: it runs in every frame, Leaf's or not, before the runtime
   it judges, and has no host to ask. */
import type { ParentNotice, SampleFailure } from "./sample-protocol.js";
import { exceptionError } from "../lib/exception.js";
import { inSample, sendToHost } from "./sample-port.js";
// Whether the page holding this frame last said it shows it, null until it has said. A
// sample stays out of sight until its host admits it.
let told: boolean | null = inSample ? false : null;
const observers: Set<(visibility: ReturnType<typeof frameVisibility>) => unknown> =
  new Set();
export type SampleVisibility = Exclude<
  Extract<ParentNotice, { type: "visibility-reading" }>["detail"],
  { error: SampleFailure }
>;
const readings: Map<
  number,
  { resolve: (visibility: SampleVisibility) => void; reject: (reason: Error) => void }
> = new Map();
let readingId = 0;

/** What `frame`'s holding page shows of it: `shown()` says whether any of the frame is
 * drawn on screen, and `read()` whether the browser has said yet, which it does at its
 * next rendering. `callback` runs when the frame crosses into or out of the
 * containing viewports, and when an attribute that can hide or exclude it changes on
 * the frame or an element holding it, which no observer of geometry hears. `stop`
 * disconnects. */
export function watchFrame(frame: Element, callback: () => unknown) {
  let intersecting = false;
  let read = false;
  const seen = new IntersectionObserver(
    (entries) => {
      for (const {
        intersectionRect: { width, height },
      } of entries)
        intersecting = width > 0 && height > 0;
      read = true;
      callback();
    },
    // Edge adjacency is already "intersecting" at zero area, so a positive threshold
    // makes the first painted pixel a delivery. A whole frame coming into view is one
    // too, which brings a sample's exposure reading round.
    { threshold: [0, Number.EPSILON, 1] },
  );
  seen.observe(frame);
  const styled = new MutationObserver((records) => {
    if (records.some(({ target }) => target === frame || target.contains(frame)))
      callback();
  });
  styled.observe(frame.ownerDocument, {
    subtree: true,
    attributes: true,
    attributeFilter: ["inert", "open", "hidden", "aria-hidden", "class", "style"],
  });
  return {
    shown: () =>
      intersecting &&
      frame.checkVisibility({ visibilityProperty: true }) &&
      getComputedStyle(frame).contentVisibility !== "hidden",
    read: () => read,
    stop: () => {
      seen.disconnect();
      styled.disconnect();
    },
  };
}

// A cross-origin ancestor's frame element reads null and ends the walk; checking
// `location.ancestorOrigins` first avoids WebKit's cross-origin console error.
const owners: ReturnType<typeof watchFrame>[] = [];
if (!inSample && typeof window !== "undefined")
  for (
    let containingView: Window = window, depth = 0;
    location.ancestorOrigins?.[depth] === globalThis.origin &&
    containingView.frameElement;
    containingView = containingView.parent, depth += 1
  )
    owners.push(watchFrame(containingView.frameElement, publish));

/** Null in a top-level document; otherwise whether its frame shows. */
export function frameVisibility() {
  const shows = owners.every((owner) => owner.shown()) && told;
  return shows === null && !owners.length ? null : { visible: shows !== false };
}
/** Whether this document currently shows: its tab is visible and any containing frame
 *  shows it. */
export const pageShows = () =>
  document.visibilityState === "visible" && frameVisibility()?.visible !== false;
export function onFrameVisibility(
  callback: (visibility: { visible: boolean } | null) => void,
) {
  observers.add(callback);
  return () => observers.delete(callback);
}
// Exposure asks the containing geometry owner for its current visible band. A port
// notification only invalidates that reading; it cannot supply a rectangle a later
// scan is entitled to reuse. A nested sample's containing owner obtains this same
// reading from its own owner before answering. Null outside a sample.
export function readSampleVisibility() {
  if (!inSample) return null;
  return new Promise((resolve: (visibility: SampleVisibility) => void, reject) => {
    const id = ++readingId;
    readings.set(id, { resolve, reject });
    sendToHost({ type: "visibility-read", detail: { id } });
  });
}
function publish() {
  const visibility = frameVisibility();
  document.documentElement.toggleAttribute(
    "data-lf-unshown",
    visibility?.visible === false,
  );
  for (const callback of observers) callback(visibility);
}
/** Whether the Leaf page at another port that frames this one shows it (embed-host.js). */
export function hearHostShows(shown: boolean) {
  told = shown;
  publish();
}
/** What a sample's host said of its frame (host/sample-child.js, `hearHost`): whether
 *  it admits the frame as shown, or the band it answered a reading with. */
export function hearFrameNotice(
  notice: Extract<ParentNotice, { type: "visibility" | "visibility-reading" }>,
) {
  if (notice.type === "visibility-reading") {
    const { detail } = notice;
    const reading = readings.get(detail.id);
    readings.delete(detail.id);
    if ("error" in detail) reading?.reject(exceptionError(detail.error));
    else reading?.resolve(detail);
    return;
  }
  told = notice.detail.visible;
  // An unchanged admission also carries a containing layout or scroll change.
  // Exposure asks its containing geometry owner rather than reuse an old rect.
  publish();
}
// A persisted pagehide is the containing page's, and its page cache brings this
// document back still standing where it stood (bootstrap.js).
addEventListener("pagehide", (event) => {
  if (!event.persisted) for (const owner of owners) owner.stop();
});
