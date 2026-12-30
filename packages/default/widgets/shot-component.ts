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
 * Captures at two widths, such as a laptop beside a phone or 1x beside 2x, share no
 * coordinates to slide, flip, subtract or crop, so they show whole in Pair alone, each
 * fitted to its own half. The views and options that need shared coordinates go, and an
 * author's `view`, `focus` and `outlines` don't apply.
 * Captures at one width share one source scale. The retained header belongs to the
 * allocated viewport, outside the image canvas. Controls stay in place when views
 * or scale change. Source labels are passive, and images never change modes.
 * In Slider, a plain image click alternates the divider's Before/After endpoints;
 * dragging and the divider's keyboard controls retain continuous adjustment.
 * Source labels retain their color while any of that image is visible; a fully
 * hidden source has a muted label, so endpoints identify the image being inspected.
 * A stacked pair, and one at two widths, labels each frame instead of the header, whose
 * two ends don't stand over those frames. Other views label the header.
 *
 * Pair chooses the orientation that gives both images the larger scale. A bounded
 * host supplies the height; stacked frames in flow fit the screen below the toolbar.
 * In ordinary flow it takes only the height its windows need; the toolbar stays
 * in place while content below follows the images. This module states the captures'
 * sizes and shot.css fits them. 100% retains the captured CSS scale, or bitmap pixels
 * when no `density` is stated. The reader's inspection choices, the view, scale, full frame, outlines and the divider's position, are how
 * they look at the pair in this tab, not the document's application state. The tab
 * keeps each choice that differs from where the pair opens (the `inspection` member,
 * extending-leaf.md, "Where a widget keeps its state"), so a shot that mounts again, as one
 * in a thread view the user closes and opens again does, or after a reload, opens as
 * they left it, and follows the author's `view` and `outlines` until the reader picks
 * otherwise.
 *
 * Images and their source-coordinate marks share one clipped plane. Cropping moves
 * that plane, including pixel masks, rather than having each renderer reinterpret
 * the focus rectangle. Pixel comparison runs on demand, one comparison at a time, each
 * once the frames drawn before it have painted. A page can open outlined, so outlines
 * also wait for every pair that is loading, and no picture waits for them. Masks are
 * computed only while Pixels shows, and change outlines only while Outline changes is on
 * outside Pixels.
 *
 * A pair opens in the view its `view` attribute names, Pair by default, with its changes
 * outlined where it has `outlines`, unless the reader chose otherwise in this tab, and the
 * reader chooses from there. The maintainer chose to make both the author's settings,
 * since each view shows a different kind of change best, and chose Pair as the default,
 * since Slider's even split shows only one version of a change that sits in one half of
 * the frame. Effect UI Kit's `Slider` owns the comparison divider, and its
 * `RadioGroup` (`radioGroup`) owns the view and scale choosers. Pixels needs only the two
 * images, so it shows at once, and its mask follows.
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
 * The props are data: the pair's facts as its attributes state them. Refusals report
 * through `Tell`.
 * Each picture takes comments of its own, as the part `image:before` or `image:after`, in
 * any view that shows it, and the user going to such a comment has its picture shown
 * (`PictureRevealed`). In Slider a picture's window is its side of the divider, so a press
 * there names the picture it lands on and the comment's brackets close on that side.
 * Pixels paints the two as one picture, so a comment there is on the pair, as one from the
 * toolbar's button is in any view.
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
  Semaphore,
  Slider,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { ThreadMark } from "/runtime/threads.js";
import {
  asReadingRegion,
  renderHost,
  Kept,
  Leaf,
  ReadingRegions,
  Tell,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";
import { scopedMediaUrl } from "/runtime/widget-api.js";
import { canvas2D } from "/runtime/lib/canvas.js";
import { actionPress, offerAttributes, radioGroup } from "/runtime/lib/controls.js";
import { listenEvents, noop, observeSize, Press } from "/runtime/lib/effect-helpers.js";
import { describeFailure } from "/runtime/lib/exception.js";
import { nextFrame } from "/runtime/lib/frame-pass.js";
import { layoutPx } from "/runtime/lib/dom-diff.js";
import { plainClick } from "/runtime/lib/keys.js";
import { scrollMoves } from "/runtime/lib/scroll-range.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import { tooltip } from "/runtime/lib/tooltip.js";
import {
  compareImagePixels,
  compareImages,
  describeDifference,
  paperOf,
} from "./image-difference.js";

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
  height: Schema.Number,
  widths: Schema.Struct({ before: Schema.Number, after: Schema.Number }),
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
const SourceGeometry = Schema.Struct({
  sourceWidth: Schema.Number,
  sourceHeight: Schema.Number,
  focus: Schema.UndefinedOr(Rectangle),
});
const Message = UiSchema.TaggedEnum({
  NamesMoved: { named: Schema.Boolean },
  FitRead: { fit: Schema.NullOr(Schema.Number) },
  ViewChosen: { view: View },
  ScaleChosen: { scale: Scale },
  OptionsOpened: {},
  OptionsEntered: {},
  FullFrameChanged: { full: Schema.Boolean },
  OutlinesChanged: { outlines: Schema.Boolean },
  DividerRead: { position: Schema.Number },
  DividerPressed: {},
  SliderClicked: {},
  PictureRevealed: { trip: Schema.Number, part: Schema.String },
  PictureShown: { trip: Schema.Number, part: Schema.String },
});
type Msg = typeof Message.Type;
type Capture = typeof Capture.Type;
type Sources = typeof Sources.Type;
type Metadata = typeof Metadata.Type;
type Reading = typeof Reading.Type;
type Mask = typeof Mask.Type;

function parseFocus(raw: string | null) {
  if (raw === null) return undefined;
  const [x = 0, y = 0, width = 0, height = 0] = raw.split(/ +/).map(Number);
  return { x, y, width, height };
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

const loads = new Set<Promise<unknown>>();
const attempt = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: describeFailure });
// Each comparison waits for the last to end, wanted or not, and then for a frame to draw
// what asked for it.
const comparing = Semaphore.makeUnsafe(1);
const drawnFrame = Effect.callback<void>((resume) => {
  nextFrame(() => nextFrame(() => resume(Effect.void)));
});
const inTurn = <A>(work: () => Promise<A>) =>
  comparing.withPermit(
    Effect.andThen(drawnFrame, Effect.uninterruptible(attempt(work))),
  );

type Images = [HTMLImageElement, HTMLImageElement];
const imageUrl = (source: string) =>
  source.startsWith("/media/") ? scopedMediaUrl(source) : source;
/* A capture's own copy of its image, which the page never draws. Safari 27 can give every
 * image at a URL the size the page last drew one of them (webkit.org/b/325301).
 * It needs no `leafHttp`, which says the page so that another page's server refuses: the
 * address is made from the image's bytes, so any server that has it has the same image. */
function loadImage(source: string) {
  const load = (async () => {
    if (!source) throw new Error("Missing capture");
    const response = await window.fetch(imageUrl(source));
    if (!response.ok) throw new Error(response.statusText);
    const image = document.createElement("img");
    const url = URL.createObjectURL(await response.blob());
    try {
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = reject;
        image.src = url;
      });
    } finally {
      URL.revokeObjectURL(url);
    }
    return image;
  })();
  loads.add(load);
  const loaded = () => loads.delete(load);
  load.then(loaded, loaded);
  return load;
}
function inspectCapture(sources: Sources, metadata: Metadata, images: Images): Capture {
  const [before, after] = images;
  const widths = { before: before.naturalWidth, after: after.naturalWidth };
  const { pixelRatio = 1 } = metadata;
  const focus = widths.before === widths.after ? metadata.focus : undefined;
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
    metadata: { ...metadata, focus },
    urls: { before: imageUrl(sources.before), after: imageUrl(sources.after) },
    height: Math.max(before.naturalHeight, after.naturalHeight),
    widths,
  };
}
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
      attempt(async () => {
        const images = await loadPair(sources).catch(() => {
          throw new Error("a screenshot didn’t load");
        });
        return inspectCapture(sources, metadata, images);
      }),
    ),
    ReadDifference.toLayer(({ sources }) =>
      Effect.promise(() => Promise.allSettled(loads)).pipe(
        Effect.andThen(
          inTurn(async () => {
            const reading = compareImages(...(await loadPair(sources)));
            return { ...reading, description: describeDifference(reading) };
          }),
        ),
      ),
    ),
    DrawMask.toLayer(({ sources }) =>
      inTurn(async () => {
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
    ),
  );
});

// The part of the shot a comment on one capture's picture names.
const partOf = (side: typeof Side.Type) => `image:${side}`;
// Since the stage can keep its box while the frames in it move, says so when its
// captures or the reader's inspection change.
const OfferPictures = Mount.make(
  "OfferShotPictures",
  {
    args: {
      source: SourceGeometry,
      view: View,
      scale: Scale,
      full: Schema.Boolean,
      position: Schema.Number,
    },
  },
  (stage: HTMLElement, _initial, changes) =>
    Stream.runForEach(Stream.drop(changes, 1), () =>
      Effect.sync(() => layoutChanged(stage)),
    ).pipe(Effect.as(Component.noop)),
);
// Hears which of its two names shot.css shows a capture by, its frame's or the header's;
// both captures' change together.
export const WatchName = Mount.makeStream("WatchShotName", {}, (label: HTMLElement) =>
  observeSize(label).pipe(
    Stream.map(() => Message.NamesMoved({ named: label.checkVisibility() })),
  ),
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
  view: Schema.is(View)(props.attrs?.view) ? props.attrs.view : "pair",
  scale: "fit",
  full: false,
  outlines: props.attrs?.outlines !== undefined,
  position: 50,
});
export const ShotKept = Kept.atom({
  key: "inspection",
  schema: Inspection,
  defaultValue: () => ({}),
});

const ShotProps = Schema.Struct(widgetProps);
const ShotModel = Schema.Struct({
  /** Whether the frames show their captures' names, and the header doesn't. */
  named: Schema.Boolean,
  /** The share of a capture's own width Fit draws it at, as last read. */
  fit: Schema.NullOr(Schema.Number),
  dragged: Schema.Boolean,
  pixelsVisited: Schema.Boolean,
  shown: Schema.NullOr(
    Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Schema.String) }),
  ),
});
type Model = typeof ShotModel.Type;
type Props = typeof ShotProps.Type;
type ViewState = Model & Choices;

const attributesOf = (props: Props) => readAttributes(props.attrs);

export const choicesOf = (props: Props, kept: Inspection): Choices => ({
  ...opening(props),
  ...kept,
});

/** What the tab keeps (`ShotKept`): each choice `choices` holds that differs from where
 *  the pair opens, and none where the reader has left it as it opens. */
export function inspectionOf(choices: Choices, props: Props): Inspection {
  const start = opening(props);
  return Object.fromEntries(
    (Object.keys(start) as (keyof Choices)[])
      .filter((choice) => choices[choice] !== start[choice])
      .map((choice) => [choice, choices[choice]]),
  );
}
const keepChoices = (props: Props, kept: Inspection, patch: Partial<Choices>) =>
  ShotKept.set(props, inspectionOf({ ...choicesOf(props, kept), ...patch }, props));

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
  const { before, after } = shown.capture?.widths ?? { before: 0, after: 0 };
  return {
    sourceWidth: Math.max(before, after) / pixelRatio,
    sourceHeight: (shown.capture?.height ?? 0) / pixelRatio,
    focus,
  };
}
const Trigger = Html.ref("shot-options", "button");
const ScaleButton = Html.ref("shot-scale", "button");
const ReadFit = Command.make("ReadShotFit", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const trigger = Option.getOrNull(yield* refs.lookup(Trigger));
    if (!trigger) return Message.FitRead({ fit: null });
    const style = getComputedStyle(trigger);
    const read = (name: string) => parseFloat(style.getPropertyValue(name));
    const width = read("--lf-shot-width");
    return Message.FitRead({ fit: width ? read("--lf-shot-fit") / width : null });
  }),
);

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
// Whether a view shows a capture's picture: Pixels shows neither, and the slider's
// divider at one end hides the other's.
const showsPicture = (
  { view, position }: Pick<Choices, "view" | "position">,
  side: typeof Side.Type,
) =>
  view === "pair" || (view === "slider" && position !== (side === "before" ? 0 : 100));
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
  reads: {
    kept: {
      provider: ShotKept,
      select: (_model, props) => props,
    },
    leaf: {
      provider: Leaf,
      optional: true,
      onChange: (ask) =>
        ask?._tag === "Show"
          ? Message.PictureRevealed({ trip: ask.id, part: ask.key })
          : undefined,
      report: (model) => ({ shown: model.shown }),
    },
  },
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
      args: ({ props, queries, reads }) => {
        const { outlines, view } = choicesOf(props, reads.kept);
        return outlines && view !== "pixels" ? drawnPair(queries.capture) : undefined;
      },
    },
    mask: {
      query: DrawMask,
      args: ({ props, queries, reads }) =>
        choicesOf(props, reads.kept).view === "pixels"
          ? drawnPair(queries.capture)
          : undefined,
    },
  },
}).make({
  init: () => ({
    named: false,
    fit: null,
    dragged: false,
    pixelsVisited: false,
    shown: null,
  }),
  update: {
    NamesMoved: ($, { named }) => (named === $.model.named ? $ : $.evolve({ named })),
    FitRead: ($, { fit }) => $.evolve({ fit }),
    ViewChosen: ($, { view }) =>
      $.evolve({
        pixelsVisited:
          $.model.pixelsVisited ||
          view === "pixels" ||
          choicesOf($.props, $.reads.kept).view === "pixels",
      }).run(keepChoices($.props, $.reads.kept, { view })),
    ScaleChosen: ($, { scale }) => $.run(keepChoices($.props, $.reads.kept, { scale })),
    OptionsOpened: ($) =>
      $.run(
        ReadFit.make(),
        HtmlCommand.focus(ScaleButton.at(choicesOf($.props, $.reads.kept).scale), noop),
      ),
    OptionsEntered: ($) => $.run(Press.make({ ref: Trigger })),
    FullFrameChanged: ($, { full }) =>
      $.run(keepChoices($.props, $.reads.kept, { full }), ReadFit.make()),
    OutlinesChanged: ($, { outlines }) =>
      $.run(keepChoices($.props, $.reads.kept, { outlines })),
    DividerPressed: ($) => $.evolve({ dragged: false }),
    DividerRead: ($, { position }) =>
      $.evolve({ dragged: true }).run(keepChoices($.props, $.reads.kept, { position })),
    SliderClicked: ($) => {
      if ($.model.dragged) return $;
      const { position } = choicesOf($.props, $.reads.kept);
      return $.run(
        keepChoices($.props, $.reads.kept, { position: position > 50 ? 0 : 100 }),
      );
    },
    PictureRevealed: ($, { trip, part }) => {
      const side = sides.find((side) => partOf(side) === part);
      if (!side) return $.evolve({ shown: { id: trip, at: null } });
      const { view, position } = choicesOf($.props, $.reads.kept);
      if (showsPicture({ view, position }, side))
        return $.evolve({ shown: { id: trip, at: part } });
      return $.run(
        keepChoices(
          $.props,
          $.reads.kept,
          view === "slider" ? { position: 100 - position } : { view: "pair" },
        ).pipe(Command.as(Message.PictureShown({ trip, part }))),
      );
    },
    PictureShown: ($, { trip, part }) => $.evolve({ shown: { id: trip, at: part } }),
  },
  view: (h, inspected) => {
    // The options popover, named by an id no other shot gives its own.
    const optionsId = h.id("options");
    const { alt, labels } = attributesOf(h.props);
    const { queries } = h;
    const { error, ...shown } = evidenceOf(queries);
    const aligned = alignedPair(shown.capture);
    const choices = choicesOf(h.props, h.reads.kept);
    // Two widths leave the reader's choices kept for a pair they suit.
    const model: ViewState = aligned
      ? {
          ...inspected,
          ...choices,
          pixelsVisited: inspected.pixelsVisited || choices.view === "pixels",
        }
      : {
          ...inspected,
          ...choices,
          view: "pair",
          scale: "fit",
          pixelsVisited: false,
        };
    const source = sourceOf(shown, h.props);
    const { focus } = source;
    const crop = model.full ? undefined : focus;
    const shape = crop ?? { width: source.sourceWidth, height: source.sourceHeight };
    const sizes = shape.width
      ? {
          width: shape.width,
          height: shape.height,
          "source-width": source.sourceWidth,
          "source-height": source.sourceHeight,
          "crop-x": crop?.x ?? 0,
          "crop-y": crop?.y ?? 0,
          ...(focus && {
            "focus-x": focus.x,
            "focus-y": focus.y,
            "focus-width": focus.width,
            "focus-height": focus.height,
          }),
        }
      : {};
    const frames = sides.map((side) =>
      h.children.frames(side, {
        slots: { frame: shotFrame(h, side, labels[side], model, shown, alt) },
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
                      .class("lf-shotcomparison")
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
                          .track(h.div.class("lf-shot-divider-track").attrs(generated))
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
    return renderHost(h, (root) =>
      root
        .class("lf-shotview")
        .attrs({
          "data-lf-scroll-host": "capture",
          "data-lf-shot-mode": model.view,
          "data-lf-shot-scale": model.scale,
          "data-lf-shot-layout": aligned ? undefined : "own",
          "data-lf-shot-focus": focus && !crop ? "" : undefined,
        })
        .style(
          Object.fromEntries(
            Object.entries(sizes).map(([name, value]) => [
              `--lf-shot-${name}`,
              String(value),
            ]),
          ),
        )
        .children(
          toolbar(h, model, shown, optionsId, h.props),
          // The stage has a mount of its own, so it scrolls the capture's reading region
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
                  OfferPictures({
                    source,
                    view: model.view,
                    scale: model.scale,
                    full: model.full,
                    position: model.position,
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
          error && Tell(h, { key: "failure", props: { failure: { reason: error } } }),
          // Last, so the hold coming and going leaves every other child where it stands.
          (queries.capture.waiting ||
            queries.reading.waiting ||
            queries.mask.waiting) &&
            Tell(h, { key: "busy", props: { busy: true } }),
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
  model: ViewState,
  shown: Evidence,
  alt: string,
) {
  const frame = h.div.class("lf-shotframe").attrs({
    ...generated,
    "data-lf-state": side,
    "data-lf-scroll-host": side,
  });
  const name = h.div
    .class("lf-shot-frame-label")
    .attrs({ ...generated, "data-lf-state": side });
  return (
    model.view === "slider"
      ? frame.on("click", (press) =>
          plainClick(press) ? Message.SliderClicked() : undefined,
        )
      : frame
  ).children(
    (side === "before" ? name.onMount(WatchName()) : name).children(
      caption(h, side, label, model.named),
    ),
    shotViewport(h, side, label, model, shown, alt),
  );
}

function shotViewport(
  h: Html.H<Msg>,
  side: typeof Side.Type,
  label: string,
  model: ViewState,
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
    })
    .children(
      h.div
        .class("lf-shotplane")
        .attrs(generated)
        .children(
          h.img.attrs({
            crossorigin: "anonymous",
            alt: `${label}: ${alt}`,
            src: source,
          }),
          marks ?? undefined,
        ),
    );
  return h.div
    .pipe(asReadingRegion({ name: side }))
    .class("lf-shotviewport")
    .style({
      "--lf-shot-own-width":
        shown.capture &&
        layoutPx(shown.capture.widths[side] / (shown.capture.metadata.pixelRatio ?? 1)),
    })
    .attrs({
      ...generated,
      "data-lf-focus-face": "",
      "data-lf-part": showsPicture(model, side) ? partOf(side) : undefined,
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
  model: ViewState,
  shown: Evidence,
  optionsId: string,
  props: Props,
) {
  const metadata = metadataOf(shown, props);
  const aligned = alignedPair(shown.capture);
  const offer = offerAttributes;
  const scaleSays = (scale: typeof Scale.Type) =>
    scale !== "actual" && model.fit !== null && `Fit · ${Math.round(100 * model.fit)}%`;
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
      radioGroup(h, {
        key: "scale",
        label: "Image scale",
        items: Scale.literals,
        value: (scale) => scale,
        checked: (scale) => scale === model.scale,
        onPick: (scale) => Message.ScaleChosen({ scale }),
        render: (button, scale) =>
          tooltip(
            h,
            button
              .ref(ScaleButton.at(scale))
              .attrs({ popovertarget: optionsId, popovertargetaction: "hide" })
              // The kit cancels a radio's Enter, which would press it as Space does.
              .on("keydown", ({ key, repeat }) =>
                key === "Enter" && !repeat ? Message.OptionsEntered() : undefined,
              )
              .children(scales[scale]),
            { key: `scale:${scale}`, detail: [scaleSays(scale)] },
          ),
      }),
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
  const hidden = (side: typeof Side.Type) =>
    model.view === "slider" && !showsPicture(model, side);
  const { alt, labels } = attributesOf(props);
  return h.div.attrs(offer("div", "lf-shot-toolbar lf-ui")).children(
    caption(h, "before", labels.before, !model.named, alt, hidden("before")),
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
      h.div
        .attrs(offer("div", "lf-shot-tools"))
        .children(
          !props.readonly && props.surface !== "message"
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
    caption(h, "after", labels.after, !model.named, alt, hidden("after")),
  );
}

function pixels(h: Html.H<Msg>, shown: Evidence, alt: string) {
  const { mask } = shown;
  return h.div
    .class("lf-shotpixels lf-shotimage")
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
