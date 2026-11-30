/* lf-shot owns screenshot inspection: paired frames, slider, pixel difference,
 * outlines, scale, crop and scrolling. Its attributes state the captures' facts:
 * `density`, their device pixel ratio, and `focus-x`, `focus-y`, `focus-width` and
 * `focus-height`, the region in their CSS pixels that every view opens cropped to.
 * The maintainer chose to let markup state them, so a pair written in a page opens on
 * its change; a containing package states them as an author does, and allocates the
 * box. The region is the author's to state rather than
 * the comparison's to find: the comparison runs after presentation, so a region it
 * found would resize a shot the reader already sees, and its bounds would take in
 * whatever else moved, such as every row below one that grew. Four attributes rather
 * than one list let the stylesheet hold the cropped frame's room before this module
 * draws (shot.css), since `attr()` reads one number from an attribute.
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
 * keeps each choice that differs from where the pair opens (`KeepInTab`,
 * module-state.md, "State only this tab keeps"), so a shot that mounts again, as one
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
 * one half of the frame. Web Awesome owns
 * the divider and view radios, and this module loads
 * those three controls with itself (`webawesome-views`), so every view takes the first
 * press the reader makes once the page shows. That puts them on the startup path;
 * loading them after presentation kept them off, but left the radios inert until they
 * arrived. Pixels needs only the two images, so it shows at once, and its mask
 * follows. Masks are computed only once Pixels shows. The divider's exact position
 * survives switching views.
 * Replacing either capture refreshes evidence inside the retained controls and
 * viewports, preserving the reader's inspection.
 * Pair's images are original-image links using the shared viewer; dragging or
 * scrolling them never opens the viewer. Image options holds scale, outlines and the
 * pixel key, so the row holds only the views and nothing there reads as a fourth one.
 * Print shows both complete original images. */
import {
  Command,
  Component,
  Effect,
  Html,
  HtmlCommand,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { Keys, widgetProps } from "/runtime/effect-widget.js";
import { KeepInTab } from "/runtime/widget-services.js";
import {
  afterPresentation,
  focusDestination,
  frameFor,
  scopedMediaUrl,
} from "/runtime/widget-api.js";
import { canvas2D } from "/runtime/lib/canvas.js";
import { actionClass } from "/runtime/lib/control-faces.js";
import {
  actionPress,
  offerAttributes,
  pressAttributes,
} from "/runtime/lib/controls.js";
import { reportFailure } from "/runtime/lib/failure.js";
import { nextFrame, sizeObserver } from "/runtime/lib/frame-pass.js";
import { keeps, layoutPx } from "/runtime/lib/keeps.js";
import { plainPress } from "/runtime/lib/keys.js";
import { PendingTaskEvent } from "/runtime/lib/pending-task.js";
import { scrollMoves } from "/runtime/lib/scroll-range.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import {
  compareImagePixels,
  compareImages,
  describeDifference,
  paperOf,
} from "./image-difference.js";
import { fitShotGeometry } from "./shot-geometry.js";
import type { ShotGeometry } from "./shot-geometry.js";

const NodeRef = Schema.instanceOf(HTMLElement).pipe(
  Schema.overrideToEquivalence(() => (a, b) => a === b),
);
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
const Pair = Schema.Struct({ number: Schema.Number, sources: Sources });
const Request = Schema.Struct({
  revision: Schema.Number,
  pair: Pair,
  metadata: Metadata,
});
const Capture = Schema.Struct({
  request: Request,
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
const Evidence = Schema.Struct({ capture: Capture, reading: Reading });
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
const SourceGeometry = Schema.Struct({
  sourceWidth: Schema.Number,
  sourceHeight: Schema.Number,
  focus: Schema.UndefinedOr(Rectangle),
});
const Message = UiSchema.TaggedEnum({
  AttributesRead: { attributes: ShotAttributes },
  CaptureLoaded: { capture: Capture },
  CaptureRead: Evidence.fields,
  CaptureRefused: { revision: Schema.Number, reason: Schema.String },
  MaskReady: { capture: Capture, evidence: Schema.NullOr(Evidence), mask: Mask },
  MaskFailed: {
    capture: Capture,
    evidence: Schema.NullOr(Evidence),
    reason: Schema.String,
  },
  RoomMeasured: { room: Room },
  ViewChosen: { view: View },
  ScaleChosen: { scale: Scale },
  OptionsOpened: {},
  FullFrameChanged: { full: Schema.Boolean },
  OutlinesChanged: { outlines: Schema.Boolean },
  DividerRead: { position: Schema.Number },
  DividerPressed: { onHandle: Schema.Boolean },
  SliderClicked: {},
});
type Msg = typeof Message.Type;
type Capture = typeof Capture.Type;
type Pair = typeof Pair.Type;
type Request = typeof Request.Type;
type Evidence = typeof Evidence.Type;

const watchedAttributes = [
  "alt",
  "before",
  "after",
  "density",
  "focus-x",
  "focus-y",
  "focus-width",
  "focus-height",
];
export function readAttributes(host: HTMLElement): typeof ShotAttributes.Type {
  const side = (name: string) => Number(host.getAttribute(`focus-${name}`) ?? NaN);
  const focus = {
    x: side("x"),
    y: side("y"),
    width: side("width"),
    height: side("height"),
  };
  const density = Number(host.getAttribute("density"));
  return {
    alt: host.getAttribute("alt") ?? "",
    sources: {
      before: host.getAttribute("before") ?? "",
      after: host.getAttribute("after") ?? "",
    },
    metadata: {
      pixelRatio: density > 0 ? density : undefined,
      focus:
        focus.x >= 0 && focus.y >= 0 && focus.width > 0 && focus.height > 0
          ? focus
          : undefined,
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

// A metadata revision keeps the capture pair and its decoded images. The cache
// lets both the requested and displayed pairs go when nothing uses them.
type Images = [HTMLImageElement, HTMLImageElement];
const loads = new WeakMap<Pair, Promise<Images>>();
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
function loadPair(pair: Pair) {
  let loaded = loads.get(pair);
  if (!loaded) {
    const { before, after } = pair.sources;
    loaded = Promise.all([loadImage(before), loadImage(after)]);
    loads.set(pair, loaded);
  }
  return loaded;
}
function inspectCapture(request: Request, images: Images): Capture {
  const [before, after] = images;
  const width = before.naturalWidth;
  if (width !== after.naturalWidth)
    throw new Error(
      `before is ${width}px wide and after is ${after.naturalWidth}px — a pair has to be shot at one viewport, or the flip moves everything`,
    );
  const { focus, pixelRatio = 1 } = request.metadata;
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
    request,
    urls: { before: before.src, after: after.src },
    width,
    height: Math.max(before.naturalHeight, after.naturalHeight),
  };
}
const reasonOf = (reason: unknown) =>
  reason instanceof Error ? reason.message : String(reason);
const refused = (request: Request, reason: unknown) =>
  Message.CaptureRefused({ revision: request.revision, reason: reasonOf(reason) });

// Load and mask readiness end after the result has had a turn to commit and fit.
function pending(host: HTMLElement, work: Promise<unknown>) {
  host.dispatchEvent(
    new PendingTaskEvent(
      work.then(() => new Promise<void>((resolve) => nextFrame(() => resolve()))),
    ),
  );
}

const LoadCapture = Command.make(
  "LoadShotCapture",
  { args: { host: NodeRef, request: Request } },
  ({ host, request }) =>
    Effect.promise(() => {
      const work = loadPair(request.pair)
        .catch(() => {
          throw new Error(
            request.metadata.focus
              ? "focus needs two decoded images"
              : "could not load the capture pair",
          );
        })
        .then((images) =>
          Message.CaptureLoaded({ capture: inspectCapture(request, images) }),
        )
        .catch((reason: unknown) => refused(request, reason));
      pending(host, work);
      return work;
    }),
);
const CompareCapture = Command.make(
  "CompareShotCapture",
  { args: { capture: Capture }, mode: "switch" },
  ({ capture }) =>
    Effect.promise((signal) =>
      afterPresentation(() =>
        inTurn(async () => {
          if (signal.aborted) return Component.noop;
          const reading = await compareImages(
            ...(await loadPair(capture.request.pair)),
          );
          return Message.CaptureRead({
            capture,
            reading: { ...reading, description: describeDifference(reading) },
          });
        }),
      ).catch((reason: unknown) => refused(capture.request, reason)),
    ),
);

// A data URL travels with the mask as ordinary Model data. There is no object URL
// to revoke if a replacement overtakes the command or the widget leaves the page.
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

const DrawMask = Command.make(
  "DrawShotMask",
  { args: { host: NodeRef, capture: Capture, evidence: Schema.NullOr(Evidence) } },
  ({ host, capture, evidence }) =>
    Effect.promise((signal) => {
      const work = inTurn(async () => {
        if (signal.aborted) return Component.noop;
        const images = await loadPair(capture.request.pair);
        const { width, height, data } = compareImagePixels(...images);
        const canvas = new OffscreenCanvas(width, height);
        canvas2D(canvas).putImageData(new ImageData(data, width, height), 0, 0);
        const url = await maskDataUrl(
          await canvas.convertToBlob({ type: "image/png" }),
        );
        const image = document.createElement("img");
        image.src = url;
        await image.decode();
        if (signal.aborted || !host.isConnected) return Component.noop;
        return Message.MaskReady({
          capture,
          evidence,
          mask: { url, paper: paperOf(images[1]) },
        });
      }, true).catch((reason: unknown) =>
        Message.MaskFailed({ capture, evidence, reason: reasonOf(reason) }),
      );
      pending(host, work);
      return work;
    }),
);
const ReportRefusal = Command.make(
  "ReportShotRefusal",
  { args: { host: NodeRef, reason: Schema.String } },
  ({ host, reason }) =>
    Effect.sync(() => {
      reportFailure(host, new Error(reason));
      return Component.noop;
    }),
);

// One measurement for all of the views. Read after the Effect UI commit and outside
// ResizeObserver delivery, since applying a fit can change the observed height.
function measureRoom(
  host: HTMLElement,
  stage: HTMLElement,
  toolbar: HTMLElement,
  caption: HTMLElement,
) {
  const style = getComputedStyle(stage);
  const hostStyle = getComputedStyle(host);
  const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
  return {
    available:
      stage.clientWidth -
      parseFloat(style.paddingLeft) -
      parseFloat(style.paddingRight),
    availableHeight:
      hostStyle.getPropertyValue("--lf-holds-height").trim() === "1"
        ? stage.clientHeight - padding
        : undefined,
    screenHeight:
      parseFloat(hostStyle.getPropertyValue("--lf-shot-screen")) -
      toolbar.offsetHeight -
      padding,
    labelHeight: parseFloat(getComputedStyle(caption).blockSize),
    gap: parseFloat(hostStyle.getPropertyValue("--lf-shot-gap")),
  };
}
const WatchLayout = Mount.make(
  "WatchShotLayout",
  {
    args: {
      host: NodeRef,
      source: SourceGeometry,
      view: View,
      scale: Scale,
      full: Schema.Boolean,
    },
  },
  (_root: HTMLElement, { host }, changes) =>
    // Room measurements follow Leaf's own layout. Only the shot's intrinsic size,
    // crop or inspection controls can change these args.
    changes.pipe(
      Stream.drop(1),
      Stream.runForEach(() =>
        Effect.callback<void>((resume) => {
          // Effect UI publishes new args inline during the patch
          // (@effect/ui/src/internal/mountRun.ts:118). Wait for the draw to commit.
          queueMicrotask(() => resume(Effect.sync(() => layoutChanged(host))));
        }),
      ),
      Effect.as(Component.noop),
    ),
);

const ShotSurface = Mount.makeStream(
  "WatchShotSurface",
  { args: { host: NodeRef } },
  (stage: HTMLElement, { host }) =>
    Stream.callback<Msg>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const send = (message: Msg) => Queue.offerUnsafe(queue, message);
          // Leaf measures the authored scroll host's box. The generated wrappers
          // are display: contents and have no box to measure.
          keeps(host, "data-lf-scroll-host", "capture");
          const toolbar = host.querySelector<HTMLElement>(".lf-shot-toolbar");
          const caption =
            stage.querySelector<HTMLElement>(".lf-shot-frame-label") ??
            toolbar?.querySelector<HTMLElement>(".lf-shotcap");
          const measure = frameFor(stage, () => {
            if (toolbar && caption)
              send(
                Message.RoomMeasured({
                  room: measureRoom(host, stage, toolbar, caption),
                }),
              );
          });
          const size = sizeObserver(measure);
          size.observe(stage);
          if (toolbar) size.observe(toolbar);
          const read = () =>
            send(Message.AttributesRead({ attributes: readAttributes(host) }));
          const attributes = new MutationObserver(read);
          attributes.observe(host, {
            attributes: true,
            attributeFilter: watchedAttributes,
          });
          const listeners = new AbortController();
          const { signal } = listeners;
          window.addEventListener("resize", measure, { passive: true, signal });
          measure();
          return { size, attributes, listeners };
        }),
        ({ size, attributes, listeners }) =>
          Effect.sync(() => {
            listeners.abort();
            size.disconnect();
            attributes.disconnect();
          }),
      ),
    ),
);
const Viewport = Html.ref("shot-viewport", "div");
const SyncPanes = Mount.make(
  "SyncShotPanes",
  { args: { before: Renderer.Ref, after: Renderer.Ref } },
  (_viewport: HTMLDivElement, { before, after }) =>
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

const RadioGroup = Html.customElement({
  tag: "wa-radio-group",
  properties: { value: View },
});
const Radio = Html.customElement({ tag: "wa-radio" });
const Comparison = Html.customElement({
  tag: "wa-comparison",
  properties: { position: Schema.Number },
});
// Effect UI types standard change payloads for built-in form tags only.
const ListenViews = Mount.makeStream(
  "WatchShotViews",
  { args: {} },
  (node: HTMLElementTagNameMap["wa-radio-group"]) =>
    Stream.callback<Msg>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const change = () => {
            const view = node.value;
            if (isView(view)) Queue.offerUnsafe(queue, Message.ViewChosen({ view }));
          };
          node.addEventListener("change", change);
          return change;
        }),
        (change) => Effect.sync(() => node.removeEventListener("change", change)),
      ),
    ),
);
export function isView(view: unknown): view is typeof View.Type {
  return view === "slider" || view === "pair" || view === "pixels";
}
const partOf = (event: Event, part: string) =>
  event
    .composedPath()
    .find(
      (node) =>
        node instanceof HTMLElement &&
        node.getAttribute("part")?.split(/\s+/).includes(part),
    );

const ListenDivider = Mount.makeStream(
  "WatchShotDivider",
  { args: { alt: Schema.String, position: Schema.Number } },
  (comparison: HTMLElementTagNameMap["wa-comparison"], _, changes) => {
    const gestures = Stream.callback<Msg>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const send = (message: Msg) => Queue.offerUnsafe(queue, message);
          const listeners = new AbortController();
          const { signal } = listeners;
          comparison.addEventListener(
            "change",
            () => send(Message.DividerRead({ position: comparison.position })),
            { signal },
          );
          comparison.addEventListener(
            "pointerdown",
            (event) => {
              if (!event.isPrimary || event.button !== 0) return;
              send(
                Message.DividerPressed({ onHandle: Boolean(partOf(event, "handle")) }),
              );
            },
            { signal },
          );
          comparison.addEventListener(
            "click",
            (event) => {
              // The library captures a divider press, so its ending click targets the
              // divider even where the press started on the handle.
              if (!partOf(event, "divider") && plainPress(event))
                send(Message.SliderClicked());
            },
            { signal },
          );
          return listeners;
        }),
        (listeners) => Effect.sync(() => listeners.abort()),
      ),
    );
    // Web Awesome owns this shadow node. Set its name after the library has drawn
    // the position, which also gives its own ARIA update time to finish.
    const naming = changes.pipe(
      Stream.mapEffect(({ alt, position }) =>
        Effect.promise(async (signal) => {
          await comparison.updateComplete;
          if (signal.aborted || !comparison.handle) return;
          const { handle } = comparison;
          keeps(handle, "aria-label", `Before and after — ${alt}`);
          keeps(
            handle,
            "aria-valuetext",
            `Before ${position}%, after ${100 - position}%`,
          );
          handle.lfPreview = () => ({ name: "Before and after" });
        }),
      ),
    );
    return gestures.pipe(Stream.drainFork(naming));
  },
);
const Divider = Html.ref("shot-divider", "wa-comparison");
const FocusDivider = Command.make("FocusShotDivider", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const comparison = Option.getOrNull(yield* refs.lookup(Divider));
    if (comparison?.handle) focusDestination(comparison.handle, "press");
    return Component.noop;
  }),
);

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
const opening = (props: Props): Choices => ({
  view: props.opening,
  scale: "fit",
  full: false,
  outlines: false,
  position: 50,
});
export const inspectionKey = (id: string) => `shot:${id}`;
const decodeInspection = Schema.decodeUnknownOption(Schema.fromJsonString(Inspection));
/** The inspection this tab kept under `text`, or null where it kept none it can read. */
export const savedInspection = (text: string | null) =>
  Option.getOrNull(decodeInspection(text));

const ShotProps = Schema.Struct({
  ...widgetProps,
  host: NodeRef,
  attributes: ShotAttributes,
  opening: View,
  saved: Schema.NullOr(Inspection),
  optionsId: Schema.String,
  reservedWidth: Schema.Number,
  reservedHeight: Schema.Number,
});
const ShotModel = Schema.Struct({
  attributes: ShotAttributes,
  request: Request,
  capture: Schema.NullOr(Capture),
  reading: Schema.NullOr(Reading),
  mask: Schema.NullOr(Mask),
  masking: Schema.Boolean,
  error: Schema.NullOr(Schema.String),
  room: Schema.NullOr(Room),
  view: View,
  scale: Scale,
  full: Schema.Boolean,
  outlines: Schema.Boolean,
  position: Schema.Number,
  dragged: Schema.Boolean,
  pixelsVisited: Schema.Boolean,
});
type Model = typeof ShotModel.Type;
type Props = typeof ShotProps.Type;

// Keep for the tab each choice `model` holds that differs from where the pair opens.
function keepInspection(props: Props, model: Model) {
  const start = opening(props);
  const kept = Object.fromEntries(
    (Object.keys(start) as (keyof Choices)[])
      .filter((choice) => model[choice] !== start[choice])
      .map((choice) => [choice, model[choice]]),
  );
  return KeepInTab.make({
    key: inspectionKey(props.host.id),
    value: Object.keys(kept).length ? JSON.stringify(kept) : null,
  });
}
const sameSources = Schema.toEquivalence(Sources);
const sameMetadata = Schema.toEquivalence(Metadata);
const sameRoom = Schema.toEquivalence(Room);

function metadataOf(model: Model) {
  return model.capture?.request.metadata ?? model.attributes.metadata;
}
function sourceOf(model: Model, props: Props) {
  const { focus, pixelRatio = 1 } = metadataOf(model);
  return {
    sourceWidth: (model.capture?.width ?? props.reservedWidth) / pixelRatio,
    sourceHeight: (model.capture?.height ?? props.reservedHeight) / pixelRatio,
    focus,
  };
}
const Trigger = Html.ref("shot-options", "button");
const ScaleButton = Html.ref("shot-scale", "button");

function replaces(model: Model, capture: Capture) {
  return model.capture?.request.pair.number !== capture.request.pair.number;
}
function shows(model: Model, capture: Capture) {
  return !replaces(model, capture);
}
function current(model: Model, capture: Capture) {
  return model.request.revision === capture.request.revision;
}

export const Shot = Html.component({
  name: "Shot",
  props: ShotProps,
  model: ShotModel,
  message: Message,
}).make({
  init: ({ props, set }) => {
    const { attributes } = props;
    const request = {
      revision: 1,
      pair: { number: 1, sources: attributes.sources },
      metadata: attributes.metadata,
    };
    const inspection = { ...opening(props), ...props.saved };
    return set({
      attributes,
      request,
      capture: null,
      reading: null,
      mask: null,
      masking: false,
      error: null,
      room: null,
      ...inspection,
      dragged: false,
      pixelsVisited: inspection.view === "pixels",
    }).run(LoadCapture.make({ host: props.host, request }));
  },
  update: {
    AttributesRead: ($, { attributes }) => {
      const { model, props } = $;
      const previous = model.request;
      const samePair = sameSources(previous.pair.sources, attributes.sources);
      if (samePair && sameMetadata(previous.metadata, attributes.metadata)) {
        return model.attributes.alt === attributes.alt ? $ : $.evolve({ attributes });
      }
      const request = {
        revision: previous.revision + 1,
        pair: samePair
          ? previous.pair
          : { number: previous.pair.number + 1, sources: attributes.sources },
        metadata: attributes.metadata,
      };
      const next = { ...model, request, attributes };
      return $.set(next).run(
        Command.interrupt(CompareCapture),
        LoadCapture.make({ host: props.host, request }),
      );
    },
    CaptureLoaded: ($, { capture }) => {
      const { model, props } = $;
      if (!current(model, capture)) return $;
      const changed = replaces(model, capture);
      // A valid metadata revision reuses the displayed reading. The first pair
      // can show before its reading, but a replacement waits for complete evidence.
      if (changed && model.reading) return $.run(CompareCapture.make({ capture }));
      const next = changed
        ? {
            ...model,
            capture,
            mask: null,
            masking: model.view === "pixels",
            error: null,
          }
        : { ...model, capture, error: null };
      return $.set(next).run(
        ...(changed && next.masking
          ? [DrawMask.make({ host: props.host, capture, evidence: null })]
          : []),
        ...(!model.reading ? [CompareCapture.make({ capture })] : []),
      );
    },
    CaptureRead: ($, { capture, reading }) => {
      const { model, props } = $;
      if (!current(model, capture)) return $;
      const changed = replaces(model, capture);
      if (changed && model.view === "pixels")
        return $.run(
          DrawMask.make({ host: props.host, capture, evidence: { capture, reading } }),
        );
      if (!changed) return $.evolve({ capture, reading });
      const next = {
        ...model,
        capture,
        reading,
        error: null,
        mask: null,
        masking: false,
      };
      return $.set(next);
    },
    CaptureRefused: ($, { revision, reason }) =>
      $.model.request.revision === revision
        ? $.evolve({ error: reason }).run(
            ReportRefusal.make({ host: $.props.host, reason }),
          )
        : $,
    MaskReady: ($, { capture, evidence, mask }) => {
      const { model } = $;
      if (evidence ? !current(model, capture) : !shows(model, capture)) return $;
      return evidence
        ? $.evolve({ ...evidence, mask, masking: false, error: null })
        : $.evolve({ mask, masking: false });
    },
    MaskFailed: ($, { capture, evidence, reason }) => {
      if (evidence ? !current($.model, capture) : !shows($.model, capture)) return $;
      return $.evolve({ masking: false, error: reason }).run(
        ReportRefusal.make({ host: $.props.host, reason }),
      );
    },
    RoomMeasured: ($, { room }) =>
      room.available <= 0 || ($.model.room && sameRoom(room, $.model.room))
        ? $
        : $.evolve({ room }),
    ViewChosen: ($, { view }) => {
      const { model, props } = $;
      if (view === model.view) return $;
      const needsMask =
        view === "pixels" && model.capture && !model.mask && !model.masking;
      const next = {
        ...model,
        view,
        pixelsVisited: model.pixelsVisited || view === "pixels",
        masking: Boolean(needsMask) || model.masking,
      };
      const drawn = $.set(next).run(keepInspection(props, next));
      return needsMask && model.capture
        ? drawn.run(
            DrawMask.make({ host: props.host, capture: model.capture, evidence: null }),
          )
        : drawn;
    },
    ScaleChosen: ($, { scale }) => {
      const next = { ...$.model, scale };
      return $.set(next).run(
        HtmlCommand.focus(Trigger, () => Component.noop),
        keepInspection($.props, next),
      );
    },
    OptionsOpened: ($) =>
      $.run(HtmlCommand.focus(ScaleButton.at($.model.scale), () => Component.noop)),
    FullFrameChanged: ($, { full }) => {
      const next = { ...$.model, full };
      return $.set(next).run(keepInspection($.props, next));
    },
    OutlinesChanged: ($, { outlines }) => {
      const next = { ...$.model, outlines };
      return $.set(next).run(keepInspection($.props, next));
    },
    DividerPressed: ($, { onHandle }) => {
      const next = $.evolve({ dragged: false });
      return onHandle ? next.run(FocusDivider.make()) : next;
    },
    DividerRead: ($, { position }) => {
      const next = { ...$.model, position, dragged: true };
      return $.set(next).run(keepInspection($.props, next));
    },
    SliderClicked: ($) => {
      if ($.model.dragged) return $;
      const next = { ...$.model, position: $.model.position > 50 ? 0 : 100 };
      return $.set(next).run(keepInspection($.props, next));
    },
  },
  view: (h, model) =>
    h.keepAlive((s) => {
      const { host, optionsId } = h.props;
      const { alt } = model.attributes;
      const source = sourceOf(model, h.props);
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
        ShotFrame(s, {
          key: side,
          props: {
            side,
            view: model.view,
            stacked,
          },
          // A slot keeps the viewport and its ref in Shot's ownership even when
          // the keep-alive frame moves between Slider and Pair.
          slots: { viewport: shotViewport(h, side, model) },
        }),
      );
      const captures =
        model.view === "slider"
          ? Comparison(h)
              .class("lf-shotcomparison lf-media-frame")
              .attrs(generated)
              .ref(Divider)
              .position(model.position)
              .onMount(ListenDivider({ alt, position: model.position }))
              .children(
                h.span
                  .attrs(offerAttributes("span", "lf-shot-handle"))
                  .attr("slot", "handle")
                  .attr("aria-hidden", "true"),
                frames,
              )
          : frames;
      const lengths = Object.entries(geometry?.vars ?? {}).map(([name, value]) => [
        `--lf-shot-${name}`,
        layoutPx(value),
      ]);
      return h.div
        .class("lf-shotview")
        .attrs({
          "data-lf-shot-mode": model.view,
          "data-lf-shot-scale": model.scale,
          "data-lf-shot-outlines": String(model.outlines),
          "data-lf-shot-layout": geometry?.layout,
          "data-lf-shot-crop": geometry ? String(geometry.crop) : undefined,
          "data-lf-shot-focus": geometry ? String(geometry.focus) : undefined,
        })
        .style({ display: "contents", ...Object.fromEntries(lengths) })
        .onMount(
          WatchLayout({
            host,
            source,
            view: model.view,
            scale: model.scale,
            full: model.full,
          }),
        )
        .children(
          toolbar(h, model, optionsId, geometry),
          h.div
            .class("lf-shotstage")
            .attrs({
              ...generated,
              tabindex: "0",
              role: "region",
              "data-lf-scroll": "capture",
              "aria-label": `Screenshot comparison — ${alt}`,
              "aria-description": model.reading?.description,
            })
            .onMount(ShotSurface({ host }))
            .children(
              h.div
                .class("lf-shotcanvas")
                .attrs(generated)
                // The scope describes Web Awesome's native bindings. The comparison's
                // Mount reads the events that the library dispatches.
                .onMount(
                  Keys({
                    scope:
                      model.view === "slider" ? dividerKeys : { title: null, rows: [] },
                  }),
                )
                .children(captures, model.pixelsVisited ? pixels(h, model) : undefined),
            ),
          model.error
            ? h.div
                .class("lf-error")
                .attrs(generated)
                .children(`<lf-shot> failed: ${model.error}`)
            : undefined,
        );
    }),
});

const generated = { "data-lf-gen": "1" };
const dividerKeys = {
  title: "On a screenshot divider",
  rows: [
    {
      id: "screenshot.adjust",
      keys: ["ArrowLeft", "ArrowRight"],
      repeat: true,
      title: "adjust the comparison",
    },
    { id: "screenshot.edge", keys: ["Home", "End"], title: "show before or after" },
  ],
};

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

const ShotFrame = Html.component({
  name: "ShotFrame",
  model: Schema.Struct({}),
  message: Schema.Never,
  slots: ["viewport"],
  props: Schema.Struct({
    side: Side,
    view: View,
    stacked: Schema.Boolean,
  }),
}).make({
  init: () => ({}),
  update: {},
  view: (h) => {
    const { side, view, stacked } = h.props;
    return h.div
      .class("lf-shotframe")
      .attrs({
        ...generated,
        "data-lf-state": side,
        "data-lf-scroll-host": side,
        slot: view === "slider" ? (side === "before" ? "after" : "before") : undefined,
      })
      .children(
        h.div
          .class("lf-shot-frame-label")
          .attrs({ ...generated, "data-lf-state": side })
          .children(caption(h, side, stacked)),
        h.slots.viewport,
      );
  },
});

function shotViewport(h: Html.H<Msg>, side: typeof Side.Type, model: Model) {
  const { alt } = model.attributes;
  const source = model.capture?.urls[side];
  const { reading } = model;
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
  const viewport = h.div
    .class("lf-shotviewport lf-media-frame")
    .ref(Viewport.at(side))
    .attrs({
      ...generated,
      role: "region",
      "aria-label": `${labels[side]} — ${alt}`,
      "data-lf-scroll": side,
    });
  const paired =
    side === "before" && pair && model.scale === "actual"
      ? viewport.onMount(
          SyncPanes({ before: Viewport.at("before"), after: Viewport.at("after") }),
        )
      : viewport;
  return paired.children(
    h.a
      .class("lf-shotimage lf-shot-open")
      .attrs({
        ...generated,
        "data-lf-shot-open": side,
        "data-lf-media-caption": `${side}: ${alt}`,
        "aria-label": `Open ${side} image — ${alt}`,
        href: pair ? source : undefined,
        tabindex: pair ? undefined : "-1",
      })
      .prop("lfPreview", () => (pair ? { name: `Open ${side} image` } : null))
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
      ),
  );
}

function toolbar(
  h: Html.H<Msg>,
  model: Model,
  optionsId: string,
  geometry: ShotGeometry | null,
) {
  const metadata = metadataOf(model);
  const stacked = model.view === "pair" && geometry?.layout === "stack";
  const offer = offerAttributes;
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
            h.button
              .attrs(pressAttributes("word"))
              .ref(ScaleButton.at(scale))
              .attrs({
                "aria-pressed": scale === model.scale ? "true" : "false",
                popovertarget: optionsId,
                popovertargetaction: "hide",
              })
              .prop("lfPreview", () => {
                const detail =
                  scale === "actual"
                    ? metadata.pixelRatio
                      ? "Captured CSS size"
                      : "One image pixel per CSS pixel"
                    : geometry
                      ? `Fit · ${Math.round(geometry.fitScale * 100)}%`
                      : null;
                return detail ? { detail: [detail] } : null;
              })
              .on("click", () => Message.ScaleChosen({ scale }))
              .children(scales[scale]),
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
          .disabled(model.view === "pixels" || !model.reading?.regions.length)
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
  return h.div.attrs(offer("div", "lf-shot-toolbar lf-ui")).children(
    caption(h, "before", !stacked, model.attributes.alt, end(0)),
    h.div.attrs(offer("div", "lf-shot-actions")).children(
      RadioGroup(h)
        .attrs(offer("wa-radio-group", "lf-shot-views lf-label-hidden"))
        .attrs({
          label: "Comparison view",
          name: `${optionsId}-view`,
          size: "s",
          orientation: "horizontal",
        })
        .value(model.view)
        .onMount(ListenViews({}))
        .children(
          View.literals.map((view) =>
            Radio(h)
              .attrs(
                offer("wa-radio", actionClass("word", "lf-shot-view"), {
                  pressable: true,
                }),
              )
              .attrs({ appearance: "button", value: view })
              .children(views[view]),
          ),
        ),
      h.div
        .attrs(offer("div", "lf-shot-tools"))
        .children(
          actionPress(h, "symbol", "lf-shot-scale", "Image options", { action: "more" })
            .ref(Trigger)
            .attrs({ popovertarget: optionsId, "aria-expanded": "false" }),
          options,
        ),
    ),
    caption(h, "after", !stacked, model.attributes.alt, end(100)),
  );
}

function pixels(h: Html.H<Msg>, model: Model) {
  return h.div
    .class("lf-shotpixels lf-shotimage lf-media-frame")
    .attrs({
      ...generated,
      role: "img",
      "aria-label": `changed pixels: ${model.attributes.alt}`,
    })
    .children(
      h.div
        .class("lf-shotplane")
        .attrs(generated)
        .style({
          "--lf-shot-paper": model.mask?.paper?.color,
          colorScheme: model.mask?.paper?.scheme,
        })
        .children(
          h.img.attrs({ alt: "", src: model.capture?.urls.after }),
          h.span.class("lf-shot-pixel-mask").style({
            "--lf-shot-pixels": model.mask ? `url("${model.mask.url}")` : undefined,
          }),
        ),
    );
}
