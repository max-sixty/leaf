/* User-supplied media from draft to full-image inspection.

   The draft and event log keep one representation: ordinary Markdown naming immutable
   page media. A composer projects appended generated image blocks as thumbnails beside
   its text field, then materializes the same Markdown again when its visible words
   change or Send reads the draft. Each appended block carries its own two-newline
   separator; removing that suffix preserves every newline the user wrote.
   Draft, sent-message, and authored links to their own image open one native modal
   viewer. A local drawing supplies its frozen canvas pixels at the press; its
   temporary image URL belongs only to that opening, never to the durable draft.
   PhotoSwipe supplies image zoom, pan, and touch gestures on demand; native
   modality, retained controls, and focus return remain Leaf's. An authored figure
   caption, an inspection link's explicit caption, or a table cell's column and row
   heads stay outside the image in a readable footer; alt text stays with the image.
   Links to other destinations and modified link presses keep their authored meaning. The document
   declares its public page root because a website module may live under an immutable
   release URL shared with a sample. All three resolve
   the same canonical `/media/…` text without rewriting durable content. The viewer's
   native dialog remains a retained chrome node. The image first appears in PhotoSwipe,
   once its module has loaded and the image has decoded, since PhotoSwipe needs the
   image's size up front; a second renderer shown meanwhile would have to agree with
   it on every box. For the same reason PhotoSwipe draws no stand-in box of its own,
   which would sit behind the decoded image, doubling its shadow, until PhotoSwipe
   removed it a second later. The opening's fiber owns image preparation, the
   PhotoSwipe instance and any temporary URL. Rendering waits for preparation to
   finish or for the opening to be interrupted by a close or replacement.
   An image opened from inside a popover, such as a draft's attachment in the page
   comment card, leaves that popover and its draft standing beneath the viewer
   (layer-stack.js, `showNativeLayer`). A queued close from an earlier opening leaves a
   reopened viewer's image and focus intact.

   Previous and Next step through the images the viewer opens, in reading order and
   wrapping at the ends, and so do Left and Right while the image is at its fit. An
   image on the page steps through the page's images, and one in a thread or a draft
   through that thread's or draft's. An image the browser doesn't draw, such as one in
   a closed disclosure, is skipped. So a pair's After follows its Before, and the
   page's figures and the captures in its tables follow in the order the reader meets
   them. Enlarged past its fit, an image pans under Left and Right instead, as
   PhotoSwipe pans it. A step keeps the image on screen, with its caption and place,
   until the next image has decoded, so the stage never stands empty between two
   images, and a later press drops a step whose image hasn't shown. Closing the viewer
   returns the user to the image on screen.

   Each image the viewer shows takes a PhotoSwipe of its own, rather than a slide in
   one PhotoSwipe that holds the whole walk. A slide needs its image's size before it
   shows, which the viewer learns only by decoding the image, since an SVG may state
   none, and a drawing has no URL until it is encoded. A slide whose image hasn't
   loaded yet would show an empty stage, and the walk would have to follow the page
   as revisions change it. */

import { describeFailure } from "../lib/exception.js";
import {
  PAGE_ROOT,
  isOfflineMediaUrl,
  offlineInteractive,
  pageUrl,
  runtimeResource,
} from "../state/context.js";
import { inBaseLayer } from "../base/base-layer.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { MESSAGE_BODY, authorWrote, inUi } from "../base/ui-marks.js";
import { watchArrivals } from "../dom/arrivals.js";
import { PRESSES } from "../dom/control-selectors.js";
import { handBack, closeLayer, openLayer, openerOf } from "../dom/focus-layers.js";
import { focusDestination, focused } from "../dom/focus.js";
import { claimReachStop, releaseReachStop } from "../dom/focus.js";
import { closeControl } from "../dom/widget-elements.js";
import { offer, offerAction } from "../lib/controls.js";
import { cycledRow } from "../dom/keyboard/bindings.js";
import { pageScope } from "../dom/keyboard/register.js";
import { keys } from "../dom/keyboard/scopes.js";
import { nativeLayers, showNativeLayer, closeNativeLayer } from "../dom/layer-stack.js";
import { keeps, keepsHidden, keepsText } from "../lib/keeps.js";
import { byRenderedOrder, closestAcross } from "../lib/shadow-tree.js";
import { setChildren } from "../dom/dom-children.js";
import { motionPlays } from "../dom/motion.js";
import { reachSurface } from "../dom/reach.js";
import { motionTime } from "../lib/motion-timing.js";
import { pageQueryAll, says } from "../readings/passages.js";
import { plainPress } from "../lib/keys.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { createStateAtom, readAtom, type AtomRead } from "../base/state-atom.js";
import { holdRendering } from "../base/rendering.js";
import { documentChangesAtom } from "../state/semantic-state.js";
import { pageFiling } from "./thread/placement.js";
import { THREAD } from "./thread/selectors.js";
import { Effect, Exit } from "/vendor/effect-ui.js";
import type PhotoSwipe from "/vendor/photoswipe.esm.js";

// Page media is whatever a reference names under this directory. The name a file there
// takes is the server's (Python's `schema.MEDIA_DIGEST`), which answers no other, so the
// browser reads a reference by its directory, as Python's own readings do, and leaves the
// name to the server.
const CANONICAL_MEDIA_ROOT = "/media/";
export const ATTACHED_IMAGE_ALT = "Attached image";
const ATTACHED_IMAGE = String.raw`!\[${ATTACHED_IMAGE_ALT}\]\((${CANONICAL_MEDIA_ROOT}[^\s)]+)\)`;
const ATTACHED_MEDIA = new RegExp(ATTACHED_IMAGE, "g");
const MEDIA_SUFFIX = new RegExp(
  `(?:^|\\n\\n)${ATTACHED_IMAGE}(?:\\n\\n${ATTACHED_IMAGE})*(?![\\s\\S])`,
);

export const isCanonicalMediaUrl = (href: string) =>
  href.startsWith(CANONICAL_MEDIA_ROOT);

export const scopedMediaUrl = (href: string) =>
  offlineInteractive ? runtimeResource(href) : new URL(pageUrl(href.slice(1))).pathname;

const MEDIA_ZOOM = RUNTIME_PAINT_ATTRIBUTE.mediaZoom;

const pageMediaOrigin = () =>
  PAGE_ROOT
    ? new URL("media/", PAGE_ROOT).href
    : new URL(CANONICAL_MEDIA_ROOT, document.baseURI).href;

/** Whether `url` addresses a file in this page's `/media/` directory across served,
 * subpath-hosted, and offline interactive deliveries. */
const isPageMediaUrl = (url: string): boolean => {
  if (!url) return false;
  if (offlineInteractive) return isOfflineMediaUrl(url);
  try {
    const resolved = new URL(url, document.baseURI).href;
    const prefix = pageMediaOrigin();
    return resolved.startsWith(prefix) && resolved.length > prefix.length;
  } catch {
    return false;
  }
};

/** Whether `node` is a standalone authored `/media/…` image that opens the media viewer
 * directly: not inside or acting as a press (`PRESSES`, which includes `img[usemap]`),
 * not widget-generated or chrome, and not decorative (`alt=""` or `aria-hidden="true"`). */
export const isZoomableImage = (node: unknown): node is HTMLImageElement => {
  if (!(node instanceof HTMLImageElement)) return false;
  if (!node.getAttribute("src")?.trim()) return false;
  if (node.hasAttribute("alt") && node.getAttribute("alt")!.trim() === "") return false;
  if (closestAcross(node, '[aria-hidden="true"]')) return false;
  if (!authorWrote(node)) return false;
  if (closestAcross(node, PRESSES)) return false;
  return isPageMediaUrl(node.currentSrc || node.src);
};

export function readAttachedMedia(value: string) {
  const suffix = MEDIA_SUFFIX.exec(value);
  if (!suffix) return { text: value, paths: [] };
  return {
    text: value.slice(0, suffix.index),
    paths: [...suffix[0].matchAll(ATTACHED_MEDIA)].flatMap((image) => image.slice(1)),
  };
}

export function writeAttachedMedia(text: string, paths: readonly string[]) {
  if (!paths.length) return text;
  const images = paths.map((path) => `![${ATTACHED_IMAGE_ALT}](${path})`).join("\n\n");
  if (!text) return images;
  return text + "\n\n" + images;
}

const viewerClose = closeControl({ name: "Close image preview" });

const viewerZoom = offerAction("word", "lf-media-viewer-zoom", "100%");

// The file itself, which the head offers while the viewer shows one with a URL of its
// own: not a drawing, whose pixels exist only as this opening's temporary URL.
const viewerOriginal = offer(
  "a",
  "lf-media-viewer-original",
  "Original",
  undefined,
  true,
);
viewerOriginal.target = "_blank";
viewerOriginal.rel = "noopener";

// Where the open image stands among those a step reaches, between the presses that
// step, which the head shows while there is more than one. The place holds the room of
// its widest count, so neither press moves as the count changes, and says "2/8", as a
// thread card's head does, since " of " left a phone's head no room for its title. A
// listener hears each step's image and place from a live region inside the dialog,
// since the modal hides Leaf's page-wide one.
const viewerPrevious = offerAction("symbol", "lf-media-viewer-step", "Previous image", {
  action: "previous",
});
const viewerNext = offerAction("symbol", "lf-media-viewer-step", "Next image", {
  action: "next",
});
const viewerPlaceWords = document.createElement("span");
const viewerPlace = document.createElement("span");
viewerPlace.className = "lf-media-viewer-place";
viewerPlace.append(viewerPlaceWords);
const viewerSteps = document.createElement("div");
viewerSteps.className = "lf-media-viewer-steps";
viewerSteps.append(viewerPrevious, viewerPlace, viewerNext);
const viewerSaid = document.createElement("span");
viewerSaid.className = "lf-quiet";
viewerSaid.setAttribute("aria-live", "polite");

const viewerActions = document.createElement("div");
viewerActions.className = "lf-media-viewer-actions";
const viewerHead = document.createElement("div");
viewerHead.className = "lf-media-viewer-head";
viewerHead.append(
  Object.assign(document.createElement("strong"), {
    id: "lf-media-viewer-title",
    className: "lf-dialog-title",
    textContent: "Image preview",
  }),
  viewerActions,
);

const stage = document.createElement("div");
stage.className = "lf-media-viewer-stage";
const caption = document.createElement("p");
caption.className = "lf-media-viewer-caption";
caption.toggleAttribute("data-lf-scroll", true);
// A long description scrolls in the caption, which the viewer keeps for good.
reachSurface(caption);

// What the stage says in the image's place, as while a drawing is encoded.
const stageSays = (words: string) =>
  stage.replaceChildren(
    Object.assign(document.createElement("p"), { textContent: words }),
  );

// The open image's PhotoSwipe, whether a press of zoom would change what it shows,
// whether the image pans under the arrows, as PhotoSwipe's keys read it
// (`isPannable`), and what the image on screen was opened from, which the viewer's
// rows read through `get`. Its opening, its preparation and its zoom events write them.
const inspector = createStateAtom<PhotoSwipe | null>(null);
const zoomable = createStateAtom(false);
const pannable = createStateAtom(false);
const shown = createStateAtom<Element | null>(null);

function showZoom(enlarged: boolean) {
  keepsText(viewerZoom, enlarged ? "Fit" : "100%");
  keeps(viewerZoom, "aria-label", enlarged ? "Fit image" : "Zoom to actual size");
}
// The button's availability is painted before the atom moves, since the key reading
// that hears the atom reads the button's `aria-disabled` as it stands then, and nothing
// reads it again when only the attribute changes.
const setZoomable = (next: boolean) => {
  keeps(viewerZoom, "aria-disabled", next ? null : "true");
  zoomable.set(next);
};
setZoomable(false);
const readZoom = (slide: PhotoSwipe["currSlide"]) =>
  setZoomable(
    Boolean(
      slide &&
      (slide.zoomLevels.initial < 1 ||
        Math.abs(slide.currZoomLevel - slide.zoomLevels.initial) > 0.01),
    ),
  );
let loading: Promise<typeof PhotoSwipe> | null = null;
// The opening whose image is on screen, and a step's opening until its image shows.
let showing: (() => void) | null = null;
let preparing: (() => void) | null = null;
// The image the last press asked for, from which the next step counts, even before it
// shows.
let requested: Element | null = null;

function imageTools() {
  if (!loading) {
    loading = import("/vendor/photoswipe.esm.js").then(
      ({ default: PhotoSwipe, styles }) => {
        const style = document.createElement("style");
        // Layered, as a dependency's defaults are, so the chrome's guard rolls back to
        // them rather than past them (styles/chrome-guard.css).
        style.textContent = inBaseLayer(styles);
        // The authored head is replaced on revision; the viewer owns these styles.
        mediaViewer.append(style);
        return PhotoSwipe;
      },
    );
  }
  return loading;
}

function presentViewer(model: { url: string } | null) {
  if (model) keeps(viewerOriginal, "href", model.url);
  setChildren(viewerActions, [
    viewerSteps,
    ...(model ? [viewerOriginal] : []),
    viewerZoom,
    viewerClose,
  ]);
}

export const mediaViewer = document.createElement("dialog");
mediaViewer.id = "lf-media-viewer";
mediaViewer.className = "lf-ui lf-media-viewer";
mediaViewer.setAttribute("closedby", "any");
mediaViewer.setAttribute("aria-labelledby", "lf-media-viewer-title");
mediaViewer.append(viewerHead, stage, caption, viewerSaid);
presentViewer(null);

const closeViewer = () => closeLayer(() => closeNativeLayer(mediaViewer));
viewerClose.addEventListener("click", closeViewer);
viewerZoom.addEventListener("click", () => {
  if (zoomable.peek()) inspector.peek()?.toggleZoom();
});
viewerPrevious.addEventListener("click", () => step(-1));
viewerNext.addEventListener("click", () => step(1));
// Left and Right step while the image stands at its fit, and pan it once enlarged.
const steps = (get: AtomRead) => !get(pannable.atom) && get(gallery).length > 1;

keys(
  mediaViewer,
  "Image preview",
  [
    {
      id: "image.close",
      keys: ["Escape"],
      title: "close image",
      control: viewerClose,
    },
    {
      id: "image.zoom",
      keys: ["z"],
      title: "zoom / fit",
      control: viewerZoom,
      when: (get) => get(zoomable.atom),
    },
    {
      id: "image.previous",
      keys: ["ArrowLeft"],
      title: "previous image",
      control: viewerPrevious,
      when: steps,
    },
    {
      id: "image.next",
      keys: ["ArrowRight"],
      title: "next image",
      control: viewerNext,
      when: steps,
    },
    {
      id: "image.pan",
      keys: ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"],
      title: "pan image",
      repeat: true,
      when: (get) => get(pannable.atom),
      // PhotoSwipe owns the native key's directional panning.
    },
  ],
  // While the viewer stands among the browser's layers.
  { when: (get) => nativeLayers(get).some(({ root }) => root === mediaViewer) },
);

// A capture in a table cell is named by the heads it stands under and beside, since a
// table of captures labels each axis once rather than each frame (authoring-evidence.md,
// "Source files and media"). Heads are read where they stand rather than where they
// come in the markup: a column head is a heading of the cell's own table across the
// cell's middle and above it, and a row head a `scope="row"` heading level with its
// middle and before it in the reading direction. So a spanning head names every cell
// under it, a two-row header names a cell twice, outer first, and a header row written
// without `<thead>` still counts. Each head reads as what it says, which leaves out a
// comment's mark the paint pass wrote into it.
const cellHeads = (from: Element) => {
  const cell = from.closest("td");
  if (!cell) return "";
  const table = cell.closest("table");
  if (!table) return "";
  const box = cell.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  const rtl = getComputedStyle(table).direction === "rtl";
  const columns = [];
  const rows = [];
  for (const head of table.querySelectorAll("th")) {
    if (head.closest("table") !== table) continue;
    const at = head.getBoundingClientRect();
    if (head.matches('[scope="row"]')) {
      const before = rtl ? at.left >= box.right - 1 : at.right <= box.left + 1;
      if (before && at.top <= y && y < at.bottom) rows.push(head);
    } else if (at.bottom <= box.top + 1 && at.left <= x && x < at.right)
      columns.push(head);
  }
  // A header row repeated before a later section stands above the capture twice.
  return [
    ...new Set([...columns, ...rows].map((head) => says(head)).filter(Boolean)),
  ].join(" · ");
};

function retirePreview() {
  preparing?.();
  showing?.();
  preparing = showing = null;
}

// What a press opens the viewer from: an inspection press a message or a draft draws,
// a link to its own image, or a standalone image.
const INSPECTS =
  ".lf-media-open[data-lf-media-url], .lf-media-open[data-lf-media-canvas]";
const OPENS = `${INSPECTS}, a[href]:has(img), img[src]`;

// What the viewer shows for a press on `el`, or null where the press keeps its own
// meaning, as a link to another destination does.
const openingOf = (
  el: Element,
): { source: string | HTMLCanvasElement; alt: string } | null => {
  if (el.matches(INSPECTS)) {
    const source =
      (el.hasAttribute("data-lf-media-canvas") && el.querySelector("canvas")) ||
      el.getAttribute("data-lf-media-url");
    if (!source) throw new Error("Image inspection needs a canvas or image URL");
    return {
      source,
      alt:
        el.getAttribute("data-lf-media-alt") || el.querySelector("img")?.alt || "Image",
    };
  }
  if (el instanceof HTMLAnchorElement) {
    // Only an image link to its own file opens inspection.
    const image = el.querySelector("img");
    return image &&
      !el.hasAttribute("download") &&
      (el.href === image.src || el.href === image.currentSrc)
      ? { source: el.href, alt: image.alt || "Image" }
      : null;
  }
  return isZoomableImage(el)
    ? { source: el.currentSrc || el.src, alt: el.alt || "Image" }
    : null;
};

// Where `el` opens the viewer from: the page, or the one thread or draft it stands in,
// so a thread drawn twice, on the page and in the panel, steps within the copy the
// reader opened. A message's body reads as its writer's words, but stands in Leaf's.
const DRAFT_MEDIA = ".lf-composer-media";
const surfaceOf = (el: Element) =>
  !inUi(el) && !closestAcross(el, MESSAGE_BODY)
    ? document
    : closestAcross(el, `${THREAD}, ${DRAFT_MEDIA}`);

// Whether the browser draws what a press on `el` shows: its picture, since a link may
// draw no box of its own around one.
const drawn = (el: Element) =>
  (el instanceof HTMLImageElement
    ? el
    : (el.querySelector("img, canvas") ?? el)
  ).checkVisibility({ visibilityProperty: true });

// The images a step from `from` reaches, in reading order: each the viewer opens from
// where `from` stands that the browser draws. An image no such reading finds, as in a
// shadow tree Leaf doesn't read, stands alone, and one a revision took off the page
// steps back into the page's.
const stepsFrom = (from: Element) => {
  const surface = surfaceOf(from);
  if (!surface) return [from];
  const all = byRenderedOrder(
    pageQueryAll(OPENS).filter(
      (el) => surfaceOf(el) === surface && openingOf(el) !== null && drawn(el),
    ),
    (el) => el,
  );
  return from.isConnected && !all.includes(from) ? [from] : all;
};

// The images a step from the one on screen reaches, read once each time the page or
// the image on screen changes, for the count, the rows and the step alike.
const gallery = pageFiling((get) => {
  const from = get(shown.atom);
  return from ? stepsFrom(from) : [];
});

// The head's place among those images, while there is more than one, and its words
// for a listener.
function paintPlace() {
  const all = readAtom(gallery);
  const at = all.indexOf(shown.peek()!) + 1;
  keepsHidden(viewerSteps, all.length < 2);
  keepsText(viewerPlaceWords, at ? `${at}/${all.length}` : "");
  keeps(viewerPlace, "data-lf-room", `${all.length}/${all.length}`);
  return at && all.length > 1 ? `Image ${at} of ${all.length}` : "";
}
documentRuntime.registry.subscribe(gallery, () => {
  if (shown.peek()) paintPlace();
});

// Opens the image `by` steps from the one last asked for, wrapping at the ends; from
// an image a revision replaced, it enters at the first or the last.
function step(by: 1 | -1) {
  const from = requested ?? shown.peek();
  if (!from) return;
  const to = cycledRow(readAtom(gallery), from, by);
  if (to && to !== from) open(to);
}

// A step's opening: what its head says once its image can show, and the hand-over
// that retires the opening on screen once it does.
type Replacing = {
  readonly present: (url: string | null) => void;
  readonly shows: () => void;
};

// Only the opening that owns this fiber can continue past encoding or decoding.
const preparePreview = Effect.fnUntraced(function* (
  source: string | HTMLCanvasElement,
  alt: string,
  replacing: Replacing | null,
) {
  // A step that can't show its image says why in the place of the one before.
  const fallsShort = (url: string | null) => {
    replacing?.present(url);
    replacing?.shows();
  };
  let url: string;
  if (source instanceof HTMLCanvasElement) {
    const blob = yield* Effect.tryPromise({
      try: async () => {
        // Native encoding snapshots the pixels at this press.
        const encoded = await new Promise<Blob | null>((resolve) =>
          source.toBlob(resolve),
        );
        if (!encoded) throw new Error("the drawing could not be encoded");
        return encoded;
      },
      catch: describeFailure,
    }).pipe(
      Effect.catch((message) =>
        Effect.sync(() => {
          fallsShort(null);
          stageSays(`Image preview unavailable: ${message}.`);
          return null;
        }),
      ),
    );
    if (!blob) return;
    url = yield* Effect.acquireRelease(
      Effect.sync(() => URL.createObjectURL(blob)),
      (temporaryUrl) => Effect.sync(() => URL.revokeObjectURL(temporaryUrl)),
    );
    if (!replacing) presentViewer({ url });
  } else url = source;

  const probe = Object.assign(document.createElement("img"), { src: url, alt: "" });
  const probing = document.createElement("span");
  probing.className = "lf-media-viewer-probe";
  probing.append(probe);
  // The probe stands in the stage while it holds no image, which the stage's backdrop
  // then stands in for (chrome.css), and beside a step's standing image otherwise.
  if (replacing) mediaViewer.append(probing);
  else stage.replaceChildren(probing);
  yield* Effect.addFinalizer(() => Effect.sync(() => probing.remove()));
  const tools = yield* Effect.tryPromise({
    try: () => Promise.all([imageTools(), probe.decode()]),
    catch: describeFailure,
  }).pipe(
    Effect.catch((message) =>
      Effect.sync(() => {
        fallsShort(url);
        keepsText(
          caption,
          `Image preview unavailable: ${message}. Open Original to see the file.`,
        );
        keepsHidden(caption, false);
        return null;
      }),
    ),
  );
  if (!tools) return;
  const [PhotoSwipe] = tools;
  // In a 1px column an image keeps a width its file states; one that states none
  // (an SVG with only a viewBox, or Mermaid's percentage width) narrows to the
  // column, and its natural size is a stand-in of its shape at 300px. Such an
  // image takes the size that covers the screen in either orientation, so it fits
  // below 100% in any window and zooms past its fit.
  const { naturalWidth: width, naturalHeight: height } = probe;
  const cover =
    Math.max(window.screen.width, window.screen.height) / Math.min(width, height);
  const size =
    probe.getBoundingClientRect().width > 1
      ? { width, height }
      : { width: width * cover, height: height * cover };
  // The head's words first, since they size the stage the image fits.
  replacing?.present(url);
  probing.remove();
  const current = new PhotoSwipe({
    dataSource: [{ src: url, alt, ...size }],
    appendToEl: mediaViewer,
    paddingFn: (viewport) => {
      const box = stage.getBoundingClientRect();
      const inset = getComputedStyle(stage);
      return {
        top: box.top + parseFloat(inset.paddingTop),
        right: viewport.x - box.right + parseFloat(inset.paddingRight),
        bottom: viewport.y - box.bottom + parseFloat(inset.paddingBottom),
        left: box.left + parseFloat(inset.paddingLeft),
      };
    },
    secondaryZoomLevel: 1,
    close: false,
    zoom: false,
    counter: false,
    arrowPrev: false,
    arrowNext: false,
    trapFocus: false,
    returnFocus: false,
    escKey: false,
    // The native dialog owns its opening and closing. Zoom alone animates.
    showHideAnimationType: "none",
    zoomAnimationDuration: !motionPlays() ? 0 : motionTime("--lf-motion-fold"),
    clickToCloseNonZoomable: false,
    bgClickAction: "close",
    tapAction: "zoom",
  });
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      // A step's image has already taken the inspector over.
      if (inspector.peek() === current) {
        inspector.set(null);
        setZoomable(false);
      }
      // PhotoSwipe also signals close when Leaf disposes it. Remove that callback
      // before destruction, and leave an in-progress PhotoSwipe close to itself.
      current.off("close", closeViewer);
      current.element?.remove();
      if (!current.isDestroying) current.destroy();
    }),
  );
  inspector.set(current);
  current.addFilter("useContentPlaceholder", () => false);
  current.on("keydown", (event) => {
    // PhotoSwipe owns only native panning in the active viewer. Leaf owns zoom,
    // cancellation and scopes, and Tab stays the browser's. Its document
    // listener must never act behind a newer layer or reinterpret text typed there.
    const key = event.originalEvent;
    if (
      key.defaultPrevented ||
      !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(key.key) ||
      nativeLayers().at(-1)?.root !== mediaViewer ||
      !(key.target instanceof Node && mediaViewer.contains(key.target))
    )
      event.preventDefault();
  });
  current.on("close", closeViewer);
  current.on("zoomPanUpdate", ({ slide }) => {
    showZoom(slide.currZoomLevel > slide.zoomLevels.initial + 0.01);
    pannable.set(slide.isPannable());
    readZoom(slide);
  });
  current.init();
  // Modality belongs to the containing native dialog, not a second ARIA dialog.
  const root = current.element;
  if (!root) throw new Error("PhotoSwipe did not create its image inspection surface");
  root.removeAttribute("role");
  root.removeAttribute("aria-modal");
  readZoom(current.currSlide);
  // Both stand only within this task, so no frame shows the stage between them.
  replacing?.shows();
});

const open = (from: Element, opening = openingOf(from)) => {
  if (!opening) return;
  const { source, alt } = opening;
  const canvas = source instanceof HTMLCanvasElement;
  // An image on screen stands until the next can take its place, and a step not yet
  // shown gives way to a later one.
  const stepping = mediaViewer.open && inspector.peek() !== null;
  if (stepping) preparing?.();
  else retirePreview();
  preparing = null;
  requested = from;
  const figureCaption = from.closest("figure")?.querySelector("figcaption");
  const description =
    from.getAttribute("data-lf-media-caption") ||
    (figureCaption && says(figureCaption)) ||
    cellHeads(from);
  // The head, the return target and the place follow the image on screen.
  const present = (url: string | null) => {
    openLayer(mediaViewer, from);
    shown.set(from);
    const place = paintPlace();
    presentViewer(url === null ? null : { url });
    keepsText(caption, description);
    keepsHidden(caption, !description);
    showZoom(false);
    pannable.set(false);
    if (stepping)
      keepsText(viewerSaid, [place, description || alt].filter(Boolean).join(": "));
  };
  if (!stepping) {
    present(canvas ? null : source);
    if (canvas) stageSays("Preparing image…");
    else stage.replaceChildren();
  }
  if (!mediaViewer.open) {
    showNativeLayer(mediaViewer, { source: from });
    focusDestination(viewerClose, "move");
  }
  if (!mediaViewer.open) return;
  let stop = () => {};
  const shows = () => {
    if (preparing === stop) preparing = null;
    const before = showing;
    showing = stop;
    before?.();
  };
  // A painted image still owns its renderer and URL. Only preparation holds rendering.
  stop = documentRuntime.fork(
    Effect.scoped(
      Effect.acquireUseRelease(
        Effect.sync(holdRendering),
        () => preparePreview(source, alt, stepping ? { present, shows } : null),
        (release, exit) =>
          Effect.sync(() => release(Exit.hasInterrupts(exit) ? "cancel" : "settle")),
      ).pipe(Effect.andThen(Effect.never)),
    ),
    "image preview",
  );
  if (stepping) preparing = stop;
  else showing = stop;
};

// The native close announcement precedes the queued focus return. Retire the
// opening here so a pending decode cannot paint between those events.
mediaViewer.addEventListener("beforetoggle", (event) => {
  if (event.newState === "closed") retirePreview();
});
mediaViewer.addEventListener("close", () => {
  if (mediaViewer.open) return;
  const origin = openerOf(mediaViewer);
  openLayer(mediaViewer, null);
  closeLayer(
    () => {
      stage.replaceChildren();
      requested = null;
      shown.set(null);
      paintPlace();
      keepsText(viewerSaid, "");
      presentViewer(null);
    },
    origin && (() => handBack(origin)),
  );
});

/** Give standalone `/media/…` images keyboard reach (`tabindex="0"` and Enter to open
 * the media viewer) and paint `data-lf-media-zoom` while keeping native `img` role. */
export function watchMediaImages() {
  const sync = (node: Element) => {
    if (!(node instanceof HTMLImageElement)) return;
    if (isZoomableImage(node)) {
      keeps(node, MEDIA_ZOOM, "");
      claimReachStop(node);
    } else {
      keeps(node, MEDIA_ZOOM, null);
      releaseReachStop(node);
    }
  };
  watchArrivals("img[src]", ["src", "alt", "aria-hidden", "usemap"], {
    arrive: sync,
    leave: (node) => {
      if (!(node instanceof HTMLImageElement)) return;
      keeps(node, MEDIA_ZOOM, null);
      releaseReachStop(node);
    },
  });
  const imageOn = (node: Element | null): HTMLImageElement | null =>
    isZoomableImage(node) ? node : null;
  pageScope("image", {
    title: "On an image",
    root: (get) => focused(get),
    at: (get) => {
      get(documentChangesAtom);
      return Boolean(imageOn(focused(get)));
    },
    when: (get) => {
      get(documentChangesAtom);
      return pageQueryAll("img[src]").some(isZoomableImage);
    },
    rows: [
      {
        id: "image.open",
        keys: ["Enter"],
        title: "open image preview",
        // Touch taps the image directly.
        touch: false,
        run: () => {
          const image = imageOn(focused(readAtom));
          if (image) open(image);
        },
      },
    ],
  });
}

document.addEventListener("click", (event) => {
  // Startup seats the viewer in the chrome after this module loads; until then a
  // press keeps the link's own destination.
  if (event.defaultPrevented || !plainPress(event) || !mediaViewer.isConnected) return;
  // The path ends at the document and the window, and an element whose id is
  // `matches` puts an object at `window.matches`, so only elements are asked.
  const path = event
    .composedPath()
    .filter((node): node is Element => node instanceof Element);
  // An inspection press, else a link, which keeps its destination unless it leads to
  // its own image, else a standalone image.
  const origin =
    path.find((node) => node.matches(INSPECTS)) ??
    path.find((node) => node instanceof HTMLAnchorElement) ??
    path.find(isZoomableImage);
  const opening = origin && openingOf(origin);
  if (!opening) return;
  event.preventDefault();
  open(origin, opening);
});
