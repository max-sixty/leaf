/* The player for one Playwright recording (recording.ts). The playhead is a time: a
 * step, a moment or a mark sets it to that point's own, and a scrub or playback leaves
 * it between two, showing the latest capture at or before it. What the user does stops
 * playback, and scrolling the page does not.
 *
 * Each capture decodes before it takes the last one's place, and the clock waits once
 * the image on screen would trail it by MAX_LAG. The image names and points at an input
 * from its Action checkpoint until its call has ended and INPUT_HOLD has passed.
 *
 * The tab keeps how the user looks at the recording. A new archive starts it over, less
 * its pace and the moment a comparison paired. */
import {
  Command,
  Component,
  Effect,
  Html,
  HtmlSubscription,
  Mount,
  Option,
  Renderer,
  Schema,
  Stream,
  Subscription,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  asReadingRegion,
  Busy,
  type DataOrigin,
  datumMarks,
  declare,
  defineWidget,
  type DrawnRow,
  drawRoot,
  InputReading,
  Kept,
  type SourceNode,
  widgetProps,
  WidgetReveal,
  withKeys,
} from "/runtime/effect-widget.js";
import { alreadyShown, scopedMediaUrl, scrollIntoView } from "/runtime/widget-api.js";
import {
  actionPress,
  offerAttributes,
  pressAttributes,
  radioGroup,
} from "/runtime/lib/controls.js";
import { listenEvents, strictRef } from "/runtime/lib/effect-helpers.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { actionSvg } from "/runtime/lib/icon-paths.js";
import { placedTip, TitleWhereCut, tooltip } from "/runtime/lib/tooltip.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import {
  clock,
  countTo,
  inputName,
  type Moment,
  nodeDatum,
  nodeName,
  PHASES,
  type Picture,
  type Point,
  type Reading,
  readingOf,
  type Recording,
  type Scope,
} from "./recording.js";
import {
  maxZoom,
  PointedMark,
  revealed,
  Timeline,
  TIMELINE_EVENTS,
  type TimelineWindow,
  zoomed,
} from "./timeline.js";

export interface TraceElement extends HTMLElement {}

const MAX_LAG = 150;
const INPUT_HOLD = 500;
const PAN = 40;

/** Where the image stands on its canvas, in fractions of the canvas's width, so it holds
 *  across captures of different sizes. */
export const ImageView = Schema.Struct({
  width: Schema.Number,
  x: Schema.Number,
  y: Schema.Number,
});
type ImageView = typeof ImageView.Type;

/** What a comparison tells its recordings: the one shown, how its image is viewed, and
 *  the last moment chosen in any of them. */
export const TraceCompareState = Schema.Struct({
  activeId: Schema.NullOr(Schema.String),
  view: Schema.NullOr(ImageView),
  paired: Schema.NullOr(
    Schema.Struct({
      sourceId: Schema.String,
      key: Schema.String,
      seq: Schema.Number,
    }),
  ),
});
export const TraceCompareReport = Schema.Struct({
  id: Schema.String,
  view: Schema.NullOr(ImageView),
});
export const TraceCompareMessage = UiSchema.TaggedEnum({
  ChoseMoment: { id: Schema.String, key: Schema.String },
});
export const TraceCompareShare = Component.sharedKey({
  name: "TraceCompare",
  schema: TraceCompareState,
  message: TraceCompareMessage,
  receives: ["ChoseMoment"],
  reports: TraceCompareReport,
});

// Where the user is in one scope: `time` where the playhead stands off the point's own.
const Place = Schema.Struct({
  selected: Schema.NullOr(Schema.String),
  time: Schema.NullOr(Schema.Number),
  zoom: Schema.Number,
  start: Schema.Number,
});
type Place = typeof Place.Type;
const START: Place = { selected: null, time: null, zoom: 1, start: 0 };
const Spot = Schema.Struct({ x: Schema.Number, y: Schema.Number });
const Size = Schema.Struct({ width: Schema.Number, height: Schema.Number });
const Pace = Schema.Literals(["recorded", "review"]);

const KeptView = Schema.Struct({
  archive: Schema.NullOr(Schema.String),
  scope: Schema.NullOr(Schema.String),
  moment: Schema.NullOr(Schema.Number),
  places: Schema.Record(Schema.String, Place),
  image: Schema.NullOr(ImageView),
  pace: Pace,
});
type KeptView = typeof KeptView.Type;
const readKept = Schema.decodeUnknownOption(KeptView);

const Model = Schema.Struct({
  ...KeptView.fields,
  playing: Schema.Boolean,
  treeOpen: Schema.Boolean,
  // The timeline's width, 0 while the recording is hidden.
  width: Schema.NullOr(Schema.Number),
  canvas: Schema.NullOr(Size),
  pointed: Schema.NullOr(PointedMark),
  // The image that last took its place on screen, whether it could be drawn, and the
  // one playback passed by since it couldn't.
  shown: Schema.NullOr(Schema.String),
  viewed: Schema.Boolean,
  failed: Schema.NullOr(Schema.String),
  // The moment a comparison paired, and whether it is still to be found here.
  paired: Schema.NullOr(Schema.String),
  pairing: Schema.Boolean,
  pairSeq: Schema.Number,
  // A trip of Leaf's to a datum, and what the last came to (`WidgetReveal`).
  trip: Schema.NullOr(
    Schema.Struct({ id: Schema.Number, key: Schema.String, selected: Schema.String }),
  ),
  answered: Schema.NullOr(
    Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Schema.String) }),
  ),
});
type Model = typeof Model.Type;

const Props = Schema.Struct({
  ...widgetProps,
  value: Schema.optional(InputReading<Recording>()),
});
type Props = typeof Props.Type;
const idOf = (props: Props) => props.id ?? props.attrs?.id ?? "";
const NO_CHILDREN: readonly SourceNode[] = [];
const recordingOf = (props: Props) =>
  props.value?.value
    ? readingOf(props.value.value, props.children ?? NO_CHILDREN)
    : null;

const Message = UiSchema.TaggedEnum({
  ...TIMELINE_EVENTS,
  Delivered: {},
  PressedEnd: { end: Schema.Literals(["first", "last"]) },
  Stepped: { delta: Schema.Literals([-1, 1]) },
  SteppedEvent: { delta: Schema.Literals([-1, 1]) },
  PressedWhole: {},
  PressedPlay: {},
  Paused: {},
  Ticked: { delta: Schema.Number },
  ChosePace: { pace: Schema.String },
  ChoseScope: { scope: Schema.String },
  PressedMoment: { index: Schema.Number },
  ToggledTree: { open: Schema.Boolean },
  MeasuredCanvas: { canvas: Schema.NullOr(Size) },
  DecodedPicture: { id: Schema.String, viewed: Schema.Boolean },
  InspectedImage: {},
  FittedImage: {},
  /** The image scaled and moved, so that what stood at `from` stands at `to`. */
  MovedImage: { factor: Schema.Number, from: Spot, to: Spot },
  PannedImage: Spot.fields,
  ZoomedImage: { factor: Schema.NullOr(Schema.Number) },
  Revealed: { id: Schema.String, trip: Schema.optional(Schema.Number) },
  SyncedComparison: { shared: TraceCompareState },
});
type Msg = typeof Message.Type;

// Reading the Model -------------------------------------------------------------------

const placeOf = (model: Model) => model.places[model.scope ?? ""] ?? START;
const withPlace = (model: Model, place: Partial<Place>): Model => ({
  ...model,
  places: { ...model.places, [model.scope ?? ""]: { ...placeOf(model), ...place } },
});
const paused = (model: Model): Model =>
  model.playing ? { ...model, playing: false, failed: null } : model;

/* Where the user stands in the recording, and the image there: the one `wanted`, the
 * one `displayed`, and the one `pending` while it decodes. */
function standOf(reading: Reading, model: Model) {
  const scope = reading.scopeOf(model.scope);
  const place = placeOf(model);
  const position = scope.positions.get(place.selected ?? "") ?? -1;
  const point = scope.points[position] ?? null;
  const { picture: wanted, saved } = reading.evidence(point);
  const displayed =
    (model.viewed && model.shown && reading.pictures.get(model.shown)) || null;
  const passed = model.playing && wanted?.id === model.failed;
  return {
    scope,
    position,
    point,
    time: place.time ?? point?.time ?? 0,
    saved,
    wanted,
    displayed,
    pending: wanted && wanted.id !== model.shown && !passed ? wanted : null,
  };
}
type Stand = ReturnType<typeof standOf>;
const windowOf = (scope: Scope, model: Model): TimelineWindow => ({
  duration: scope.marks.duration,
  width: model.width ?? 0,
  zoom: placeOf(model).zoom,
  start: placeOf(model).start,
});
const stopBeside = ({ scope: { stops }, time }: Stand, delta: -1 | 1) =>
  stops[delta > 0 ? countTo(stops, time) : countTo(stops, time, true) - 1] ?? null;
const canStep = ({ scope, position, point, time }: Stand, delta: -1 | 1) =>
  delta > 0
    ? position < scope.points.length - 1
    : position > 0 || (!!point && point.time < time);

// Moving the playhead -------------------------------------------------------------------

function goTo(reading: Reading, model: Model, point: Point | null | undefined): Model {
  if (!point) return paused(model);
  const scope = reading.within(model.scope, point.stream, point.pageId)
    ? model.scope
    : reading.home(point);
  const next = withPlace(
    { ...paused(model), scope, moment: null },
    { selected: point.id, time: null },
  );
  const { zoom, start } = revealed(
    windowOf(reading.scopeOf(scope), next),
    point.time,
    0.5,
  );
  return withPlace(next, { zoom, start });
}
/* The capture at `time` is the latest at or before it, or the first. */
const seekTo = ({ scope: { points } }: Stand, model: Model, time: number) =>
  points.length
    ? withPlace(
        { ...model, moment: null },
        { selected: (points[countTo(points, time) - 1] ?? points[0]!).id, time },
      )
    : model;
function goToTarget(
  reading: Reading,
  model: Model,
  id: string,
  moment: number | null = null,
): Model {
  const target = reading.targets.get(id);
  const next = goTo(reading, model, target?.point);
  return target ? { ...next, moment, treeOpen: next.treeOpen || !!target.node } : next;
}
function openingOf(reading: Reading, model: Model): Model {
  const { points, moments } = reading.scopeOf(model.scope);
  const shows = points.map((point) => ({ point, ...reading.evidence(point) }));
  const point =
    moments[0]?.point ??
    (
      shows.find(({ saved }) => saved?.tree?.nodes.length) ??
      shows.find(({ point, picture }) => picture && picture.time <= point.time)
    )?.point ??
    points[0];
  return withPlace(
    { ...model, moment: moments[0]?.index ?? null },
    { ...START, selected: point?.id ?? null },
  );
}

/* The Model as this delivery has it: a new archive starts over, a scope or a point it
 * lacks becomes the opening one, a moment still to be paired is found once its target
 * is here, and a trip of Leaf's is answered once its datum is drawn or can't be. */
function settled(props: Props, model: Model): Model {
  const reading = recordingOf(props);
  if (!reading) return model;
  let next = model;
  if (model.archive !== reading.archive)
    next = {
      ...paused(model),
      archive: reading.archive,
      scope: null,
      moment: null,
      places: {},
      image: model.archive === null ? model.image : null,
      shown: null,
      pairing: model.paired !== null,
    };
  if (!reading.choices.some(([id]) => id === next.scope)) {
    const scope = reading.moments[0]?.point?.stream ?? reading.choices[0]?.[0] ?? null;
    next = { ...next, scope };
  }
  const pair =
    next.pairing &&
    reading.moments.find(({ key, point }) => point && key === next.paired);
  if (pair)
    next = {
      ...goToTarget(reading, next, pair.target!, pair.index),
      pairing: false,
    };
  if (!reading.scopeOf(next.scope).positions.has(placeOf(next).selected ?? ""))
    next = openingOf(reading, next);
  const stand = standOf(reading, next);
  if (!stand.wanted && next.shown) next = { ...next, shown: null };
  if (!next.trip) return next;
  const { id, key, selected } = next.trip;
  const target = reading.targets.get(key);
  const here = placeOf(next).selected === selected;
  if (here && target?.picture && stand.pending?.id === target.picture) return next;
  const drawn =
    here &&
    target &&
    (target.picture
      ? stand.displayed?.id === target.picture
      : !target.node || next.treeOpen);
  return { ...next, trip: null, answered: { id, at: drawn ? key : null } };
}

/* Recorded pace is the recording's own. Review pace is slow near inputs and moments and
 * fast elsewhere, and stands a frame on each edge between them. */
function advanced(time: number, delta: number, slow: Scope["slow"] | null) {
  if (!slow) return time + delta;
  const inside = slow.some(([start, end]) => time >= start && time < end);
  const edges = slow.flat().filter((edge) => edge > time);
  return Math.min(time + delta * (inside ? 0.35 : 3), ...edges);
}
function ticked(reading: Reading, model: Model, delta: number): Model {
  const stand = standOf(reading, model);
  const { scope, time, pending, displayed } = stand;
  const last = scope.points.at(-1);
  if (!last) return paused(model);
  if (pending && (!displayed || time - displayed.time > MAX_LAG)) return model;
  const next = Math.min(
    last.time,
    advanced(time, delta, model.pace === "review" ? scope.slow : null),
  );
  const moved = seekTo(stand, model, next);
  const { start } = revealed(windowOf(scope, moved), next, 0.05);
  const shown = withPlace(moved, { start });
  return next === last.time ? paused(shown) : shown;
}

// The image's view --------------------------------------------------------------------

/* What the user reaches for is the image they see, though another be decoding. */
function inspected(reading: Reading, model: Model): Model {
  const { pending, displayed } = standOf(reading, model);
  return model.playing && pending && displayed
    ? goToTarget(reading, model, displayed.datum)
    : paused(model);
}
const fitOf = (
  canvas: typeof Size.Type,
  { width, height }: { width: number; height: number },
): ImageView => {
  const scale = Math.min(canvas.width / width, canvas.height / height);
  return {
    width: (width * scale) / canvas.width,
    x: (canvas.width - width * scale) / 2 / canvas.width,
    y: (canvas.height - height * scale) / 2 / canvas.width,
  };
};
const scaleOf = ({ image, canvas }: Model, picture: Picture | null) =>
  canvas && picture
    ? ((image ?? fitOf(canvas, picture)).width * canvas.width) / picture.width
    : 1;
function moved(
  reading: Reading,
  before: Model,
  factor: number,
  from: typeof Spot.Type,
  to = from,
): Model {
  const model = inspected(reading, before);
  const { displayed } = standOf(reading, model);
  if (!displayed || !model.canvas) return model;
  const view = model.image ?? fitOf(model.canvas, displayed);
  const scale = scaleOf(model, displayed);
  const by = Math.max(0.01, Math.min(100, scale * factor)) / scale;
  return {
    ...model,
    image: {
      width: view.width * by,
      x: to.x - (from.x - view.x) * by,
      y: to.y - (from.y - view.y) * by,
    },
  };
}

// Commands and mounts -------------------------------------------------------------------

type Update = Component.Update<
  Model,
  Msg,
  never,
  Props,
  {},
  Msg,
  { compare: { provider: typeof TraceCompareShare; optional: true } }
>;

const TreeRef = Html.ref("Trace.tree", "details");
const RowRef = Html.ref("Trace.row", "li");
const ViewportRef = Html.ref("Trace.viewport", "div");

/* Opens the saved elements on `row`, and brings the evidence a moment chose into view.
 * The browser owns the disclosure's fold, so only a destination in it writes it. */
const ShowEvidence = Command.make(
  "ShowTraceEvidence",
  { args: { row: Schema.NullOr(Schema.String), travel: Schema.Boolean } },
  ({ row, travel }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const tree = Option.getOrNull(yield* refs.lookup(TreeRef));
      const node = row && Option.getOrNull(yield* refs.lookup(RowRef.at(row)));
      const viewport = Option.getOrNull(yield* refs.lookup(ViewportRef));
      if (row && tree && !tree.open) tree.open = true;
      if (travel && node) scrollIntoView(node, { block: "nearest" });
      else if (travel && viewport && !alreadyShown(viewport))
        scrollIntoView(viewport, { block: "center" });
      return Component.noop;
    }),
);

const keptOf = Schema.decodeSync(KeptView);
const KEPT = Object.keys(KeptView.fields) as (keyof KeptView)[];

// The next Model settled, and kept for the tab once nothing plays.
function commit(
  $: Update,
  model: Model,
  ...commands: ReturnType<typeof ShowEvidence.make>[]
) {
  const next = settled($.props, model);
  const id = idOf($.props);
  const kept =
    id &&
    !next.playing &&
    ($.model.playing || KEPT.some((field) => next[field] !== $.model[field]))
      ? [Kept.set({ id, name: "view", scope: $.props.scope }, keptOf(next))]
      : [];
  return $.set(next).run(...commands, ...kept);
}
const onReading = (
  $: Update,
  change: (reading: Reading, stand: Stand) => Model,
): ReturnType<typeof commit> => {
  const reading = recordingOf($.props);
  return reading
    ? commit($, change(reading, standOf(reading, $.model)))
    : commit($, $.model);
};
function visit($: Update, index: number, travel: boolean) {
  const reading = recordingOf($.props);
  const moment = reading?.moments.find((one) => one.index === index);
  if (!reading || !moment?.point || !moment.target) return $;
  const { key, target } = moment;
  const model = goToTarget(reading, $.model, target, index);
  const row = reading.targets.get(target)?.node ? target : null;
  const step = commit(
    $,
    key ? { ...model, paired: key, pairing: false } : model,
    ShowEvidence.make({ row, travel }),
  );
  return key && $.reads.compare
    ? step.send(
        TraceCompareShare,
        TraceCompareMessage.ChoseMoment({ id: idOf($.props), key }),
      )
    : step;
}

/* The image's canvas: its size, a drag that pans, and two fingers that zoom. `drags` says
 * which one-finger drags are the image's, since the rest scroll the page. */
const Drags = Schema.Literals(["none", "mouse", "sideways", "any"]);
const ImageCanvas = Mount.makeStream(
  "TraceImageCanvas",
  { args: { drags: Drags } },
  (canvas: HTMLElement, initial, changes) => {
    let { drags } = initial;
    const gestures = listenEvents<Msg>((send, signal) => {
      let measured = "";
      const sizes = sizeObserver(() => {
        const { clientWidth: width, clientHeight: height } = canvas;
        if (measured === (measured = `${width} ${height}`)) return;
        const size = width && height ? { width, height } : null;
        send(Message.MeasuredCanvas({ canvas: size }));
      });
      sizes.observe(canvas);
      const held = new Map<number, typeof Spot.Type>();
      let dragging = false;
      const grip = () => {
        const [a, b] = [[...held.values()].at(0)!, [...held.values()].at(-1)!];
        const { left, top } = canvas.getBoundingClientRect();
        const at = {
          x: ((a.x + b.x) / 2 - left) / canvas.clientWidth,
          y: ((a.y + b.y) / 2 - top) / canvas.clientWidth,
        };
        return { at, apart: Math.hypot(a.x - b.x, a.y - b.y) };
      };
      const listen = (type: string, hear: (event: PointerEvent) => void) =>
        canvas.addEventListener(type, hear as EventListener, { signal });
      listen("pointerdown", (event) => {
        const { pointerId, clientX: x, clientY: y } = event;
        if (event.altKey || event.ctrlKey || event.metaKey || event.button !== 0)
          return;
        if (drags === "none" || held.size === 2) return;
        held.set(pointerId, { x, y });
        dragging = held.size === 2;
      });
      listen("pointermove", ({ pointerId, pointerType, clientX: x, clientY: y }) => {
        const last = held.get(pointerId);
        if (!last) return;
        if (!dragging) {
          const [across, down] = [Math.abs(x - last.x), Math.abs(y - last.y)];
          const scrolls = drags === "mouse" || (drags === "sideways" && down > across);
          if ((pointerType === "touch" && scrolls) || Math.hypot(across, down) < 3)
            return;
          dragging = true;
        }
        canvas.setPointerCapture(pointerId);
        const from = grip();
        held.set(pointerId, { x, y });
        const to = grip();
        const factor = from.apart > 1 && to.apart > 1 ? to.apart / from.apart : 1;
        send(Message.MovedImage({ factor, from: from.at, to: to.at }));
      });
      const drop = ({ pointerId }: PointerEvent) => void held.delete(pointerId);
      listen("pointerup", drop);
      listen("pointercancel", drop);
      return () => sizes.disconnect();
    });
    const follow = Stream.runForEach(changes, (next) =>
      Effect.sync(() => ({ drags } = next)),
    );
    return Stream.merge(gestures, Stream.drain(Stream.fromEffect(follow)));
  },
);

/* What Leaf reads off the recording: its parts, which `drawn` names with where they
 * stand. A user's stroke on it (`lf-inspect`) stops playback, as reading the details
 * does. */
const Reference = strictRef((_value: unknown): _value is unknown => true);
const ConnectTrace = Mount.makeStream(
  "ConnectTrace",
  {
    args: {
      reading: Reference,
      drawn: Schema.String,
      compare: Schema.NullOr(TraceCompareState),
    },
  },
  (host: HTMLElement, initial, changes) => {
    let args = initial;
    const connected = listenEvents<Msg>((send, signal) => {
      if (args.compare) send(Message.SyncedComparison({ shared: args.compare }));
      const inspect = ({ type, target }: Event) => {
        if (target instanceof Element && target.closest(".lf-trace-metadata"))
          send(Message.Paused());
        else if (type === "lf-inspect") send(Message.InspectedImage());
      };
      for (const type of ["lf-inspect", "wheel", "pointerdown", "keydown"])
        host.addEventListener(type, inspect, { passive: true, signal });
      return declare(host, {
        lfParts: {
          read: () =>
            ["point", "image", "node"].flatMap((part) =>
              [
                ...host.querySelectorAll<HTMLElement>(`[data-lf-trace-part="${part}"]`),
              ].map((element) => ({
                id: element.dataset.lfDatum ?? "",
                element,
                label: element.dataset.lfDatumLabel ?? "",
              })),
            ),
          label: (id: string) =>
            (args.reading as Reading | null)?.targets.get(id)?.label ?? null,
          reveal: (id: string) => send(Message.Revealed({ id })),
        },
      });
    });
    const follow = Stream.runForEach(changes, (next) =>
      Effect.sync(() => {
        const redrawn = next.drawn !== args.drawn || next.reading !== args.reading;
        args = next;
        if (redrawn) layoutChanged(host);
      }),
    );
    return Stream.merge(connected, Stream.drain(Stream.fromEffect(follow)));
  },
);

/* Each capture is decoded once for a delivery. Holding its loader keeps the bitmap, so
 * the image on screen changes with no blank frame. */
const loads = new WeakMap<
  Picture,
  { readonly loader: HTMLImageElement; readonly done: Promise<boolean> }
>();
const decoded = (picture: Picture) =>
  Effect.promise(() => {
    let load = loads.get(picture);
    if (!load) {
      const loader = new globalThis.Image();
      loader.src = scopedMediaUrl(picture.url);
      const done = loader.decode().then(
        () => true,
        () => false,
      );
      loads.set(picture, (load = { loader, done }));
    }
    return load.done;
  });

// The view ----------------------------------------------------------------------------

const joined = (words: readonly (string | false | null | undefined)[]) =>
  words.filter(Boolean).join(" · ");
const press = (
  h: Html.H<Msg>,
  label: string,
  action: string,
  pressed: Msg | null,
  { quoted, key = action }: { quoted: boolean; key?: string },
) =>
  actionPress(h, "symbol", `lf-trace-${key}`, label, { action, key }, (button) =>
    quoted
      ? button.attr("disabled", "")
      : pressed
        ? button.on("click", pressed)
        : button.attr("aria-disabled", "true"),
  );
const keyed = (
  id: string,
  keys: string,
  title: string,
  message: Msg | null,
  travels = false,
): DrawnRow<Msg> => ({
  id: `trace.${id}`,
  keys: [keys],
  title,
  when: message !== null,
  message: message ?? undefined,
  travels,
});
const PAN_ROWS = (
  [
    ["left", "ArrowLeft", -PAN, 0],
    ["right", "ArrowRight", PAN, 0],
    ["up", "ArrowUp", 0, -PAN],
    ["down", "ArrowDown", 0, PAN],
  ] as const
).map(([way, key, x, y]) =>
  keyed(`image.${way}`, key, `pan image ${way}`, Message.PannedImage({ x, y })),
);

/* The input the image shows, from when it is known to be sent, and where the image was
 * taken in its call. */
function inputAt({ scope, point, time, displayed }: Stand) {
  if (!displayed) return null;
  const { call, phase } = point ?? {};
  const own = call?.input && phase !== "before" && point?.time === time ? call : null;
  const input = own ?? scope.inputs[countTo(scope.inputs, time) - 1];
  if (!input || (!own && time > Math.max(input.finish, input.time + INPUT_HOLD)))
    return null;
  const { action } = input.phases;
  const relation =
    displayed.callId === input.callId && displayed.kind === "checkpoint"
      ? displayed.phase
      : displayed.time < (action ? input.time : input.start)
        ? "before"
        : action && displayed.time - input.time < 0.5
          ? "action"
          : displayed.time > input.finish
            ? "after"
            : "during";
  return relation === "before" ? null : { input, relation };
}

function TreeRows(
  h: Html.H<Msg>,
  saved: Point | null,
  open: boolean,
  origin: DataOrigin | null,
  reading: Reading,
) {
  return h.ul.class("lf-trace-nodes").children(
    saved?.tree?.nodes.map((node) => {
      const datum = nodeDatum(saved, node.path);
      return h.li
        .key(node.path)
        .ref(RowRef.at(datum))
        .class("lf-trace-node")
        .attrs(open ? marks(reading, "node", datum, origin) : {})
        .children(
          h.span.children(nodeName(node)),
          h.code.class("lf-trace-node-path").children(`path ${node.path}`),
        );
    }) ?? [],
  );
}
const marks = (
  reading: Reading,
  part: "point" | "image" | "node",
  datum: string,
  origin: DataOrigin | null,
) => ({
  "data-lf-trace-part": part,
  ...datumMarks(datum, origin, {
    label: reading.targets.get(datum)?.label ?? datum,
    identity: datum,
  }),
});

/* Each moment's row is the control of a command that travels, so its press may move the
 * row out from under it. */
function MomentList(
  h: Html.H<Msg>,
  all: readonly Moment[],
  here: readonly Moment[],
  current: string,
  quoted: boolean,
) {
  const standing = current.split(",");
  const command = ({ index }: Moment) => `moment-${index + 1}`;
  const pressed = ({ index }: Moment) => Message.PressedMoment({ index });
  const rows = all
    .filter(({ point }) => point && !quoted)
    .map((one) =>
      keyed(
        command(one),
        "",
        one.label ? `${one.label} (moment ${one.number})` : `moment ${one.number}`,
        here.includes(one) ? pressed(one) : null,
        true,
      ),
    )
    .map(({ keys: _, ...row }) => row);
  const listed = all.filter((one) => here.includes(one) || !one.point);
  return withKeys(h, { title: "In a recording's moments", rows }, (keys) =>
    keys
      .scope(h.div)
      .class("lf-trace-bookmark-list lf-rows")
      .children(
        listed.map((one) => {
          const at = one.point ? clock(one.point.time) : "Unavailable";
          const drawn = h.button
            .attrs(pressAttributes("row", "lf-trace-bookmark"))
            .attrs({
              disabled: quoted ? "" : undefined,
              "aria-disabled": one.point || quoted ? undefined : "true",
              "aria-label": joined([`Moment ${one.number}`, one.label, at]),
              "aria-current": standing.includes(String(one.index)) ? "true" : undefined,
            })
            .children(
              h.span
                .class("lf-row-lead")
                .children(
                  h.span.class("lf-trace-moment-number").children(String(one.number)),
                ),
              " ",
              h.span.class("lf-row-main").children(one.label ?? ""),
              " ",
              h.span.class("lf-trace-moment-time lf-row-end").children(at),
            );
          const row = one.point
            ? keys.control(drawn, `trace.${command(one)}`).on("click", pressed(one))
            : drawn;
          return tooltip(h, row, { key: `moment:${one.index}`, side: "inline-end" });
        }),
        listed.length
          ? null
          : h.p.class("lf-rows-empty").children("No saved moments in this stream."),
      ),
  );
}

type Drawing = {
  readonly h: Html.H<Msg>;
  readonly props: Props;
  readonly model: Model;
  readonly reading: Reading;
  readonly stand: Stand;
  readonly quoted: boolean;
  readonly origin: DataOrigin | null;
};

function drawToolbar({ h, props, model, stand, quoted }: Drawing) {
  const { scope, time, displayed } = stand;
  const view = windowOf(scope, model);
  const has = scope.points.length;
  const first = has ? Message.PressedEnd({ end: "first" }) : null;
  const last = has ? Message.PressedEnd({ end: "last" }) : null;
  const play = has > 1 ? Message.PressedPlay() : null;
  const back = canStep(stand, -1) ? Message.Stepped({ delta: -1 }) : null;
  const on = canStep(stand, 1) ? Message.Stepped({ delta: 1 }) : null;
  const zoom = (factor: number) => Message.ZoomedTimeline({ factor, anchor: null });
  const zoomIn = has && view.zoom < maxZoom(view) ? zoom(2) : null;
  const zoomOut = view.zoom > 1 ? zoom(0.5) : null;
  const whole = view.zoom > 1 ? Message.PressedWhole() : null;
  const event = (delta: -1 | 1) =>
    stopBeside(stand, delta) ? Message.SteppedEvent({ delta }) : null;
  const elsewhere = displayed && Math.abs(time - displayed.time) >= 0.5;
  const bar = h.div
    .class("lf-trace-toolbar")
    .attr("dir", "ltr")
    .children(
      h.div.class("lf-trace-transport").children(
        press(h, "First capture", "start", first, { quoted, key: "first" }),
        actionPress(
          h,
          "symbol",
          "lf-trace-play",
          model.playing ? "Pause" : "Play",
          { key: "play", action: "play" },
          (button) =>
            button
              .attrs({
                "data-lf-playing": model.playing ? "" : undefined,
                disabled: quoted ? "" : undefined,
                "aria-disabled": play ? undefined : "true",
              })
              .on("click", Message.PressedPlay())
              .children(actionSvg(h, "pause", "lf-action-icon")),
        ),
        press(h, "Previous capture", "previous", back, { quoted }),
        press(h, "Next capture", "next", on, { quoted }),
      ),
      h.div.class("lf-trace-position-row").children(
        h.span
          .class("lf-trace-position")
          .attr("style", `min-inline-size: ${clock(view.duration).length}ch`)
          .children(has ? clock(time) : "No recorded points"),
        h.span
          .class("lf-trace-selection")
          .onMount(TitleWhereCut({}))
          .children(elsewhere ? `Image from ${clock(displayed.time)}` : ""),
      ),
      h.div
        .class("lf-trace-zoom-controls")
        .attrs({ role: "group", "aria-label": "Timeline zoom" })
        .children(
          press(h, "Zoom out", "zoom-out", zoomOut, { quoted }),
          press(h, "Zoom in", "zoom-in", zoomIn, { quoted }),
          press(h, "Whole recording", "fit", whole, { quoted, key: "zoom-fit" }),
        ),
      h.label.class("lf-trace-pace").children(
        "Pace ",
        h.select
          .attrs(offerAttributes("select", ""))
          .attrs({
            name: `${idOf(props)}-pace`,
            "aria-description":
              "Review pace slows near recorded input and marked results, and speeds quiet intervals.",
          })
          .disabled(quoted)
          .value(model.pace)
          .on("change", ({ value }) => Message.ChosePace({ pace: value }))
          .children(
            h.option.attr("value", "recorded").children("Recorded (1×)"),
            h.option.attr("value", "review").children("Review (0.35–3×)"),
          ),
      ),
    );
  return {
    bar,
    steps: [
      keyed("previous", "ArrowLeft", "previous timeline point", back),
      keyed("next", "ArrowRight", "next timeline point", on),
    ],
    onTimeline: [
      keyed("zoom-in", "=", "zoom the timeline in", zoomIn),
      keyed("zoom-out", "-", "zoom the timeline out", zoomOut),
      keyed("zoom-fit", "0", "show the whole recording", whole),
      keyed("previous-event", "Shift+ArrowLeft", "previous input or moment", event(-1)),
      keyed("next-event", "Shift+ArrowRight", "next input or moment", event(1)),
      keyed("play", " ", model.playing ? "pause recording" : "play recording", play),
      keyed("first", "Home", "first capture", first, true),
      keyed("last", "End", "last capture", last, true),
    ],
  };
}

function drawImage({ h, model, reading, stand, quoted, origin }: Drawing) {
  const { scope, point, displayed, pending } = stand;
  const { size } = scope;
  const { image } = model;
  const sent = inputAt(stand);
  const spot =
    sent && displayed?.pageId === sent.input.pageId ? sent.input.input : null;
  const words = sent
    ? {
        about: `This image was captured ${sent.relation === "action" ? "at the Action checkpoint, just before the input is sent" : `${sent.relation} the input call`}. ${joined([inputName(sent.input), sent.input.input?.selector, `call ${clock(sent.input.start)}–${clock(sent.input.finish)}`])}. Key-down and hold times are not recorded.`,
        name: `${model.playing ? "" : sent.relation === "action" ? "next: " : `${sent.relation} `}${inputName(sent.input)}`,
      }
    : null;
  const viewport = h.div
    .ref(ViewportRef)
    .class("lf-trace-image-viewport")
    .on("click", Message.InspectedImage())
    .attrs({
      "data-lf-focus-face": "over",
      style: size
        ? `aspect-ratio: ${size.width} / ${size.height}; max-width: ${size.width}px`
        : undefined,
      ...(displayed && {
        tabindex: "0",
        role: "group",
        "aria-label": quoted
          ? "Captured image"
          : "Captured image. Arrow keys pan the image; use image controls to zoom or fit.",
      }),
    });
  const canvas =
    size &&
    h.figure
      .class("lf-trace-image")
      .attr("data-lf-drags", dragsOf(model, quoted))
      .onMount(ImageCanvas({ drags: dragsOf(model, quoted) }))
      .children(
        displayed &&
          h.img
            .class("lf-trace-picture")
            .attrs({
              src: scopedMediaUrl(displayed.url),
              alt: displayed.label,
              width: String(displayed.width),
              height: String(displayed.height),
              decoding: "sync",
              draggable: "false",
              "data-lf-inspected": image ? "" : undefined,
              "data-lf-interactive": quoted ? undefined : "",
              style:
                `--lf-trace-aspect: ${displayed.width / displayed.height}` +
                (image
                  ? `; --lf-trace-x: ${image.x}; --lf-trace-y: ${image.y}; --lf-trace-w: ${image.width}`
                  : ""),
            })
            .attrs(marks(reading, "image", displayed.datum, origin)),
        spot?.point &&
          spot.viewport &&
          h.span.class("lf-trace-input-point").style({
            "--lf-trace-point-x": String(spot.point.x / spot.viewport.width),
            "--lf-trace-point-y": String(spot.point.y / spot.viewport.width),
          }),
      );
  const rows = displayed && !quoted ? PAN_ROWS : [];
  const percent = `${Math.round(scaleOf(model, displayed) * 100)}%`;
  const tool = { quoted: quoted || !displayed };
  const scales = [
    ["Fit", "Fit image", image === null, Message.FittedImage()],
    [
      "100%",
      "Actual size",
      image && percent === "100%",
      Message.ZoomedImage({ factor: null }),
    ],
  ] as const;
  return [
    h.div
      .key("images")
      .class("lf-trace-images")
      .attr("aria-busy", pending && model.width !== 0 ? "true" : undefined)
      .children(
        withKeys(h, { title: "In a captured image", rows }, (keys) =>
          keys
            .scope(viewport)
            .children(
              canvas,
              displayed
                ? null
                : h.p
                    .class("lf-trace-missing-image")
                    .children(
                      pending
                        ? "Loading captured image…"
                        : model.shown
                          ? "Captured image could not load."
                          : "No captured image is available at or before this timeline point.",
                    ),
              words &&
                h.span
                  .class("lf-trace-input-badge")
                  .attr("title", words.about)
                  .children(words.name),
            ),
        ),
      ),
    size &&
      h.div
        .key("tools")
        .class("lf-trace-image-tools")
        .children(
          press(h, "Zoom image out", "zoom-out", Message.ZoomedImage({ factor: 0.8 }), {
            ...tool,
            key: "image-zoom-out",
          }),
          press(h, "Zoom image in", "zoom-in", Message.ZoomedImage({ factor: 1.25 }), {
            ...tool,
            key: "image-zoom-in",
          }),
          scales.map(([text, label, pressed, message]) =>
            actionPress(h, "word", "", undefined, { key: `scale:${text}` }, (button) =>
              button
                .attrs({
                  "aria-label": label,
                  "aria-pressed": pressed ? "true" : "false",
                  disabled: tool.quoted ? "" : undefined,
                })
                .on("click", message)
                .children(text),
            ),
          ),
          h.span.class("lf-trace-scale").children(displayed ? percent : ""),
          h.span
            .class("lf-trace-caption")
            .onMount(TitleWhereCut({}))
            .children(
              displayed &&
                joined([
                  reading.pageName(displayed.pageId),
                  displayed.kind === "frame" && "Captured frame",
                  point &&
                    displayed.time > point.time &&
                    "First capture after this point",
                ]),
            ),
          displayed &&
            h.a
              .attrs(offerAttributes("a", "lf-trace-full-image"))
              .attrs({
                target: "_blank",
                rel: "noopener noreferrer",
                href: scopedMediaUrl(displayed.url),
              })
              .children("Open full-size image"),
        ),
  ];
}
const dragsOf = (model: Model, quoted: boolean) =>
  quoted || !model.viewed
    ? "none"
    : model.playing
      ? "mouse"
      : model.image
        ? "any"
        : "sideways";

function drawDetails({ h, props, model, reading, stand, origin }: Drawing) {
  const { scope, position, point, saved } = stand;
  const { call, phase } = point ?? {};
  const id = idOf(props);
  return h.div
    .class("lf-trace-metadata")
    .attrs({ tabindex: "0", role: "group", "aria-label": "Selected point details" })
    .pipe(asReadingRegion({ name: "point-details" }))
    .children(
      h.details
        .ref(TreeRef)
        .class("lf-trace-tree")
        .attr("data-lf-open-key", id ? `trace-tree:${id}` : undefined)
        .pipe(asReadingRegion({ name: "saved-elements", subject: saved?.id ?? null }))
        .on("toggle", ({ newState }) =>
          Message.ToggledTree({ open: newState === "open" }),
        )
        .children(
          h.summary.class("lf-disclosure-marker").children("Saved elements"),
          h.p
            .class("lf-trace-note")
            .children(
              saved?.tree
                ? `${saved.tree.nodes.length} elements · ${PHASES[saved.phase!]} checkpoint at ${clock(reading.treeTime(saved))}. Saved element boxes may differ from the image.`
                : "No accessibility tree was saved at this point.",
            ),
          h.lazy(TreeRows, saved, model.treeOpen, origin, reading),
        ),
      h.p
        .class("lf-trace-note")
        .children(
          point
            ? `Step ${position + 1} of ${scope.points.length}`
            : "No recorded checkpoints or frames in this recording scope.",
        ),
      call &&
        phase && [
          h.p
            .class("lf-trace-action")
            .attrs(marks(reading, "point", call.datum, origin))
            .children(call.title),
          h.h3
            .class("lf-trace-phase")
            .attrs(marks(reading, "point", point!.id, origin))
            .children(
              PHASES[phase] +
                (phase === "start" || phase === "end" ? "" : " checkpoint"),
            ),
          call.error && h.p.class("lf-trace-error").children(call.error),
        ],
      scope.fromStart && reading.streams === 1
        ? null
        : h.p
            .class("lf-trace-note")
            .children(
              joined([
                scope.fromStart
                  ? "Times are elapsed since the recording started"
                  : "Times are elapsed from the first captured event",
                reading.streams > 1 && "each stream has its own clock",
              ]),
            ),
    );
}

const standing = ({ scope, point }: Stand, { moment }: Model) =>
  scope.moments
    .filter((one) => one.point === point && (moment === null || moment === one.index))
    .map(({ index }) => index)
    .join(",");

function drawRecording(drawing: Drawing) {
  const { h, model, reading, stand, quoted } = drawing;
  const { scope, time, point } = stand;
  const { bar, steps, onTimeline } = drawToolbar(drawing);
  const current = standing(stand, model);
  const { lane, id, at } = model.pointed ?? {};
  const pointed = lane && scope.marks[lane].find((mark) => mark.id === id);
  const body = [
    h.div.class("lf-trace-stage").children(
      h.div.class("lf-trace-heading").children(bar),
      scope.points.length
        ? withKeys(
            h,
            { title: "On a recording's timeline", rows: quoted ? [] : onTimeline },
            (keys) =>
              keys
                .scope(
                  Timeline(h, {
                    marks: scope.marks,
                    view: windowOf(scope, model),
                    time,
                    quoted,
                    call: point?.call?.id ?? null,
                    capture: point?.id ?? null,
                    moments: current,
                  }),
                )
                .attrs({
                  tabindex: quoted ? "-1" : "0",
                  role: "group",
                  "aria-label": "Recording timeline",
                  "aria-description": quoted
                    ? undefined
                    : "Left and Right step through captures, Shift with Left and Right through inputs and moments, Home and End to the first and last capture. Space plays and pauses.",
                }),
          )
        : null,
      pointed && at
        ? placedTip(h, {
            name: pointed.name,
            detail: pointed.detail,
            at,
            dismissed: Message.PointedMark({ mark: null }),
          })
        : null,
      drawImage(drawing),
    ),
    reading.choices.length > 1
      ? h.div.class("lf-trace-choices").children(
          radioGroup(h, {
            className: "lf-trace-sources",
            label: "Recording scope",
            items: reading.choices,
            optionClass: "lf-trace-source",
            value: ([value]) => value,
            checked: ([value]) => value === model.scope,
            disabled: quoted,
            onPick: ([value]) => Message.ChoseScope({ scope: value }),
            render: (button, [, label]) => button.children(label),
          }),
        )
      : null,
    reading.moments.length || reading.viewerUrl
      ? h.section.class("lf-trace-bookmarks").children(
          h.div.class("lf-trace-options").children(
            reading.moments.length
              ? h.p.class("lf-rows-head").children("Moments")
              : null,
            reading.viewerUrl
              ? h.a
                  .attrs(offerAttributes("a", "lf-trace-viewer"))
                  .attrs({
                    target: "_blank",
                    rel: "noopener noreferrer",
                    href: reading.viewerUrl,
                  })
                  .children("Open in Playwright")
              : null,
          ),
          reading.moments.length
            ? h.lazy(MomentList, reading.moments, scope.moments, current, quoted)
            : null,
        )
      : null,
    drawDetails(drawing),
  ];
  return { body, steps };
}

// The component -----------------------------------------------------------------------

export const Trace = Html.component({
  name: "Trace",
  props: Props,
  model: Model,
  message: Message,
  reads: {
    compare: {
      provider: TraceCompareShare,
      optional: true,
      report: (model, props) => ({ id: idOf(props), view: model.image }),
      onChange: (shared) => (shared ? Message.SyncedComparison({ shared }) : undefined),
    },
    reveal: {
      provider: WidgetReveal,
      optional: true,
      onChange: (trip) =>
        trip ? Message.Revealed({ id: trip.key, trip: trip.id }) : undefined,
      report: (model) => model.answered,
    },
  },
}).make({
  init: ({ props }) =>
    settled(props, {
      archive: null,
      scope: null,
      moment: null,
      places: {},
      image: null,
      pace: "recorded",
      ...Option.getOrNull(readKept(props.kept?.view)),
      playing: false,
      treeOpen: false,
      width: null,
      canvas: null,
      pointed: null,
      shown: null,
      viewed: false,
      failed: null,
      paired: null,
      pairing: false,
      pairSeq: 0,
      trip: null,
      answered: null,
    }),
  onPropsChange: (props, previous) =>
    props.value !== previous.value || props.children !== previous.children
      ? Message.Delivered()
      : undefined,
  subscriptions: ({ props, model }) => {
    const reading = recordingOf(props);
    if (!reading) return [];
    const { scope, position, pending } = standOf(reading, model);
    const upcoming = model.playing
      ? scope.points
          .slice(position + 1, position + 9)
          .map((point) => reading.evidence(point).picture)
      : [];
    return [
      pending &&
        (model.playing || model.canvas) &&
        Subscription.make(
          `picture:${pending.id}`,
          Stream.fromEffect(
            Effect.map(decoded(pending), (viewed) =>
              Message.DecodedPicture({ id: pending.id, viewed }),
            ),
          ),
        ),
      ...[...new Set(upcoming)].map(
        (picture) =>
          picture &&
          Subscription.make(
            `warm:${picture.id}`,
            Stream.fromEffect(decoded(picture)).pipe(Stream.drain),
          ),
      ),
      model.playing &&
        HtmlSubscription.onAnimationFrame((delta) => Message.Ticked({ delta })),
      model.playing &&
        HtmlSubscription.onVisibility((visible) =>
          visible ? undefined : Message.Paused(),
        ),
    ];
  },
  update: {
    Delivered: ($) => commit($, $.model),
    MeasuredTimeline: ($, { width }) =>
      commit($, { ...(width ? $.model : paused($.model)), width }),
    PointedMark: ($, { mark }) => $.evolve({ pointed: mark }),
    PannedTimeline: ($, { start }) => commit($, withPlace(paused($.model), { start })),
    SeekedTimeline: ($, { time }) =>
      onReading($, (_, stand) => seekTo(stand, paused($.model), time)),
    PickedMark: ($, { lane, id, time }) =>
      lane === "moments"
        ? visit($, Number(id), false)
        : onReading($, (reading, { scope }) => {
            const own = scope.points.filter(({ call }) => call?.id === id);
            const away = ({ time: at }: Point) => Math.abs(at - time);
            return goTo(
              reading,
              $.model,
              own.find(({ phase }) => lane === "input" && phase === "action") ??
                own.toSorted((a, b) => away(a) - away(b))[0],
            );
          }),
    ZoomedTimeline: ($, { factor, anchor }) =>
      onReading($, (_, { scope, time }) => {
        const { zoom, start } = zoomed(
          windowOf(scope, $.model),
          factor,
          anchor ?? time,
        );
        return withPlace(paused($.model), { zoom, start });
      }),
    PressedWhole: ($) => commit($, withPlace(paused($.model), { zoom: 1, start: 0 })),
    PressedEnd: ($, { end }) =>
      onReading($, (reading, { scope }) =>
        goTo(reading, $.model, scope.points.at(end === "first" ? 0 : -1)),
      ),
    Stepped: ($, { delta }) =>
      onReading($, (reading, { scope, position, point, time }) =>
        delta < 0 && point && point.time < time
          ? goTo(reading, $.model, point)
          : goTo(
              reading,
              $.model,
              scope.points[Math.max(0, position + delta)] ?? point,
            ),
      ),
    SteppedEvent: ($, { delta }) =>
      onReading($, (reading, stand) =>
        goTo(reading, $.model, stopBeside(stand, delta)),
      ),
    PressedPlay: ($) =>
      onReading($, (_, stand) => {
        const { points } = stand.scope;
        if ($.model.playing || points.length < 2) return paused($.model);
        const from = stand.time < points.at(-1)!.time ? stand.time : points[0]!.time;
        return seekTo(stand, { ...$.model, playing: true }, from);
      }),
    Paused: ($) => ($.model.playing ? commit($, paused($.model)) : $),
    Ticked: ($, { delta }) =>
      $.model.playing ? onReading($, (reading) => ticked(reading, $.model, delta)) : $,
    ChosePace: ($, { pace }) =>
      Schema.is(Pace)(pace) ? commit($, { ...$.model, pace }) : $,
    ChoseScope: ($, { scope }) => commit($, { ...paused($.model), scope }),
    PressedMoment: ($, { index }) => visit($, index, true),
    ToggledTree: ($, { open }) => commit($, { ...$.model, treeOpen: open }),
    MeasuredCanvas: ($, { canvas }) => commit($, { ...$.model, canvas }),
    DecodedPicture: ($, { id, viewed }) =>
      onReading($, (_, { pending }) =>
        id !== pending?.id
          ? $.model
          : !viewed && $.model.playing
            ? { ...$.model, failed: id }
            : { ...$.model, shown: id, viewed, failed: null },
      ),
    InspectedImage: ($) => onReading($, (reading) => inspected(reading, $.model)),
    FittedImage: ($) =>
      onReading($, (reading) => ({ ...inspected(reading, $.model), image: null })),
    MovedImage: ($, { factor, from, to }) =>
      onReading($, (reading) => moved(reading, $.model, factor, from, to)),
    PannedImage: ($, { x, y }) =>
      onReading($, (reading) => {
        const { width } = $.model.canvas ?? { width: Infinity };
        return moved(
          reading,
          $.model,
          1,
          { x: 0, y: 0 },
          { x: x / width, y: y / width },
        );
      }),
    ZoomedImage: ($, { factor }) =>
      onReading($, (reading, { displayed }) => {
        const { width, height } = $.model.canvas ?? { width: 1, height: 1 };
        const by = factor ?? 1 / scaleOf($.model, displayed);
        return moved(reading, $.model, by, { x: 0.5, y: height / width / 2 });
      }),
    Revealed: ($, { id, trip }) => {
      const reading = recordingOf($.props);
      const target = reading?.targets.get(id);
      if (!reading || !target)
        return commit($, {
          ...paused($.model),
          ...(trip !== undefined && { trip: null, answered: { id: trip, at: null } }),
        });
      const model = goToTarget(reading, $.model, id);
      return commit(
        $,
        trip === undefined
          ? model
          : { ...model, trip: { id: trip, key: id, selected: target.point.id } },
        ShowEvidence.make({ row: target.node ? id : null, travel: false }),
      );
    },
    SyncedComparison: ($, { shared: { activeId, view, paired: pair } }) => {
      const own = idOf($.props);
      const hidden = activeId !== own;
      const model = hidden ? { ...paused($.model), image: view } : $.model;
      return commit(
        $,
        pair && pair.seq > model.pairSeq
          ? {
              ...model,
              pairSeq: pair.seq,
              ...(pair.sourceId !== own && { paired: pair.key, pairing: true }),
            }
          : model,
      );
    },
  },
  view: (h, model) => {
    const { props } = h;
    const reading = recordingOf(props);
    const quoted = Boolean(props.exhibit);
    const origin = props.value?.origin ?? null;
    const stand = reading && standOf(reading, model);
    const drawing = reading &&
      stand && { h, props, model, reading, stand, quoted, origin };
    const { body, steps } = drawing
      ? drawRecording(drawing)
      : {
          body: h.p
            .class("lf-trace-waiting")
            .children("Waiting for a Playwright recording."),
          steps: [],
        };
    const drawn = JSON.stringify([
      stand?.point?.id,
      stand?.displayed?.id,
      model.treeOpen && stand?.saved?.id,
      model.image,
      model.canvas,
    ]);
    const label = props.attrs?.["aria-label"]?.trim() || props.attrs?.label?.trim();
    return drawRoot(h, (root) =>
      root
        .attrs(
          label
            ? {
                "aria-label": label,
                ...(!props.attrs?.role && { role: "region" as const }),
              }
            : {},
        )
        .onMount(ConnectTrace({ reading, drawn, compare: h.reads.compare ?? null }))
        .children(
          withKeys(
            h,
            {
              title: "In a Playwright recording",
              rows: quoted ? [] : steps,
              at: "host",
            },
            () => [stand?.pending && model.width !== 0 && Busy(h, {}), body],
          ),
        ),
    );
  },
});

export default defineWidget("lf-trace", Trace, { kept: ["view"] });
