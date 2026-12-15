/* lf-shot owns screenshot inspection: paired frames, slider, pixel difference,
 * outlines, scale, crop and scrolling. Its attributes state the captures' facts:
 * `density`, their device pixel ratio, and `focus="x y width height"`, the region in
 * their CSS pixels that every view opens cropped to.
 * The maintainer chose to let markup state them, so a pair written in a page opens on
 * its change; a containing package states them as an author does, and allocates the
 * box. The region is the author's to state rather than
 * the comparison's to find: the comparison runs after presentation, so a region it
 * found would resize a shot the reader already sees, and its bounds would take in
 * whatever else moved, such as every row below one that grew.
 * Fit keeps both frames in the allocated box and never enlarges a capture
 * past 100%, because stretching a capture blurs it. A capture narrower than the box
 * sits at its own size; how large to capture is the author's call. Actual size pans
 * their images together inside those same windows, keeping both labels and views
 * visible.
 * Both frames always share one source scale. The retained header belongs to the
 * allocated viewport, outside the image canvas. Controls stay in place when views
 * or scale change. Source labels are passive, and images never change modes.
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
 * the focus rectangle. Pixel comparison runs after presentation, one comparison at a
 * time and a frame apart, so a page of shots stays responsive. A difference reading
 * waits its turn; a mask the reader pressed for goes to the front and waits only for
 * the comparison already running.
 *
 * A pair opens in the view its `view` attribute names, Slider by default, unless the
 * reader chose another in this tab, and the reader chooses from there. The maintainer
 * chose to make it the author's setting, since each view shows a different kind of
 * change best and Slider's even split shows only one version of a change that sits in
 * one half of the frame. Effect UI Kit's `Slider` owns the comparison divider, and its
 * `RadioGroup` (`radioGroup`) owns the view chooser. Pixels needs only the two images,
 * so it shows at once, and its mask follows. Masks are computed only once Pixels shows.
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
 * The props are data: the pair's facts as its attributes state them. The view draws
 * the shot's own element (`ShotRoot`), whose Mount follows its layout, and a refusal's
 * report (`ReportRefusal`) finds it by its ref.
 * Pair's images are original-image links using the shared viewer; dragging or
 * scrolling them never opens the viewer. Image options holds scale, outlines and the
 * pixel key, so the row holds only the views and nothing there reads as a fourth one.
 * Print shows both complete original images. */
import {
  AsyncResult,
  Command,
  Component,
  Effect,
  Html,
  HtmlCommand,
  Layer,
  Mount,
  Option,
  Query,
  Renderer,
  Schema,
  Slider,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  asReadingRegion,
  Busy,
  drawRoot,
  Kept,
  ReadingRegions,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";
import { afterPresentation, scopedMediaUrl } from "/runtime/widget-api.js";
import { canvas2D } from "/runtime/lib/canvas.js";
import { actionPress, offerAttributes, radioGroup } from "/runtime/lib/controls.js";
import { listenEvents, noop } from "/runtime/lib/effect-helpers.js";
import { failureView, reportFailure } from "/runtime/lib/failure.js";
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
  paperOf,
} from "./image-difference.js";
import { fitShotGeometry } from "./shot-geometry.js";
import type { ShotGeometry } from "./shot-geometry.js";

const View = Schema.Literals(["slider", "pair", "pixels"]);
const Side = Schema.Literals(["before", "after"]);
const Scale = Schema.Literals(["fit", "actual"]);
const labels = { before: "Before", after: "After" };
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
  metadata: Metadata,
});
const Capture = Schema.Struct({
  sources: Sources,
  metadata: Metadata,
  urls: Sources,
  width: Schema.Number,
  height: Schema.Number,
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
});
// What the stage measures of itself: its inner width, its inner height where it holds
// one, its block padding, the screen's height and the gap between views (shot.css,
// which the stage inherits), and the height of a frame's label it holds.
const StageRoom = Schema.Struct({
  available: Schema.Number,
  availableHeight: Schema.UndefinedOr(Schema.Number),
  padding: Schema.Number,
  screen: Schema.Number,
  gap: Schema.Number,
  label: Schema.NullOr(Schema.Number),
});
// What the toolbar measures of itself: its height, and the height of its caption.
const ToolbarRoom = Schema.Struct({
  height: Schema.Number,
  label: Schema.NullOr(Schema.Number),
});
const SourceGeometry = Schema.Struct({
  sourceWidth: Schema.Number,
  sourceHeight: Schema.Number,
  focus: Schema.UndefinedOr(Rectangle),
});
const Message = UiSchema.TaggedEnum({
  EvidenceRefused: { reason: Schema.String },
  MeasuredStage: { room: StageRoom },
  MeasuredToolbar: { room: ToolbarRoom },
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
  source: HTMLElement | Readonly<Record<string, string>> | undefined,
): typeof ShotAttributes.Type {
  const attr = (name: string): string | null =>
    source instanceof Element ? source.getAttribute(name) : (source?.[name] ?? null);
  const density = Number(attr("density"));
  return {
    alt: attr("alt") ?? "",
    sources: {
      before: attr("before") ?? "",
      after: attr("after") ?? "",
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
function inTurn<T>(work: () => T | PromiseLike<T>, pressed = false) {
  return new Promise<T>((resolve, reject) => {
    const turn = () => Promise.resolve().then(work).then(resolve, reject);
    if (pressed) turns.unshift(turn);
    else turns.push(turn);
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
  const width = before.naturalWidth;
  if (width !== after.naturalWidth)
    throw new Error(
      `before is ${width}px wide and after is ${after.naturalWidth}px — a pair has to be shot at one viewport, or the flip moves everything`,
    );
  const { focus, pixelRatio = 1 } = metadata;
  if (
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
    width,
    height: Math.max(before.naturalHeight, after.naturalHeight),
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
/** Where a pair's pixels differ, read after presentation, one shot at a time. */
class ReadDifference extends Query.Service<ReadDifference>()("lf-shot/ReadDifference", {
  args: { sources: Sources },
  success: Reading,
  error: Schema.String,
  staleTime: "Infinity",
}) {}
/** A pair's changed pixels as an image, ahead of the readings still queued. */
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
      else reject(new Error("Could not read the pixel mask"));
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
                : "could not load the capture pair",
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
          afterPresentation(() =>
            inTurn(async () => {
              superseded(signal);
              const reading = await compareImages(...(await loadPair(sources)));
              return { ...reading, description: describeDifference(reading) };
            }),
          ),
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
          }, true),
        catch: reasonOf,
      }),
    ),
  );
});

// The shot's own element.
const ShotRoot = Renderer.ref<HTMLElement>("shot-root");

const ReportRefusal = Command.make(
  "ReportShotRefusal",
  { args: { reason: Schema.String } },
  ({ reason }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const shot = Option.getOrNull(yield* refs.lookup(ShotRoot));
      if (shot) reportFailure(shot, new Error(reason));
      return Component.noop;
    }),
);

const WatchLayout = Mount.make(
  "WatchShotLayout",
  {
    args: {
      source: SourceGeometry,
      view: View,
      scale: Scale,
      full: Schema.Boolean,
    },
  },
  (host: HTMLElement, _initial, changes) =>
    Effect.gen(function* () {
      // Room measurements follow Leaf's own layout. Only the shot's intrinsic size,
      // crop or inspection controls can change these args.
      yield* Stream.runForEach(Stream.drop(changes, 1), () =>
        Effect.sync(() => layoutChanged(host)),
      );
      return Component.noop;
    }),
);

// The stage and the toolbar each measure themselves once a frame as they resize, and the
// stage as the window does too, which moves the screen's height; `update` puts the room
// together from both (`roomOf`). Each reads after the Effect UI commit and outside
// ResizeObserver delivery, since applying a fit can change the observed height.
const measuredOnce = (node: HTMLElement, measure: () => void, signal: AbortSignal) => {
  let frame = 0;
  const later = () => {
    if (frame) return;
    frame = nextRender(() => {
      frame = 0;
      measure();
    });
  };
  const size = sizeObserver(later);
  size.observe(node);
  window.addEventListener("resize", later, { passive: true, signal });
  later();
  return () => {
    cancelRender(frame);
    size.disconnect();
  };
};
const labelOf = (label: HTMLElement | null) =>
  label ? parseFloat(getComputedStyle(label).blockSize) : null;

const ShotSurface = Mount.makeStream("WatchShotSurface", {}, (stage: HTMLElement) =>
  listenEvents<Msg>((send, signal) => {
    const label = stage.querySelector<HTMLElement>(".lf-shot-frame-label");
    return measuredOnce(
      stage,
      () => {
        const style = getComputedStyle(stage);
        const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
        send(
          Message.MeasuredStage({
            room: {
              available:
                stage.clientWidth -
                parseFloat(style.paddingLeft) -
                parseFloat(style.paddingRight),
              availableHeight:
                style.getPropertyValue("--lf-holds-height").trim() === "1"
                  ? stage.clientHeight - padding
                  : undefined,
              padding,
              screen: parseFloat(style.getPropertyValue("--lf-shot-screen")),
              gap: parseFloat(style.getPropertyValue("--lf-shot-gap")),
              label: labelOf(label),
            },
          }),
        );
      },
      signal,
    );
  }),
);
const MeasureToolbar = Mount.makeStream(
  "MeasureShotToolbar",
  {},
  (toolbar: HTMLElement) =>
    listenEvents<Msg>((send, signal) => {
      const caption = toolbar.querySelector<HTMLElement>(".lf-shotcap");
      return measuredOnce(
        toolbar,
        () =>
          send(
            Message.MeasuredToolbar({
              room: { height: toolbar.offsetHeight, label: labelOf(caption) },
            }),
          ),
        signal,
      );
    }),
);
const Viewport = Html.ref("shot-viewport", "div");
// A second finger must not start a drag or steal focus from the primary contact's
// destination.
const GuardDivider = Mount.make(
  "GuardShotDivider",
  { args: {} },
  (node: HTMLDivElement) =>
    Effect.gen(function* () {
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const listeners = new AbortController();
          const { signal } = listeners;
          node.addEventListener(
            "pointerdown",
            (event) => {
              if (!event.isPrimary) event.stopPropagation();
            },
            { capture: true, signal },
          );
          return listeners;
        }),
        (listeners) => Effect.sync(() => listeners.abort()),
      );
      return yield* Effect.never;
    }),
);
const SyncPanes = Mount.make(
  "SyncShotPanes",
  { args: { before: Renderer.Ref, after: Renderer.Ref } },
  (_frame: HTMLDivElement, { before, after }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const left = Option.getOrNull(yield* refs.lookup(before));
      const right = Option.getOrNull(yield* refs.lookup(after));
      if (!(left instanceof HTMLDivElement) || !(right instanceof HTMLDivElement))
        return yield* Effect.die(new Error("Both shot viewports must be mounted"));

      const follow = (pane: HTMLDivElement, peer: HTMLDivElement) => {
        const { scrollLeft: left, scrollTop: top } = pane;
        if (scrollMoves(peer, { left, top }))
          peer.scrollTo({ left, top, behavior: "instant" });
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const listeners = new AbortController();
          const options = { passive: true, signal: listeners.signal };
          left.addEventListener("scroll", () => follow(left, right), options);
          right.addEventListener("scroll", () => follow(right, left), options);
          return listeners;
        }),
        (listeners) => Effect.sync(() => listeners.abort()),
      );
      return yield* Effect.never;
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
type Choices = Required<Inspection>;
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
  position: 50,
});
const decodeInspection = Schema.decodeUnknownOption(Inspection);

let nextOptionsId = 0;

const ShotProps = Schema.Struct(widgetProps);
const ShotModel = Schema.Struct({
  room: Schema.NullOr(Room),
  // What the stage and the toolbar last measured of themselves, which the room is put
  // together from.
  stageRoom: Schema.NullOr(StageRoom),
  toolbarRoom: Schema.NullOr(ToolbarRoom),
  view: View,
  scale: Scale,
  full: Schema.Boolean,
  outlines: Schema.Boolean,
  position: Schema.Number,
  dragged: Schema.Boolean,
  pixelsVisited: Schema.Boolean,
  optionsId: Schema.String,
});
type Model = typeof ShotModel.Type;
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

// The room the views are fitted in, from what the stage and the toolbar measured: none
// until both have, or while neither holds a label.
const roomOf = (
  stage: typeof StageRoom.Type,
  toolbar: typeof ToolbarRoom.Type,
): typeof Room.Type | null => {
  const labelHeight = stage.label ?? toolbar.label;
  return labelHeight === null
    ? null
    : {
        available: stage.available,
        availableHeight: stage.availableHeight,
        screenHeight: stage.screen - toolbar.height - stage.padding,
        labelHeight,
        gap: stage.gap,
      };
};

// What the view draws from: the frames the capture query holds, and the reading and
// mask read for them.
type Evidence = {
  readonly capture: Capture | null;
  readonly reading: Reading | null;
  readonly mask: Mask | null;
  // Whether the pair has changes to outline, by its last reading, which stands while a
  // newer one loads so a focused Outline changes stays enabled.
  readonly outlinable: boolean;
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
// A reading and a mask read the pixels of the pair whose frames are drawn.
const drawnPair = (capture: Result<Capture>) => {
  const drawn = valueOf(capture);
  return drawn ? { sources: drawn.sources } : undefined;
};
/** What the view draws from the queries' results: the frames the capture query
 *  holds, kept while a replacement loads; the reading and the mask only once read for
 *  those frames, so none stands over another pair's; whether there are changes to
 *  outline; and the first refusal. */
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
    outlinable: Boolean(valueOf(reading)?.regions.length),
    error:
      [capture, reading, mask]
        .map((result) => Option.getOrNull(AsyncResult.error<unknown, string>(result)))
        .find((reason) => reason !== null) ?? null,
  };
}
const refuses = (result: Result<unknown>) =>
  Option.match(AsyncResult.error(result), {
    onNone: () => undefined,
    onSome: (reason) => Message.EvidenceRefused({ reason }),
  });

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

// A measure of the stage or the toolbar: the Model keeps both, and the room they make
// replaces the one the views are fitted in where it has room and differs. A measure
// that finds what the Model holds changes nothing.
const sameStageRoom = Schema.toEquivalence(Schema.NullOr(StageRoom));
const sameToolbarRoom = Schema.toEquivalence(Schema.NullOr(ToolbarRoom));
const measured = (
  $: Component.Update<
    typeof ShotModel.Type,
    typeof Message.Type,
    never,
    typeof ShotProps.Type
  >,
  stageRoom: typeof StageRoom.Type | null,
  toolbarRoom: typeof ToolbarRoom.Type | null,
) => {
  if (
    sameStageRoom(stageRoom, $.model.stageRoom) &&
    sameToolbarRoom(toolbarRoom, $.model.toolbarRoom)
  )
    return $;
  const next = $.evolve({ stageRoom, toolbarRoom });
  const room = stageRoom && toolbarRoom && roomOf(stageRoom, toolbarRoom);
  return !room || room.available <= 0 || ($.model.room && sameRoom(room, $.model.room))
    ? next
    : next.evolve({ room });
};

export const Shot = Html.component({
  name: "Shot",
  props: ShotProps,
  model: ShotModel,
  message: Message,
  children: () => ({ frames: Component.childMany(ShotFrame, { keys: sides }) }),
  // Masks are computed only while Pixels shows.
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
      onChange: refuses,
    },
    reading: {
      query: ReadDifference,
      args: ({ queries }) => drawnPair(queries.capture),
      onChange: refuses,
    },
    mask: {
      query: DrawMask,
      args: ({ model, queries }) =>
        model.view === "pixels" ? drawnPair(queries.capture) : undefined,
      onChange: refuses,
    },
  },
}).make({
  // A pair opens in the choices the tab kept, where it can read them.
  init: ({ props }) => {
    const kept = Option.getOrUndefined(decodeInspection(props.kept?.inspection));
    const inspection = { ...opening(props), ...kept };
    return {
      room: null,
      stageRoom: null,
      toolbarRoom: null,
      ...inspection,
      dragged: false,
      pixelsVisited: inspection.view === "pixels",
      optionsId: `lf-shot-options-${++nextOptionsId}`,
    };
  },
  update: {
    EvidenceRefused: ($, { reason }) => $.run(ReportRefusal.make({ reason })),
    MeasuredStage: ($, { room }) => measured($, room, $.model.toolbarRoom),
    MeasuredToolbar: ($, { room }) => measured($, $.model.stageRoom, room),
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
      const next: Model = { ...$.model, position: $.model.position > 50 ? 0 : 100 };
      return $.set(next).run(
        Kept.set(
          { id: $.props.id ?? "", name: "inspection", scope: $.props.scope },
          inspectionOf(next, $.props),
        ),
      );
    },
  },
  view: (h, model) => {
    const optionsId = model.optionsId;
    const { alt } = attributesOf(h.props);
    const { queries } = h;
    const { error, ...shown } = evidenceOf(queries);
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
    const stacked = model.view === "pair" && geometry?.layout === "stack";
    const frames = sides.map((side) =>
      h.children.frames(side, {
        slots: { frame: shotFrame(h, side, model, shown, alt, stacked) },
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
                                  .attr("title", "Before and after")
                                  .attrs(generated),
                                input: h.input.class("lf-shot-divider-input").attrs({
                                  ...generated,
                                  "data-lf-focus-face": "control",
                                  "aria-label": `Before and after — ${alt}`,
                                  "aria-valuetext": `Before ${model.position}%, after ${100 - model.position}%`,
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
    const lengths = Object.entries(geometry?.vars ?? {}).map(([name, value]) => [
      `--lf-shot-${name}`,
      layoutPx(value),
    ]);
    return drawRoot(h, (root) =>
      root
        .ref(ShotRoot)
        .class("lf-shotview")
        .attrs({
          "data-lf-scroll-host": "capture",
          "data-lf-shot-mode": model.view,
          "data-lf-shot-scale": model.scale,
          "data-lf-shot-outlines": String(model.outlines),
          "data-lf-shot-layout": geometry?.layout,
          "data-lf-shot-crop": geometry ? String(geometry.crop) : undefined,
          "data-lf-shot-focus": geometry ? String(geometry.focus) : undefined,
        })
        .style(Object.fromEntries(lengths))
        .onMount(
          WatchLayout({
            source,
            view: model.view,
            scale: model.scale,
            full: model.full,
          }),
        )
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
                .onMount(ShotSurface())
                .children(
                  // The keys name the slider's own, which the browser answers.
                  withKeys(
                    h,
                    {
                      title: "On a screenshot divider",
                      rows: model.view === "slider" ? dividerRows : [],
                    },
                    (keys) =>
                      keys
                        .scope(h.div)
                        .class("lf-shotcanvas")
                        .attrs(generated)
                        .children(
                          captures,
                          model.pixelsVisited ? pixels(h, shown, alt) : undefined,
                        ),
                  ),
                ),
          }),
          error ? failureView(h, "lf-shot", error) : undefined,
          // Last, so the hold coming and going leaves every other child where it stands.
          (queries.capture.waiting || queries.mask.waiting) && Busy(h, {}),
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
  said: boolean,
  alt?: string,
  hidden = false,
) {
  const label = labels[side];
  return h.span
    .attrs(offerAttributes("span", "lf-shotcap lf-label"))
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
  model: Model,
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
      : // A pair at actual size scrolls its two viewports together.
        side === "before" && model.view === "pair" && model.scale === "actual"
        ? frame.onMount(
            SyncPanes({ before: Viewport.at("before"), after: Viewport.at("after") }),
          )
        : frame
  ).children(
    h.div
      .class("lf-shot-frame-label")
      .attrs({ ...generated, "data-lf-state": side })
      .children(caption(h, side, stacked)),
    shotViewport(h, side, model, shown, alt),
  );
}

function shotViewport(
  h: Html.H<Msg>,
  side: typeof Side.Type,
  model: Model,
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
      "data-lf-media-caption": `${side}: ${alt}`,
      "aria-label": `Open ${side} image — ${alt}`,
      href: pair ? source : undefined,
      tabindex: pair ? undefined : "-1",
    })
    .children(
      h.div
        .class("lf-shotplane")
        .attrs(generated)
        .children(
          h.img.attrs({
            crossorigin: "anonymous",
            alt: `${side}: ${alt}`,
            src: source,
          }),
          marks ?? undefined,
        ),
    );
  return h.div
    .pipe(asReadingRegion({ name: side }))
    .class("lf-shotviewport lf-media-frame")
    .ref(Viewport.at(side))
    .attrs({
      ...generated,
      "data-lf-focus-face": "",
      role: "region",
      "aria-label": `${labels[side]} — ${alt}`,
    })
    .children(
      // Only a pair's picture is a link to open; in the slider the tooltip is held
      // closed, leaving the press to the frame. Every view draws it, so switching
      // views keeps the picture's element.
      tooltip(h, open, {
        key: `open:${side}`,
        name: `Open ${side} image`,
        disabled: !pair,
      }),
    );
}

function toolbar(
  h: Html.H<Msg>,
  model: Model,
  shown: Evidence,
  optionsId: string,
  geometry: ShotGeometry | null,
  props: Props,
) {
  const metadata = metadataOf(shown, props);
  const stacked = model.view === "pair" && geometry?.layout === "stack";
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
          .disabled(model.view === "pixels" || !shown.outlinable)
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
  const alt = attributesOf(props).alt;
  return h.div
    .onMount(MeasureToolbar())
    .attrs(offer("div", "lf-shot-toolbar lf-ui"))
    .children(
      caption(h, "before", !stacked, alt, end(0)),
      h.div.attrs(offer("div", "lf-shot-actions")).children(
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
          actionPress(
            h,
            "symbol",
            "lf-shot-scale",
            "Image options",
            { key: "options", action: "more" },
            (press) =>
              press
                .ref(Trigger)
                .attrs({ popovertarget: optionsId, "aria-expanded": "false" }),
          ),
          options,
        ),
      ),
      caption(h, "after", !stacked, alt, end(100)),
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
