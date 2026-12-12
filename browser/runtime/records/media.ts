/* User-supplied media from draft to full-image inspection.

   The draft and event log keep one representation: ordinary Markdown naming immutable
   page media. A composer projects appended generated image blocks as thumbnails beside
   its text field, then materializes the same Markdown again when its visible words
   change or Send reads the draft. Each appended block carries its own two-newline
   separator; removing that suffix preserves every newline the user wrote.
   Draft, sent-message, and authored links to their own image open one native modal
   viewer. A local drawing supplies its frozen canvas pixels at the press; its
   temporary image URL belongs only to that opening, never to the durable draft.
   An authored figure caption, an inspection link's explicit caption, or a table cell's
   column and row heads stay outside the image in a readable footer; alt text stays with
   the image. Links to other destinations and modified link presses keep their authored
   meaning. The document declares its public page root because a website module may
   live under an immutable release URL shared with a sample. All three resolve the same
   canonical `/media/…` text without rewriting durable content.

   An opening is state (`viewerOpening`): the press the image opened from, what it
   shows and the place it opened on. The document's root draws `MediaViewer` for each
   opening (document-root.js), a `<dialog>` that stands open while it is drawn, as the
   command reference does (panel/page-keys/command-reference.js). Its Model is the
   image the last press asked for, the image on screen and what the head says of it,
   and the image's zoom. PhotoSwipe supplies zoom, pan and touch gestures on demand, in
   a Mount on a node of the viewer's own (`Inspect`), which owns image preparation, each
   PhotoSwipe and any temporary URL. The image first appears in PhotoSwipe, once its
   module has loaded and the image has decoded, since PhotoSwipe needs the image's size
   up front; a second renderer shown meanwhile would have to agree with it on every
   box. For the same reason PhotoSwipe draws no stand-in box of its own, which would sit
   behind the decoded image, doubling its shadow, until PhotoSwipe removed it a second
   later. Preparation holds rendering until it finishes, or a newer image or the
   viewer's close interrupts it. An image opened from inside a popover closes that
   popover, as any modal dialog's opening does.

   Every way out closes the dialog by its draw. Escape, Close, a press outside the image
   and the platform's close request, such as Android's back, then return the user to the
   image on screen (`DismissViewer`). The viewer belongs to the place it opened
   on, so a navigation that moves the user elsewhere, as the browser's Back, ends the
   opening as it commits and leaves the user to the navigation (records/dialog-opening.js).
   The dialog's `close` event, whether the viewer closed it or the browser did, ends the
   opening.

   Previous and Next step through the images the viewer opens, in reading order and
   wrapping at the ends, and so do Left and Right while the image is at its fit. An
   image on the page steps through the page's images, and one in a thread or a draft
   through that thread's or draft's (`Gallery`), read again as the page changes. An
   image the browser doesn't draw, such as one in a closed disclosure, is skipped. So a
   pair's After follows its Before, and the page's figures and the captures in its
   tables follow in the order the reader meets them. Enlarged past its fit, an image
   pans under Left and Right instead, as PhotoSwipe pans it. A step keeps the image on
   screen, with its caption and place, until the next image has decoded, so the stage
   never stands empty between two images, and a later press drops a step whose image
   hasn't shown.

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
import { chromeRoot } from "../base/chrome.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { MESSAGE_BODY, authorWrote, inUi } from "../base/ui-marks.js";
import { watchArrivals } from "../dom/arrivals.js";
import { PRESSES } from "../dom/control-selectors.js";
import { handBack, layerLanding } from "../dom/focus-layers.js";
import { focused } from "../dom/focus.js";
import { claimReachStop, releaseReachStop } from "../dom/focus.js";
import { actionPress, offerAttributes, pressAttributes } from "../lib/controls.js";
import { cycledRow } from "../dom/keyboard/bindings.js";
import { pageScope } from "../dom/keyboard/register.js";
import { DeclareKeys, type DrawnScope } from "../dom/keyboard/scopes.js";
import { nativeLayers } from "../dom/layer-stack.js";
import { keeps } from "../lib/keeps.js";
import { byRenderedOrder, closestAcross } from "../lib/shadow-tree.js";
import { motionPlays } from "../dom/motion.js";
import { motionTime } from "../lib/motion-timing.js";
import { pageQueryAll, says } from "../readings/passages.js";
import { plainPress } from "../lib/keys.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { readAtom } from "../base/state-atom.js";
import { holdRendering } from "../base/rendering.js";
import { documentChangesAtom } from "../state/semantic-state.js";
import { THREAD } from "./thread/selectors.js";
import { EntryPlaceSchema, handOn, keepPlace, placeHere } from "./dialog-opening.js";
import { elementRef, noop, strictRef } from "../lib/effect-helpers.js";
import {
  Atom,
  Command as UiCommand,
  Component,
  Effect,
  Exit,
  FiberHandle,
  Html,
  HtmlCommand,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Scope,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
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

// ---------------------------------------------------------------------------
// What a press opens
// ---------------------------------------------------------------------------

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

// The image a press on `from` opens, with the words the viewer's foot says of it, or
// null where the press keeps its own meaning.
const imageOf = (from: Element) => {
  const opening = openingOf(from);
  if (!opening) return null;
  const figureCaption = from.closest("figure")?.querySelector("figcaption");
  return {
    from,
    ...opening,
    caption:
      from.getAttribute("data-lf-media-caption") ||
      (figureCaption && says(figureCaption)) ||
      cellHeads(from),
  };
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

// The images a step from `from` reaches, read again each time the page changes, for
// the place, the keys and the step alike.
const galleryOf = Atom.family((from: Element) =>
  Atom.make((get) => {
    get(documentChangesAtom);
    return stepsFrom(from);
  }),
);
const Gallery = UiAtom.family(galleryOf, { name: "MediaViewer.gallery" });

// ---------------------------------------------------------------------------
// An opening
// ---------------------------------------------------------------------------

const ElementRefSchema = elementRef();
const SourceSchema = strictRef<string | HTMLCanvasElement>(
  (value): value is string | HTMLCanvasElement =>
    typeof value === "string" || value instanceof HTMLCanvasElement,
);
// An image the viewer shows: the press it opened from, its URL or a drawing's canvas,
// its alt text and the words the foot says of it.
const ImageSchema = Schema.Struct({
  from: ElementRefSchema,
  source: SourceSchema,
  alt: Schema.String,
  caption: Schema.String,
});
type Image = typeof ImageSchema.Type;

const ViewerOpeningSchema = Schema.Struct({
  key: Schema.Number,
  image: ImageSchema,
  place: EntryPlaceSchema,
});
export type ViewerOpening = typeof ViewerOpeningSchema.Type;

/** The viewer's opening while it stands open, null while it doesn't. The document's
 *  root draws `MediaViewer` from it (document-root.js). */
export const viewerOpening = Atom.make<ViewerOpening | null>(null).pipe(Atom.keepAlive);

// Open the viewer on what a press on `from` shows, each opening a viewer of its own.
const openViewer = (image: Image) =>
  documentRuntime.registry.update(viewerOpening, (current) => ({
    key: (current?.key ?? 0) + 1,
    image,
    place: placeHere(),
  }));

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

// An image the viewer was asked for, by how many it has been asked for in this
// opening.
const AskedSchema = Schema.Struct({ step: Schema.Number, image: ImageSchema });
// Why the image on screen can't show, and where the viewer says so: the stage, where a
// drawing couldn't be encoded, or the foot, where the file couldn't be read.
const FailureSchema = Schema.Struct({
  where: Schema.Literals(["stage", "caption"]),
  words: Schema.String,
});

const MediaViewerModel = Schema.Struct({
  // The image the last press asked for, from which the next step counts, even before
  // it shows.
  asked: AskedSchema,
  // The image on screen, its file's URL once it has one, and why it can't show, where
  // it can't. The head, the foot and the return target follow it.
  shown: Schema.Struct({
    step: Schema.Number,
    image: ImageSchema,
    url: Schema.NullOr(Schema.String),
    failure: Schema.NullOr(FailureSchema),
  }),
  // Whether PhotoSwipe shows an image yet.
  ready: Schema.Boolean,
  // Whether the image is enlarged past its fit, whether a press of zoom would change
  // what it shows, whether it pans under the arrows, and how many presses of zoom the
  // viewer has asked of PhotoSwipe.
  zoom: Schema.Struct({
    enlarged: Schema.Boolean,
    zoomable: Schema.Boolean,
    pannable: Schema.Boolean,
    asked: Schema.Number,
  }),
  // What a listener hears of a step's image, from a live region inside the dialog,
  // since the modal hides Leaf's page-wide one.
  said: Schema.String,
  // Set once the viewer closes, so the dialog leaves the top layer in that draw.
  closing: Schema.Boolean,
});
type Model = typeof MediaViewerModel.Type;

const MediaViewerMessage = UiSchema.TaggedEnum({
  // Previous or Next, by a press or an arrow.
  Stepped: { by: Schema.Literals([-1, 1]) },
  // The image a step asked for.
  Asked: { image: ImageSchema },
  // A drawing's image has its temporary URL.
  HasUrl: { step: Schema.Number, url: Schema.String },
  // PhotoSwipe shows the image asked for as `step`.
  Shown: { step: Schema.Number, url: Schema.String },
  // The image asked for as `step` can't show.
  Failed: {
    step: Schema.Number,
    url: Schema.NullOr(Schema.String),
    failure: FailureSchema,
  },
  Zoomed: {
    enlarged: Schema.Boolean,
    zoomable: Schema.Boolean,
    pannable: Schema.Boolean,
  },
  PressedZoom: {},
  // Escape, Close, a press outside the image, the platform's close request, or
  // PhotoSwipe's own close.
  Dismissed: {},
  // The dialog closed: by the viewer, or by the browser itself.
  Closed: {},
});
type Msg = (typeof MediaViewerMessage)["Type"];

const MediaViewerEvents = UiSchema.TaggedEnum({ RequestedClose: {} });

const DialogRef = Html.ref("MediaViewer.dialog", "dialog");
const StageRef = Html.ref("MediaViewer.stage", "div");
const CloseRef = Html.ref("MediaViewer.close", "button");
const ZoomRef = Html.ref("MediaViewer.zoom", "button");
const PreviousRef = Html.ref("MediaViewer.previous", "button");
const NextRef = Html.ref("MediaViewer.next", "button");

// Where the image a step asks for comes from, read from its press.
const ReadImage = UiCommand.make(
  "MediaViewer.read",
  { args: { from: ElementRefSchema } },
  ({ from }) =>
    Effect.sync(() => {
      const image = imageOf(from);
      return image ? MediaViewerMessage.Asked({ image }) : Component.noop;
    }),
);

/** Return the user to `land` as the viewer closes (records/dialog-opening.js,
 *  `handOn`). */
const DismissViewer = UiCommand.make(
  "MediaViewer.dismiss",
  { args: { land: ElementRefSchema } },
  ({ land }) =>
    handOn(
      readAtom,
      DialogRef,
      layerLanding(() => handBack(land)),
    ).pipe(Effect.as(Component.noop)),
);

// What PhotoSwipe's slide says of zoom: whether a press of zoom would change what it
// shows.
const zoomable = (slide: PhotoSwipe["currSlide"]) =>
  Boolean(
    slide &&
    (slide.zoomLevels.initial < 1 ||
      Math.abs(slide.currZoomLevel - slide.zoomLevels.initial) > 0.01),
  );

// The image the viewer prepares, and how many presses of zoom it has asked for.
const InspectArgs = { request: AskedSchema, zoom: Schema.Number };

// Show each image asked for in a PhotoSwipe of its own, on the node the viewer draws for
// it, once the image has decoded, and tell the viewer what it shows. A drawing's pixels
// are encoded at the press into a temporary URL, which lives as long as its image is
// on screen. Preparation runs in a fiber of its own that a newer request interrupts
// (`FiberHandle`), and holds rendering while it runs; the image it replaces, with its
// PhotoSwipe and URL, stands until the new one shows or says why it can't, in a scope
// of its own (`showing`). PhotoSwipe's styles stand in the viewer, since the authored
// head is replaced on revision. A probe in a 1px column reads the image's size and
// whether its file states one; it stands beside the image on screen.
const Inspect = Mount.makeStream(
  "MediaViewer.inspect",
  { args: InspectArgs },
  (
    node: HTMLElement,
    _args: unknown,
    changes: Stream.Stream<{ request: Model["asked"]; zoom: number }>,
  ) =>
    Stream.callback<Msg, never, Renderer.Refs>((queue) =>
      Effect.gen(function* () {
        const tell = (message: Msg) => void Queue.offerUnsafe(queue, message);
        const refs = yield* Renderer.Refs;
        const stage = Option.getOrNull(yield* refs.lookup(StageRef));
        const dialog = Option.getOrNull(yield* refs.lookup(DialogRef));
        const preparing = yield* FiberHandle.make();
        let showing: { scope: Scope.Closeable; pswp: PhotoSwipe | null } | null = null;
        yield* Effect.addFinalizer(() =>
          showing ? Scope.close(showing.scope, Exit.void) : Effect.void,
        );
        // The image `scope` holds takes the place of the one on screen.
        const show = (scope: Scope.Closeable, pswp: PhotoSwipe | null) =>
          Effect.gen(function* () {
            const before = showing;
            showing = { scope, pswp };
            if (before) yield* Scope.close(before.scope, Exit.void);
          });
        let styled = false;
        const tools = () =>
          import("/vendor/photoswipe.esm.js").then(({ default: Tool, styles }) => {
            if (!styled) {
              styled = true;
              const style = document.createElement("style");
              // Layered, as a dependency's defaults are, so the chrome's guard rolls
              // back to them rather than past them (styles/chrome-guard.css).
              style.textContent = inBaseLayer(styles);
              node.append(style);
            }
            return Tool;
          });

        const prepare = ({ step, image: { source, alt } }: Model["asked"]) =>
          Effect.gen(function* () {
            const image = yield* Scope.make();
            let shown = false;
            yield* Effect.addFinalizer(() =>
              shown ? Effect.void : Scope.close(image, Exit.void),
            );
            const fails = (url: string | null, failure: typeof FailureSchema.Type) =>
              Effect.gen(function* () {
                shown = true;
                yield* show(image, null);
                tell(MediaViewerMessage.Failed({ step, url, failure }));
              });
            let url: string;
            if (source instanceof HTMLCanvasElement) {
              const blob = yield* Effect.tryPromise({
                // Native encoding snapshots the pixels at this press.
                try: async () => {
                  const encoded = await new Promise<Blob | null>((resolve) =>
                    source.toBlob(resolve),
                  );
                  if (!encoded) throw new Error("the drawing could not be encoded");
                  return encoded;
                },
                catch: describeFailure,
              }).pipe(
                Effect.catch((message) =>
                  fails(null, {
                    where: "stage",
                    words: `Image preview unavailable: ${message}.`,
                  }).pipe(Effect.as(null)),
                ),
              );
              if (!blob) return;
              url = yield* Effect.acquireRelease(
                Effect.sync(() => URL.createObjectURL(blob)),
                (temporaryUrl) => Effect.sync(() => URL.revokeObjectURL(temporaryUrl)),
              ).pipe(Scope.provide(image));
              tell(MediaViewerMessage.HasUrl({ step, url }));
            } else url = source;

            const probe = Object.assign(document.createElement("img"), {
              src: url,
              alt: "",
            });
            const probing = document.createElement("span");
            probing.className = "lf-media-viewer-probe";
            probing.append(probe);
            node.append(probing);
            yield* Effect.addFinalizer(() => Effect.sync(() => probing.remove()));
            const Tool = yield* Effect.tryPromise({
              try: () => Promise.all([tools(), probe.decode()]),
              catch: describeFailure,
            }).pipe(
              Effect.map(([loaded]) => loaded),
              Effect.catch((message) =>
                fails(url, {
                  where: "caption",
                  words: `Image preview unavailable: ${message}. Open Original to see the file.`,
                }).pipe(Effect.as(null)),
              ),
            );
            if (!Tool) return;
            // In a 1px column an image keeps a width its file states; one that states
            // none (an SVG with only a viewBox, or Mermaid's percentage width) narrows
            // to the column, and its natural size is a stand-in of its shape at 300px.
            // Such an image takes the size that covers the screen in either
            // orientation, so it fits below 100% in any window and zooms past its fit.
            const { naturalWidth: width, naturalHeight: height } = probe;
            const cover =
              Math.max(window.screen.width, window.screen.height) /
              Math.min(width, height);
            const size =
              probe.getBoundingClientRect().width > 1
                ? { width, height }
                : { width: width * cover, height: height * cover };
            probing.remove();
            const pswp = new Tool({
              dataSource: [{ src: url, alt, ...size }],
              appendToEl: node,
              paddingFn: (viewport) => {
                const box = stage!.getBoundingClientRect();
                const inset = getComputedStyle(stage!);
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
              zoomAnimationDuration: !motionPlays()
                ? 0
                : motionTime("--lf-motion-fold"),
              clickToCloseNonZoomable: false,
              bgClickAction: "close",
              tapAction: "zoom",
            });
            const dismissed = () => tell(MediaViewerMessage.Dismissed());
            yield* Scope.addFinalizer(
              image,
              Effect.sync(() => {
                // PhotoSwipe also signals close when the viewer disposes it. Remove that
                // callback before destruction, and leave an in-progress PhotoSwipe
                // close to itself.
                pswp.off("close", dismissed);
                pswp.element?.remove();
                if (!pswp.isDestroying) pswp.destroy();
              }),
            );
            pswp.addFilter("useContentPlaceholder", () => false);
            pswp.on("keydown", (event) => {
              // PhotoSwipe owns only native panning in the active viewer. Leaf owns
              // zoom, cancellation and scopes, and Tab stays the browser's. Its
              // document listener must never act behind a newer layer or reinterpret
              // text typed there.
              const key = event.originalEvent;
              if (
                key.defaultPrevented ||
                !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(
                  key.key,
                ) ||
                nativeLayers().at(-1)?.root !== dialog ||
                !(key.target instanceof Node && dialog?.contains(key.target))
              )
                event.preventDefault();
            });
            pswp.on("close", dismissed);
            pswp.on("zoomPanUpdate", ({ slide }) =>
              tell(
                MediaViewerMessage.Zoomed({
                  enlarged: slide.currZoomLevel > slide.zoomLevels.initial + 0.01,
                  zoomable: zoomable(slide),
                  pannable: slide.isPannable(),
                }),
              ),
            );
            pswp.init();
            // Modality belongs to the containing native dialog, not a second ARIA
            // dialog.
            const root = pswp.element;
            if (!root)
              throw new Error("PhotoSwipe did not create its image inspection surface");
            root.removeAttribute("role");
            root.removeAttribute("aria-modal");
            // Both stand only within this task, so no frame shows the stage between
            // them.
            shown = true;
            yield* show(image, pswp);
            tell(MediaViewerMessage.Shown({ step, url }));
            tell(
              MediaViewerMessage.Zoomed({
                enlarged: false,
                zoomable: zoomable(pswp.currSlide),
                pannable: false,
              }),
            );
          }).pipe(
            Effect.scoped,
            // A painted image still owns its renderer and URL. Only preparation holds
            // rendering.
            (preparation) =>
              Effect.acquireUseRelease(
                Effect.sync(holdRendering),
                () => preparation,
                (release, exit) =>
                  Effect.sync(() =>
                    release(Exit.hasInterrupts(exit) ? "cancel" : "settle"),
                  ),
              ),
          );

        let step: number | null = null;
        let zoom: number | null = null;
        yield* Stream.runForEach(changes, ({ request, zoom: asked }) =>
          Effect.gen(function* () {
            if (zoom !== null && asked !== zoom) {
              const pswp = showing?.pswp;
              if (pswp && zoomable(pswp.currSlide)) pswp.toggleZoom();
            }
            zoom = asked;
            if (request.step === step) return;
            step = request.step;
            yield* FiberHandle.run(preparing, prepare(request));
          }),
        );
      }),
    ),
);

// The viewer belongs to the place it opened on, and a move elsewhere ends it
// (records/dialog-opening.js).
const KeepPlace = keepPlace("MediaViewer.place", viewerOpening, {
  dialog: DialogRef,
  place: (current) => current.place,
  end: () => null,
});

// The viewer's keys: Escape closes it, as Close does, `z` zooms, and Left and Right
// step while the image stands at its fit and pan it once enlarged, which PhotoSwipe
// does with the native key.
const viewerKeys = (model: Model, steps: boolean): DrawnScope<Msg> => ({
  title: "Image preview",
  rows: [
    {
      id: "image.close",
      keys: ["Escape"],
      title: "close image",
      control: CloseRef,
      message: MediaViewerMessage.Dismissed(),
    },
    {
      id: "image.zoom",
      keys: ["z"],
      title: "zoom / fit",
      control: ZoomRef,
      when: model.zoom.zoomable,
      message: MediaViewerMessage.PressedZoom(),
    },
    {
      id: "image.previous",
      keys: ["ArrowLeft"],
      title: "previous image",
      control: PreviousRef,
      when: steps,
      message: MediaViewerMessage.Stepped({ by: -1 }),
    },
    {
      id: "image.next",
      keys: ["ArrowRight"],
      title: "next image",
      control: NextRef,
      when: steps,
      message: MediaViewerMessage.Stepped({ by: 1 }),
    },
    {
      id: "image.pan",
      keys: ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"],
      title: "pan image",
      repeat: true,
      when: model.zoom.pannable,
    },
  ],
});

const placeOf = (gallery: readonly Element[], from: Element) => ({
  at: gallery.indexOf(from) + 1,
  of: gallery.length,
});

export const MediaViewer = Html.component({
  name: "MediaViewer",
  props: Schema.Struct({ opening: ViewerOpeningSchema }),
  model: MediaViewerModel,
  message: MediaViewerMessage,
  events: MediaViewerEvents,
  reads: {
    gallery: {
      provider: Gallery,
      select: (model: Model) => model.shown.image.from,
    },
  },
}).make({
  // An opening shows its image's head at once, the user on Close.
  init: ($) => {
    const { image } = $.props.opening;
    return $.set({
      asked: { step: 0, image },
      shown: {
        step: 0,
        image,
        url: typeof image.source === "string" ? image.source : null,
        failure: null,
      },
      ready: false,
      zoom: { enlarged: false, zoomable: false, pannable: false, asked: 0 },
      said: "",
      closing: false,
    }).run(HtmlCommand.focus(CloseRef, noop));
  },
  update: {
    // From the image the last press asked for, wrapping at the ends; from an image a
    // revision replaced, at the first or the last.
    Stepped: ($, { by }) => {
      const to = cycledRow($.reads.gallery, $.model.asked.image.from, by);
      return to && to !== $.model.asked.image.from
        ? $.run(ReadImage.make({ from: to }))
        : $.model;
    },
    Asked: ($, { image }) =>
      $.evolve({ asked: { step: $.model.asked.step + 1, image } }),
    HasUrl: ($, { step, url }) =>
      step === $.model.shown.step
        ? $.evolve({ shown: { ...$.model.shown, url } })
        : $.model,
    Shown: ($, { step, url }) =>
      step !== $.model.asked.step
        ? $.model
        : $.evolve({
            shown: { step, image: $.model.asked.image, url, failure: null },
            ready: true,
            said: step ? stepSaid($.reads.gallery, $.model.asked.image) : $.model.said,
          }),
    Failed: ($, { step, url, failure }) =>
      step !== $.model.asked.step
        ? $.model
        : $.evolve({
            shown: { step, image: $.model.asked.image, url, failure },
            said: step ? stepSaid($.reads.gallery, $.model.asked.image) : $.model.said,
          }),
    Zoomed: ($, { enlarged, zoomable, pannable }) =>
      $.evolve({ zoom: { enlarged, zoomable, pannable, asked: $.model.zoom.asked } }),
    PressedZoom: ($) =>
      $.model.zoom.zoomable
        ? $.evolve({ zoom: { ...$.model.zoom, asked: $.model.zoom.asked + 1 } })
        : $.model,
    Dismissed: ($) =>
      $.model.closing
        ? $.model
        : $.evolve({ closing: true }).run(
            DismissViewer.make({ land: $.model.shown.image.from }),
          ),
    // The dialog's `close`, which the viewer's own close brings, as does the browser
    // closing it itself, when it hands nobody back: the browser has placed focus.
    Closed: ($) => $.emit(MediaViewerEvents.RequestedClose()),
  },
  view: (h, model) => {
    const { shown, zoom } = model;
    const { at, of } = placeOf(h.reads.gallery, shown.image.from);
    const steps = of > 1;
    const caption =
      shown.failure?.where === "caption" ? shown.failure.words : shown.image.caption;
    return h.dialog
      .ref(DialogRef)
      .attr("id", "lf-media-viewer")
      .class("lf-ui lf-media-viewer")
      .attr("closedby", "any")
      .attr("aria-labelledby", "lf-media-viewer-title")
      .modal(!model.closing)
      .on("cancel", MediaViewerMessage.Dismissed(), { preventDefault: "always" })
      .on("close", MediaViewerMessage.Closed())
      .onMount(DeclareKeys({ keys: viewerKeys(model, steps && !zoom.pannable) }))
      .children(
        h.div.class("lf-media-viewer-head").children(
          h.strong
            .attr("id", "lf-media-viewer-title")
            .class("lf-dialog-title")
            .children("Image preview"),
          h.div.class("lf-media-viewer-actions").children(
            // Where the image stands among those a step reaches, between the presses
            // that step, while there is more than one. The place holds the room of its
            // widest count, so neither press moves as the count changes, and says
            // "2/8", as a thread card's head does, since " of " left a phone's head no
            // room for its title.
            h.div
              .class("lf-media-viewer-steps")
              .attr("hidden", steps ? undefined : "")
              .children(
                actionPress(h, "symbol", "lf-media-viewer-step", "Previous image", {
                  action: "previous",
                })
                  .ref(PreviousRef)
                  .on("click", MediaViewerMessage.Stepped({ by: -1 })),
                h.span
                  .class("lf-media-viewer-place")
                  .attr("data-lf-room", `${of}/${of}`)
                  .children(h.span.children(at ? `${at}/${of}` : "")),
                actionPress(h, "symbol", "lf-media-viewer-step", "Next image", {
                  action: "next",
                })
                  .ref(NextRef)
                  .on("click", MediaViewerMessage.Stepped({ by: 1 })),
              ),
            // The file itself, once the viewer has a URL for it: a drawing's once its
            // pixels are encoded.
            shown.url !== null
              ? h.a
                  .attrs(
                    offerAttributes("a", "lf-media-viewer-original", {
                      pressable: true,
                    }),
                  )
                  .attr("href", shown.url)
                  .attr("target", "_blank")
                  .attr("rel", "noopener")
                  .children("Original")
              : null,
            h.button
              .ref(ZoomRef)
              .attrs(pressAttributes("word", "lf-media-viewer-zoom"))
              .attr("aria-label", zoom.enlarged ? "Fit image" : "Zoom to actual size")
              .attr("aria-disabled", zoom.zoomable ? undefined : "true")
              .on("click", MediaViewerMessage.PressedZoom())
              .children(zoom.enlarged ? "Fit" : "100%"),
            actionPress(h, "symbol", "", "Close image preview", { action: "close" })
              .ref(CloseRef)
              .on("click", MediaViewerMessage.Dismissed()),
          ),
        ),
        // The stage's content box is the image's fit area, which PhotoSwipe's padding
        // reads. While the first image prepares, it stands in PhotoSwipe's backdrop.
        h.div
          .ref(StageRef)
          .class("lf-media-viewer-stage")
          .attr("data-lf-preparing", !model.ready && !shown.failure ? "" : undefined)
          .onMount(KeepPlace({ key: h.props.opening.key }))
          .children(
            shown.failure?.where === "stage"
              ? h.p.children(shown.failure.words)
              : !model.ready && shown.url === null
                ? h.p.children("Preparing image…")
                : null,
          ),
        h.p
          .class("lf-media-viewer-caption")
          .attr("data-lf-scroll", "")
          .attr("hidden", caption ? undefined : "")
          .children(caption),
        h.span.class("lf-quiet").attr("aria-live", "polite").children(model.said),
        // PhotoSwipe's own node, which stands over the dialog's box.
        model.closing
          ? null
          : h.div
              .class("lf-media-viewer-inspect")
              .onMount(Inspect({ request: model.asked, zoom: zoom.asked })),
      );
  },
});

// What a listener hears of a step's image: its place and its words.
const stepSaid = (gallery: readonly Element[], image: Image) => {
  const { at, of } = placeOf(gallery, image.from);
  const place = at && of > 1 ? `Image ${at} of ${of}` : "";
  return [place, image.caption || image.alt].filter(Boolean).join(": ");
};

// ---------------------------------------------------------------------------
// The doors
// ---------------------------------------------------------------------------

const open = (from: Element) => {
  const image = imageOf(from);
  if (image) openViewer(image);
};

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
  // The document's root draws the viewer in Leaf's chrome once it mounts, after this
  // module loads; until then a press keeps the link's own destination.
  if (event.defaultPrevented || !plainPress(event) || !chromeRoot.isConnected) return;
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
  const image = origin && imageOf(origin);
  if (!image) return;
  event.preventDefault();
  openViewer(image);
});
