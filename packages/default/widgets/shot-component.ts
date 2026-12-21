/* lf-shot owns screenshot inspection: paired frames, slider, pixel difference,
 * outlines, scale, crop and scrolling. Its attributes state the captures' facts:
 * `density`, their device pixel ratio, and `focus="x y width height"`, the region in
 * their CSS pixels that every view opens cropped to.
 * The maintainer chose to let markup state them, so a pair written in a page opens on
 * its change; a containing package states them as an author does, and allocates the
 * box. The region is the author's to state rather than
 * the comparison's to find: a region's bounds would take in whatever else moved, such
 * as every row below one that grew.
 * Fit keeps both frames in the allocated box and never enlarges a capture
 * past 100%, because stretching a capture blurs it. A capture narrower than the box
 * sits at its own size; how large to capture is the author's call. Actual size pans
 * their images together inside those same windows, keeping both labels and views
 * visible.
 * Captures at two widths, such as a laptop beside a phone or 1x beside 2x, share no
 * coordinates to slide, flip, subtract or crop, so they show whole in Pair alone, each
 * fitted to its own half, and the views and options that need shared coordinates go.
 * Captures at one width share one source scale. The retained header belongs to the
 * allocated viewport, outside the image canvas. Controls stay in place when views
 * or scale change. Source labels are passive, and images never change modes.
 * Slider opens with its divider through the middle of the change (`middleOfChange`), or
 * of an author's focus, so part of the change stands on each side of it. At the frame's
 * own middle, a change in one half of the frame would show in one version alone. The
 * pair's pixels are read before the pair draws, so the divider never moves on a reader
 * who is already looking at it. Where one change moves others beside it, as a new table
 * column does, the middle can still leave the new content on Before's side; an author
 * opens such a pair in Pair.
 * In Slider, a plain image click alternates the divider's Before/After endpoints;
 * dragging and the divider's keyboard controls retain continuous adjustment.
 * Source labels retain their color while any of that image is visible; a fully
 * hidden source has a muted label, so endpoints identify the image being inspected.
 * A stacked pair labels each frame instead of the header, since left/right
 * bookends cannot identify vertically arranged images. Other views label the header.
 *
 * Pair chooses the orientation that gives both images the larger scale. A bounded
 * host supplies the height; stacked frames in flow fit the screen below the toolbar.
 * In ordinary flow it takes only the height its windows need; the toolbar stays
 * in place while content below follows the images. Fit recalculates for that
 * layout; 100% retains the captured CSS
 * scale, or bitmap pixels when no `density` is stated. The reader's inspection
 * choices, the view, scale, full frame, outlines and the divider's position, are how
 * they look at the pair in this tab, not the document's application state. The tab
 * keeps each choice that differs from where the pair opens (the `inspection` member,
 * extending-leaf.md, "Where a widget keeps its state"), so a shot that mounts again, as one
 * in a thread view the user closes and opens again does, or after a reload, opens as
 * they left it, and follows the author's `view` until the reader picks another.
 *
 * Images and their source-coordinate marks share one clipped plane. Cropping moves
 * that plane, including pixel masks, rather than having each renderer reinterpret
 * the focus rectangle. Pixel comparison runs on demand, one comparison at a time and
 * a frame apart, so a page of shots stays responsive. Masks are computed only while
 * Pixels shows, and change outlines only while Outline changes is on outside Pixels.
 *
 * A pair opens in the view its `view` attribute names, Slider by default, unless the
 * reader chose another in this tab, and the reader chooses from there. The maintainer
 * chose to make it the author's setting, since each view shows a different kind of
 * change best and Slider's even split shows only one version of a change that sits in
 * one half of the frame. Effect UI Kit's `Slider` owns the comparison divider, and its
 * `RadioGroup` (`radioGroup`) owns the view chooser. Pixels needs only the two images,
 * so it shows at once, and its mask follows.
 * The divider's exact position survives switching views.
 * Replacing either capture refreshes evidence inside the retained controls and
 * viewports, preserving the reader's inspection. A replaced pair loads as the first
 * pair does: its predecessor's frames stand until its own load, and outlines and a
 * mask show only once read for the frames drawn, so none stands over another pair's
 * frames. New facts for the same pair, such as a focus, keep its reading. A refused
 * pair draws no frames beside its refusal. Holding the old frames, outlines and mask
 * whole until the new pair's reading and mask had loaded took a second set of queries,
 * a Model field naming the pair on screen and a rule for moving it, on a path only a
 * script restating a pair in place reaches, so that path redraws instead.
 * The props are data: the pair's facts as its attributes state them. One stage Mount
 * (`ShotSurface`) measures the allocated room and reports layout changes; refusals
 * report through `ShowFailure`.
 * Pair's images are original-image links using the shared viewer; dragging or
 * scrolling them never opens the viewer. Image options holds scale, outlines and the
 * pixel key, so the row holds only the views and nothing there reads as a fourth one.
 * Print shows both complete original images. */
import {
  AsyncResult,
  Component,
  Effect,
  Html,
  HtmlCommand,
  Layer,
  Mount,
  Option,
  Query,
  Queue,
  Schema,
  Slider,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { ThreadMark } from "/runtime/threads.js";
import {
  asReadingRegion,
  Busy,
  drawRoot,
  Kept,
  ReadingRegions,
  ShowFailure,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";
import { scopedMediaUrl } from "/runtime/widget-api.js";
import { canvas2D } from "/runtime/lib/canvas.js";
import { actionPress, offerAttributes, radioGroup } from "/runtime/lib/controls.js";
import { listenEvents, noop } from "/runtime/lib/effect-helpers.js";
import {
  cancelRender,
  nextFrame,
  nextRender,
  sizeObserver,
} from "/runtime/lib/frame-pass.js";
import { layoutPx } from "/runtime/lib/keeps.js";
import { scrollMoves } from "/runtime/lib/scroll-range.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import { tooltip } from "/runtime/lib/tooltip.js";
import {
  compareImagePixels,
  compareImages,
  describeDifference,
  middleOfChange,
  paperOf,
} from "./image-difference.js";
import { fitShotGeometry } from "./shot-geometry.js";
import type { ShotGeometry } from "./shot-geometry.js";

const View = Schema.Literals(["slider", "pair", "pixels"]);
const Side = Schema.Literals(["before", "after"]);
const Scale = Schema.Literals(["fit", "actual"]);
const defaultLabels = { before: "Before", after: "After" };
const views = { slider: "Slider", pair: "Pair", pixels: "Pixels" };
const scales = { fit: "Fit", actual: "100%" };
const sides = Side.literals;
const Rectangle = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
});
const Metadata = Schema.Struct({
  pixelRatio: Schema.UndefinedOr(Schema.Number),
  focus: Schema.UndefinedOr(Rectangle),
});
const Sources = Schema.Struct({ before: Schema.String, after: Schema.String });
const ShotAttributes = Schema.Struct({
  alt: Schema.String,
  sources: Sources,
  labels: Sources,
  metadata: Metadata,
});
const Capture = Schema.Struct({
  sources: Sources,
  metadata: Metadata,
  urls: Sources,
  width: Schema.Number,
  height: Schema.Number,
  widths: Schema.Struct({ before: Schema.Number, after: Schema.Number }),
  /** Where Slider's divider opens, in percent of the shown region from its left. */
  middle: Schema.Number,
});
const Reading = Schema.Struct({
  width: Schema.Number,
  height: Schema.Number,
  description: Schema.String,
  regions: Schema.Array(
    Schema.Struct({
      ...Rectangle.fields,
      side: Side,
      kind: Schema.Literals(["changed", "moved"]),
    }),
  ),
});
const Mask = Schema.Struct({
  url: Schema.String,
  paper: Schema.NullOr(Schema.Struct({ color: Schema.String, scheme: Schema.String })),
});
const Room = Schema.Struct({
  available: Schema.Number,
  availableHeight: Schema.UndefinedOr(Schema.Number),
  screenHeight: Schema.Number,
  labelHeight: Schema.Number,
  gap: Schema.Number,
  rtl: Schema.Boolean,
});
const SourceGeometry = Schema.Struct({
  sourceWidth: Schema.Number,
  sourceHeight: Schema.Number,
  focus: Schema.UndefinedOr(Rectangle),
});
const Message = UiSchema.TaggedEnum({
  MeasuredRoom: { room: Room },
  ViewChosen: { view: View },
  ScaleChosen: { scale: Scale },
  OptionsOpened: {},
  FullFrameChanged: { full: Schema.Boolean },
  OutlinesChanged: { outlines: Schema.Boolean },
  DividerRead: { position: Schema.Number },
  DividerPressed: {},
  SliderClicked: {},
});
type Msg = typeof Message.Type;
type Capture = typeof Capture.Type;
type Sources = typeof Sources.Type;
type Metadata = typeof Metadata.Type;
type Reading = typeof Reading.Type;
type Mask = typeof Mask.Type;

function parseFocus(raw: string | null) {
  if (raw === null) return undefined;
  const parts = raw.trim().split(/\s+/);
  if (parts.length !== 4) return undefined;
  const [x = NaN, y = NaN, width = NaN, height = NaN] = parts.map(Number);
  return Number.isFinite(x + y + width + height) &&
    x >= 0 &&
    y >= 0 &&
    width > 0 &&
    height > 0
    ? { x, y, width, height }
    : undefined;
}

export function readAttributes(
  source: Readonly<Record<string, string>> | undefined,
): typeof ShotAttributes.Type {
  const attr = (name: string): string | null => source?.[name] ?? null;
  const density = Number(attr("density"));
  return {
    alt: attr("alt") ?? "",
    sources: {
      before: attr("before") ?? "",
      after: attr("after") ?? "",
    },
    labels: {
      before: attr("before-label") || defaultLabels.before,
      after: attr("after-label") || defaultLabels.after,
    },
    metadata: {
      pixelRatio: density > 0 ? density : undefined,
      focus: parseFocus(attr("focus")),
    },
  };
}

const turns: (() => Promise<void>)[] = [];
let comparing = false;
async function takeTurns() {
  comparing = true;
  while (turns.length) {
    await new Promise<void>((resolve) => nextFrame(() => resolve()));
    await turns.shift()?.();
  }
  comparing = false;
}
function inTurn<T>(work: () => T | PromiseLike<T>) {
  return new Promise<T>((resolve, reject) => {
    turns.push(() => Promise.resolve().then(work).then(resolve, reject));
    if (!comparing) void takeTurns();
  });
}

type Images = [HTMLImageElement, HTMLImageElement];
function loadImage(source: string) {
  const image = document.createElement("img");
  image.crossOrigin = "anonymous";
  return new Promise<HTMLImageElement>((resolve, reject) => {
    image.onload = () => resolve(image);
    image.onerror = reject;
    if (source)
      image.src = source.startsWith("/media/") ? scopedMediaUrl(source) : source;
    else reject(new Error("Missing capture"));
  });
}
function inspectCapture(sources: Sources, metadata: Metadata, images: Images): Capture {
  const [before, after] = images;
  const widths = { before: before.naturalWidth, after: after.naturalWidth };
  const { focus, pixelRatio = 1 } = metadata;
  if (
    widths.before === widths.after &&
    focus &&
    images.some(
      (image) =>
        focus.x + focus.width > image.naturalWidth / pixelRatio ||
        focus.y + focus.height > image.naturalHeight / pixelRatio,
    )
  )
    throw new Error(
      `focus ${focus.x},${focus.y} ${focus.width}×${focus.height} CSS px falls outside its captured images`,
    );
  return {
    sources,
    metadata,
    urls: { before: before.src, after: after.src },
    width: Math.max(widths.before, widths.after),
    height: Math.max(before.naturalHeight, after.naturalHeight),
    widths,
    middle:
      focus || widths.before !== widths.after
        ? 50
        : Math.round(100 * middleOfChange(compareImagePixels(before, after))),
  };
}
const reasonOf = (reason: unknown) =>
  reason instanceof Error ? reason.message : String(reason);
const superseded = (signal: AbortSignal) => {
  if (signal.aborted) throw new Error("superseded");
};

/** The pair the markup names, decoded and checked against its facts. */
class LoadCapture extends Query.Service<LoadCapture>()("lf-shot/LoadCapture", {
  args: { sources: Sources, metadata: Metadata },
  success: Capture,
  error: Schema.String,
  staleTime: "Infinity",
}) {}
/** Where a pair's pixels differ, read on demand when outlines are on, one shot at a time. */
class ReadDifference extends Query.Service<ReadDifference>()("lf-shot/ReadDifference", {
  args: { sources: Sources },
  success: Reading,
  error: Schema.String,
  staleTime: "Infinity",
}) {}
/** A pair's changed pixels as an image, read on demand while Pixels shows. */
class DrawMask extends Query.Service<DrawMask>()("lf-shot/DrawMask", {
  args: { sources: Sources },
  success: Mask,
  error: Schema.String,
  staleTime: "Infinity",
}) {}

// A data URL travels with the mask as ordinary Model data. There is no object URL
// to revoke if a replacement overtakes the query or the widget leaves the page.
function maskDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Pixel mask unreadable"));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

// The queries' fetchers, with the images each capture decodes, once, for its frames
// and every reading of its pixels. They last as long as the shots built with them, and
// a load that fails is forgotten, so a pair that names it again loads it again.
export const shotQueries = Layer.suspend(() => {
  const decoded = new Map<string, Promise<HTMLImageElement>>();
  const loadPair = ({ before, after }: Sources): Promise<Images> =>
    Promise.all(
      [before, after].map((source) => {
        let loading = decoded.get(source);
        if (!loading) {
          loading = loadImage(source);
          decoded.set(source, loading);
          loading.catch(() => decoded.delete(source));
        }
        return loading;
      }),
    ) as Promise<Images>;
  return Layer.mergeAll(
    LoadCapture.toLayer(({ sources, metadata }) =>
      Effect.tryPromise({
        try: async () => {
          const images = await loadPair(sources).catch(() => {
            throw new Error(
              metadata.focus
                ? "focus needs two decoded images"
                : "capture pair not loaded",
            );
          });
          return inspectCapture(sources, metadata, images);
        },
        catch: reasonOf,
      }),
    ),
    ReadDifference.toLayer(({ sources }) =>
      Effect.tryPromise({
        try: (signal) =>
          inTurn(async () => {
            superseded(signal);
            const reading = await compareImages(...(await loadPair(sources)));
            return { ...reading, description: describeDifference(reading) };
          }),
        catch: reasonOf,
      }),
    ),
    DrawMask.toLayer(({ sources }) =>
      Effect.tryPromise({
        try: (signal) =>
          inTurn(async () => {
            superseded(signal);
            const images = await loadPair(sources);
            const { width, height, data } = compareImagePixels(...images);
            const canvas = new OffscreenCanvas(width, height);
            canvas2D(canvas).putImageData(new ImageData(data, width, height), 0, 0);
            const url = await maskDataUrl(
              await canvas.convertToBlob({ type: "image/png" }),
            );
            const image = document.createElement("img");
            image.src = url;
            await image.decode();
            return { url, paper: paperOf(images[1]) };
          }),
        catch: reasonOf,
      }),
    ),
  );
});

// One stage Mount measures the allocated room once a frame as the stage, toolbar or
// window resizes (reading outside ResizeObserver delivery, since applying a fit can
// change the observed height), and announces layout changes when the shot's source or
// inspection mode changes.
const ShotSurface = Mount.makeStream(
  "WatchShotSurface",
  {
    args: {
      source: SourceGeometry,
      view: View,
      scale: Scale,
      full: Schema.Boolean,
    },
  },
  (stage: HTMLElement, _initial, changes) =>
    Stream.callback<Msg>((queue) =>
      Effect.gen(function* () {
        const signal = yield* Effect.abortSignal;
        const host = stage.parentElement;
        const toolbar = host?.querySelector<HTMLElement>(":scope > .lf-shot-toolbar");
        let frame = 0;
        const measure = () => {
          const style = getComputedStyle(stage);
          const padding =
            parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
          const available =
            stage.clientWidth -
            parseFloat(style.paddingLeft) -
            parseFloat(style.paddingRight);
          if (available <= 0) return;
          const gap = parseFloat(style.getPropertyValue("--lf-shot-gap")) || 0;
          const label = stage.querySelector<HTMLElement>(".lf-shot-frame-label");
          const labelHeight =
            (label ? parseFloat(getComputedStyle(label).blockSize) : NaN) ||
            (parseFloat(style.getPropertyValue("--lf-shot-label-height")) || 0) + gap;
          const screen =
            stage.ownerDocument.documentElement.clientHeight || window.innerHeight;
          Queue.offerUnsafe(
            queue,
            Message.MeasuredRoom({
              room: {
                available,
                availableHeight:
                  style.getPropertyValue("--lf-holds-height").trim() === "1"
                    ? stage.clientHeight - padding
                    : undefined,
                screenHeight: screen - (toolbar?.offsetHeight ?? 0) - padding,
                labelHeight,
                gap,
                rtl: style.direction === "rtl",
              },
            }),
          );
        };
        const later = () => {
          if (frame) return;
          frame = nextRender(() => {
            frame = 0;
            measure();
          });
        };
        const size = sizeObserver(later);
        size.observe(stage);
        if (toolbar) size.observe(toolbar);
        window.addEventListener("resize", later, { passive: true, signal });
        later();
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            cancelRender(frame);
            size.disconnect();
          }),
        );
        // Room measurements follow Leaf's own layout. Only the shot's intrinsic size,
        // crop or inspection controls can change these args.
        yield* Stream.runForEach(Stream.drop(changes, 1), () =>
          Effect.sync(() => layoutChanged(host ?? stage)),
        ).pipe(Effect.forkScoped);
      }),
    ),
);
// Works around Effect: `Slider` does not ignore non-primary `pointerdown` events.
// A second finger must not start a drag or steal focus from the primary contact's
// destination, so this capture listener stops non-primary contacts before `Slider`'s
// control sees them. Removed once `Slider` checks `event.isPrimary` in `onDown`.
const GuardDivider = Mount.makeStream("GuardShotDivider", {}, (node: HTMLDivElement) =>
  listenEvents<never>((_send, signal) => {
    node.addEventListener(
      "pointerdown",
      (event) => {
        if (!event.isPrimary) event.stopPropagation();
      },
      { capture: true, signal },
    );
  }),
);
const SyncPanes = Mount.makeStream("SyncShotPanes", {}, (canvas: HTMLDivElement) =>
  listenEvents<never>((_send, signal) => {
    canvas.addEventListener(
      "scroll",
      ({ target }) => {
        const panes = [...canvas.querySelectorAll<HTMLDivElement>(".lf-shotviewport")];
        if (!(target instanceof HTMLDivElement) || !panes.includes(target)) return;
        const { scrollLeft: left, scrollTop: top } = target;
        for (const peer of panes)
          if (peer !== target && scrollMoves(peer, { left, top }))
            peer.scrollTo({ left, top, behavior: "instant" });
      },
      { capture: true, passive: true, signal },
    );
  }),
);

function isView(view: unknown): view is typeof View.Type {
  return view === "slider" || view === "pair" || view === "pixels";
}

// The reader's inspection choices that differ from where the pair opens, as this tab
// keeps them.
const Inspection = Schema.Struct({
  view: Schema.optionalKey(View),
  scale: Schema.optionalKey(Scale),
  full: Schema.optionalKey(Schema.Boolean),
  outlines: Schema.optionalKey(Schema.Boolean),
  position: Schema.optionalKey(Schema.Number),
});
type Inspection = typeof Inspection.Type;
// The divider stands where the pair opens it until the reader moves it.
type Choices = Required<Omit<Inspection, "position">> & { position: number | null };
// Where a pair opens before the reader chooses anything.
const openingViewOf = (props: Props): typeof View.Type => {
  const raw = props.attrs?.view;
  return isView(raw) ? raw : "slider";
};
const opening = (props: Props): Choices => ({
  view: openingViewOf(props),
  scale: "fit",
  full: false,
  outlines: false,
  position: null,
});
const decodeInspection = Schema.decodeUnknownOption(Inspection);

const ShotProps = Schema.Struct(widgetProps);
const ShotModel = Schema.Struct({
  room: Schema.NullOr(Room),
  view: View,
  scale: Scale,
  full: Schema.Boolean,
  outlines: Schema.Boolean,
  position: Schema.NullOr(Schema.Number),
  dragged: Schema.Boolean,
  pixelsVisited: Schema.Boolean,
});
type Model = typeof ShotModel.Type;
/** The model as a view draws it, its divider placed. */
type Drawn = Model & { position: number };
type Props = typeof ShotProps.Type;

const attributesOf = (props: Props) => readAttributes(props.attrs);

/** What the tab keeps (`kept: ["inspection"]`): each choice `model` holds that differs
 *  from where the pair opens, and none where the reader has left it as it opens. */
export function inspectionOf(model: Model, props: Props) {
  const start = opening(props);
  return Object.fromEntries(
    (Object.keys(start) as (keyof Choices)[])
      .filter((choice) => model[choice] !== start[choice])
      .map((choice) => [choice, model[choice]]),
  );
}
const sameRoom = Schema.toEquivalence(Room);

// What the view draws from: the frames the capture query holds, and the reading and
// mask read for them.
type Evidence = {
  readonly capture: Capture | null;
  readonly reading: Reading | null;
  readonly mask: Mask | null;
};
function metadataOf(shown: Evidence, props: Props) {
  return shown.capture?.metadata ?? attributesOf(props).metadata;
}
function sourceOf(shown: Evidence, props: Props) {
  const { focus, pixelRatio = 1 } = metadataOf(shown, props);
  return {
    sourceWidth: (shown.capture?.width ?? 0) / pixelRatio,
    sourceHeight: (shown.capture?.height ?? 0) / pixelRatio,
    focus,
  };
}
const Trigger = Html.ref("shot-options", "button");
const ScaleButton = Html.ref("shot-scale", "button");

type Result<A> = AsyncResult.AsyncResult<A, string>;
const valueOf = <A>(result: Result<A>) => Option.getOrNull(AsyncResult.value(result));
// A result its query holds for its current args, not one kept while newer args load.
const fresh = <A>(result: Result<A>) =>
  AsyncResult.isSuccess(result) && !result.waiting ? result.value : null;
// Whether a pair shares coordinates, as two captures at one width do.
const alignedPair = (capture: Capture | null) =>
  !capture || capture.widths.before === capture.widths.after;
// A reading and a mask read the pixels of the pair whose frames are drawn.
const drawnPair = (capture: Result<Capture>) => {
  const drawn = valueOf(capture);
  return drawn && alignedPair(drawn) ? { sources: drawn.sources } : undefined;
};
/** What the view draws from the queries' results: the frames the capture query
 *  holds, kept while a replacement loads; the reading and the mask only once read for
 *  those frames, so none stands over another pair's; and the first refusal. */
export function evidenceOf(queries: {
  readonly capture: Result<Capture>;
  readonly reading: Result<Reading>;
  readonly mask: Result<Mask>;
}): Evidence & { readonly error: string | null } {
  const { capture, reading, mask } = queries;
  return {
    capture: valueOf(capture),
    reading: fresh(reading),
    mask: fresh(mask),
    error:
      [capture, reading, mask]
        .map((result) => Option.getOrNull(AsyncResult.error<unknown, string>(result)))
        .find((reason) => reason !== null) ?? null,
  };
}
// Shot owns the two frames while its view moves them between Pair and Slider.
const ShotFrame = Html.component({
  name: "ShotFrame",
  model: Schema.Struct({}),
  message: Schema.Never,
  slots: ["frame"],
}).make({
  init: () => ({}),
  update: {},
  view: (h) => h.slots.frame,
});

export const Shot = Html.component({
  name: "Shot",
  props: ShotProps,
  model: ShotModel,
  message: Message,
  children: () => ({ frames: Component.childMany(ShotFrame, { keys: sides }) }),
  // Outlines are computed only while enabled outside Pixels, and masks only while Pixels shows.
  queries: {
    capture: {
      query: LoadCapture,
      args: ({ props }) => {
        const attributes = attributesOf(props);
        return {
          sources: attributes.sources,
          metadata: attributes.metadata,
        };
      },
    },
    reading: {
      query: ReadDifference,
      args: ({ model, queries }) =>
        model.outlines && model.view !== "pixels"
          ? drawnPair(queries.capture)
          : undefined,
    },
    mask: {
      query: DrawMask,
      args: ({ model, queries }) =>
        model.view === "pixels" ? drawnPair(queries.capture) : undefined,
    },
  },
}).make({
  // A pair opens in the choices the tab kept, where it can read them.
  init: ({ props }) => {
    const kept = Option.getOrUndefined(decodeInspection(props.kept?.inspection));
    const inspection = { ...opening(props), ...kept };
    return {
      room: null,
      ...inspection,
      dragged: false,
      pixelsVisited: inspection.view === "pixels",
    };
  },
  update: {
    MeasuredRoom: ($, { room }) =>
      $.model.room && sameRoom(room, $.model.room) ? $ : $.evolve({ room }),
    ViewChosen: ($, { view }) => {
      if (view === $.model.view) return $;
      const next: Model = {
        ...$.model,
        view,
        pixelsVisited: $.model.pixelsVisited || view === "pixels",
      };
      return $.set(next).run(
        Kept.set(
          { id: $.props.id ?? "", name: "inspection", scope: $.props.scope },
          inspectionOf(next, $.props),
        ),
      );
    },
    ScaleChosen: ($, { scale }) => {
      const next: Model = { ...$.model, scale };
      return $.set(next).run(
        HtmlCommand.focus(Trigger, noop),
        Kept.set(
          { id: $.props.id ?? "", name: "inspection", scope: $.props.scope },
          inspectionOf(next, $.props),
        ),
      );
    },
    OptionsOpened: ($) => $.run(HtmlCommand.focus(ScaleButton.at($.model.scale), noop)),
    FullFrameChanged: ($, { full }) => {
      const next: Model = { ...$.model, full };
      return $.set(next).run(
        Kept.set(
          { id: $.props.id ?? "", name: "inspection", scope: $.props.scope },
          inspectionOf(next, $.props),
        ),
      );
    },
    OutlinesChanged: ($, { outlines }) => {
      const next: Model = { ...$.model, outlines };
      return $.set(next).run(
        Kept.set(
          { id: $.props.id ?? "", name: "inspection", scope: $.props.scope },
          inspectionOf(next, $.props),
        ),
      );
    },
    DividerPressed: ($) => $.evolve({ dragged: false }),
    DividerRead: ($, { position }) => {
      const next: Model = { ...$.model, position, dragged: true };
      return $.set(next).run(
        Kept.set(
          { id: $.props.id ?? "", name: "inspection", scope: $.props.scope },
          inspectionOf(next, $.props),
        ),
      );
    },
    SliderClicked: ($) => {
      if ($.model.dragged) return $;
      const next: Model = { ...$.model, position: ($.model.position ?? 50) > 50 ? 0 : 100 };
      return $.set(next).run(
        Kept.set(
          { id: $.props.id ?? "", name: "inspection", scope: $.props.scope },
          inspectionOf(next, $.props),
        ),
      );
    },
  },
  view: (h, inspected) => {
    // The options popover, named by an id no other shot gives its own.
    const optionsId = h.id("options");
    const { alt, labels } = attributesOf(h.props);
    const { queries } = h;
    const { error, ...shown } = evidenceOf(queries);
    const aligned = alignedPair(shown.capture);
    const middle = shown.capture?.middle ?? 50;
    const model: Drawn = {
      ...inspected,
      // The slider measures from the reading direction's start, a capture from its left.
      position: inspected.position ?? (inspected.room?.rtl ? 100 - middle : middle),
      // Two widths leave the reader's choices kept for a pair they suit.
      ...(aligned
        ? {}
        : { view: "pair", scale: "fit", full: true, pixelsVisited: false }),
    };
    const source = sourceOf(shown, h.props);
    const geometry =
      model.room &&
      fitShotGeometry({
        ...model.room,
        ...source,
        full: model.full,
        actual: model.scale === "actual",
        view: model.view,
      });
    const stacked = aligned && model.view === "pair" && geometry?.layout === "stack";
    const frames = sides.map((side) =>
      h.children.frames(side, {
        slots: { frame: shotFrame(h, side, labels[side], model, shown, alt, stacked) },
      }),
    );
    // A refused pair draws no frames beside its refusal, nor a divider over none.
    const captures =
      error && !shown.capture
        ? undefined
        : model.view === "slider"
          ? Slider(h, {
              key: "comparison",
              props: {
                value: model.position,
                min: 0,
                max: 100,
                step: 1,
                largeStep: 10,
              },
              onEmit: {
                Moved: ({ value }) => Message.DividerRead({ position: Number(value) }),
                Committed: () => undefined,
              },
              view: (slider) =>
                slider
                  .root(
                    h.div
                      .class("lf-shotcomparison lf-media-frame")
                      .attrs({
                        ...generated,
                        "data-lf-position": String(model.position),
                      })
                      .style({ "--lf-shot-position": `${model.position}%` })
                      .on("pointerdown", ({ button }) =>
                        button === 0 ? Message.DividerPressed() : undefined,
                      ),
                  )
                  .children(
                    frames,
                    slider
                      .control(h.div.class("lf-shot-slider-control").attrs(generated))
                      .children(
                        slider
                          .track(
                            h.div
                              .class("lf-shot-divider-track")
                              .attrs(generated)
                              .onMount(GuardDivider({})),
                          )
                          .children(
                            h.span
                              .attrs(offerAttributes("span", "lf-shot-divider-line"))
                              .attr("aria-hidden", "true"),
                            slider
                              .thumb({
                                element: h.div
                                  .class("lf-shot-divider-handle")
                                  .attr("data-lf-focus-face", "")
                                  .attr("title", `${labels.before} and ${labels.after}`)
                                  .attrs(generated),
                                input: h.input.class("lf-shot-divider-input").attrs({
                                  ...generated,
                                  "data-lf-focus-face": "control",
                                  "aria-label": `${labels.before} and ${labels.after} — ${alt}`,
                                  "aria-valuetext": `${labels.before} ${model.position}%, ${labels.after} ${100 - model.position}%`,
                                }),
                              })
                              .children(
                                h.span
                                  .attrs(offerAttributes("span", "lf-shot-handle"))
                                  .attr("aria-hidden", "true"),
                              ),
                          ),
                      ),
                  ),
            })
          : frames;
    const style = geometry
      ? Object.fromEntries([
          ["--lf-shot-room", layoutPx(geometry.room)],
          ...Object.entries(geometry.lengths).map(([name, value]) => [
            `--lf-shot-${name}`,
            layoutPx(value),
          ]),
          ...Object.entries(geometry.props).map(([name, value]) => [
            `--lf-shot-${name}`,
            value,
          ]),
        ])
      : {};
    return drawRoot(h, (root) =>
      root
        .class("lf-shotview")
        .attrs({
          "data-lf-scroll-host": "capture",
          "data-lf-shot-mode": model.view,
          "data-lf-shot-scale": model.scale,
          "data-lf-shot-layout": aligned ? geometry?.layout : "own",
          "data-lf-shot-crop": geometry ? String(geometry.crop) : undefined,
          "data-lf-shot-focus": geometry ? String(geometry.focus) : undefined,
        })
        .style(style)
        .children(
          toolbar(h, model, shown, optionsId, geometry, h.props),
          // The stage's own mount measures it, so it scrolls the capture's reading region
          // from a part's layer beside that mount.
          ReadingRegions(h, {
            view: (regions) =>
              regions
                .region(h.div, { name: "capture" })
                .class("lf-shotstage")
                .attrs({
                  ...generated,
                  tabindex: "0",
                  role: "region",
                  "aria-label": `Screenshot comparison — ${alt}`,
                  "aria-description": shown.reading?.description,
                })
                .onMount(
                  ShotSurface({
                    source,
                    view: model.view,
                    scale: model.scale,
                    full: model.full,
                  }),
                )
                .children(
                  // The keys name the slider's own, which the browser answers.
                  withKeys(
                    h,
                    {
                      title: "On a screenshot divider",
                      rows: model.view === "slider" ? dividerRows : [],
                    },
                    (keys) => {
                      const canvas = keys
                        .scope(h.div)
                        .class("lf-shotcanvas")
                        .attrs(generated);
                      // A pair at actual size scrolls its two viewports together.
                      return (
                        model.view === "pair" && model.scale === "actual"
                          ? canvas.onMount(SyncPanes())
                          : canvas
                      ).children(
                        captures,
                        model.pixelsVisited ? pixels(h, shown, alt) : undefined,
                      );
                    },
                  ),
                ),
          }),
          error && ShowFailure(h, { key: "failure", props: { reason: error } }),
          // Last, so the hold coming and going leaves every other child where it stands.
          (queries.capture.waiting ||
            queries.reading.waiting ||
            queries.mask.waiting) &&
            Busy(h, {}),
        ),
    );
  },
});

const generated = { "data-lf-gen": "1" };
const dividerRows = [
  {
    id: "screenshot.adjust",
    keys: ["ArrowLeft", "ArrowRight"],
    repeat: true,
    title: "adjust the comparison",
  },
  { id: "screenshot.edge", keys: ["Home", "End"], title: "show before or after" },
];

function caption<M>(
  h: Html.H<M>,
  side: typeof Side.Type,
  label: string,
  said: boolean,
  alt?: string,
  hidden = false,
) {
  return h.span
    .attrs(offerAttributes("span", "lf-shotcap"))
    .attrs({
      "data-lf-state": side,
      "data-lf-said": said ? "" : undefined,
      "data-lf-echo": said ? undefined : "",
      "aria-label": alt === undefined ? undefined : `${label} — ${alt}`,
      "data-lf-shot-hidden": hidden ? "" : undefined,
    })
    .children(label);
}

function shotFrame(
  h: Html.H<Msg>,
  side: typeof Side.Type,
  label: string,
  model: Drawn,
  shown: Evidence,
  alt: string,
  stacked: boolean,
) {
  const frame = h.div.class("lf-shotframe").attrs({
    ...generated,
    "data-lf-state": side,
    "data-lf-scroll-host": side,
  });
  return (
    model.view === "slider"
      ? frame.on("click", ({ button, alt: altKey, ctrl, meta, shift }) =>
          button === 0 && !altKey && !ctrl && !meta && !shift
            ? Message.SliderClicked()
            : undefined,
        )
      : frame
  ).children(
    h.div
      .class("lf-shot-frame-label")
      .attrs({ ...generated, "data-lf-state": side })
      .children(caption(h, side, label, stacked)),
    shotViewport(h, side, label, model, shown, alt),
  );
}

function shotViewport(
  h: Html.H<Msg>,
  side: typeof Side.Type,
  label: string,
  model: Drawn,
  shown: Evidence,
  alt: string,
) {
  const source = shown.capture?.urls[side];
  const { reading } = shown;
  const pair = model.view === "pair";
  const marks =
    reading &&
    h.div
      .attrs(offerAttributes("div", "lf-shotdiff"))
      .attr("aria-hidden", "true")
      .children(
        reading.regions
          .filter((region) => region.side === side)
          .map((region) =>
            h.span.attr("data-lf-shot-mark", region.kind).style({
              "--lf-shot-x": `${(100 * region.x) / reading.width}%`,
              "--lf-shot-y": `${(100 * region.y) / reading.height}%`,
              "--lf-shot-w": `${(100 * region.width) / reading.width}%`,
              "--lf-shot-h": `${(100 * region.height) / reading.height}%`,
            }),
          ),
      );
  const open = h.a
    .class("lf-shotimage lf-shot-open")
    .attrs({
      ...generated,
      "data-lf-focus-face": "control",
      "data-lf-shot-open": side,
      "data-lf-media-caption": `${label}: ${alt}`,
      "aria-label": `Open ${label} image — ${alt}`,
      href: pair ? source : undefined,
      tabindex: pair ? undefined : "-1",
    })
    .children(
      h.div
        .class("lf-shotplane")
        .attrs(generated)
        .children(
          h.img
            .attrs({
              crossorigin: "anonymous",
              alt: `${label}: ${alt}`,
              src: source,
            })
            .style({
              "--lf-shot-own-width":
                shown.capture &&
                layoutPx(
                  shown.capture.widths[side] / (shown.capture.metadata.pixelRatio ?? 1),
                ),
            }),
          marks ?? undefined,
        ),
    );
  return h.div
    .pipe(asReadingRegion({ name: side }))
    .class("lf-shotviewport lf-media-frame")
    .attrs({
      ...generated,
      "data-lf-focus-face": "",
      role: "region",
      "aria-label": `${label} — ${alt}`,
    })
    .children(
      // Only a pair's picture is a link to open; in the slider the tooltip is held
      // closed, leaving the press to the frame. Every view draws it, so switching
      // views keeps the picture's element.
      tooltip(h, open, {
        key: `open:${side}`,
        name: `Open ${label} image`,
        disabled: !pair,
      }),
    );
}

function toolbar(
  h: Html.H<Msg>,
  model: Drawn,
  shown: Evidence,
  optionsId: string,
  geometry: ShotGeometry | null,
  props: Props,
) {
  const metadata = metadataOf(shown, props);
  const aligned = alignedPair(shown.capture);
  const stacked = aligned && model.view === "pair" && geometry?.layout === "stack";
  const offer = offerAttributes;
  const scaleSays = (scale: typeof Scale.Type) =>
    scale === "actual"
      ? metadata.pixelRatio
        ? "Captured CSS size"
        : "One image pixel per CSS pixel"
      : geometry && `Fit · ${Math.round(geometry.fitScale * 100)}%`;
  const options = h.div
    .attrs(offer("div", "lf-shotoptions lf-popover"))
    .attrs({
      id: optionsId,
      popover: "auto",
      role: "group",
      "aria-label": "Image options",
    })
    .on("toggle", ({ open }) => (open ? Message.OptionsOpened() : undefined))
    .children(
      h.div
        .attrs(offer("div", "lf-shot-scale-options"))
        .attrs({ role: "group", "aria-label": "Image scale" })
        .children(
          Scale.literals.map((scale) =>
            actionPress(
              h,
              "word",
              "",
              undefined,
              { key: `scale:${scale}`, detail: [scaleSays(scale)] },
              (press) =>
                press
                  .ref(ScaleButton.at(scale))
                  .attrs({
                    "aria-pressed": scale === model.scale ? "true" : "false",
                    popovertarget: optionsId,
                    popovertargetaction: "hide",
                  })
                  .on("click", () => Message.ScaleChosen({ scale }))
                  .children(scales[scale]),
            ),
          ),
        ),
      h.label
        .attrs(offer("label", "lf-choice lf-shotchoice"))
        .attr("hidden", metadata.focus ? undefined : "")
        .children(
          h.input
            .attrs(offer("input", "", { type: "checkbox" }))
            .attr("type", "checkbox")
            .checked(model.full)
            .on("change", ({ checked }) =>
              Message.FullFrameChanged({ full: Boolean(checked) }),
            ),
          h.span.attrs(offer("span", "")).children("Full frame"),
        ),
      h.label.attrs(offer("label", "lf-choice lf-shotchoice")).children(
        h.input
          .attrs(offer("input", "lf-shot-outline", { type: "checkbox" }))
          .attr("type", "checkbox")
          .checked(model.outlines)
          .disabled(model.view === "pixels")
          .on("change", ({ checked }) =>
            Message.OutlinesChanged({ outlines: Boolean(checked) }),
          ),
        h.span.attrs(offer("span", "")).children("Outline changes"),
      ),
      h.div
        .attrs(offer("div", "lf-shot-pixel-key"))
        .children(
          h.span.attrs(offer("span", "lf-shot-key-swatch")).attr("aria-hidden", "true"),
          h.span.attrs(offer("span", "")).children("Changed pixels"),
        ),
    );
  const end = (position: number) =>
    model.view === "slider" && model.position === position;
  const { alt, labels } = attributesOf(props);
  return h.div.attrs(offer("div", "lf-shot-toolbar lf-ui")).children(
    caption(h, "before", labels.before, !stacked, alt, end(0)),
    h.div.attrs(offer("div", "lf-shot-actions")).children(
      aligned &&
        radioGroup(h, {
          className: "lf-shot-views",
          label: "Comparison view",
          items: View.literals,
          optionClass: "lf-shot-view",
          value: (view) => view,
          checked: (view) => model.view === view,
          onPick: (view) => Message.ViewChosen({ view }),
          render: (button, view) => button.children(views[view]),
        }),
      h.div.attrs(offer("div", "lf-shot-tools")).children(
        !props.exhibit && props.surface !== "message"
          ? ThreadMark(h, { key: "comment", props: { class: "lf-shot-comment" } })
          : null,
        aligned &&
          actionPress(
            h,
            "symbol",
            "lf-shot-scale",
            "Image options",
            { key: "options", action: "more" },
            (press) => press.ref(Trigger).attr("popovertarget", optionsId),
          ),
        aligned && options,
      ),
    ),
    caption(h, "after", labels.after, !stacked, alt, end(100)),
  );
}

function pixels(h: Html.H<Msg>, shown: Evidence, alt: string) {
  const { mask } = shown;
  return h.div
    .class("lf-shotpixels lf-shotimage lf-media-frame")
    .attrs({
      ...generated,
      role: "img",
      "aria-label": `Changed pixels: ${alt}`,
    })
    .children(
      h.div
        .class("lf-shotplane")
        .attrs(generated)
        .style({
          "--lf-shot-paper": mask?.paper?.color,
          colorScheme: mask?.paper?.scheme,
        })
        .children(
          h.img.attrs({ alt: "", src: shown.capture?.urls.after }),
          h.span.class("lf-shot-pixel-mask").style({
            "--lf-shot-pixels": mask ? `url("${mask.url}")` : undefined,
          }),
        ),
    );
}
