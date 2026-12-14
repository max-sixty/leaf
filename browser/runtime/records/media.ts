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
   and the image's zoom. Two Mounts show an image. `Prepare` readies the one asked for
   while the one on screen stands: it encodes a drawing, loads PhotoSwipe, decodes the
   image and reads its size, which PhotoSwipe needs up front. It holds rendering until
   it finishes, or a newer image or the viewer's close interrupts it. The viewer then
   draws the image's place and caption, and `Inspect`, on a node keyed by the image,
   fits it to the stage that draw left. PhotoSwipe supplies zoom, pan and touch
   gestures. The image first appears in PhotoSwipe, since a second renderer shown
   meanwhile would have to agree with it on every box. For the same reason PhotoSwipe
   draws no stand-in box of its own, which would sit behind the decoded image, doubling
   its shadow, until PhotoSwipe removed it a second later. An image opened from inside a
   popover closes that popover, as any modal dialog's opening does.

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
import { actionPress, offerAttributes } from "../lib/controls.js";
import { cycledRow } from "../dom/keyboard/bindings.js";
import { KeyScopeRows } from "../dom/keyboard/key-scopes.js";
import { DOCUMENT, KEY_SCOPE } from "../dom/keyboard/key-location.js";
import type { KeyScope } from "../dom/keyboard/key-reading.js";
import { ScopeKeys, type ScopeKeysParts } from "../dom/keyboard/shown-keys.js";
import { nativeLayers } from "../dom/layer-stack.js";
import { keeps } from "../lib/keeps.js";
import { byRenderedOrder, closestAcross } from "../lib/shadow-tree.js";
import { motionPlays } from "../dom/motion.js";
import { motionTime } from "../lib/motion-timing.js";
import { followDrawn, pageQueryAll, says } from "../readings/passages.js";
import { plainPress } from "../lib/keys.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { followKeys, invalidateKeys, readAtom } from "../base/state-atom.js";
import { holdRendering } from "../base/rendering.js";
import { THREAD } from "./thread/selectors.js";
import { EntryPlaceSchema, handOn, keepPlace, placeHere } from "./dialog-opening.js";
import { contents, elementRef, noop, strictRef } from "../lib/effect-helpers.js";
import {
  Atom,
  Command as UiCommand,
  Component,
  Effect,
  Exit,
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

/** Uploads `images` to the page's media and decodes each, so its tile in a box's shelf
 *  draws at its size rather than growing from its empty size and moving the shelf
 *  without input: their paths, null for one the server didn't take. The upload belongs
 *  to the rendering of the gesture that attached it, so the page's rendering stays open
 *  until the pictures are ready to draw (base/rendering.js, `holdRendering`). */
export async function uploadImages(
  images: readonly Blob[],
  uploadMedia: (image: Blob) => Promise<string | null>,
) {
  const release = holdRendering();
  try {
    const paths = await Promise.all(images.map((image) => uploadMedia(image)));
    await Promise.all(
      paths.map((path) => {
        if (path === null) return;
        const picture = document.createElement("img");
        picture.src = scopedMediaUrl(path);
        return picture.decode().catch(() => {});
      }),
    );
    return paths;
  } finally {
    release();
  }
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

// The images a step from `from` reaches, read again each time what the walk reads where
// `from` stands changes (readings/passages.js, `followDrawn`), for the place, the keys
// and the step alike.
const galleryOf = Atom.family((from: Element) =>
  Atom.make((get) => {
    const surface = surfaceOf(from);
    if (surface) followDrawn(get, surface === document ? document.body : surface);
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

const SizeSchema = Schema.Struct({ width: Schema.Number, height: Schema.Number });

// An image the viewer shows: its file's URL, once it has one, and the size PhotoSwipe
// draws it from, or why it can't show.
const ShownSchema = Schema.Struct({
  step: Schema.Number,
  image: ImageSchema,
  url: Schema.NullOr(Schema.String),
  size: Schema.NullOr(SizeSchema),
  failure: Schema.NullOr(FailureSchema),
});
type Shown = typeof ShownSchema.Type;

const MediaViewerModel = Schema.Struct({
  // The image the last press asked for, from which the next step counts, even before
  // it shows.
  asked: AskedSchema,
  // The image on screen, which the head, the foot and the return target follow. It has
  // neither a size nor a failure until the opening's first image has prepared.
  shown: ShownSchema,
  // Whether the image is enlarged past its fit, whether a press of zoom would change
  // what it shows, whether it pans under the arrows, and how many presses of zoom the
  // viewer has asked of the PhotoSwipe showing it.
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
// The zoom an image starts from, and one that can't show keeps.
const UNZOOMED: Model["zoom"] = {
  enlarged: false,
  zoomable: false,
  pannable: false,
  asked: 0,
};

const MediaViewerMessage = UiSchema.TaggedEnum({
  // Previous or Next, by a press or an arrow.
  Stepped: { by: Schema.Literals([-1, 1]) },
  // The image a step asked for.
  Asked: { image: ImageSchema },
  // An image asked for is ready to show, or can't.
  Prepared: { shown: ShownSchema },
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

// PhotoSwipe, loaded for the first image a viewer shows. Held, so the Mount that shows
// an image has it before the next frame.
let loading: Promise<typeof import("/vendor/photoswipe.esm.js")> | undefined;
const photoSwipe = () => (loading ??= import("/vendor/photoswipe.esm.js"));

// A drawing's pixels under a temporary URL, which native encoding snapshots the first
// time an opening shows the drawing. `drawings` holds one for each, until `opening` ends.
const drawingUrl = (
  canvas: HTMLCanvasElement,
  drawings: Map<HTMLCanvasElement, string>,
  opening: Scope.Scope,
) =>
  Effect.tryPromise({
    try: () =>
      new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((blob) =>
          blob ? resolve(blob) : reject(new Error("the drawing could not be encoded")),
        ),
      ),
    catch: describeFailure,
  }).pipe(
    Effect.flatMap((blob) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const url = URL.createObjectURL(blob);
          drawings.set(canvas, url);
          return url;
        }),
        (url) => Effect.sync(() => URL.revokeObjectURL(url)),
      ),
    ),
    Scope.provide(opening),
  );

// The size PhotoSwipe draws the image at `url` from, once the image has decoded in
// `column`, 1px wide, where an image keeps a width its file states. One that states
// none (an SVG with only a viewBox, or Mermaid's percentage width) narrows to the
// column, and its natural size is a stand-in of its shape at 300px. Such an image takes
// the size that covers the screen in either orientation, so it fits below 100% in any
// window and zooms past its fit.
const measured = (column: HTMLElement, url: string) =>
  Effect.gen(function* () {
    const probe = yield* Effect.acquireRelease(
      Effect.sync(() => {
        const image = Object.assign(document.createElement("img"), {
          src: url,
          alt: "",
        });
        column.append(image);
        return image;
      }),
      (image) => Effect.sync(() => image.remove()),
    );
    yield* Effect.tryPromise({
      try: () => Promise.all([photoSwipe(), probe.decode()]),
      catch: describeFailure,
    });
    const { naturalWidth: width, naturalHeight: height } = probe;
    if (probe.getBoundingClientRect().width > 1) return { width, height };
    const cover =
      Math.max(window.screen.width, window.screen.height) / Math.min(width, height);
    return { width: width * cover, height: height * cover };
  }).pipe(Effect.scoped);

// Everything the viewer needs to show an image at once, or why it can't show.
const prepared = (
  column: HTMLElement,
  { step, image }: Model["asked"],
  drawings: Map<HTMLCanvasElement, string>,
  opening: Scope.Scope,
): Effect.Effect<Shown> =>
  Effect.gen(function* () {
    const { source } = image;
    const fails = (url: string | null, failure: typeof FailureSchema.Type): Shown => ({
      step,
      image,
      url,
      size: null,
      failure,
    });
    const url =
      typeof source === "string"
        ? source
        : (drawings.get(source) ??
          (yield* drawingUrl(source, drawings, opening).pipe(
            Effect.mapError((message) =>
              fails(null, {
                where: "stage",
                words: `Image preview unavailable: ${message}.`,
              }),
            ),
          )));
    const size = yield* measured(column, url).pipe(
      Effect.mapError((message) =>
        fails(url, {
          where: "caption",
          words: `Image preview unavailable: ${message}. Open Original to see the file.`,
        }),
      ),
    );
    return { step, image, url, size, failure: null };
  }).pipe(Effect.catch(Effect.succeed));

// Prepare each image asked for, holding rendering while it does. A newer request, or the
// viewer's close, interrupts it.
const Prepare = Mount.makeStream(
  "MediaViewer.prepare",
  { args: { request: AskedSchema } },
  (
    column: HTMLElement,
    _args: unknown,
    changes: Stream.Stream<{ request: Model["asked"] }>,
  ) =>
    Stream.unwrap(
      Effect.map(Effect.scope, (opening) => {
        const drawings = new Map<HTMLCanvasElement, string>();
        return Stream.switchMap(changes, ({ request }) =>
          Stream.fromEffect(
            Effect.acquireUseRelease(
              Effect.sync(holdRendering),
              () => prepared(column, request, drawings, opening),
              (release, exit) =>
                Effect.sync(() =>
                  release(Exit.hasInterrupts(exit) ? "cancel" : "settle"),
                ),
            ).pipe(Effect.map((shown) => MediaViewerMessage.Prepared({ shown }))),
          ),
        );
      }),
    ),
);

// Show a prepared image in a PhotoSwipe of its own, which fits it to the stage the
// viewer has drawn for it, and tell the viewer how it stands zoomed. `zoom` counts the
// presses of zoom asked of it. PhotoSwipe's styles stand in the viewer, since the
// authored head is replaced on revision.
const Inspect = Mount.makeStream(
  "MediaViewer.inspect",
  {
    args: {
      url: Schema.String,
      alt: Schema.String,
      size: SizeSchema,
      zoom: Schema.Number,
    },
  },
  (
    node: HTMLElement,
    { url, alt, size }: { url: string; alt: string; size: typeof SizeSchema.Type },
    changes: Stream.Stream<{ zoom: number }>,
  ) =>
    Stream.callback<Msg, never, Renderer.Refs>((queue) =>
      Effect.gen(function* () {
        const tell = (message: Msg) => void Queue.offerUnsafe(queue, message);
        const refs = yield* Renderer.Refs;
        const stage = Option.getOrThrow(yield* refs.lookup(StageRef));
        const dialog = Option.getOrThrow(yield* refs.lookup(DialogRef));
        const { default: Tool, styles } = yield* Effect.promise(photoSwipe);
        const style = document.createElement("style");
        // Layered, as a dependency's defaults are, so the chrome's guard rolls back to
        // them rather than past them (styles/chrome-guard.css).
        style.textContent = inBaseLayer(styles);
        node.append(style);
        const pswp = yield* Effect.acquireRelease(
          Effect.sync(
            () =>
              new Tool({
                dataSource: [{ src: url, alt, ...size }],
                appendToEl: node,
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
                zoomAnimationDuration: !motionPlays()
                  ? 0
                  : motionTime("--lf-motion-fold"),
                clickToCloseNonZoomable: false,
                bgClickAction: "close",
                tapAction: "zoom",
              }),
          ),
          // A close PhotoSwipe began itself is its own to finish.
          (tool) =>
            Effect.sync(() => {
              tool.element?.remove();
              if (!tool.isDestroying) tool.destroy();
            }),
        );
        pswp.addFilter("useContentPlaceholder", () => false);
        pswp.on("keydown", (event) => {
          // PhotoSwipe owns only native panning in the active viewer. Leaf owns zoom,
          // cancellation and scopes, and Tab stays the browser's. Its document listener
          // must never act behind a newer layer or reinterpret text typed there.
          const key = event.originalEvent;
          if (
            key.defaultPrevented ||
            !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(key.key) ||
            nativeLayers().at(-1)?.root !== dialog ||
            !(key.target instanceof Node && dialog.contains(key.target))
          )
            event.preventDefault();
        });
        pswp.on("close", () => tell(MediaViewerMessage.Dismissed()));
        const tellZoom = (slide: PhotoSwipe["currSlide"]) => {
          if (slide)
            tell(
              MediaViewerMessage.Zoomed({
                enlarged: slide.currZoomLevel > slide.zoomLevels.initial + 0.01,
                zoomable: zoomable(slide),
                pannable: slide.isPannable(),
              }),
            );
        };
        pswp.on("zoomPanUpdate", ({ slide }) => tellZoom(slide));
        pswp.init();
        // Modality belongs to the containing native dialog, not a second ARIA dialog.
        pswp.element?.removeAttribute("role");
        pswp.element?.removeAttribute("aria-modal");
        tellZoom(pswp.currSlide);
        yield* changes.pipe(
          Stream.drop(1),
          Stream.runForEach(() =>
            Effect.sync(() => {
              if (zoomable(pswp.currSlide)) pswp.toggleZoom();
            }),
          ),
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

// The viewer's keys, on its dialog: Escape closes it, as Close does, `z` zooms, and Left
// and Right step while the image stands at its fit and pan it once enlarged, which
// PhotoSwipe does with the native key.
const VIEWER_KEYS = "image-preview";
const viewerKeys = (model: Model, steps: boolean): KeyScope => ({
  scope: VIEWER_KEYS,
  stands: "around",
  title: "Image preview",
  rows: [
    { command: "image.close", keys: ["Escape"], title: "close image", does: "runs" },
    {
      command: "image.zoom",
      keys: ["z"],
      title: "zoom / fit",
      does: model.zoom.zoomable ? "runs" : "unavailable",
    },
    {
      command: "image.previous",
      keys: ["ArrowLeft"],
      title: "previous image",
      does: steps ? "runs" : "unavailable",
    },
    {
      command: "image.next",
      keys: ["ArrowRight"],
      title: "next image",
      does: steps ? "runs" : "unavailable",
    },
    {
      command: "image.pan",
      keys: ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"],
      title: "pan image",
      repeat: true,
      does: model.zoom.pannable ? "browser" : "unavailable",
    },
  ],
});
const viewerPressed = ({ command }: { command: string }) =>
  command === "image.close"
    ? MediaViewerMessage.Dismissed()
    : command === "image.zoom"
      ? MediaViewerMessage.PressedZoom()
      : MediaViewerMessage.Stepped({ by: command === "image.previous" ? -1 : 1 });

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
        size: null,
        failure: null,
      },
      zoom: UNZOOMED,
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
    Prepared: ($, { shown }) =>
      $.evolve({
        shown,
        zoom: UNZOOMED,
        said: shown.step ? stepSaid($.reads.gallery, shown.image) : $.model.said,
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
    const { shown } = model;
    const { at, of } = placeOf(h.reads.gallery, shown.image.from);
    const steps = of > 1;
    const caption =
      shown.failure?.where === "caption" ? shown.failure.words : shown.image.caption;
    // Its controls name the keys that press them where the keyboard runs them.
    return ScopeKeys(h, {
      key: "keyed",
      props: { scope: VIEWER_KEYS },
      view: (keys) =>
        viewerView(h, keys, model, h.props.opening.key, { at, of, steps, caption }),
    });
  },
});

const viewerView = (
  h: Html.H<Msg>,
  keys: ScopeKeysParts,
  model: Model,
  key: number,
  {
    at,
    of,
    steps,
    caption,
  }: { at: number; of: number; steps: boolean; caption: string },
) => {
  const { shown, zoom } = model;
  return h.dialog
    .ref(DialogRef)
    .attr("id", "lf-media-viewer")
    .class("lf-ui lf-media-viewer")
    .attr("closedby", "any")
    .attr("aria-labelledby", "lf-media-viewer-title")
    .modal(!model.closing)
    .on("cancel", MediaViewerMessage.Dismissed(), { preventDefault: "always" })
    .on("close", MediaViewerMessage.Closed())
    .attr(KEY_SCOPE, VIEWER_KEYS)
    .children(
      KeyScopeRows(h, {
        key: "keys",
        props: { scope: viewerKeys(model, steps && !zoom.pannable) },
        onEmit: { Pressed: viewerPressed },
      }),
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
              actionPress(
                h,
                "symbol",
                "lf-media-viewer-step",
                "Previous image",
                { key: "previous", action: "previous" },
                (press) =>
                  keys.control(
                    press
                      .ref(PreviousRef)
                      .on("click", MediaViewerMessage.Stepped({ by: -1 })),
                    "image.previous",
                  ),
              ),
              h.span
                .class("lf-media-viewer-place")
                .attr("data-lf-room", `${of}/${of}`)
                .children(h.span.children(at ? `${at}/${of}` : "")),
              actionPress(
                h,
                "symbol",
                "lf-media-viewer-step",
                "Next image",
                { key: "next", action: "next" },
                (press) =>
                  keys.control(
                    press
                      .ref(NextRef)
                      .on("click", MediaViewerMessage.Stepped({ by: 1 })),
                    "image.next",
                  ),
              ),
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
          actionPress(
            h,
            "word",
            "lf-media-viewer-zoom",
            undefined,
            { key: "zoom" },
            (press) =>
              keys.control(
                press
                  .ref(ZoomRef)
                  .attr(
                    "aria-label",
                    zoom.enlarged ? "Fit image" : "Zoom to actual size",
                  )
                  .attr("aria-disabled", zoom.zoomable ? undefined : "true")
                  .on("click", MediaViewerMessage.PressedZoom())
                  .children(zoom.enlarged ? "Fit" : "100%"),
                "image.zoom",
              ),
          ),
          actionPress(
            h,
            "symbol",
            "",
            "Close image preview",
            { key: "close", action: "close" },
            (press) =>
              keys.control(
                press.ref(CloseRef).on("click", MediaViewerMessage.Dismissed()),
                "image.close",
              ),
          ),
        ),
      ),
      // The stage's content box is the image's fit area, which PhotoSwipe's padding
      // reads. While the first image prepares, it stands in PhotoSwipe's backdrop.
      h.div
        .ref(StageRef)
        .class("lf-media-viewer-stage")
        .attr("data-lf-preparing", !shown.size && !shown.failure ? "" : undefined)
        .onMount(KeepPlace({ key }))
        .children(
          shown.failure?.where === "stage"
            ? h.p.children(shown.failure.words)
            : shown.url === null
              ? h.p.children("Preparing image…")
              : null,
        ),
      h.p
        .class("lf-media-viewer-caption")
        .attr("data-lf-scroll", "")
        .attr("hidden", caption ? undefined : "")
        .children(caption),
      h.span.class("lf-quiet").attr("aria-live", "polite").children(model.said),
      // Where the next image decodes, while the one on screen stands.
      model.closing
        ? null
        : h.span
            .class("lf-media-viewer-probe")
            .onMount(Prepare({ request: model.asked })),
      // The image's own PhotoSwipe, which stands over the dialog's box.
      model.closing || shown.url === null || !shown.size
        ? null
        : h.div
            .key(`image ${shown.step}`)
            .class("lf-media-viewer-inspect")
            .onMount(
              Inspect({
                url: shown.url,
                alt: shown.image.alt,
                size: shown.size,
                zoom: zoom.asked,
              }),
            ),
    );
};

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

// The images the viewer opens, as their arrivals mark them (`watchMediaImages`), which a
// reading of whether one is follows by the image (base/state-atom.js, `followKeys`).
const zoomableImages = new WeakSet<Element>();

// Enter on an image the viewer opens opens it, as the document's own key around the user
// on it. Touch taps the image directly.
const ON_IMAGE: KeyScope = {
  scope: DOCUMENT,
  stands: "around",
  title: "On an image",
  rows: [
    {
      command: "image.open",
      keys: ["Enter"],
      title: "open image preview",
      does: "runs",
    },
  ],
};
const OnImage = UiAtom.share(
  Atom.make((get): boolean => {
    const on = focused(get);
    if (on) followKeys(get, [on]);
    return Boolean(on && zoomableImages.has(on));
  }),
  { name: "OnImage", schema: Schema.Boolean },
);
// The image the user stands on, which the scope stood for as they pressed.
const OpenFocused = UiCommand.make("MediaKeys.open", { args: {} }, () =>
  Effect.sync(() => {
    const image = focused(readAtom);
    if (image && zoomableImages.has(image)) open(image);
    return Component.noop;
  }),
);
const MediaKeysMessage = UiSchema.TaggedEnum({ Pressed: {} });
/** Enter on an image the viewer opens, reported while the user is on one, which the
 *  chrome draws (document-root.js). */
export const MediaKeys = Html.component({
  name: "MediaKeys",
  model: Schema.Null,
  message: MediaKeysMessage,
  reads: { onImage: OnImage },
}).make({
  init: () => null,
  update: { Pressed: ($) => $.run(OpenFocused.make({})) },
  view: (h) =>
    contents(h, [
      h.reads.onImage
        ? KeyScopeRows(h, {
            props: { scope: ON_IMAGE },
            onEmit: { Pressed: () => MediaKeysMessage.Pressed() },
          })
        : null,
    ]),
});

/** Give standalone `/media/…` images keyboard reach (`tabindex="0"` and Enter to open
 * the media viewer) and paint `data-lf-media-zoom` while keeping native `img` role. */
export function watchMediaImages() {
  const mark = (node: HTMLImageElement, zooms: boolean) => {
    if (zoomableImages.has(node) === zooms) return;
    if (zooms) zoomableImages.add(node);
    else zoomableImages.delete(node);
    invalidateKeys([node]);
  };
  const sync = (node: Element) => {
    if (!(node instanceof HTMLImageElement)) return;
    if (isZoomableImage(node)) {
      mark(node, true);
      keeps(node, MEDIA_ZOOM, "");
      claimReachStop(node);
    } else {
      mark(node, false);
      keeps(node, MEDIA_ZOOM, null);
      releaseReachStop(node);
    }
  };
  watchArrivals("img[src]", ["src", "alt", "aria-hidden", "usemap"], {
    arrive: sync,
    leave: (node) => {
      if (!(node instanceof HTMLImageElement)) return;
      mark(node, false);
      keeps(node, MEDIA_ZOOM, null);
      releaseReachStop(node);
    },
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
