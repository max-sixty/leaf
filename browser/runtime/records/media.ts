/* User-supplied media from draft to full-image inspection.

   The draft and event log keep one representation: ordinary Markdown naming immutable
   page media. A comment field projects appended generated image blocks as thumbnails beside
   its text field, then materializes the same Markdown again when its visible words
   change or Send reads the draft. Each appended block carries its own two-newline
   separator; removing that suffix preserves every newline the user wrote.
   Draft, sent-message, and authored links to their own image open one native modal
   viewer. A local drawing supplies its frozen canvas pixels at the press; its
   temporary image URL belongs only to that opening, never to the durable draft.
   An authored figure caption, an inspection link's explicit caption, or a table cell's
   column and row heads sit inline in the single top bar (bold title, muted detail),
   clamped to one line with a hover tooltip where truncated (`TitleWhereCut`); uncaptioned
   images leave the left side quiet while the dialog keeps the accessible name
   `"Image viewer"`. Image details (the full caption where one exists, resolution where
   the file states one, live zoom scale, non-generic alt text, and the `Open original`
   link beside the file format) live in a `…` popover wearing `.lf-popover` and
   `dl.lf-facts`. Decode and encode failures stand in the stage with `Open original`
   where a URL exists. Alt text stays with the image. Links to other
   destinations and modified link presses keep their authored meaning. The document
   declares its public page root because a website module may live under an immutable
   release URL shared with a sample. All three resolve the same canonical `/media/…` text
   without rewriting durable content.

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
   and the platform's close request, such as Android's back, then return the user to
   where they stood as it opened, or, if they stood on the image it opened on and have
   stepped to another, to the image on screen (`DismissViewer`). A press on a draft's picture keeps the user in its field,
   as the box's other presses do, so the close returns them to their words, while a key
   that opened the picture stood on it and comes back to it. `c`, or Comment, closes it
   the same way, brings that image into view and runs the page's own `c` there. The viewer belongs to the place it opened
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

   A revision can change the image on screen. The viewer shows the new file once it has
   decoded, in place where its size in pixels is the same and otherwise at its fit, and
   keeps the old one, saying so in the head, where it won't load.

   Each image the viewer shows takes a PhotoSwipe of its own, rather than a slide in
   one PhotoSwipe that holds the whole walk. A slide needs its image's size before it
   shows, which the viewer learns only by decoding the image, since an SVG may state
   none, and a drawing has no URL until it is encoded. A slide whose image hasn't
   loaded yet would show an empty stage, and the walk would have to follow the page
   as revisions change it. */

import { describeFailure } from "../lib/exception.js";
import { runtimeAtoms } from "../state/context.js";
export { scopedMediaUrl } from "../state/context.js";
import { inBaseLayer } from "../lib/base-layer.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { MESSAGE_BODY, isAuthoredNode, inUi } from "../base/ui-marks.js";
import { watchArrivals } from "../dom/arrivals.js";
import { PRESSES } from "../dom/control-selectors.js";
import { returnFocus } from "../readings/focus-return.js";
import { focusDestination, focused } from "../dom/focus.js";
import { claimReachStop, placeable, releaseReachStop } from "../dom/focus-targets.js";
import { buttonView, controlAttributes } from "../lib/controls.js";
import { askKey, KeyScopeRows } from "../dom/keyboard/key-scopes.js";
import { DOCUMENT } from "../dom/keyboard/key-location.js";
import { runsIf, type KeyScope } from "../dom/keyboard/key-reading.js";
import { ScopeKeys, type ScopeKeysParts } from "../dom/keyboard/shown-keys.js";
import { nativeLayers } from "../dom/layer-stack.js";
import { clippedPlace } from "../dom/geometry.js";
import { setAttrIfChanged } from "../lib/dom-diff.js";
import { TitleWhereCut } from "../lib/tooltip.js";
import { byRenderedOrder, closestAcross } from "../shared/shadow-tree.js";
import { motion, motionPlays } from "../dom/motion.js";
import { motionTime } from "../lib/motion-timing.js";
import { scrollIntoView } from "../readings/landing-scroll.js";
import { followDrawn, pageQueryAll, saysInline } from "../readings/passages.js";
import {
  renderInline,
  InlineSchema,
  inlineText,
  joinInline,
  normalizeInline,
  type Inline,
} from "../shared/inline.js";
import { plainPress } from "../lib/keys.js";
import { documentRuntime } from "../base/effect-runtime.js";
import {
  eventInvalidation,
  followKeys,
  invalidateKeys,
  readAtom,
  weakFamily,
} from "../base/state-atom.js";
import { withRenderingHold } from "../base/rendering.js";
import { THREAD } from "./thread/selectors.js";
import {
  DialogEvents,
  EntryPlaceSchema,
  dialogSlot,
  handOn,
  keepPlace,
  modalDialog,
  placeHere,
} from "./dialog-opening.js";
import { contents, listenEvents, noop } from "../lib/effect-helpers.js";
import {
  Atom,
  Command as UiCommand,
  Component,
  Effect,
  Equal,
  Html,
  HtmlCommand,
  ListNavigation,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Scope,
  Stream,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import type PhotoSwipe from "/vendor/photoswipe.esm.js";

// Page media is whatever a reference names under this directory. The name a file there
// takes is the server's (`MEDIA_DIGEST` in server/source/urls.ts), which answers no
// other, so the browser reads a reference by its directory, as the server's own
// readings do, and leaves the name to the server.
const CANONICAL_MEDIA_ROOT = "/media/";
export const ATTACHED_IMAGE_ALT = "Attached image";
const DEFAULT_IMAGE_ALT = "Image";
const ATTACHED_IMAGE = String.raw`!\[${ATTACHED_IMAGE_ALT}\]\((${CANONICAL_MEDIA_ROOT}[^\s)]+)\)`;
const ATTACHED_MEDIA = new RegExp(ATTACHED_IMAGE, "g");
const MEDIA_SUFFIX = new RegExp(
  `(?:^|\\n\\n)${ATTACHED_IMAGE}(?:\\n\\n${ATTACHED_IMAGE})*(?![\\s\\S])`,
);

export const isCanonicalMediaUrl = (href: string) =>
  href.startsWith(CANONICAL_MEDIA_ROOT);

const MEDIA_ZOOM = RUNTIME_PAINT_ATTRIBUTE.mediaZoom;

/** Whether `node` is an authored non-decorative image that opens the media viewer
 * directly: not inside or acting as a press (`PRESSES`, which includes `img[usemap]`),
 * not widget-generated or chrome, and not decorative (`alt=""` or `aria-hidden="true"`). */
export const isZoomableImage = (node: unknown): node is HTMLImageElement => {
  if (!(node instanceof HTMLImageElement)) return false;
  if (!node.getAttribute("src")?.trim()) return false;
  if (node.hasAttribute("alt") && node.getAttribute("alt")!.trim() === "") return false;
  if (closestAcross(node, '[aria-hidden="true"]')) return false;
  if (!isAuthoredNode(node)) return false;
  return !closestAcross(node, PRESSES);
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

type ImageCaption = { title: Inline; detail: Inline };

const EMPTY_CAPTION: ImageCaption = { title: "", detail: "" };

const captionSeparator = (title: Inline) =>
  /[.!?:]$/.test(inlineText(title)) ? " " : " · ";

const fullCaption = ({ title, detail }: ImageCaption) => {
  const head = inlineText(title);
  const body = inlineText(detail);
  return head && body ? `${head}${captionSeparator(head)}${body}` : head || body;
};

// A capture in a table cell is named by the heads it stands under and beside, since a
// table of captures labels each axis once rather than each frame (authoring-evidence.md,
// "Source files and media"). Heads are read where they stand rather than where they
// come in the markup: a column head is a heading of the cell's own table across the
// cell's middle and above it, and a row head a `scope="row"` heading level with its
// middle and before it in the reading direction. So a spanning head names every cell
// under it, a two-row header names a cell twice, outer first, and a header row written
// without `<thead>` still counts. Column heads lead as the primary title and row heads
// follow as muted detail; a table with only row heads puts them in the title slot. Each
// head reads as what it says, which leaves out a comment's mark the paint pass wrote
// into it.
const cellHeads = (from: Element): ImageCaption => {
  const cell = from.closest("td");
  if (!cell) return EMPTY_CAPTION;
  const table = cell.closest("table");
  if (!table) return EMPTY_CAPTION;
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
  const dedupe = (heads: readonly Element[], seen: Set<string>) => {
    const kept: Inline[] = [];
    for (const head of heads) {
      const value = saysInline(head);
      const plain = inlineText(value);
      if (!plain || seen.has(plain)) continue;
      seen.add(plain);
      kept.push(value);
    }
    return kept;
  };
  const seen = new Set<string>();
  const colWords = dedupe(columns, seen);
  const rowWords = dedupe(rows, seen);
  if (!colWords.length) return { title: joinInline(rowWords, " · "), detail: "" };
  return {
    title: joinInline(colWords, " · "),
    detail: joinInline(rowWords, " · "),
  };
};

// A `<figcaption>` starting with a leading `<strong>` or `<b>` splits into title +
// muted detail at a word boundary; plain unsplit captions stay muted detail. Both halves
// keep safe inline markup (`<code>`, `<em>`, etc.) via `saysInline`.
const figureCaptionOf = (figcaption: Element): ImageCaption => {
  const value = saysInline(figcaption);
  if (!value || typeof value === "string") return { title: "", detail: value };
  const [first, ...rest] = value;
  if (
    !first ||
    typeof first === "string" ||
    (first.tag !== "strong" && first.tag !== "b")
  )
    return { title: "", detail: value };
  if (
    rest.length > 0 &&
    !inlineText(first.children).endsWith(" ") &&
    !inlineText(rest).startsWith(" ")
  )
    return { title: "", detail: value };
  const title = normalizeInline(first.children);
  if (!title) return { title: "", detail: value };
  return { title, detail: normalizeInline(rest) };
};

// What a press opens the viewer from: an inspection press a message or a draft draws,
// a link to its own image, or an image `isZoomableImage` accepts.
const INSPECTS =
  ".lf-media-open[data-lf-media-url], .lf-media-open[data-lf-media-canvas]";
const OPENS = `${INSPECTS}, a[href]:has(img), img[src]`;

// Which file an address names. A page's own has one address that the page loads, in the
// revision that names it, and another that a link opens, as the file stands now.
const fileOf = (address: string): string =>
  address.replace(/^(https?:\/\/[^/]+)\/(?:.*?\/)?(page\/[^?#]*).*$/, "$1/$2");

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
        el.getAttribute("data-lf-media-alt") ||
        el.querySelector("img")?.alt ||
        DEFAULT_IMAGE_ALT,
    };
  }
  if (el instanceof HTMLAnchorElement) {
    // Only an image link to its own file opens inspection.
    const image = el.querySelector("img");
    if (!image || el.hasAttribute("download")) return null;
    const source = [image.src, image.currentSrc].find(
      (url) => fileOf(url) === fileOf(el.href),
    );
    return source ? { source, alt: image.alt || DEFAULT_IMAGE_ALT } : null;
  }
  return isZoomableImage(el)
    ? { source: el.currentSrc || el.src, alt: el.alt || DEFAULT_IMAGE_ALT }
    : null;
};

// The image a press on `from` opens: its pure data description for the viewer (`image`)
// and its host-side live handles (`item`), or null where the press keeps its own meaning.
const imageOf = (
  from: Element,
): { readonly image: Image; readonly item: ViewerItem } | null => {
  const opening = openingOf(from);
  if (!opening) return null;
  const explicit = from.getAttribute("data-lf-media-caption");
  const figureCaption = from.closest("figure")?.querySelector("figcaption");
  const parsedFigure = figureCaption ? figureCaptionOf(figureCaption) : EMPTY_CAPTION;
  const caption = explicit
    ? { title: "", detail: explicit }
    : fullCaption(parsedFigure)
      ? parsedFigure
      : cellHeads(from);
  const { source, alt } = opening;
  return {
    image: {
      url: typeof source === "string" ? source : null,
      alt,
      ...caption,
      commentable:
        readAtom(runtimeAtoms.hostAvailable) &&
        !closestAcross(from, `dialog:modal, ${DRAFT_MEDIA}`),
    },
    item: {
      from,
      canvas: source instanceof HTMLCanvasElement ? source : null,
    },
  };
};

// Where `el` opens the viewer from: the page, or the one thread or draft it stands in,
// so a thread drawn twice, on the page and in the panel, steps within the copy the
// reader opened. A message's body reads as its writer's words, but stands in Leaf's.
const DRAFT_MEDIA = ".lf-compose-media";
const surfaceOf = (el: Element) =>
  !inUi(el) && !closestAcross(el, MESSAGE_BODY)
    ? document
    : closestAcross(el, `${THREAD}, ${DRAFT_MEDIA}`);

// The picture a press on `el` shows, since a link may draw no box of its own around one,
// and whether the browser draws it.
const pictureOf = (el: Element) =>
  el instanceof HTMLImageElement ? el : (el.querySelector("img, canvas") ?? el);
const drawn = (el: Element) =>
  pictureOf(el).checkVisibility({ visibilityProperty: true });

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
const galleryOf = weakFamily((from: Element) =>
  Atom.make((get) => {
    const surface = surfaceOf(from);
    if (surface) followDrawn(get, surface === document ? document.body : surface);
    return stepsFrom(from);
  }),
);

// `from` as the page has it: itself, or the image drawn anew in its place among those of
// the nearest `id` at or over it, or null from when a revision leaves neither.
const standingOf = weakFamily((from: Element) => {
  const idOf = (el: Element) => closestAcross(el, "[id]")?.getAttribute("id");
  const id = idOf(from);
  const named = (images: readonly Element[]) =>
    images.filter((el) => id && idOf(el) === id);
  const held = named(stepsFrom(from));
  return Atom.make((get): Element | null => {
    const images = get(galleryOf(from));
    if (from.isConnected) return from;
    const gone = Option.contains(get.self<Element | null>(), null);
    const next = gone ? null : named(images)[held.indexOf(from)];
    return next && !held.includes(next) ? next : null;
  });
});

// ---------------------------------------------------------------------------
// An opening
// ---------------------------------------------------------------------------

type ViewerItem = {
  readonly from: Element;
  readonly canvas: HTMLCanvasElement | null;
};
// The live nodes of the opening that stands, which stay out of it: where the user stood,
// and what each step shows, from the image the viewer opened on.
const viewerNodes = Atom.make<{
  readonly stood: Element | null;
  readonly items: readonly ViewerItem[];
}>({ stood: null, items: [] }).pipe(Atom.keepAlive);
const itemAt = (step: number) => readAtom(viewerNodes).items[step];

// An image the viewer shows: its URL, null for a drawing, its alt text, its structured
// title and detail for the top bar, and whether the page's `c` runs there, as it doesn't
// on an exported page or in a modal dialog of the page's.
const ImageSchema = Schema.Struct({
  url: Schema.NullOr(Schema.String),
  alt: Schema.String,
  title: InlineSchema,
  detail: InlineSchema,
  commentable: Schema.Boolean,
});
type Image = typeof ImageSchema.Type;

const PlaceSchema = Schema.Struct({ at: Schema.Number, of: Schema.Number });
type Place = typeof PlaceSchema.Type;
const NO_PLACE: Place = { at: 0, of: 0 };

const ViewerOpeningSchema = Schema.Struct({
  key: Schema.Number,
  image: ImageSchema,
  place: EntryPlaceSchema,
});
type ViewerOpening = typeof ViewerOpeningSchema.Type;

/** The viewer's opening while it stands open, null while it doesn't. */
export const viewerOpening = Atom.make<ViewerOpening | null>(null).pipe(Atom.keepAlive);

const galleryPlaceOf = Atom.family((step: number) =>
  Atom.make((get): Place => {
    const from = get(viewerNodes).items[step]?.from;
    if (!from) return NO_PLACE;
    const gallery = get(galleryOf(from));
    return { at: gallery.indexOf(from) + 1, of: gallery.length };
  }).pipe(Atom.withEquality<Place>((a, b) => a.at === b.at && a.of === b.of)),
);
const GalleryPlace = UiAtom.family(galleryPlaceOf, { name: "MediaViewer.place" });

// What a step's image shows on the page, or showed there last. An image says which file it
// shows as the file loads or fails.
const standingImageOf = Atom.family((step: number) =>
  Atom.make((get): Image | null => {
    const from = get(viewerNodes).items[step]?.from;
    const now = from && get(standingOf(from));
    if (!now) return Option.getOrNull(get.self<Image | null>());
    for (const type of ["load", "error"]) get(eventInvalidation(pictureOf(now), type));
    return imageOf(now)?.image ?? null;
  }).pipe(Atom.withEquality<Image | null>(Equal.equals)),
);
const StandingImage = UiAtom.family(standingImageOf, { name: "MediaViewer.standing" });
// Has the step's image open from where the page shows it now.
const follow = (step: number) =>
  documentRuntime.registry.update(viewerNodes, (nodes) => {
    const item = nodes.items[step]!;
    const from = documentRuntime.registry.get(standingOf(item.from)) ?? item.from;
    return { ...nodes, items: nodes.items.with(step, { ...item, from }) };
  });

// Open the viewer on `opened`, the user standing on `stood`, each opening a viewer of its
// own.
const openViewer = (
  { image, item }: { readonly image: Image; readonly item: ViewerItem },
  stood: Element | null,
) => {
  const { registry } = documentRuntime;
  registry.set(viewerNodes, { stood, items: [item] });
  registry.update(viewerOpening, (current) => ({
    key: (current?.key ?? 0) + 1,
    image,
    place: placeHere(),
  }));
};

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

// An image the viewer was asked for, by how many it has been asked for in this
// opening.
const AskedSchema = Schema.Struct({ step: Schema.Number, image: ImageSchema });

const SizeSchema = Schema.Struct({
  width: Schema.Number,
  height: Schema.Number,
  // Whether the file states intrinsic pixel dimensions (false for viewBox-only SVGs
  // whose size was scaled to cover the screen).
  intrinsic: Schema.Boolean,
});

// An image the viewer shows: its file's URL, once it has one, and the size PhotoSwipe
// draws it from, or why it can't show (displayed in the stage).
const ShownSchema = Schema.Struct({
  step: Schema.Number,
  image: ImageSchema,
  url: Schema.NullOr(Schema.String),
  size: Schema.NullOr(SizeSchema),
  failure: Schema.NullOr(Schema.String),
});
type Shown = typeof ShownSchema.Type;

const MediaViewerModel = Schema.Struct({
  // The image the last press asked for, from which the next step counts, even before
  // it shows.
  asked: AskedSchema,
  // The image on screen, which the head and the return target follow. It has neither a
  // size nor a failure until the opening's first image has prepared.
  shown: ShownSchema,
  // Whether the image is enlarged past its fit, whether a press of zoom would change
  // what it shows, whether it pans under the arrows, its rounded percentage scale, and
  // how many presses of zoom the viewer has asked of the PhotoSwipe showing it.
  zoom: Schema.Struct({
    enlarged: Schema.Boolean,
    zoomable: Schema.Boolean,
    pannable: Schema.Boolean,
    scale: Schema.NullOr(Schema.Number),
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
  scale: null,
  asked: 0,
};

const MediaViewerMessage = UiSchema.TaggedEnum({
  // Previous or Next, by a press or an arrow.
  Stepped: { by: Schema.Literals([-1, 1]) },
  // The image a step asked for.
  Asked: { step: Schema.Number, image: ImageSchema },
  // An image asked for is ready to show, or can't, with its place in its gallery.
  Prepared: { shown: ShownSchema, place: PlaceSchema },
  Zoomed: {
    enlarged: Schema.Boolean,
    zoomable: Schema.Boolean,
    pannable: Schema.Boolean,
    scale: Schema.NullOr(Schema.Number),
  },
  PressedZoom: {},
  // Escape, Close, a press outside the image, the platform's close request,
  // PhotoSwipe's own close, or `c`, which sets `comments`.
  Dismissed: { comments: Schema.Boolean },
  // The dialog closed: by the viewer, or by the browser itself.
  Closed: {},
});
type Msg = (typeof MediaViewerMessage)["Type"];

const OUTDATED = "A newer version of this image can’t be shown.";
const DETAILS_POPOVER_ID = "lf-media-viewer-details";

const DialogRef = Html.ref("MediaViewer.dialog", "dialog");
const StageRef = Html.ref("MediaViewer.stage", "div");
const CloseRef = Html.ref("MediaViewer.close", "button");
const ZoomRef = Html.ref("MediaViewer.zoom", "button");
const PreviousRef = Html.ref("MediaViewer.previous", "button");
const NextRef = Html.ref("MediaViewer.next", "button");

// Step from `fromStep` by `by` within the gallery of opening `key`, wrapping at the ends
// (or, from an image a revision replaced, landing at the first or last).
const StepImage = UiCommand.make(
  "MediaViewer.step",
  {
    args: { fromStep: Schema.Number, by: Schema.Literals([-1, 1]) },
  },
  ({ fromStep, by }) =>
    Effect.sync(() => {
      const { from } = itemAt(fromStep)!;
      const gallery = stepsFrom(from);
      const at = gallery.indexOf(from);
      const to = gallery[ListNavigation.step(at, gallery.length - 1, by)];
      if (!to || to === from) return Component.noop;
      const opened = imageOf(to);
      if (!opened) return Component.noop;
      let step = 0;
      documentRuntime.registry.update(viewerNodes, (nodes) => {
        step = nodes.items.length;
        return { ...nodes, items: [...nodes.items, opened.item] };
      });
      return MediaViewerMessage.Asked({ step, image: opened.image });
    }),
);

/** Return the user to where they stood as the viewer opened, else to the image on screen
 *  (`shownStep`), as the viewer closes (records/dialog-opening.js, `handOn`), then, if
 *  `comments`, run the page's `comment.create` at that image, with it in view, since the
 *  page comments on nothing out of sight. `c` follows only focus that shows
 *  (dom/focus.js, `shownFocus`), so a comment lands on the image as visible focus: after
 *  a press the browser would return it unringed, and `c` would comment on the page
 *  rather than the image. */
const DismissViewer = UiCommand.make(
  "MediaViewer.dismiss",
  {
    args: {
      shownStep: Schema.Number,
      comments: Schema.Boolean,
    },
  },
  ({ shownStep, comments }) => {
    const { stood, items } = readAtom(viewerNodes);
    const land = items[shownStep]!.from;
    // Only a user who stood on the image the viewer opened on, and has stepped to
    // another, goes to the one on screen instead.
    const left = stood === items[0]!.from && land !== stood;
    return handOn(readAtom, DialogRef, () => {
      const shown =
        comments &&
        placeable(land) &&
        focusDestination(land, "return", { visible: true });
      if (!shown) returnFocus(comments || left ? null : stood, land);
      if (!comments) return;
      scrollIntoView(land, { block: "nearest" });
      askKey({ scope: "page", command: "comment.create" });
    }).pipe(Effect.as(Component.noop));
  },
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
    if (probe.getBoundingClientRect().width > 1)
      return { width, height, intrinsic: true };
    const cover =
      Math.max(window.screen.width, window.screen.height) / Math.min(width, height);
    return { width: width * cover, height: height * cover, intrinsic: false };
  }).pipe(Effect.scoped);

// Everything the viewer needs to show an image at once, or why it can't show.
const prepared = (
  column: HTMLElement,
  { step, image }: Model["asked"],
  drawings: Map<HTMLCanvasElement, string>,
  opening: Scope.Scope,
): Effect.Effect<Shown> =>
  Effect.gen(function* () {
    const fails = (url: string | null, failure: string): Shown => ({
      step,
      image,
      url,
      size: null,
      failure,
    });
    const unavailable = (message: string) =>
      `This image can’t be shown: ${message.replace(/\.+$/, "")}.`;
    const canvas = itemAt(step)?.canvas;
    const url =
      image.url ??
      drawings.get(canvas!) ??
      (yield* drawingUrl(canvas!, drawings, opening).pipe(
        Effect.mapError((message) => fails(null, unavailable(message))),
      ));
    const size = yield* measured(column, url).pipe(
      Effect.mapError((message) => fails(url, unavailable(message))),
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
            prepared(column, request, drawings, opening).pipe(
              withRenderingHold,
              Effect.map((shown) => {
                if (shown.size) follow(shown.step);
                return MediaViewerMessage.Prepared({
                  shown,
                  place: readAtom(galleryPlaceOf(request.step)),
                });
              }),
            ),
          ),
        );
      }),
    ),
);

// Grow the image `pswp` shows from its `picture` on the page, and return what plays. The
// image starts as the page draws it, fitted, rounded and cropped alike, and the page's
// own copy stays out of sight until the caller cancels what plays, so the user sees one
// picture move. It plays over an image already open at its fit, so a key or press on the
// way does what it always does, where PhotoSwipe's own opening leaves taps and its
// close unheard until it ends.
//
// Experimental: change this freely, or take it out. Without it the image shows at its
// full size at once.
const grow = (pswp: PhotoSwipe, picture: Element) => {
  const image = pswp.currSlide!.content.element!;
  const seen = clippedPlace(picture, new Map());
  if (!seen) return [];
  const from = picture.getBoundingClientRect();
  const to = image.getBoundingClientRect();
  const { objectFit, objectPosition, borderRadius, border, padding } =
    getComputedStyle(picture);
  const crop = [
    seen.top - from.top,
    from.right - seen.right,
    from.bottom - seen.bottom,
    seen.left - from.left,
  ];
  const onPage = {
    width: `${from.width}px`,
    height: `${from.height}px`,
    translate: `${from.left - to.left}px ${from.top - to.top}px`,
    clipPath: `inset(${crop.map((edge) => `${edge}px`).join(" ")})`,
    ...{ objectFit, objectPosition, borderRadius, border, padding },
  };
  // The crop ends outside the image's box, which shows its shadow.
  const inViewer = { objectFit, objectPosition, clipPath: "inset(-100px)" };
  const ms = motionTime("--lf-motion-fold");
  const hidden = motion(picture, { opacity: [0, 0] }, ms);
  // Held until the caller cancels it, since the page shows through the viewer's ground.
  hidden?.pause();
  return [motion(image, [onPage, inViewer], ms), hidden];
};

// Show a prepared image in a PhotoSwipe of its own, which fits it to the stage the
// viewer has drawn for it, and tell the viewer how it stands zoomed. `zoom` counts the
// presses of zoom asked of it. The image the viewer opens on grows from its place on the
// page (`grow`). PhotoSwipe's styles stand in the viewer, since the authored head is
// replaced on revision.
const Inspect = Mount.makeStream(
  "MediaViewer.inspect",
  {
    args: {
      url: Schema.String,
      alt: Schema.String,
      size: SizeSchema,
      zoom: Schema.Number,
      grows: Schema.Boolean,
    },
  },
  (
    node: HTMLElement,
    {
      url,
      alt,
      size,
      grows,
    }: { url: string; alt: string; size: typeof SizeSchema.Type; grows: boolean },
    changes: Stream.Stream<{ url: string; alt: string; zoom: number }>,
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
                dataSource: [{ src: url, alt, width: size.width, height: size.height }],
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
                // The native dialog opens and closes, and `grow` draws the opening.
                showHideAnimationType: "none",
                zoomAnimationDuration: !motionPlays()
                  ? 0
                  : motionTime("--lf-motion-fold"),
                clickToCloseNonZoomable: false,
                // A finger's tap does what a mouse's click does there.
                tapAction: (point, event) =>
                  pswp.gestures.tapHandler.click(point, event),
                // The second tap's click is still to come, and would land on the page
                // under a viewer that had closed.
                doubleTapAction: (point, event) =>
                  event.target instanceof HTMLImageElement
                    ? pswp.gestures.tapHandler.click(point, event)
                    : node.addEventListener("click", () => pswp.close(), {
                        once: true,
                      }),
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
        pswp.on("pointerDown", (event) => {
          // Clicking outside an open popover (such as …) light-dismisses only that
          // popover rather than starting a PhotoSwipe pan, zoom, or backdrop close.
          if (nativeLayers().at(-1)?.root !== dialog) event.preventDefault();
        });
        pswp.on("close", () => tell(MediaViewerMessage.Dismissed({ comments: false })));
        const tellZoom = (slide: PhotoSwipe["currSlide"]) => {
          if (slide)
            tell(
              MediaViewerMessage.Zoomed({
                enlarged: slide.currZoomLevel > slide.zoomLevels.initial + 0.01,
                zoomable: zoomable(slide),
                pannable: slide.isPannable(),
                scale: Math.round(slide.currZoomLevel * 100),
              }),
            );
        };
        pswp.on("zoomPanUpdate", ({ slide }) => tellZoom(slide));
        pswp.init();
        // PhotoSwipe has Safari decode the image again before it stands. It has decoded.
        const content = pswp.currSlide?.content;
        if (content?.isDecoding) content.appendImage();
        // Modality belongs to the containing native dialog, not a second ARIA dialog.
        pswp.element?.removeAttribute("role");
        pswp.element?.removeAttribute("aria-modal");
        tellZoom(pswp.currSlide);
        // A step or a revision shows its image at once.
        if (grows)
          yield* Effect.acquireRelease(
            Effect.sync(() => grow(pswp, pictureOf(itemAt(0)!.from))),
            (played) => Effect.sync(() => played.forEach((one) => one?.cancel())),
          );
        let presses = 0;
        yield* changes.pipe(
          Stream.runForEach((next) =>
            Effect.sync(() => {
              const image = pswp.currSlide!.content.element!;
              setAttrIfChanged(image, "src", next.url);
              setAttrIfChanged(image, "alt", next.alt);
              if (next.zoom !== presses && zoomable(pswp.currSlide)) pswp.toggleZoom();
              presses = next.zoom;
            }),
          ),
        );
      }),
    ),
);

const FORMAT_NAMES: Record<string, string> = {
  png: "PNG",
  jpg: "JPEG",
  jpeg: "JPEG",
  webp: "WEBP",
  gif: "GIF",
  avif: "AVIF",
  svg: "SVG",
  "svg+xml": "SVG",
};

const imageFormat = (shown: Shown): string => {
  if (shown.image.url === null) return "Drawing";
  if (!shown.url) return "";
  const data = /^data:image\/([^;,]+)/i.exec(shown.url)?.[1];
  if (data) return FORMAT_NAMES[data.toLowerCase()] ?? data.toUpperCase();
  const path = URL.parse(shown.url, "http://leaf.invalid")?.pathname;
  const ext = path ? /\.([a-z0-9]+)$/i.exec(path)?.[1] : undefined;
  return ext ? (FORMAT_NAMES[ext.toLowerCase()] ?? ext.toUpperCase()) : "";
};

const scaleText = (shown: Shown, zoom: Model["zoom"]): string => {
  if (!shown.size || zoom.scale === null) return "";
  if (!shown.size.intrinsic) return zoom.enlarged ? "Enlarged" : "Fit";
  if (!zoom.enlarged) return zoom.scale === 100 ? "100%" : `${zoom.scale}% (Fit)`;
  return zoom.scale === 100 ? "100% (Actual)" : `${zoom.scale}%`;
};

const detailsFacts = (
  shown: Shown,
  zoom: Model["zoom"],
  captionText: string,
): { label: string; value: string }[] => {
  const facts: { label: string; value: string }[] = [];
  if (shown.size?.intrinsic)
    facts.push({
      label: "Resolution",
      value: `${shown.size.width} × ${shown.size.height} px`,
    });
  const scale = scaleText(shown, zoom);
  if (scale) facts.push({ label: "Scale", value: scale });
  const alt = shown.image.alt.trim();
  if (
    alt &&
    alt !== DEFAULT_IMAGE_ALT &&
    alt !== ATTACHED_IMAGE_ALT &&
    alt !== captionText
  )
    facts.push({ label: "Alt text", value: alt });
  return facts;
};

// The viewer belongs to the place it opened on, and a move elsewhere ends it
// (records/dialog-opening.js).
const KeepPlace = keepPlace("MediaViewer.place", viewerOpening);

// The viewer's keys, on its dialog: Escape closes it, as Close does, `c` comments on the
// image on screen, `z` zooms, and Left and Right step while the image stands at its fit
// and pan it once enlarged, which PhotoSwipe does with the native key.
const VIEWER_KEYS = "image-viewer";
const viewerKeys = (model: Model, steps: boolean): KeyScope => ({
  scope: VIEWER_KEYS,
  stands: "around",
  title: "Image viewer",
  rows: [
    { command: "image.close", keys: ["Escape"], title: "close image", does: "runs" },
    {
      command: "image.comment",
      keys: ["c"],
      title: "comment on the image",
      does: runsIf(model.shown.image.commentable),
    },
    {
      command: "image.zoom",
      keys: ["z"],
      title: "zoom / fit",
      does: runsIf(model.zoom.zoomable),
    },
    {
      command: "image.previous",
      keys: ["ArrowLeft"],
      title: "previous image",
      does: runsIf(steps),
    },
    {
      command: "image.next",
      keys: ["ArrowRight"],
      title: "next image",
      does: runsIf(steps),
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
    ? MediaViewerMessage.Dismissed({ comments: false })
    : command === "image.comment"
      ? MediaViewerMessage.Dismissed({ comments: true })
      : command === "image.zoom"
        ? MediaViewerMessage.PressedZoom()
        : MediaViewerMessage.Stepped({ by: command === "image.previous" ? -1 : 1 });

const MediaViewer = Html.component({
  name: "MediaViewer",
  props: Schema.Struct({ opening: ViewerOpeningSchema }),
  model: MediaViewerModel,
  message: MediaViewerMessage,
  events: DialogEvents,
  reads: {
    place: {
      provider: GalleryPlace,
      select: (model: Model) => model.shown.step,
    },
    standing: {
      provider: StandingImage,
      select: (model: Model) => model.asked.step,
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
        url: image.url,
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
    Stepped: ($, { by }) =>
      $.run(
        StepImage.make({
          fromStep: $.model.asked.step,
          by,
        }),
      ),
    Asked: ($, { step, image }) => $.evolve({ asked: { step, image } }),
    Prepared: ($, { shown, place }) => {
      const on = $.model.shown;
      const revised = shown.step === on.step && on.size !== null;
      if (revised && !shown.size) {
        const image = { ...on.image, title: "", detail: OUTDATED };
        return $.evolve({ shown: { ...on, image }, said: OUTDATED });
      }
      const said = shown.step ? stepSaid(place, shown.image) : $.model.said;
      return $.evolve({
        shown,
        zoom: revised && Equal.equals(shown.size, on.size) ? $.model.zoom : UNZOOMED,
        said: revised ? "Image updated" : said,
      });
    },
    Zoomed: ($, { enlarged, zoomable, pannable, scale }) =>
      $.evolve({
        zoom: { enlarged, zoomable, pannable, scale, asked: $.model.zoom.asked },
      }),
    PressedZoom: ($) =>
      $.model.zoom.zoomable
        ? $.evolve({ zoom: { ...$.model.zoom, asked: $.model.zoom.asked + 1 } })
        : $.model,
    Dismissed: ($, { comments }) =>
      $.model.closing
        ? $.model
        : $.evolve({ closing: true }).run(
            DismissViewer.make({
              shownStep: $.model.shown.step,
              comments,
            }),
          ),
    // The dialog's `close`, which the viewer's own close brings, as does the browser
    // closing it itself, when it hands nobody back: the browser has placed focus.
    Closed: ($) => $.emit(DialogEvents.RequestedClose()),
  },
  view: (h, held) => {
    const image = h.reads.standing ?? held.asked.image;
    const model = { ...held, asked: { ...held.asked, image } };
    const { at, of } = h.reads.place;
    const steps = of > 1;
    // Its controls name the keys that press them where the keyboard runs them.
    return ScopeKeys(h, {
      key: "keyed",
      props: { scope: VIEWER_KEYS },
      view: (keys) =>
        viewerView(h, keys, model, h.props.opening.key, { at, of, steps }),
    });
  },
});

const originalLink = (h: Html.H<Msg>, url: string) =>
  h.a
    .attrs(
      controlAttributes("a", "lf-media-viewer-original", {
        pressable: true,
      }),
    )
    .attr("href", url)
    .attr("target", "_blank")
    .attr("rel", "noopener")
    .children("Open original");

const viewerView = (
  h: Html.H<Msg>,
  keys: ScopeKeysParts,
  model: Model,
  key: number,
  { at, of, steps }: { at: number; of: number; steps: boolean },
) => {
  const { shown, zoom } = model;
  const { title, detail } = shown.image;
  const captionText = fullCaption(shown.image);
  const facts = detailsFacts(shown, zoom, captionText);
  const format = imageFormat(shown);
  return modalDialog(h, {
    ref: DialogRef,
    className: "lf-media-viewer",
    fills: true,
    label: "Image viewer",
    scope: VIEWER_KEYS,
    open: !model.closing,
    onCancel: MediaViewerMessage.Dismissed({ comments: false }),
    onClose: MediaViewerMessage.Closed(),
    place: KeepPlace({ key }),
  })
    .attr("id", "lf-media-viewer")
    .children(
      KeyScopeRows(h, {
        key: "keys",
        props: { scope: viewerKeys(model, steps && !zoom.pannable) },
        onEmit: { Pressed: viewerPressed },
      }),
      h.div.class("lf-media-viewer-head").children(
        // Stay in flow even when uncaptioned so narrow wrapped rows keep the stepper
        // at one vertical position while stepping across captioned and plain images.
        h.div.class("lf-media-viewer-label").children(
          h.p
            .key(`caption ${shown.step}`)
            .class("lf-media-viewer-caption")
            .attr("hidden", captionText ? undefined : "")
            .onMount(TitleWhereCut({}))
            .children(
              title
                ? h.span.class("lf-media-viewer-title").children(renderInline(h, title))
                : null,
              title && detail
                ? h.span.class("lf-media-viewer-sep").children(captionSeparator(title))
                : null,
              detail
                ? h.span
                    .class("lf-media-viewer-detail")
                    .children(renderInline(h, detail))
                : null,
            ),
        ),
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
              buttonView(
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
              buttonView(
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
          buttonView(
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
          shown.image.commentable
            ? buttonView(
                h,
                "symbol",
                "",
                "Comment on the image",
                { key: "comment", action: "comment" },
                (press) =>
                  keys.control(
                    press.on("click", MediaViewerMessage.Dismissed({ comments: true })),
                    "image.comment",
                  ),
              )
            : null,
          buttonView(
            h,
            "symbol",
            "",
            "Image details",
            { key: "details", action: "more" },
            (press) =>
              press.attrs({
                popovertarget: DETAILS_POPOVER_ID,
                "aria-expanded": "false",
              }),
          ),
          buttonView(
            h,
            "symbol",
            "",
            "Close image viewer",
            { key: "close", action: "close" },
            (press) =>
              keys.control(
                press
                  .ref(CloseRef)
                  .on("click", MediaViewerMessage.Dismissed({ comments: false })),
                "image.close",
              ),
          ),
        ),
      ),
      h.div
        .class("lf-media-viewer-details lf-popover")
        .attrs({
          id: DETAILS_POPOVER_ID,
          popover: "auto",
          role: "group",
          "aria-label": "Image details",
        })
        .children(
          captionText
            ? h.div
                .class("lf-media-viewer-details-caption")
                .children(
                  title ? h.strong.children(renderInline(h, title)) : null,
                  detail ? h.p.children(renderInline(h, detail)) : null,
                )
            : null,
          facts.length
            ? h.dl
                .class("lf-facts")
                .children(
                  facts.map(({ label, value }) =>
                    h.div
                      .key(label)
                      .children(h.dt.children(label), h.dd.children(value)),
                  ),
                )
            : null,
          shown.url !== null
            ? h.div
                .class("lf-media-viewer-details-foot")
                .children(
                  originalLink(h, shown.url),
                  format
                    ? h.span.class("lf-media-viewer-format").children(format)
                    : null,
                )
            : null,
        ),
      // The stage's content box is the image's fit area, which PhotoSwipe's padding
      // reads. While the image prepares or fails, it stands on PhotoSwipe's backdrop.
      h.div
        .ref(StageRef)
        .class("lf-media-viewer-stage")
        .attr("data-lf-preparing", !shown.size ? "" : undefined)
        .children(
          shown.failure !== null
            ? h.div
                .class("lf-media-viewer-status")
                .children(
                  h.p.children(shown.failure),
                  shown.url !== null ? originalLink(h, shown.url) : null,
                )
            : shown.url === null
              ? h.div
                  .class("lf-media-viewer-status")
                  .children(h.p.children("Preparing image…"))
              : null,
        ),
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
            .key(`image ${shown.step} ${shown.size.width} ${shown.size.height}`)
            .class("lf-media-viewer-inspect")
            .onMount(
              Inspect({
                url: shown.url,
                alt: shown.image.alt,
                size: shown.size,
                zoom: zoom.asked,
                // The viewer says nothing of the image it opens on.
                grows: !model.said,
              }),
            ),
    );
};

// What a listener hears of a step's image: its place and its words.
const stepSaid = ({ at, of }: Place, image: Image) => {
  const place = at && of > 1 ? `Image ${at} of ${of}` : "";
  return [place, fullCaption(image) || image.alt].filter(Boolean).join(": ");
};

// ---------------------------------------------------------------------------
// The doors
// ---------------------------------------------------------------------------

export const MediaViewerDialog = dialogSlot(
  "ViewerOpening",
  viewerOpening,
  MediaViewer,
);

const open = (from: Element) => {
  const image = imageOf(from);
  if (image) openViewer(image, from);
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
      title: "open image viewer",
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
// Open the viewer on the image the user stands on, which the scope stood for as they
// pressed Enter.
const OpenImage = UiCommand.make("MediaKeys.open", { args: {} }, () =>
  Effect.sync(() => {
    const at = focused(readAtom);
    if (at && zoomableImages.has(at)) open(at);
    return Component.noop;
  }),
);
const MediaKeysMessage = UiSchema.TaggedEnum({
  Pressed: {},
});
// A plain press on what the viewer opens, heard on the document after the press's own
// target has had it, so a click a widget took, which it says by cancelling its default,
// keeps its meaning: an inspection press, else a link, which keeps its destination
// unless it leads to its own image, else an image `isZoomableImage` accepts.
const pressedImages = Subscription.make("MediaKeys.pressed", null, () =>
  listenEvents<typeof MediaKeysMessage.Type>((_send, signal) => {
    const pressed = (event: MouseEvent) => {
      if (event.defaultPrevented || !plainPress(event)) return;
      // The path ends at the document and the window, and an element whose id is
      // `matches` puts an object at `window.matches`, so only elements are asked.
      const path = event
        .composedPath()
        .filter((node): node is Element => node instanceof Element);
      const origin =
        path.find((node) => node.matches(INSPECTS)) ??
        path.find((node) => node instanceof HTMLAnchorElement) ??
        path.find(isZoomableImage);
      const opened = origin && imageOf(origin);
      if (!opened) return;
      event.preventDefault();
      openViewer(opened, focused(readAtom));
    };
    document.addEventListener("click", pressed, { signal });
  }),
);
/** Enter on an image the viewer opens, reported while the user is on one, and a press
 *  on one, heard while the chrome, which draws the viewer, draws this
 *  (document-root.js). */
export const MediaKeys = Html.component({
  name: "MediaKeys",
  model: Schema.Null,
  message: MediaKeysMessage,
  reads: { onImage: OnImage },
}).make({
  init: () => null,
  update: {
    Pressed: ($) => $.run(OpenImage.make({})),
  },
  subscriptions: () => [pressedImages],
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

/** Give images `isZoomableImage` accepts keyboard reach (`tabindex="0"` and Enter to
 * open the media viewer) and paint `data-lf-media-zoom` while keeping native `img` role. */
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
      setAttrIfChanged(node, MEDIA_ZOOM, "");
      claimReachStop(node);
    } else {
      mark(node, false);
      setAttrIfChanged(node, MEDIA_ZOOM, null);
      releaseReachStop(node);
    }
  };
  watchArrivals("img[src]", ["src", "alt", "aria-hidden", "usemap"], {
    arrive: sync,
    leave: (node) => {
      if (!(node instanceof HTMLImageElement)) return;
      mark(node, false);
      setAttrIfChanged(node, MEDIA_ZOOM, null);
      releaseReachStop(node);
    },
  });
}
