/* The player for one Playwright recording (recording.ts). The playhead is a time: a
 * step, a moment or a mark sets it to that point's own, and a scrub or playback leaves
 * it between two, showing the latest capture by then. Moving through the recording or
 * inspecting what it shows stops playback, and scrolling the page does not.
 *
 * Each capture decodes before it takes the last one's place, and the clock waits once
 * the image on screen would trail it by MAX_LAG. The image names and points at an input
 * from its Action checkpoint until its call has ended and INPUT_HOLD has passed; named
 * any sooner, it read as an input already sent. Each fact of where the playhead stands
 * has one label at rest. Everything said about the image stands in one line under it,
 * which keeps its height without words so that a step never resizes the image, and on a
 * phone the moments come next. The toolbar holds only what plays the recording;
 * Recording options holds its speed, both zooms and the links out.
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
  type View,
} from "/vendor/effect-ui.js";
import {
  Announce,
  asReadingRegion,
  type DataOrigin,
  itemMarks,
  declare,
  type WidgetComponent,
  type RenderedRow,
  renderHost,
  InputReading,
  Kept,
  Leaf,
  scrollIntoView,
  type SourceNode,
  Tell,
  widgetProps,
  withKeys,
  alreadyShown,
  onUserInput,
  scopedMediaUrl,
} from "/runtime/leaf.js";
import {
  actionPress,
  offerAttributes,
  buttonAttributes,
  radioGroup,
} from "/runtime/lib/controls.js";
import { listenEvents, observeSize, strictRef } from "/runtime/lib/effect-helpers.js";
import { clamp } from "/runtime/lib/rect.js";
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

const MAX_LAG = 150;
const INPUT_HOLD = 500;
const PAN = 40;

const ImageView = Schema.Struct({
  width: Schema.Number,
  x: Schema.Number,
  y: Schema.Number,
});
type ImageView = typeof ImageView.Type;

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

export const TraceView = Kept.atom({
  key: "view",
  schema: Schema.UndefinedOr(KeptView),
  defaultValue: () => undefined,
});

const Model = Schema.Struct({
  ...KeptView.fields,
  playing: Schema.Boolean,
  treeOpen: Schema.Boolean,
  width: Schema.NullOr(Schema.Number),
  canvas: Schema.NullOr(Size),
  pointed: Schema.NullOr(PointedMark),
  shown: Schema.NullOr(Schema.String),
  viewed: Schema.Boolean,
  failed: Schema.NullOr(Schema.String),
  paired: Schema.NullOr(Schema.String),
  pairing: Schema.Boolean,
  pairSeq: Schema.Number,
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
const idOf = (props: Props) => props.id ?? props.attrs.id ?? "";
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
  MovedImage: { factor: Schema.Number, from: Spot, to: Spot },
  PannedImage: Spot.fields,
  ZoomedImage: { factor: Schema.NullOr(Schema.Number) },
  Revealed: { id: Schema.String, trip: Schema.Number },
  SyncedComparison: { shared: TraceCompareState },
});
type Msg = typeof Message.Type;

const placeOf = (model: Model) => model.places[model.scope ?? ""] ?? START;
const withPlace = (model: Model, place: Partial<Place>): Model => ({
  ...model,
  places: { ...model.places, [model.scope ?? ""]: { ...placeOf(model), ...place } },
});
const paused = (model: Model): Model =>
  model.playing ? { ...model, playing: false, failed: null } : model;

// Whether the reader waits on the `pending` picture. While a recording plays, the last
// picture stands until the next has decoded, and `aria-busy` coming and going with each
// would lay out every mark of the timeline again.
const waits = (model: Model, pending: Picture | null | undefined) =>
  Boolean(pending) && !model.playing && model.width !== 0;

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
const pointBeside = ({ scope, position, point, time }: Stand, delta: -1 | 1) =>
  point && (point.time - time) * delta > 0 ? point : scope.points[position + delta];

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

function inspected(reading: Reading, model: Model): Model {
  const { pending, displayed } = standOf(reading, model);
  return model.playing && pending && displayed
    ? goToTarget(reading, model, displayed.item)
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
  const by = clamp(scale * factor, 0.01, 100) / scale;
  return {
    ...model,
    image: {
      width: view.width * by,
      x: to.x - (from.x - view.x) * by,
      y: to.y - (from.y - view.y) * by,
    },
  };
}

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

const ShowEvidence = Command.make(
  "ShowTraceEvidence",
  {
    args: {
      open: Schema.Boolean,
      row: Schema.NullOr(Schema.String),
      travel: Schema.Boolean,
    },
  },
  ({ open, row, travel }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const tree = Option.getOrNull(yield* refs.lookup(TreeRef));
      const node = row && Option.getOrNull(yield* refs.lookup(RowRef.at(row)));
      const viewport = Option.getOrNull(yield* refs.lookup(ViewportRef));
      if (open && tree && !tree.open) tree.open = true;
      if (travel && node) scrollIntoView(node, { block: "nearest" });
      else if (travel && viewport && !alreadyShown(viewport)) {
        // A narrow player's stage has no box of its own.
        const stage = viewport.closest(".lf-trace-stage")!;
        scrollIntoView(stage.checkVisibility() ? stage : viewport, {
          block: "center",
        });
      }
      return Component.noop;
    }),
);

const keptOf = Schema.decodeSync(KeptView);
const KEPT = Object.keys(KeptView.fields) as (keyof KeptView)[];

function commit(
  $: Update,
  model: Model,
  { row = null, travel = false }: { row?: string | null; travel?: boolean } = {},
) {
  const next = settled($.props, model);
  const id = idOf($.props);
  const kept =
    id &&
    !next.playing &&
    ($.model.playing || KEPT.some((field) => next[field] !== $.model[field]))
      ? [TraceView.set({ id, scope: $.props.scope, root: $.props.root }, keptOf(next))]
      : [];
  const open = row !== null || (next.treeOpen && !$.model.treeOpen);
  const shows = open || travel ? [ShowEvidence.make({ open, row, travel })] : [];
  return $.set(next).run(...shows, ...kept);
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
function stepTo($: Update, pick: (stand: Stand) => Point | null | undefined) {
  const reading = recordingOf($.props);
  const stand = reading && standOf(reading, $.model);
  const point = stand && pick(stand);
  if (!point) return commit($, paused($.model));
  const { points, positions } = stand.scope;
  return commit($, goTo(reading, $.model, point)).run(
    Announce.make({
      words: `Step ${positions.get(point.id)! + 1} of ${points.length}. ${joined([reading.targets.get(point.id)?.label, point.call && clock(point.time)])}`,
    }),
  );
}
function visit($: Update, index: number, travel: boolean) {
  const reading = recordingOf($.props);
  const moment = reading?.moments.find((one) => one.index === index);
  if (!reading || !moment?.point || !moment.target) return $;
  const { key, target } = moment;
  const model = goToTarget(reading, $.model, target, index);
  const row = reading.targets.get(target)?.node ? target : null;
  const step = commit($, key ? { ...model, paired: key, pairing: false } : model, {
    row,
    travel,
  });
  return key && $.reads.compare
    ? step.send(
        TraceCompareShare,
        TraceCompareMessage.ChoseMoment({ id: idOf($.props), key }),
      )
    : step;
}

const Drags = Schema.Literals(["none", "mouse", "any"]);
const ImageCanvas = Mount.makeStream(
  "TraceImageCanvas",
  { args: { drags: Drags } },
  (canvas: HTMLElement, initial, changes) => {
    let { drags } = initial;
    const sizes = observeSize(canvas).pipe(
      Stream.map(({ contentRect: { width, height } }) =>
        Message.MeasuredCanvas({ canvas: width && height ? { width, height } : null }),
      ),
    );
    const gestures = listenEvents<Msg>((send, signal) => {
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
      const drop = ({ pointerId }: PointerEvent) => void held.delete(pointerId);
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
      listen("pointermove", (event) => {
        const { pointerId, pointerType, clientX: x, clientY: y } = event;
        const last = held.get(pointerId);
        if (!last || !event.buttons) return drop(event);
        if (!dragging) {
          const [across, down] = [Math.abs(x - last.x), Math.abs(y - last.y)];
          const scrolls = pointerType === "touch" && drags === "mouse";
          if (scrolls || Math.hypot(across, down) < 3) return;
          dragging = true;
        }
        canvas.setPointerCapture(pointerId);
        const from = grip();
        held.set(pointerId, { x, y });
        const to = grip();
        const factor = from.apart > 1 && to.apart > 1 ? to.apart / from.apart : 1;
        send(Message.MovedImage({ factor, from: from.at, to: to.at }));
      });
      listen("pointerup", drop);
      listen("pointercancel", drop);
    });
    const follow = Stream.runForEach(changes, (next) =>
      Effect.sync(() => ({ drags } = next)),
    );
    return Stream.merge(
      sizes,
      Stream.merge(gestures, Stream.drain(Stream.fromEffect(follow))),
    );
  },
);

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
      host.addEventListener("lf-inspect", () => send(Message.InspectedImage()), {
        signal,
      });
      const unheard = onUserInput(({ target }) => {
        const details =
          target instanceof Element && target.closest(".lf-trace-metadata");
        if (details && host.contains(details)) send(Message.Paused());
      });
      signal.addEventListener("abort", unheard);
      const labelOf = (id: string) =>
        (args.reading as Reading | null)?.targets.get(id)?.label ?? null;
      return declare(host, {
        lfParts: {
          read: () =>
            ["point", "image", "node"].flatMap((part) =>
              [
                ...host.querySelectorAll<HTMLElement>(`[data-lf-trace-part="${part}"]`),
              ].map((element) => {
                const id = element.dataset.lfItem ?? "";
                return { id, element, label: labelOf(id) ?? id };
              }),
            ),
          label: labelOf,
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

const joined = (words: readonly (string | false | null | undefined)[]) =>
  words.filter(Boolean).join(" · ");
const press = (
  h: Html.H<Msg>,
  label: string,
  action: string,
  pressed: Msg | null,
  { readonly, key = action }: { readonly: boolean; key?: string },
) =>
  actionPress(h, "symbol", `lf-trace-${key}`, label, { action, key }, (button) =>
    readonly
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
): RenderedRow<Msg> => ({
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
      return (open ? marks(h.li, reading, "node", datum, origin) : h.li)
        .key(node.path)
        .ref(RowRef.at(datum))
        .class("lf-trace-node")
        .children(
          h.span.children(nodeName(node)),
          h.code.class("lf-trace-node-path").children(`path ${node.path}`),
        );
    }) ?? [],
  );
}
const marks = <E extends View.ElementBuilder<any, any, any, any, any>>(
  element: { readonly elementKey: string | undefined; key(key: string): E },
  reading: Reading,
  part: "point" | "image" | "node",
  datum: string,
  origin: DataOrigin | null,
) =>
  itemMarks(element, datum, origin, {
    label: reading.targets.get(datum)?.label ?? datum,
  }).attr("data-lf-trace-part", part);

function MomentList(
  h: Html.H<Msg>,
  all: readonly Moment[],
  here: readonly Moment[],
  current: string,
  readonly: boolean,
) {
  const standing = current.split(",");
  const command = ({ index }: Moment) => `trace.moment-${index + 1}`;
  const pressed = ({ index }: Moment) => Message.PressedMoment({ index });
  const rows = all
    .filter(({ point }) => point && !readonly)
    .map((one) => ({
      id: command(one),
      title: `${one.label} (moment ${one.number})`,
      when: here.includes(one),
      message: pressed(one),
      travels: true,
    }));
  const listed = all.filter((one) => here.includes(one) || !one.point);
  return withKeys(h, { title: "In a recording’s moments", rows }, (keys) =>
    keys
      .scope(h.div)
      .class("lf-trace-bookmark-list lf-rows")
      .children(
        listed.map((one) => {
          const at = one.point ? clock(one.point.time) : "Unavailable";
          const drawn = h.button
            .attrs(buttonAttributes("row", "lf-trace-bookmark"))
            .attrs({
              disabled: readonly ? "" : undefined,
              "aria-disabled": one.point || readonly ? undefined : "true",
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
              h.span.class("lf-row-main").children(one.label),
              " ",
              h.span.class("lf-trace-moment-time lf-row-end").children(at),
            );
          const row = one.point
            ? keys.control(drawn, command(one)).on("click", pressed(one))
            : drawn;
          return tooltip(h, row, { key: `moment:${one.index}`, side: "inline-end" });
        }),
        listed.length ? null : h.p.class("lf-rows-empty").children("No moments."),
      ),
  );
}

type Drawing = {
  readonly h: Html.H<Msg>;
  readonly props: Props;
  readonly model: Model;
  readonly reading: Reading;
  readonly stand: Stand;
  readonly readonly: boolean;
  readonly origin: DataOrigin | null;
};

function drawOptions(
  { h, props, model, reading, stand, readonly }: Drawing,
  id: string,
  {
    zoomOut,
    zoomIn,
    whole,
  }: Readonly<Record<"zoomOut" | "zoomIn" | "whole", Msg | null>>,
) {
  const { scope, displayed, wanted } = stand;
  const full = displayed ?? wanted;
  const percent = `${Math.round(scaleOf(model, displayed) * 100)}%`;
  const tool = { readonly: readonly || !displayed };
  const line = (name: string) =>
    h.div.class("lf-trace-option").attrs({ role: "group", "aria-label": name });
  const link = (name: string, label: string, href: string) =>
    h.a
      .attrs(offerAttributes("a", name))
      .attrs({ target: "_blank", rel: "noopener noreferrer", href })
      .children(label);
  return h.div
    .attrs(offerAttributes("div", "lf-trace-options lf-popover"))
    .attrs({ id, popover: "auto", role: "group", "aria-label": "Recording options" })
    .children(
      h.label.attrs(offerAttributes("label", "lf-trace-option")).children(
        h.span.children("Speed"),
        h.select
          .attrs(offerAttributes("select", "lf-trace-pace"))
          .attrs({
            name: `${idOf(props)}-pace`,
          })
          .disabled(readonly)
          .value(model.pace)
          .on("change", ({ value }) => Message.ChosePace({ pace: value }))
          .children(
            h.option.attr("value", "recorded").children("Recorded (1×)"),
            h.option.attr("value", "review").children("Review (0.35–3×)"),
          ),
      ),
      line("Timeline").children(
        h.span.children("Timeline"),
        press(h, "Zoom out", "zoom-out", zoomOut, { readonly }),
        press(h, "Zoom in", "zoom-in", zoomIn, { readonly }),
        press(h, "Whole recording", "fit", whole, { readonly, key: "zoom-fit" }),
      ),
      scope.size &&
        line("Picture").children(
          h.span.children("Picture"),
          h.span
            .attrs(offerAttributes("span", "lf-trace-scale"))
            .children(displayed ? percent : ""),
          press(h, "Zoom image out", "zoom-out", Message.ZoomedImage({ factor: 0.8 }), {
            ...tool,
            key: "image-zoom-out",
          }),
          press(h, "Zoom image in", "zoom-in", Message.ZoomedImage({ factor: 1.25 }), {
            ...tool,
            key: "image-zoom-in",
          }),
          radioGroup(h, {
            key: "scale",
            label: "Image scale",
            items: ["Fit", "100%"],
            value: (scale) => scale,
            checked: (scale) => scale === (model.image ? percent : "Fit"),
            disabled: tool.readonly,
            onPick: (scale) =>
              scale === "Fit"
                ? Message.FittedImage()
                : Message.ZoomedImage({ factor: null }),
            render: (button, scale) => button.children(scale),
          }),
        ),
      full &&
        link("lf-trace-full-image", "Open full-size image", scopedMediaUrl(full.url)),
      reading.viewerUrl &&
        link("lf-trace-viewer", "Open in Playwright", reading.viewerUrl),
    );
}

function drawToolbar(drawing: Drawing) {
  const { h, model, stand, readonly } = drawing;
  const optionsId = h.id("options");
  const { scope, time } = stand;
  const view = windowOf(scope, model);
  const has = scope.points.length;
  const { playing } = model;
  const first = has ? Message.PressedEnd({ end: "first" }) : null;
  const last = has ? Message.PressedEnd({ end: "last" }) : null;
  const play = has > 1 ? Message.PressedPlay() : null;
  const back = pointBeside(stand, -1) ? Message.Stepped({ delta: -1 }) : null;
  const on = pointBeside(stand, 1) ? Message.Stepped({ delta: 1 }) : null;
  const zoom = (factor: number) => Message.ZoomedTimeline({ factor, anchor: null });
  const zoomIn = has && view.zoom < maxZoom(view) ? zoom(2) : null;
  const zoomOut = view.zoom > 1 ? zoom(0.5) : null;
  const whole = view.zoom > 1 ? Message.PressedWhole() : null;
  const event = (delta: -1 | 1) =>
    stopBeside(stand, delta) ? Message.SteppedEvent({ delta }) : null;
  const bar = h.div
    .class("lf-trace-toolbar")
    .attr("dir", "ltr")
    .children(
      h.div.class("lf-trace-transport").children(
        press(h, "First capture", "start", first, { readonly, key: "first" }),
        press(h, playing ? "Pause" : "Play", playing ? "pause" : "play", play, {
          readonly,
          key: "play",
        }),
        press(h, "Previous capture", "previous", back, { readonly }),
        press(h, "Next capture", "next", on, { readonly }),
      ),
      h.span
        .class("lf-trace-position")
        .attr("style", `min-inline-size: ${clock(view.duration).length}ch`)
        .children(has ? clock(time) : "No recorded points"),
      actionPress(
        h,
        "symbol",
        "lf-trace-more",
        "Recording options",
        { key: "options", action: "more" },
        (button) => button.attr("popovertarget", optionsId),
      ),
      drawOptions(drawing, optionsId, { zoomOut, zoomIn, whole }),
    );
  return {
    bar,
    steps: [
      keyed("previous", "ArrowLeft", "previous capture", back),
      keyed("next", "ArrowRight", "next capture", on),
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

function drawImage({ h, model, reading, stand, readonly, origin }: Drawing) {
  const { scope, point, time, displayed, pending } = stand;
  const { size } = scope;
  const { image } = model;
  const sent = inputAt(stand);
  const spot =
    sent && displayed?.pageId === sent.input.pageId ? sent.input.input : null;
  const when =
    !sent || model.playing
      ? ""
      : sent.relation === "action"
        ? "next: "
        : `${sent.relation} `;
  const viewport = h.div
    .ref(ViewportRef)
    .class("lf-trace-image-viewport")
    .on("click", Message.InspectedImage())
    .attrs({
      "data-lf-focus-face": "over",
      style: size ? `max-width: ${size.width}px` : undefined,
      ...(displayed && {
        tabindex: "0",
        role: "group",
        "aria-label": "Captured image",
      }),
    });
  const canvas =
    size &&
    h.figure
      .class("lf-trace-image")
      .attr("data-lf-drags", dragsOf(model, readonly))
      .onMount(ImageCanvas({ drags: dragsOf(model, readonly) }))
      .children(
        displayed &&
          marks(h.img, reading, "image", displayed.item, origin)
            // One picture whichever capture it shows.
            .key("picture")
            .class("lf-trace-picture")
            .attrs({
              src: scopedMediaUrl(displayed.url),
              alt: displayed.label,
              width: String(displayed.width),
              height: String(displayed.height),
              decoding: "sync",
              draggable: "false",
              "data-lf-inspected": image ? "" : undefined,
              "data-lf-trace-interactive": readonly ? undefined : "",
              style:
                `--lf-trace-aspect: ${displayed.width / displayed.height}` +
                (image
                  ? `; --lf-trace-x: ${image.x}; --lf-trace-y: ${image.y}; --lf-trace-w: ${image.width}`
                  : ""),
            }),
        spot?.point &&
          spot.viewport &&
          h.span.class("lf-trace-input-point").style({
            "--lf-trace-point-x": String(spot.point.x / spot.viewport.width),
            "--lf-trace-point-y": String(spot.point.y / spot.viewport.width),
          }),
      );
  const rows = displayed && !readonly ? PAN_ROWS : [];
  return [
    h.div
      .key("images")
      .class("lf-trace-images")
      .style({
        "--lf-trace-widest": size ? `${size.width}px` : undefined,
        "--lf-trace-fitted": size ? String(size.height / size.width) : undefined,
        "--lf-trace-grown": String(Math.max(1, image?.width ?? 1)),
      })
      .attr("aria-busy", waits(model, pending) ? "true" : undefined)
      .children(
        withKeys(h, { title: "In a captured image", rows }, (keys) =>
          keys.scope(viewport).children(
            canvas,
            displayed
              ? null
              : h.p
                  .class("lf-trace-missing-image")
                  .children(
                    pending
                      ? "Loading image…"
                      : model.shown
                        ? "Image couldn’t be loaded"
                        : "No image yet.",
                  ),
            sent &&
              h.span
                .class("lf-tag lf-trace-input-badge")
                .attr("data-lf-tone", "accent")
                .children(when + inputName(sent.input)),
          ),
        ),
      ),
    size &&
      h.p
        .key("caption")
        .class("lf-trace-caption")
        .onMount(TitleWhereCut({}))
        .children(
          displayed &&
            joined([
              Math.abs(time - displayed.time) >= 0.5 &&
                `Image from ${clock(displayed.time)}`,
              reading.pageName(displayed.pageId),
              displayed.kind === "frame" && "Captured frame",
              point && displayed.time > point.time && "First capture after this point",
            ]),
        ),
  ];
}
const dragsOf = (model: Model, readonly: boolean) =>
  readonly || !model.viewed ? "none" : model.playing || !model.image ? "mouse" : "any";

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
                ? `${saved.tree.nodes.length} elements · ${PHASES[saved.phase!]} checkpoint at ${clock(reading.treeTime(saved))}`
                : "Nothing saved here.",
            ),
          h.lazy(TreeRows, saved, model.treeOpen, origin, reading),
        ),
      point &&
        h.p
          .class("lf-trace-note")
          .children(`Step ${position + 1} of ${scope.points.length}`),
      call &&
        phase && [
          marks(h.p, reading, "point", call.item, origin)
            .key("action")
            .class("lf-trace-action")
            .children(call.title),
          marks(h.h3, reading, "point", point!.id, origin)
            .key("phase")
            .class("lf-trace-phase")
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
                !scope.fromStart && "Times start at the first captured event",
                reading.streams > 1 && "Each stream has its own clock",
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
  const { h, model, reading, stand, readonly } = drawing;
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
            { title: "On a recording’s timeline", rows: readonly ? [] : onTimeline },
            (keys) =>
              keys
                .scope(
                  Timeline(h, {
                    marks: scope.marks,
                    view: windowOf(scope, model),
                    time,
                    readonly,
                    call: point?.call?.id ?? null,
                    capture: point?.id ?? null,
                    moments: current,
                  }),
                )
                .attrs({
                  tabindex: readonly ? "-1" : "0",
                  role: "group",
                  "aria-label": "Recording timeline",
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
            disabled: readonly,
            onPick: ([value]) => Message.ChoseScope({ scope: value }),
            render: (button, [, label]) => button.children(label),
          }),
        )
      : null,
    reading.moments.length
      ? h.section
          .class("lf-trace-bookmarks")
          .children(
            h.p.attrs(offerAttributes("p", "lf-rows-head")).children("Moments"),
            h.lazy(MomentList, reading.moments, scope.moments, current, readonly),
          )
      : null,
    drawDetails(drawing),
  ];
  return { body, steps };
}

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
    leaf: {
      provider: Leaf,
      optional: true,
      onChange: (ask) =>
        ask?._tag === "Show"
          ? Message.Revealed({ id: ask.key, trip: ask.id })
          : undefined,
      report: (model) => ({ shown: model.answered }),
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
      ...TraceView.read(props),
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
      stepTo($, ({ scope }) => scope.points.at(end === "first" ? 0 : -1)),
    Stepped: ($, { delta }) => stepTo($, (stand) => pointBeside(stand, delta)),
    SteppedEvent: ($, { delta }) => stepTo($, (stand) => stopBeside(stand, delta)),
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
          trip: null,
          answered: { id: trip, at: null },
        });
      const model = goToTarget(reading, $.model, id);
      return commit(
        $,
        { ...model, trip: { id: trip, key: id, selected: target.point.id } },
        { row: target.node ? id : null },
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
    const readonly = Boolean(props.readonly);
    const origin = props.value?.origin ?? null;
    const stand = reading && standOf(reading, model);
    const drawing = reading &&
      stand && { h, props, model, reading, stand, readonly, origin };
    const { body, steps } = drawing
      ? drawRecording(drawing)
      : {
          body: h.p.class("lf-trace-waiting").children("No recording yet."),
          steps: [],
        };
    const drawn = JSON.stringify([
      stand?.point?.id,
      stand?.displayed?.id,
      model.treeOpen && stand?.saved?.id,
      model.image,
      model.canvas,
    ]);
    const label = props.attrs["aria-label"]?.trim() || props.attrs.label?.trim();
    return renderHost(h, (root) =>
      root
        .attrs(
          label
            ? {
                "aria-label": label,
                ...(!props.attrs.role && { role: "region" as const }),
              }
            : {},
        )
        .onMount(ConnectTrace({ reading, drawn, compare: h.reads.compare ?? null }))
        .children(
          withKeys(
            h,
            {
              title: "In a Playwright recording",
              rows: readonly ? [] : steps,
              at: "host",
            },
            () => [
              waits(model, stand?.pending) &&
                Tell(h, { key: "busy", props: { busy: true } }),
              body,
            ],
          ),
        ),
    );
  },
});

export default Trace satisfies WidgetComponent;
