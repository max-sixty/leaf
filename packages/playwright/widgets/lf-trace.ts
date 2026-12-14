/* Review one immutable Playwright recording. Playwright owns capture and native
 * clocks; Leaf owns comments. Browsing remains local mechanical state.
 * Phases, images and saved-tree nodes have archive-scoped comment coordinates.
 * A phase prefers its PNG, otherwise the latest same-page frame. Earlier empty
 * points preview the first real capture, labeled with its actual later time.
 * Recording-wide operations preserve the chosen image's real page and time.
 * Pixel comments identify that image; semantic comments identify a saved-tree
 * path. Sequential image and tree captures do not imply pixel alignment.
 *
 * One chronology includes every original operation, checkpoint and frame. The
 * timeline (timeline.ts) draws it on one time scale: a mark's left edge is its
 * recorded time, intervals are bars from start to end, and labels only annotate.
 * Viewer.js owns image inspection.
 *
 * Words at rest are the recording's facts, not how to read them. Times count from
 * the recording's start, which a reader assumes, so nothing says so; a basis that
 * departs from it, the first captured event or a clock per stream, stands under the
 * point's heading. The zoom readout is the scale alone, since the image's grab
 * cursor says it drags and its accessible name says how keys pan it. Rejected: a
 * muted line saying each of these at rest, and the default basis as
 * the heading's hover title, which neither a key nor a finger reaches.
 *
 * Each fact about where the playhead stands has one label at rest: its time in the
 * toolbar, the moment it stands on as the selected Moments row, and the call and its
 * checkpoint in the selected point's details. The toolbar adds the shown image's own
 * time only where it differs from the playhead's; the image's badge names the input
 * and its relation alone, and its caption only what nothing else says, the page where
 * the recording has several, a frame, and a preview. Rejected: the same
 * time on five labels around one image, and the moment's name in the toolbar beside
 * its selected row.
 *
 * The playhead is a time. The shown evidence is the latest capture at or before
 * it. A checkpoint with an image stands at that image's capture time, which ends
 * the snapshot its DOM time begins; one without stands at its DOM time. Stepping,
 * a moment or a mark sets the time to that stop's own time, while
 * scrubbing and playback leave the playhead between captures and say which
 * capture is shown. Native input events carry no timestamp. A call's bar spans the
 * recorded call, its Action checkpoint is the capture taken just before input is
 * dispatched, and the image names and points at an input only once it is sent:
 * from that checkpoint until the call ends and INPUT_HOLD has passed, so a click
 * stays visible at recorded pace, or until a later input is sent, and only on a
 * capture taken from that checkpoint on. An input still to come shows only in the Input
 * lane: marking its target through the call's wait for actionability read as a
 * click that had already happened. It never implies a held key. At rest the badge
 * also says whether the
 * shown capture comes just before, during or after the input's call; during
 * playback it names the input alone, since that relation changes faster than it
 * can be read at recorded pace. During
 * playback a plain image shows each capture in time over the Viewer, which takes
 * over again when playback stops; the clock waits only when the image on screen
 * would trail it by more than MAX_LAG.
 * The stage preserves a useful image minimum and grows in document flow when
 * its transport, evidence and tools cannot fit the viewport. Scope and saved
 * moments follow the evidence in normal flow, so their number cannot shrink the image.
 * Later metadata never
 * overlaps it. Empty and captured states reserve the same image allocation.
 *
 * Recorded pace preserves native timing. Review pace integrates important
 * input/result intervals without skipping boundaries or changing coordinates.
 * Explicit navigation and inspection pause playback; ordinary page scrolling
 * does not. Authored bookmark keys pair semantic results in a comparison group;
 * equal labels or clocks never establish correspondence between recordings.
 *
 * Scope-specific image views and time windows outlive their renderers. Same-page
 * captures retain inspected scale and origin; fitted images continue to fit. A
 * pending Viewer prepares offscreen, then atomically commits decoded pixels, caption
 * and comment identity before retiring the old surface. Inspection can settle on the
 * still-visible capture during that wait. Filmstrip frames retain the latest
 * same-page saved checkpoint and its exact comment identity. Saved elements has one
 * stable disclosure, a reading region whose subject is the checkpoint whose tree it
 * shows: the runtime keeps the reader's place in each checkpoint's tree, and returns
 * them to it as the tree opens or the checkpoint returns
 * (`asReadingRegion`'s `subject`). Explicit destination navigation opens
 * the disclosure and lands on its destination instead. The disclosure's fold is the
 * browser's, and Leaf keeps it for the tab by the widget's id (`data-lf-open-key`,
 * extending-leaf.md, "Where a widget keeps its state"); the Model follows its `toggle` only
 * to mark the saved elements as data while they show.
 *
 * How it runs. The component draws everything from its props, the recording Leaf
 * sets as `value` and the bookmarks the author wrote, and from its Model, which holds
 * how the user looks at the recording: the scope, the selected point and the
 * playhead, each scope's image view and time window, and the pace. The tab keeps
 * that (the `view` member), so a thread view's close
 * and reopen, or a reload, draws the recording as the user left it; playback and a
 * scrub in flight start over. Everything else is derived where it is read, from an
 * index each delivery builds once (`indexOf`). Playback is a Subscription to animation
 * frames that lasts while the Model plays. Each Viewer is a Mount on the image surface
 * the view draws for a capture (`ViewPicture`): it prepares offscreen while the view
 * draws its surface pending, tells `update` once its pixels stand, and follows the
 * scope's image view, which the Model holds, so a zoom, a fit or a comparison's shared
 * inspection is a value the Mount applies. During playback a frame decodes while
 * playback waits on it (`decodeFrame`), before the view draws it over the Viewer. */
import {
  Command,
  Component,
  Effect,
  Exit,
  Html,
  HtmlCommand,
  HtmlSubscription,
  Mount,
  Option,
  Queue,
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
import {
  alreadyShown,
  onUserInput,
  retainUserIntent,
  scopedMediaUrl,
  scrollIntoView,
} from "/runtime/widget-api.js";
import {
  actionPress,
  offerAttributes,
  pressAttributes,
  radioGroup,
} from "/runtime/lib/controls.js";
import { listenEvents, noop, strictRef } from "/runtime/lib/effect-helpers.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { actionSvg, iconSvg } from "/runtime/lib/icon-paths.js";
import { keeps } from "/runtime/lib/keeps.js";
import { seconds } from "/runtime/lib/time-axis.js";
import { placedTip, TitleWhereCut, tooltip } from "/runtime/lib/tooltip.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";

import { advancePlayback, mergeIntervals, type Interval } from "./playback.js";
import {
  fitted,
  maxZoom,
  measured,
  panned,
  revealed,
  separated,
  Timeline,
  PointedTip,
  TIMELINE_EVENTS,
  zoomed,
  type CallMark,
  type InputMark,
  type TimelineFrame,
  type TimelineMarks,
} from "./timeline.js";

import { Viewer, css as imageCss } from "/vendor/images.esm.js";
import type { DataPlaywrightTrace } from "../../../browser/types/contract.js";
// Dependency styles apply only inside recording widgets. Keeping them in their
// module makes the same presentation available in an offline export.
if (!document.querySelector("#lf-trace-library-styles")) {
  const styles = document.createElement("style");
  styles.id = "lf-trace-library-styles";
  styles.textContent = `@layer lf-base {\n@scope (lf-trace) { ${imageCss} }\n}`;
  document.head.append(styles);
}

type Recording = DataPlaywrightTrace;
type TraceAction = Recording["actions"][number];
type TraceImage = Recording["images"][number];
type Checkpoint = NonNullable<TraceAction["phases"]["before"]>;
type SavedTree = NonNullable<Checkpoint["tree"]>;
type SavedNode = SavedTree["nodes"][number];
type Phase = keyof typeof PHASES;
type ActionPoint = {
  id: string;
  action: TraceAction;
  phase: Phase;
  timestamp: number;
  image?: never;
};
type TracePoint =
  | ActionPoint
  | { id: string; image: TraceImage; timestamp: number; action?: never; phase?: never };
type Evidence = { image: TraceImage | null } & (
  | { tree: SavedTree; treePoint: ActionPoint }
  | { tree: null; treePoint: null }
);
type Bookmark = {
  readonly index: number;
  readonly target: string | null;
  readonly group?: string | null | undefined;
  readonly phase?: Phase | null | undefined;
  readonly label: string | null;
  readonly key: string | null;
};
type AvailableMoment = Omit<Bookmark, "target"> & {
  target: string;
  scope: string;
  stream: string;
  time: number;
  number: number;
};
type UnavailableMoment = Bookmark & {
  scope: undefined;
  stream: undefined;
  time: null;
  number: number;
};
type Moment = AvailableMoment | UnavailableMoment;
type Unnumbered = Omit<AvailableMoment, "number"> | Omit<UnavailableMoment, "number">;
type InputAction = TraceAction & { input: NonNullable<TraceAction["input"]> };
type TraceTarget = { label: string; scope: string; pageId: string | null } & (
  | { action: TraceAction; phase: Phase; node?: SavedNode; image?: never }
  | { image: TraceImage; action?: never; phase?: never; node?: never }
);

/** Kept for `browser/types/widgets.d.ts` ambient typing. */
export interface TraceElement extends HTMLElement {}

const PHASES = {
  before: "Before",
  action: "Action",
  after: "After",
  start: "Start",
  end: "Completion",
};
// How a capture of an input call relates to its dispatch. The Action checkpoint
// is captured just before the input is sent.
const INPUT_PHASES = {
  before: "before",
  action: "next",
  after: "after",
} as const;
// Native input methods by the gesture a reader recognizes.
const INPUT_NAMES: Readonly<Record<string, string>> = {
  click: "Click",
  dblclick: "Double-click",
  tap: "Tap",
  hover: "Hover",
  fill: "Fill",
  check: "Check",
  uncheck: "Uncheck",
  selectOption: "Select",
  setInputFiles: "Choose files",
  keyboardType: "Type",
  keyboardInsertText: "Insert text",
  type: "Type",
  mouseWheel: "Wheel",
  mouseMove: "Mouse move",
  mouseDown: "Mouse down",
  mouseUp: "Mouse up",
  mouseClick: "Click",
  dragTo: "Drag",
};
// The longest an image on screen may trail the playing clock, in milliseconds.
const MAX_LAG = 150;
// How long after an input is sent the image keeps marking it, in milliseconds of
// recording: a click's call often ends a few milliseconds after it is sent, which
// playback at recorded pace would show for no frame at all.
const INPUT_HOLD = 500;
// How far an arrow key pans the image, in pixels.
const PAN = 40;

const checkpointOf = (
  action: TraceAction | null | undefined,
  phase: Phase | null | undefined,
) =>
  phase === "before" || phase === "action" || phase === "after"
    ? action?.phases[phase]
    : undefined;
// When an input call is known to have sent its input: its Action checkpoint, or,
// without one, the call's end.
const inputSent = (action: TraceAction) =>
  action.phases.action?.timestamp ?? action.endTime ?? action.startTime;
const hex = (text: string) =>
  [...new globalThis.TextEncoder().encode(text)]
    .map((n) => n.toString(16).padStart(2, "0"))
    .join("");
const nodeName = (node: SavedNode) =>
  [node.role, node.name || node.text].filter(Boolean).join(" · ") ||
  "Unnamed saved element";
const inputLabel = (action: TraceAction) => {
  const key = action.input?.key;
  if (key && action.method === "keyboardDown") return `Key down ${key}`;
  if (key && action.method === "keyboardUp") return `Key up ${key}`;
  if (key) return `Press ${key}`;
  return (
    INPUT_NAMES[action.method] ??
    action.method.charAt(0).toUpperCase() + action.method.slice(1)
  );
};
// The phases a call stands at: its checkpoints, or its start and end.
const phasesOf = (action: TraceAction): [Phase, ...Phase[]] => {
  const candidates = (["before", "action", "after"] as const).filter(
    (phase) => action.phases[phase],
  );
  const [first, ...rest] = candidates;
  if (first) return [first, ...rest];
  return action.endTime === null ? ["start"] : ["start", "end"];
};

// The index ---------------------------------------------------------------------

// What a delivery holds, derived once: display origins, its images, the extent each
// page or stream reserves, and every target a comment or a bookmark can name. Each
// scope's points are derived the first time a draw asks for them. Navigation and label
// formatting only read it; the archive keeps its native timestamps.
type Index = {
  readonly trace: Recording;
  readonly origins: Map<string, { start: number; recordedStart: number | null }>;
  readonly images: Map<string, TraceImage>;
  readonly sizes: Map<string | null, { width: number; height: number }>;
  readonly targets: Map<string, TraceTarget>;
  readonly choices: [string, string][];
  readonly scopes: Map<string | null, ScopeIndex>;
};
type ScopeIndex = {
  readonly scope: string | null;
  readonly stream: string | undefined;
  readonly actions: TraceAction[];
  readonly checkpoints: ActionPoint[];
  readonly items: TracePoint[];
  readonly positions: Map<string, number>;
  readonly bounds: { start: number; end: number };
  readonly inputs: InputAction[];
};

const indexes = new WeakMap<Recording, Index>();
function indexOf(trace: Recording): Index {
  const hit = indexes.get(trace);
  if (hit) return hit;
  const origins = new Map(
    trace.streams.map((stream) => [
      stream.id,
      { start: stream.monotonicTime ?? Infinity, recordedStart: stream.monotonicTime },
    ]),
  );
  for (const { stream, startTime } of trace.actions) {
    const origin = origins.get(stream);
    if (!origin) throw new Error(`Action names unknown recording stream ${stream}`);
    origin.start = Math.min(origin.start, startTime);
  }
  for (const { stream, timestamp } of trace.images) {
    const origin = origins.get(stream);
    if (!origin) throw new Error(`Image names unknown recording stream ${stream}`);
    origin.start = Math.min(origin.start, timestamp);
  }
  // Every recording/page scope reserves its complete captured extent, including
  // earlier empty stops. Viewer fits each original inside this stable canvas.
  const sizes = new Map<string | null, { width: number; height: number }>();
  for (const image of trace.images)
    for (const scope of [image.pageId, image.stream]) {
      const extent = sizes.get(scope);
      sizes.set(scope, {
        width: Math.max(extent?.width ?? 0, image.width),
        height: Math.max(extent?.height ?? 0, image.height),
      });
    }
  const index: Index = {
    trace,
    origins: new Map(
      [...origins].filter(([, origin]) => Number.isFinite(origin.start)),
    ),
    images: new Map(trace.images.map((image) => [image.id, image])),
    sizes,
    targets: new Map(),
    choices: [],
    scopes: new Map(),
  };
  index.choices.push(...scopeChoices(index));
  indexTargets(index);
  indexes.set(trace, index);
  return index;
}

const idOf = (index: Index, kind: string, value: string) => {
  const prefix = `trace-${index.trace.archive.sha256}-`;
  const local = value.startsWith(prefix) ? value.slice(prefix.length) : value;
  return `${prefix}${kind}-${local}`;
};
const phaseId = (index: Index, action: TraceAction, phase: Phase) =>
  idOf(index, "phase", `${action.id}-${phase}`);
const nodeId = (index: Index, action: TraceAction, phase: Phase, node: SavedNode) =>
  `${phaseId(index, action, phase)}-node-${hex(node.path)}`;
const imageOf = (index: Index, id: string | null | undefined) =>
  id == null ? null : (index.images.get(id) ?? null);

function timeOf(index: Index, value: number, stream: string | undefined) {
  const origin = stream === undefined ? undefined : index.origins.get(stream);
  if (!origin) throw new Error(`The recording has no origin for stream ${stream}`);
  // Every time keeps three decimals, so the readout holds its width as it changes.
  return seconds(value - origin.start, 3);
}

function pageLabel(index: Index, id: string) {
  const { pages, streams } = index.trace;
  const at = pages.findIndex((page) => page.id === id);
  const page = pages[at];
  if (!page) throw new Error(`The recording has no page ${id}`);
  const stream = streams.findIndex((stream) => stream.id === page.stream);
  return `Page ${at + 1}${streams.length > 1 ? ` · Stream ${stream + 1}` : ""}`;
}

function scopeChoices(index: Index): [string, string][] {
  const { streams, pages } = index.trace;
  return streams.flatMap((stream, at): [string, string][] => {
    const own = pages.filter((page) => page.stream === stream.id);
    return [
      [
        stream.id,
        streams.length > 1
          ? `Stream ${at + 1}`
          : own.length > 1
            ? "All pages"
            : "Recording",
      ],
      ...(own.length > 1
        ? own.map((page): [string, string] => [page.id, pageLabel(index, page.id)])
        : []),
    ];
  });
}

function includes(
  index: Index,
  scope: string | null,
  stream: string,
  pageId: string | null,
) {
  const page = index.trace.pages.find((page) => page.id === scope);
  return page ? stream === page.stream && pageId === page.id : stream === scope;
}

const targetScope = (index: Index, stream: string, pageId: string | null) =>
  pageId && index.trace.pages.filter((page) => page.stream === stream).length > 1
    ? pageId
    : stream;

// A checkpoint stands where what it shows was captured: at its image, whose capture
// finishes after the DOM snapshot that starts it, or else at that snapshot. A call
// without checkpoints stands at its start and end.
function phaseTime(index: Index, action: TraceAction, phase: Phase): number {
  const checkpoint = checkpointOf(action, phase);
  if (checkpoint?.imageId) {
    const image = imageOf(index, checkpoint.imageId);
    if (!image) throw new Error(`Checkpoint names unknown image ${checkpoint.imageId}`);
    return image.timestamp;
  }
  if (checkpoint) return checkpoint.timestamp;
  if (phase === "end") {
    if (action.endTime === null)
      throw new Error("An unfinished call has no completion checkpoint");
    return action.endTime;
  }
  return action.startTime;
}

function indexTargets(index: Index) {
  const { targets } = index;
  for (const action of index.trace.actions)
    for (const [at, phase] of phasesOf(action).entries()) {
      const checkpoint = checkpointOf(action, phase);
      const pageId = checkpoint?.pageId ?? action.pageId;
      const place = {
        action,
        pageId,
        scope: targetScope(index, action.stream, pageId),
        phase,
      };
      // An action's own target takes its first phase's page and scope.
      if (at === 0)
        targets.set(idOf(index, "action", action.id), {
          ...place,
          label: action.title,
        });
      targets.set(phaseId(index, action, phase), {
        ...place,
        label: `${action.title} · ${PHASES[phase]}`,
      });
      for (const node of checkpoint?.tree?.nodes ?? [])
        targets.set(nodeId(index, action, phase, node), {
          ...place,
          node,
          label: `${action.title} · ${PHASES[phase]} · ${nodeName(node)} · path ${node.path}`,
        });
    }
  for (const image of index.trace.images)
    targets.set(idOf(index, "image", image.id), {
      image,
      pageId: image.pageId,
      scope: targetScope(index, image.stream, image.pageId),
      label: `${pageLabel(index, image.pageId)} · ${image.kind === "frame" ? "Captured frame" : `${PHASES[image.phase]} checkpoint`} · ${timeOf(index, image.timestamp, image.stream)}`,
    });
}

function scopeIndex(index: Index, scope: string | null): ScopeIndex {
  const hit = index.scopes.get(scope);
  if (hit) return hit;
  const { trace } = index;
  const within = (stream: string, pageId: string | null) =>
    includes(index, scope, stream, pageId);
  const actions = trace.actions.filter(
    (action) =>
      within(action.stream, action.pageId) ||
      Object.values(action.phases).some((phase) => within(action.stream, phase.pageId)),
  );
  const checkpoints: ActionPoint[] = [];
  for (const action of actions)
    for (const phase of phasesOf(action)) {
      const checkpoint = checkpointOf(action, phase);
      if (!within(action.stream, checkpoint?.pageId ?? action.pageId)) continue;
      checkpoints.push({
        id: phaseId(index, action, phase),
        action,
        phase,
        timestamp: phaseTime(index, action, phase),
      });
    }
  const items: TracePoint[] = [...checkpoints];
  for (const image of trace.images
    .filter((image) => within(image.stream, image.pageId) && image.kind === "frame")
    .sort((a, b) => a.timestamp - b.timestamp))
    items.push({
      id: idOf(index, "image", image.id),
      image,
      timestamp: image.timestamp,
    });
  // Stable ties retain native phase order, then archive image order. There is one stop
  // per native checkpoint, never synthetic start/end duplicates.
  items.sort((a, b) => a.timestamp - b.timestamp);
  const stream =
    trace.pages.find((page) => page.id === scope)?.stream ??
    trace.streams.find((stream) => stream.id === scope)?.id;
  const start =
    (stream === undefined ? undefined : index.origins.get(stream))?.start ?? 0;
  let end = start;
  for (const action of actions) end = Math.max(end, action.endTime ?? action.startTime);
  for (const point of checkpoints) end = Math.max(end, point.timestamp);
  for (const image of trace.images)
    if (within(image.stream, image.pageId)) end = Math.max(end, image.timestamp);
  const indexed: ScopeIndex = {
    scope,
    stream,
    actions,
    checkpoints: checkpoints.toSorted((a, b) => a.timestamp - b.timestamp),
    items,
    positions: new Map(items.map((point, at) => [point.id, at])),
    bounds: { start, end },
    inputs: actions.filter((action): action is InputAction => action.input !== null),
  };
  index.scopes.set(scope, indexed);
  return indexed;
}

// A point's evidence: its own image, or else the latest image of its page captured at
// or before it, or else, for a recording that begins before its first screencast, the
// first real image, previewed with its later timestamp and exact comment identity.
// Its saved tree is its own, or the latest of its page's before it.
function evidenceOf(
  index: Index,
  scope: ScopeIndex,
  point: TracePoint | null,
): Evidence {
  const action = point?.action;
  const phase = checkpointOf(action, point?.phase);
  const pageId = phase?.pageId ?? action?.pageId;
  const images = index.trace.images;
  let image = point?.image ?? imageOf(index, phase?.imageId) ?? null;
  if (!image && action && point)
    image =
      images
        .filter(
          (image) =>
            image.stream === action.stream &&
            (!pageId || image.pageId === pageId) &&
            image.timestamp <= point.timestamp,
        )
        .sort((a, b) => a.timestamp - b.timestamp)
        .at(-1) ?? null;
  if (!image && point)
    image =
      images
        .filter(
          (image) =>
            image.stream === (action?.stream ?? point.image?.stream) &&
            (!pageId || image.pageId === pageId),
        )
        .sort((a, b) => a.timestamp - b.timestamp)[0] ?? null;
  const treePoint =
    phase?.tree && point?.action
      ? point
      : scope.checkpoints
          .filter(
            (candidate) =>
              point !== null &&
              candidate.timestamp <= point.timestamp &&
              candidate.action.stream === (action?.stream ?? point.image?.stream) &&
              checkpointOf(candidate.action, candidate.phase)?.pageId ===
                (pageId ?? point.image?.pageId) &&
              checkpointOf(candidate.action, candidate.phase)?.tree,
          )
          .at(-1);
  const tree = checkpointOf(treePoint?.action, treePoint?.phase)?.tree;
  return tree && treePoint
    ? { image, tree, treePoint }
    : { image, tree: null, treePoint: null };
}

const evidences = new WeakMap<TracePoint, Evidence>();
const evidenceAt = (index: Index, scope: ScopeIndex, point: TracePoint | null) => {
  if (!point) return evidenceOf(index, scope, null);
  let found = evidences.get(point);
  if (!found) evidences.set(point, (found = evidenceOf(index, scope, point)));
  return found;
};

function destinationOf(index: Index, id: string | null | undefined) {
  if (id == null) return null;
  const target = index.targets.get(id);
  if (!target) return null;
  if (target.image?.kind === "frame") return id;
  const image = target.image;
  const action =
    target.action ??
    index.trace.actions.find(
      (action) =>
        image &&
        action.stream === image.stream &&
        action.callId === image.callId &&
        checkpointOf(action, image.phase)?.imageId === image.id,
    );
  const phase = target.phase ?? image?.phase;
  return action && phase ? phaseId(index, action, phase) : null;
}

function resolveBookmarkTarget(index: Index, bookmark: Bookmark): string | null {
  if (bookmark.target) return bookmark.target;
  const group = bookmark.group;
  if (!group) return null;
  const members = index.trace.actions.filter((action) =>
    action.groups?.includes(group),
  );
  const nonGroup = members.filter((action) => action.method !== "tracingGroup");
  const pool = nonGroup.length ? nonGroup : members;
  if (!pool.length) return null;
  const successful = pool.filter((action) => action.error === null);
  const candidates = successful.length ? successful : pool;
  const wanted = bookmark.phase ?? "after";
  const withWanted = candidates.findLast((action) => phasesOf(action).includes(wanted));
  if (withWanted) return phaseId(index, withWanted, wanted);
  if (bookmark.phase) return null;
  const chosen = candidates.at(-1)!;
  return phaseId(index, chosen, phasesOf(chosen).at(-1)!);
}

const moments = new WeakMap<Index, { key: string; moments: Moment[] }>();
function momentsOf(index: Index, bookmarks: readonly Bookmark[]): Moment[] {
  const key = JSON.stringify(bookmarks);
  const hit = moments.get(index);
  if (hit?.key === key) return hit.moments;
  const order = new Map(index.trace.streams.map((stream, at) => [stream.id, at]));
  const rank = (moment: Unnumbered) =>
    moment.stream === undefined ? Infinity : (order.get(moment.stream) ?? Infinity);
  const numbered = <M extends Unnumbered>(moment: M, at: number) => ({
    ...moment,
    number: at + 1,
  });
  const found = bookmarks
    .map((member): Unnumbered => {
      const resolved = resolveBookmarkTarget(index, member);
      const target =
        resolved && destinationOf(index, resolved) ? index.targets.get(resolved) : null;
      if (!resolved || !target)
        return {
          ...member,
          target: resolved,
          scope: undefined,
          stream: undefined,
          time: null,
        };
      return {
        ...member,
        target: resolved,
        scope: target.scope,
        stream: target.action ? target.action.stream : target.image.stream,
        time: target.action
          ? phaseTime(index, target.action, target.phase)
          : target.image.timestamp,
      };
    })
    .toSorted((a, b) => rank(a) - rank(b) || Number(a.time) - Number(b.time))
    .map(numbered);
  moments.set(index, { key, moments: found });
  return found;
}

// Each scope's available moments, read once per list of moments, so a draw finds a
// scope's moments, and whether one is in it, without a search.
const scoped = new WeakMap<readonly Moment[], Map<string | null, AvailableMoment[]>>();
const scopeMoments = (all: readonly Moment[], scope: string | null) => {
  let byScope = scoped.get(all);
  if (!byScope) scoped.set(all, (byScope = new Map()));
  let found = byScope.get(scope);
  if (!found) {
    found = all.filter(
      (moment): moment is AvailableMoment =>
        moment.scope !== undefined &&
        (moment.scope === scope || moment.stream === scope),
    );
    byScope.set(scope, found);
  }
  return found;
};
// The moments whose capture each point is, for the point's own list.
const byDestination = new WeakMap<readonly Moment[], Map<string, AvailableMoment[]>>();
const momentsAt = (index: Index, all: readonly Moment[], point: string | null) => {
  let map = byDestination.get(all);
  if (!map) {
    map = new Map();
    for (const moment of all) {
      if (!moment.scope) continue;
      const destination = destinationOf(index, moment.target);
      const found = destination ? map.get(destination) : undefined;
      if (found) found.push(moment);
      else if (destination) map.set(destination, [moment]);
    }
    byDestination.set(all, map);
  }
  return point === null ? [] : (map.get(point) ?? []);
};

// Where `time` falls among points in time order: the place of the first point after
// it, or with `after` false, of the first at or after it.
function boundary(items: readonly TracePoint[], time: number, after = true) {
  let low = 0;
  let high = items.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const at = items[middle]?.timestamp ?? Infinity;
    if (after ? at <= time : at < time) low = middle + 1;
    else high = middle;
  }
  return low;
}
// The last capture at or before `time`, or the first where `time` precedes every
// capture.
const lastAtOrBefore = (items: readonly TracePoint[], time: number) =>
  items[Math.max(0, boundary(items, time) - 1)];

// The model -------------------------------------------------------------------------

export const ImageView = Schema.Struct({
  width: Schema.Number,
  x: Schema.Number,
  y: Schema.Number,
});
/** An image's inspected view, as fractions of its canvas's width, so it holds across
 *  capture encodings of different native sizes, empty points and resizes. */
export type InspectionView = typeof ImageView.Type;

export const TraceComparePaired = Schema.Struct({
  sourceId: Schema.String,
  key: Schema.String,
  seq: Schema.Number,
});
export const TraceCompareInspection = Schema.Struct({
  targetId: Schema.String,
  view: Schema.NullOr(ImageView),
  seq: Schema.Number,
});
export const TraceCompareState = Schema.Struct({
  activeId: Schema.NullOr(Schema.String),
  paired: Schema.NullOr(TraceComparePaired),
  inspection: Schema.NullOr(TraceCompareInspection),
});
export type TraceCompareState = typeof TraceCompareState.Type;

export const TraceCompareReport = Schema.Struct({
  id: Schema.String,
  inspectionView: Schema.NullOr(ImageView),
});
export type TraceCompareReport = typeof TraceCompareReport.Type;

export const TraceCompareMessage = UiSchema.TaggedEnum({
  ChoseMoment: { id: Schema.String, key: Schema.String },
});

/** Shared key provided by `<lf-trace-compare>` to synchronize sibling `<lf-trace>`
 *  recordings without imperative DOM properties: active recording (pausing hidden
 *  traces), paired bookmark keys, and image inspection transfer across switches. */
export const TraceCompareShare = Component.sharedKey({
  name: "TraceCompare",
  schema: TraceCompareState,
  message: TraceCompareMessage,
  receives: ["ChoseMoment"],
  reports: TraceCompareReport,
});

// How the user looks at one scope: the point the playhead stands on and, between
// captures, its time, the image's inspected view, and the timeline's window.
const ScopeView = Schema.Struct({
  selected: Schema.NullOr(Schema.String),
  cursorTime: Schema.NullOr(Schema.Number),
  image: Schema.NullOr(ImageView),
  zoom: Schema.Number,
  start: Schema.Number,
});
type ScopeView = typeof ScopeView.Type;
const Pace = Schema.Literals(["recorded", "review"]);
const Size = Schema.Struct({ width: Schema.Number, height: Schema.Number });

// A trip to a datum of the recording (`WidgetReveal`), with the point that shows it.
const Trip = Schema.Struct({
  id: Schema.Number,
  key: Schema.String,
  selected: Schema.String,
});
type Trip = typeof Trip.Type;

// How the user looks at the recording, which the tab keeps.
const KeptView = Schema.Struct({
  archive: Schema.NullOr(Schema.String),
  scope: Schema.NullOr(Schema.String),
  chosenBookmark: Schema.NullOr(Schema.Number),
  views: Schema.Record(Schema.String, ScopeView),
  pace: Pace,
});
type KeptView = typeof KeptView.Type;
const readKept = Schema.decodeUnknownOption(KeptView);

const Model = Schema.Struct({
  ...KeptView.fields,
  // Whether the saved elements show, as the browser's last `toggle` said, or as an
  // explicit destination opens them (`OpenTree`).
  treeOpen: Schema.Boolean,
  // The timeline's measured width and label type.
  width: Schema.Number,
  font: Schema.String,
  // What the timeline mark under the pointer says, and where (`PointedMark`).
  pointed: Schema.NullOr(PointedTip),
  playing: Schema.Boolean,
  // A pointer press on Play, and whether it would pause what was playing as it went
  // down, which the click it ends with carries across a clock change.
  pressedPlay: Schema.NullOr(
    Schema.Struct({ pointerId: Schema.Number, pause: Schema.Boolean }),
  ),
  scaleOpen: Schema.Boolean,
  // The capture whose Viewer stands, whether its pixels did, and the scale and canvas
  // the Viewer reported.
  shown: Schema.NullOr(Schema.String),
  viewed: Schema.Boolean,
  ratio: Schema.Number,
  canvas: Schema.NullOr(Size),
  // The capture a playback frame decoded, which the view draws over the Viewer, and
  // the last one that failed to decode, which playback passes by.
  frame: Schema.NullOr(Schema.String),
  failed: Schema.NullOr(Schema.String),
  // The last point with an action, whose details stay in place under a frame.
  metadata: Schema.NullOr(Schema.String),
  // The latest paired bookmark key, the one still to resolve against this recording's
  // data, and an image view, or a fit (`view: null`), set before the recording arrived.
  compared: Schema.NullOr(Schema.String),
  pairing: Schema.NullOr(Schema.String),
  pendingInspection: Schema.NullOr(Schema.Struct({ view: Schema.NullOr(ImageView) })),
  appliedPairSeq: Schema.Number,
  trip: Schema.NullOr(Trip),
  // What the last trip came to.
  answered: Schema.NullOr(
    Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Schema.String) }),
  ),
  appliedInspectionSeq: Schema.Number,
  // The image viewport's width, zero while the recording is hidden, and -1 until
  // measured.
  viewportWidth: Schema.Number,
});
type Model = typeof Model.Type;

const Itself = strictRef((_value: unknown): _value is unknown => true);

const BookmarkSchema = Schema.Struct({
  index: Schema.Number,
  target: Schema.NullOr(Schema.String),
  group: Schema.optional(Schema.NullOr(Schema.String)),
  phase: Schema.optional(
    Schema.NullOr(Schema.Literals(["before", "action", "after", "start", "end"])),
  ),
  label: Schema.NullOr(Schema.String),
  key: Schema.NullOr(Schema.String),
});

const Props = Schema.Struct({
  ...widgetProps,
  // The recording's reading, set by whoever hosts the widget: Leaf from the bound
  // source (the registry's `inputs.trace.property`), its value null while that source
  // has none.
  value: Schema.optional(InputReading<Recording>()),
  bookmarks: Schema.optional(Schema.Array(BookmarkSchema)),
});
type Props = typeof Props.Type;

const parsedBookmarks = new WeakMap<readonly SourceNode[], readonly Bookmark[]>();
function bookmarksOf(props: Props): readonly Bookmark[] {
  if (props.bookmarks !== undefined) return props.bookmarks;
  const children = props.children;
  if (!children?.length) return [];
  const hit = parsedBookmarks.get(children);
  if (hit) return hit;
  const found: Bookmark[] = [];
  for (const child of children) {
    if (typeof child === "string" || child.tag !== "lf-trace-bookmark") continue;
    const target = child.attrs.target ?? null;
    const group = child.attrs.group ?? null;
    if (!target && !group)
      throw new Error("A recording bookmark needs its target or group");
    const phase = child.attrs.phase ?? null;
    const validPhase: Phase | null =
      phase === "before" || phase === "action" || phase === "after" ? phase : null;
    found.push({
      index: found.length,
      target,
      group,
      phase: validPhase,
      label: child.attrs.label ?? null,
      key:
        child.attrs.key ??
        (target
          ? null
          : group
            ? validPhase && validPhase !== "after"
              ? `${group}:${validPhase}`
              : group
            : null),
    });
  }
  parsedBookmarks.set(children, found);
  return found;
}
const traceIdOf = (props: Props) => props.id ?? props.attrs?.id ?? "";

const Message = UiSchema.TaggedEnum({
  ...TIMELINE_EVENTS,
  PressedFirst: {},
  PressedLast: {},
  Stepped: { delta: Schema.Number },
  SteppedEvent: { delta: Schema.Number },
  PressedZoom: { kind: Schema.Literals(["in", "out", "fit"]) },
  PressedPlay: { pointerId: Schema.Number },
  CancelledPlayPress: {},
  ClickedPlay: { pointerId: Schema.Number, pointer: Schema.Boolean },
  ChosePace: { pace: Schema.String },
  ChoseScope: { scope: Schema.String },
  PressedMoment: { index: Schema.Number },
  ToggledTree: { open: Schema.Boolean },
  ToggledScale: { open: Schema.Boolean },
  PressedScale: { scale: Schema.Literals(["fit", "actual"]) },
  ZoomedImage: { factor: Schema.Number },
  PannedImage: { x: Schema.Number, y: Schema.Number },
  CommittedPicture: { id: Schema.String, viewed: Schema.Boolean },
  InspectedPicture: { id: Schema.String, view: ImageView, ratio: Schema.Number },
  ScaledPicture: { id: Schema.String, ratio: Schema.Number, canvas: Size },
  GrabbedPicture: { touch: Schema.Boolean },
  DecodedFrame: { id: Schema.String, decoded: Schema.Boolean },
  MeasuredViewport: { width: Schema.Number },
  Ticked: { delta: Schema.Number },
  ChangedVisibility: { visible: Schema.Boolean },
  Paused: {},
  Played: {},
  PausedForReading: {},
  InspectedEvidence: {},
  // A part Leaf asks to see, on a trip of its own (`WidgetReveal`) where `trip` names one.
  Revealed: { id: Schema.String, trip: Schema.optional(Schema.Number) },
  Reached: { id: Schema.Number, at: Schema.NullOr(Schema.String) },
  Paired: { key: Schema.NullOr(Schema.String) },
  SetInspection: { view: Schema.NullOr(ImageView) },
  SyncedComparison: { shared: TraceCompareState },
  ReachedMoment: {
    bookmark: Schema.Number,
    stands: Schema.Boolean,
    shown: Schema.Boolean,
  },
});
type Msg = typeof Message.Type;

const scopeKey = (scope: string | null) => scope ?? "";
const NO_VIEW: ScopeView = {
  selected: null,
  cursorTime: null,
  image: null,
  zoom: 1,
  start: 0,
};
// The view of the scope shown, and the Model with it changed.
const here = (model: Model): ScopeView => model.views[scopeKey(model.scope)] ?? NO_VIEW;
const withHere = (model: Model, view: Partial<ScopeView>): Model => ({
  ...model,
  views: { ...model.views, [scopeKey(model.scope)]: { ...here(model), ...view } },
});

// What one draw or update reads: the recording's index and moments, or none while the
// recording hasn't arrived.
type Context = {
  readonly props: Props;
  readonly index: Index | null;
  readonly bookmarks: readonly Bookmark[];
  readonly moments: readonly Moment[];
};
const contextOf = (props: Props): Context => {
  const index = props.value?.value ? indexOf(props.value.value) : null;
  const bookmarks = bookmarksOf(props);
  return { props, index, bookmarks, moments: index ? momentsOf(index, bookmarks) : [] };
};

const frameOf = (model: Model): TimelineFrame => ({
  zoom: here(model).zoom,
  start: here(model).start,
  width: model.width,
  font: model.font,
});
const withFrame = (model: Model, frame: TimelineFrame): Model => ({
  ...withHere(model, { zoom: frame.zoom, start: frame.start }),
  width: frame.width,
  font: frame.font,
});
// The playhead moved to `selected`, on a capture or, with `cursorTime`, between two.
const atPoint = (
  model: Model,
  selected: string | null,
  cursorTime: number | null = null,
): Model => withHere(model, { selected, cursorTime });

// The scope's points and where the playhead stands among them.
type Place = {
  readonly index: Index;
  readonly scope: ScopeIndex;
  readonly point: TracePoint | null;
};
const placeOf = (ctx: Context, model: Model): Place | null => {
  if (!ctx.index) return null;
  const scope = scopeIndex(ctx.index, model.scope);
  const { selected } = here(model);
  const at = selected === null ? undefined : scope.positions.get(selected);
  return {
    index: ctx.index,
    scope,
    point: at === undefined ? null : (scope.items[at] ?? null),
  };
};
const positionOf = (place: Place | null, model: Model) => {
  const { selected } = here(model);
  return Math.max(
    0,
    selected === null ? -1 : (place?.scope.positions.get(selected) ?? -1),
  );
};
const playheadOf = (place: Place | null, model: Model) => {
  const { cursorTime } = here(model);
  return !place?.point
    ? null
    : cursorTime !== null
      ? place.scope.bounds.start + cursorTime
      : place.point.timestamp;
};
// The capture shown at a playhead time: the latest at or before it, or the first
// capture when the time precedes every capture.
const pointAt = (scope: ScopeIndex, elapsed: number) => {
  const point = lastAtOrBefore(scope.items, scope.bounds.start + elapsed);
  if (!point) throw new Error("A recording with no captures has no playhead");
  return point;
};

function selectDefault(ctx: Context, model: Model): Model {
  // Authored moments name the review's entry point. Otherwise start with saved page
  // content, then an original image. A late filmstrip frame gets its own stop, never
  // attached to an earlier call.
  if (!ctx.index) return model;
  const index = ctx.index;
  const scope = scopeIndex(index, model.scope);
  const moment = scopeMoments(ctx.moments, model.scope)[0];
  const destination = moment ? destinationOf(index, moment.target) : null;
  const items = scope.items;
  const point =
    items.find((point) => point.id === destination) ??
    items.find((point) => evidenceAt(index, scope, point).tree?.nodes.length) ??
    items.find((point) => {
      const image = evidenceAt(index, scope, point).image;
      return image && image.timestamp <= point.timestamp;
    }) ??
    items[0];
  return atPoint(
    {
      ...model,
      chosenBookmark: moment && destination === point?.id ? moment.index : null,
    },
    point?.id ?? null,
  );
}

// Enter another scope where the user last left it; each keeps its own view.
const selectScope = (model: Model, scope: string): Model =>
  scope === model.scope ? model : { ...paused(model), scope };

// The Model as it stands for this delivery: a new archive starts over, keeping how the
// user reads, the paired moment and an image view set while it waited; a scope the
// delivery lacks becomes the one its authored moments open in, or its first; a point
// it lacks becomes the default one; a pairing still owed lands once its target is
// here; and a point with no image shows none. A draw and every update read the Model
// through this. Until a delivery names its archive, the Model, the tab's view among it,
// stands as it is.
function settle(ctx: Context, model: Model): Model {
  const { index } = ctx;
  if (!index) return model;
  let next = model;
  if (model.archive !== index.trace.archive.sha256)
    next = {
      ...fresh(model),
      archive: index.trace.archive.sha256,
      pairing: model.compared,
    };
  if (!index.choices.some(([id]) => id === next.scope))
    next = {
      ...next,
      scope:
        ctx.moments.find((moment) => moment.scope)?.stream ??
        index.choices[0]?.[0] ??
        null,
    };
  if (next.pairing && pairable(ctx, next.pairing))
    next = { ...revealMoment(ctx, next, next.pairing), pairing: null };
  if (next.pendingInspection)
    next = {
      ...withImageView(next, next.pendingInspection.view),
      pendingInspection: null,
    };
  const { selected } = here(next);
  if (selected === null || !scopeIndex(index, next.scope).positions.has(selected))
    next = selectDefault(ctx, next);
  const place = placeOf(ctx, next);
  if (place?.point?.action && next.metadata !== here(next).selected)
    next = { ...next, metadata: here(next).selected };
  if (
    next.shown !== null &&
    place &&
    !evidenceAt(index, place.scope, place.point).image
  )
    next = { ...next, shown: null, viewed: false, frame: null };
  return next;
}

// What a new archive keeps of the Model: how the user reads and the paired moment.
const fresh = (model: Model): Model => ({
  ...model,
  scope: null,
  chosenBookmark: null,
  views: {},
  playing: false,
  pressedPlay: null,
  shown: null,
  viewed: false,
  frame: null,
  failed: null,
  metadata: null,
});

const paused = (model: Model): Model =>
  model.playing ? { ...model, playing: false } : model;

// Keep the playhead in the timeline's window.
function revealTime(ctx: Context, model: Model, mode: "center" | "page"): Model {
  const place = placeOf(ctx, model);
  const time = playheadOf(place, model);
  if (!place || time === null) return model;
  return withFrame(
    model,
    revealed(
      Math.max(1, place.scope.bounds.end - place.scope.bounds.start),
      frameOf(model),
      time - place.scope.bounds.start,
      mode,
    ),
  );
}

function navigate(ctx: Context, model: Model, id: string | null): Model {
  return revealTime(
    ctx,
    atPoint({ ...paused(model), chosenBookmark: null }, id),
    "center",
  );
}

function step(ctx: Context, model: Model, delta: number): Model {
  const place = placeOf(ctx, model);
  if (!place) return model;
  const { items } = place.scope;
  const { cursorTime } = here(model);
  // From a playhead between captures, Previous returns to the shown capture.
  if (delta < 0 && cursorTime !== null && place.point)
    if (place.point.timestamp - place.scope.bounds.start < cursorTime)
      return navigate(ctx, model, place.point.id);
  const next = Math.max(
    0,
    Math.min(items.length - 1, positionOf(place, model) + delta),
  );
  return navigate(ctx, model, items[next]?.id ?? null);
}

// The captures an event step stops at: each input call's Action checkpoint, or its
// first, and each moment's capture, in time order, read once per scope and list of
// moments.
const stopsOf = new WeakMap<
  ScopeIndex,
  { own: readonly Moment[]; stops: TracePoint[] }
>();
function eventStops(ctx: Context, place: Place, scope: string | null) {
  const own = scopeMoments(ctx.moments, scope);
  const hit = stopsOf.get(place.scope);
  if (hit?.own === own) return hit.stops;
  const { index } = place;
  const ids = new Set([
    ...place.scope.inputs.map((action) => {
      const phases = phasesOf(action);
      return phaseId(index, action, phases.includes("action") ? "action" : phases[0]);
    }),
    ...own.map((moment) => destinationOf(index, moment.target)),
  ]);
  const stops = place.scope.items.filter((point) => ids.has(point.id));
  stopsOf.set(place.scope, { own, stops });
  return stops;
}
// The nearest input call or moment beyond the playhead, as a capture stop.
function eventStop(ctx: Context, model: Model, delta: number) {
  const place = placeOf(ctx, model);
  const time = playheadOf(place, model);
  if (!place || time === null) return null;
  const stops = eventStops(ctx, place, model.scope);
  return (
    (delta > 0 ? stops[boundary(stops, time)] : stops[boundary(stops, time, false) - 1])
      ?.id ?? null
  );
}

function seek(ctx: Context, model: Model, elapsed: number): Model {
  const place = placeOf(ctx, model);
  if (!place || !place.scope.items.length) return model;
  return atPoint(
    { ...paused(model), chosenBookmark: null },
    pointAt(place.scope, elapsed).id,
    elapsed,
  );
}

// A call's mark: an input's Action checkpoint shows its target just before dispatch,
// and any other call's mark picks the checkpoint nearest the press.
function pick(
  ctx: Context,
  model: Model,
  lane: "input" | "calls",
  id: string,
  time: number,
): Model {
  const place = placeOf(ctx, model);
  if (!place) return model;
  const { index, scope } = place;
  const action = index.trace.actions.find((action) => action.id === id);
  if (!action) return model;
  const phases = phasesOf(action);
  const at = (phase: Phase) => phaseTime(index, action, phase) - scope.bounds.start;
  const phase =
    lane === "input" && phases.includes("action")
      ? "action"
      : phases.reduce((best, phase) =>
          Math.abs(at(phase) - time) < Math.abs(at(best) - time) ? phase : best,
        );
  const destination = phaseId(index, action, phase);
  return scope.positions.has(destination) ? navigate(ctx, model, destination) : model;
}

// Settle on the point a target names, in the scope that shows it: following a point
// already present in the overview keeps that overview, and a page filter changes only
// when it cannot display the exact destination. A part this recording doesn't hold
// still stops playback.
function reveal(
  ctx: Context,
  model: Model,
  id: string,
  bookmark: number | null = null,
): Model {
  const { index } = ctx;
  const selected = index ? destinationOf(index, id) : null;
  const target = index?.targets.get(id);
  if (!index || !selected || !target) return paused(model);
  let next: Model = { ...paused(model), chosenBookmark: bookmark };
  if (
    !includes(
      index,
      next.scope,
      target.action ? target.action.stream : target.image.stream,
      target.pageId,
    )
  )
    next = selectScope(next, target.scope);
  next = atPoint({ ...next, treeOpen: next.treeOpen || !!target.node }, selected);
  return revealTime(ctx, next, "center");
}

// The comparison pairs one declared result. Each recording resolves the key against
// its own data, and keeps it until a delivery holds its target.
const pairedBookmark = (ctx: Context, key: string) =>
  ctx.moments.find((moment) => moment.key === key);
const pairable = (ctx: Context, key: string) => {
  const match = pairedBookmark(ctx, key);
  return (
    !!match &&
    match.target !== null &&
    !!ctx.index &&
    destinationOf(ctx.index, match.target) !== null
  );
};
function revealMoment(ctx: Context, model: Model, key: string): Model {
  const match = pairedBookmark(ctx, key);
  return match && match.target !== null && pairable(ctx, key)
    ? reveal(ctx, model, match.target, match.index)
    : model;
}

// Playback starts at the playhead and includes every original capture.
function play(ctx: Context, model: Model): Model {
  const place = placeOf(ctx, model);
  if (!place) return model;
  const { items } = place.scope;
  const first = items[0];
  const last = items.at(-1);
  if (!first || !last || items.length < 2) return model;
  const origin = place.scope.bounds.start;
  const { cursorTime } = here(model);
  let time =
    cursorTime !== null ? origin + cursorTime : (place.point ?? first).timestamp;
  if (time >= last.timestamp) time = first.timestamp;
  return atPoint(
    { ...model, playing: true, chosenBookmark: null },
    pointAt(place.scope, time - origin).id,
    time - origin,
  );
}

// Review pace slows near recorded input and marked results.
const intervalsOf = new WeakMap<
  ScopeIndex,
  { own: readonly Moment[]; intervals: Interval[] }
>();
function reviewIntervals(ctx: Context, place: Place, scope: string | null) {
  const own = scopeMoments(ctx.moments, scope);
  const hit = intervalsOf.get(place.scope);
  if (hit?.own === own) return hit.intervals;
  const intervals = mergeIntervals([
    ...place.scope.inputs.map((action): Interval => [
      action.startTime - 200,
      (action.endTime ?? action.startTime) + 450,
    ]),
    ...own.map((moment): Interval => {
      const target = place.index.targets.get(moment.target);
      return [target?.action?.startTime ?? moment.time - 400, moment.time + 300];
    }),
  ]);
  intervalsOf.set(place.scope, { own, intervals });
  return intervals;
}

// Like a video player, playback keeps time and skips images that cannot be shown in
// time, but the clock waits once the image on screen falls more than MAX_LAG behind
// it. The readout names that image's own time.
function tick(ctx: Context, model: Model, delta: number): Model {
  const place = placeOf(ctx, model);
  if (!model.playing || !place) return model;
  const { items } = place.scope;
  const last = items.at(-1);
  if (!last || items.length < 2) return paused(model);
  const origin = place.scope.bounds.start;
  const time = origin + (here(model).cursorTime ?? 0);
  const picture = pictureOf(ctx, model);
  if (
    picture.waiting &&
    (!picture.displayed || time - picture.displayed.timestamp > MAX_LAG)
  )
    return model;
  const next = Math.min(
    last.timestamp,
    advancePlayback(
      time,
      delta,
      model.pace === "review" ? reviewIntervals(ctx, place, model.scope) : null,
    ),
  );
  const moved = revealTime(
    ctx,
    atPoint(model, pointAt(place.scope, next - origin).id, next - origin),
    "page",
  );
  return next === last.timestamp ? paused(moved) : moved;
}

// What the image stands on: the capture the point wants, the one whose Viewer stands,
// a capture still preparing, and the frame that playback draws over the Viewer. During
// playback a capture of the committed one's page and size shows at once as a frame,
// once it has decoded; one that fails to decode is passed by, the frame before it
// staying. Captures of another size or page wait for the Viewer, as do all of them
// once playback stops. A point with no image shows none (`settle`).
function pictureOf(ctx: Context, model: Model) {
  const place = placeOf(ctx, model);
  const wanted = place ? evidenceAt(place.index, place.scope, place.point).image : null;
  const shown = ctx.index ? imageOf(ctx.index, model.shown) : null;
  const fast =
    model.playing &&
    model.viewed &&
    !!shown &&
    !!wanted &&
    shown.pageId === wanted.pageId &&
    shown.width === wanted.width &&
    shown.height === wanted.height;
  const pending = wanted && wanted.id !== model.shown && !fast ? wanted : null;
  const frameId =
    model.frame !== null &&
    model.frame !== model.shown &&
    (model.playing || model.frame === wanted?.id)
      ? model.frame
      : null;
  const frame = ctx.index ? imageOf(ctx.index, frameId) : null;
  const displayed = frame ?? shown;
  const passed = wanted !== null && wanted.id === model.failed;
  return {
    place,
    wanted,
    shown,
    pending,
    frame,
    // The frame playback still decodes.
    decoding:
      fast && wanted && wanted.id !== model.shown && wanted.id !== frameId && !passed
        ? wanted
        : null,
    displayed,
    waiting: !!wanted && wanted.id !== displayed?.id && !passed,
  };
}

// A review gesture freezes the pixels actually on screen, including when another
// capture is still preparing.
function inspectEvidence(ctx: Context, model: Model): Model {
  const next = paused(model);
  const picture = pictureOf(ctx, model);
  return (picture.pending || picture.frame) && picture.displayed && ctx.index
    ? reveal(ctx, next, idOf(ctx.index, "image", picture.displayed.id))
    : next;
}

// The image view of the scope shown, as the Viewer stands it: the one inspected, or
// the fit.
function viewOf(model: Model, image: TraceImage | null): InspectionView | null {
  const view = here(model).image;
  if (view || !image || !model.canvas?.width) return view;
  const { width, height } = model.canvas;
  const ratio = Math.min(width / image.width, height / image.height);
  return {
    width: (image.width * ratio) / width,
    x: (width - image.width * ratio) / 2 / width,
    y: (height - image.height * ratio) / 2 / width,
  };
}
const withImageView = (model: Model, view: InspectionView | null): Model =>
  withHere(model, { image: view });
// The view zoomed about the canvas's middle, as Viewer zooms a press.
function zoomView(model: Model, image: TraceImage | null, factor: number) {
  const view = viewOf(model, image);
  if (!view || !model.canvas?.width) return model;
  const middle = { x: 0.5, y: model.canvas.height / model.canvas.width / 2 };
  return withImageView(model, {
    width: view.width * factor,
    x: middle.x - (middle.x - view.x) * factor,
    y: middle.y - (middle.y - view.y) * factor,
  });
}

// Whether an image shows at its actual size: a scale the inspected view's fractions
// give back as 1, give or take the float.
const actualSize = (ratio: number) => Math.abs(ratio - 1) < 1e-6;

/** What the tab keeps (`members`): how the user looks at the recording where nothing
 *  plays. While it plays the tab keeps what it holds, since playback in flight starts
 *  over, and where it stops is the user's place. */
export const keptOf = (model: Model): KeptView | undefined =>
  model.playing
    ? undefined
    : {
        archive: model.archive,
        scope: model.scope,
        chosenBookmark: model.chosenBookmark,
        views: model.views,
        pace: model.pace,
      };

const sameKept = (a: KeptView | undefined, b: KeptView | undefined) =>
  a === b ||
  (a !== undefined &&
    b !== undefined &&
    a.archive === b.archive &&
    a.scope === b.scope &&
    a.chosenBookmark === b.chosenBookmark &&
    a.pace === b.pace &&
    a.views === b.views);

// Commands --------------------------------------------------------------------------

const TreeRef = Html.ref("Trace.tree", "details");
const RowRef = Html.ref("Trace.row", "li");
const StageRef = Html.ref("Trace.stage", "div");
const ScaleRef = Html.ref("Trace.scale", "button");
const ScaleOptionRef = Html.ref("Trace.scale-option", "button");
const ImageViewportRef = Html.ref("Trace.image-viewport", "div");

type TraceReads = {
  readonly compare: {
    readonly provider: typeof TraceCompareShare;
    readonly optional: true;
  };
};
type Update = Component.Update<Model, Msg, never, Props, {}, Msg, TraceReads>;
type Issued = Command.Command<Msg | Component.Noop>;

// An explicit destination opens the saved elements' disclosure, which the browser
// otherwise owns, so the write never undoes a fold whose `toggle` hasn't arrived.
const OpenTree = Command.make("OpenTraceTree", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const tree = Option.getOrNull(yield* refs.lookup(TreeRef));
    if (tree && !tree.open) tree.open = true;
    return Component.noop;
  }),
);

// The update and its draw: the next Model, tab persistence, and the saved tree opened
// where the next Model opens it.
function commit($: Update, next: Model, ...commands: Issued[]) {
  const opened = next.treeOpen && !$.model.treeOpen ? [OpenTree.make()] : [];
  const id = traceIdOf($.props);
  const nextKept = keptOf(next);
  const persist =
    id && nextKept !== undefined && !sameKept(keptOf($.model), nextKept)
      ? [Kept.set({ id, name: "view", scope: $.props.scope }, nextKept)]
      : [];
  return $.set(next).run(...commands, ...opened, ...persist);
}

// Mounts -----------------------------------------------------------------------------

type CompletedViewer = Viewer & {
  image: HTMLImageElement;
  viewer: HTMLDivElement;
  imageData: { width: number; x: number; y: number; ratio: number };
  onResize: () => void;
};
const completedViewer = (viewer: Viewer | null): viewer is CompletedViewer =>
  !!viewer &&
  viewer.viewed &&
  viewer.image instanceof HTMLImageElement &&
  viewer.viewer instanceof HTMLDivElement &&
  typeof viewer.onResize === "function" &&
  typeof viewer.imageData.width === "number" &&
  typeof viewer.imageData.x === "number" &&
  typeof viewer.imageData.y === "number" &&
  typeof viewer.imageData.ratio === "number";

// A part's datum marks (`marks`), which Viewer's image takes while it is on screen.
const Marks = Schema.Record(Schema.String, Schema.UndefinedOr(Schema.String));
const MARKS = Object.keys(datumMarks("", null));

// One capture's Viewer, on the capture's source image, which the view draws filling
// its canvas and unseen, and beside which Viewer draws, in the canvas. The figure the
// source stands in is keyed by the capture's id, so the capture's id and size are the
// Mount's for its life. The source decodes in the Mount's scope before any Viewer
// stands, so a Mount released first, as a switch of recording or a scrub past a
// capture releases it, builds none. A Viewer prepares once the image has room; one
// the image loses room before it views the source goes, and the next room prepares
// another. Once Viewer views the source and its pixels decode, the Mount tells
// `update` they stand, or that they could not. From then it fits the view the args
// name wherever Viewer doesn't already show it, tells `update` what the reader's own
// drags and pinches made of it, fits it again at each new size, and marks Viewer's
// image as the comment target while it is the one on screen. Its release retires the
// Viewer.
const ViewPicture = Mount.makeStream(
  "ViewTracePicture",
  {
    args: {
      id: Schema.String,
      width: Schema.Number,
      height: Schema.Number,
      view: Schema.NullOr(ImageView),
      marks: Schema.NullOr(Marks),
      playing: Schema.Boolean,
    },
  },
  (source: HTMLImageElement, args, changes) =>
    Stream.callback<Msg>((queue) =>
      Effect.gen(function* () {
        const send = (message: Msg) => Queue.offerUnsafe(queue, message);
        const { id, width, height } = args;
        const decoded = yield* Effect.promise(() =>
          source.decode().then(
            () => true,
            () => false,
          ),
        );
        if (!decoded) return send(Message.CommittedPicture({ id, viewed: false }));
        // The image's room, measured as it is first observed and at each change.
        const sizes = listenEvents<{ width: number; height: number }>((measured) => {
          const observer = sizeObserver(() =>
            measured({ width: source.clientWidth, height: source.clientHeight }),
          );
          observer.observe(source);
          return () => observer.disconnect();
        });
        // The view Viewer shows, in fractions of the canvas's width.
        const showing = (shown: CompletedViewer): InspectionView => {
          const room = source.clientWidth;
          const { width: pixels, x, y } = shown.imageData;
          return { width: pixels / room, x: x / room, y: y / room };
        };
        // Show `view`, or fit the capture where it is null, at the image's room. Capture
        // encodings differ in native size; scope-relative extent and origin preserve the
        // inspection across them, empty points and resizing. A hidden image has no room,
        // and the room it gets back fits it.
        const fit = (shown: CompletedViewer, view: InspectionView | null) => {
          const { clientWidth: room, clientHeight: tall } = source;
          if (!room) return;
          const ratio = view
            ? (view.width * room) / width
            : Math.min(room / width, tall / height);
          shown.zoomTo(ratio);
          shown.moveTo(
            view ? view.x * room : (room - width * ratio) / 2,
            view ? view.y * room : (tall - height * ratio) / 2,
          );
          send(
            Message.ScaledPicture({
              id,
              ratio: shown.imageData.ratio,
              canvas: { width: room, height: tall },
            }),
          );
        };
        // What the reader's own drag or pinch made of the view; a fit of the Mount's
        // own carries no event of the reader's, and a Viewer only takes the reader's
        // once it shows the source.
        const report = (
          made: Viewer,
          event: CustomEvent<{ originalEvent?: unknown }>,
        ) => {
          if (!event.detail.originalEvent || !completedViewer(made)) return;
          send(
            Message.InspectedPicture({
              id,
              view: showing(made),
              ratio: made.imageData.ratio,
            }),
          );
          layoutChanged(source);
        };
        const mark = (shown: CompletedViewer, marks: typeof args.marks) => {
          if (!marks) {
            for (const name of MARKS) shown.image.removeAttribute(name);
            return;
          }
          for (const name of MARKS) keeps(shown.image, name, marks[name] ?? null);
          keeps(shown.image, "width", String(width));
          keeps(shown.image, "height", String(height));
        };
        // A Viewer on the source, once it views the source and its pixels decode. Viewer
        // clears its canvas before decoding a replacement, so it prepares its complete
        // surface apart; only viewed and decoded pixels can replace the committed
        // capture and its exact comment identity. One that fails, or that its room's
        // going interrupts, goes; what its image does once it stands changes nothing.
        const prepare = Effect.gen(function* () {
          const outcome = yield* Queue.unbounded<boolean>();
          const settle = (stands: boolean) => Queue.offerUnsafe(outcome, stands);
          return yield* Effect.acquireUseRelease(
            Effect.sync(() => {
              const made: Viewer = new Viewer(source, {
                inline: true,
                // The page owns this inline surface. Viewer backdrop dismissal
                // emulates a click after touch scrolling, even without a tap.
                backdrop: false,
                title: false,
                navbar: false,
                toolbar: false,
                button: false,
                tooltip: false,
                transition: false,
                keyboard: false,
                focus: false,
                initialCoverage: 1,
                minWidth: 1,
                minHeight: 1,
                rotatable: false,
                scalable: false,
                rotateOnGesture: false,
                zoomOnWheel: false,
                slideOnWheel: false,
                toggleOnDblclick: false,
                zoom: (event) => {
                  if (event.detail.originalEvent) send(Message.InspectedEvidence());
                },
                view: (event) =>
                  event.detail.image.addEventListener("error", () => settle(false), {
                    once: true,
                  }),
                viewed: (event) => {
                  event.detail.image.decode().then(
                    () => settle(true),
                    () => settle(false),
                  );
                },
                moved: (event) => report(made, event),
                zoomed: (event) => report(made, event),
              });
              return made;
            }),
            (made) =>
              Effect.flatMap(Queue.take(outcome), (stands) =>
                stands && completedViewer(made)
                  ? Effect.succeed(made)
                  : Effect.fail(undefined),
              ),
            (made, exit) =>
              Exit.isSuccess(exit) ? Effect.void : Effect.sync(() => made.destroy()),
          );
        });
        const prepared = yield* Effect.exit(
          sizes.pipe(
            Stream.map((size) => size.width > 0),
            Stream.changes,
            Stream.switchMap((room) =>
              room ? Stream.fromEffect(prepare) : Stream.empty,
            ),
            Stream.runHead,
          ),
        );
        if (Exit.isFailure(prepared) || Option.isNone(prepared.value))
          return send(Message.CommittedPicture({ id, viewed: false }));
        const shown = prepared.value.value;
        // Leaf owns container resize so unchanged window signals leave the inspected
        // image alone. Viewer otherwise refits it on every signal.
        window.removeEventListener("resize", shown.onResize);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            for (const name of MARKS) shown.image.removeAttribute(name);
            shown.destroy();
          }),
        );
        // The commit's message goes first, so `update` takes the scale the fit reports
        // as the shown capture's.
        send(Message.CommittedPicture({ id, viewed: true }));
        // The reader's moves of the image. Before the browser claims pan-y, even a page
        // swipe can produce horizontal movement, so while playback runs a finger's move
        // is the page's; a tap pauses for inspection and enables image dragging. Any
        // other move pauses for inspection.
        const moves = (playing: boolean) =>
          listenEvents<Msg>((hear, signal) =>
            source.addEventListener(
              "move",
              (event) => {
                const original = (event as CustomEvent<{ originalEvent?: unknown }>)
                  .detail.originalEvent;
                if (
                  playing &&
                  original instanceof PointerEvent &&
                  original.pointerType === "touch"
                )
                  event.preventDefault();
                else if (original) hear(Message.InspectedEvidence());
              },
              { signal },
            ),
          );
        yield* Effect.all(
          [
            Stream.runForEach(
              Stream.changesWith(changes, (a, b) => sameView(a.view, b.view)),
              ({ view }) =>
                Effect.sync(() => {
                  if (!view || !sameView(view, showing(shown))) fit(shown, view);
                }),
            ),
            Stream.runForEach(changes, ({ marks }) =>
              Effect.sync(() => mark(shown, marks)),
            ),
            // Each new size, with the args as they stand then. The pairs start from the
            // size first observed, so an args change before it pairs with no stale size.
            Stream.runForEach(
              Stream.drop(
                Stream.changesWith(
                  Stream.zipLatest(sizes, changes),
                  ([a], [b]) => a === b,
                ),
                1,
              ),
              ([size, { view }]) =>
                Effect.sync(() => {
                  if (!size.width) return;
                  shown.resize();
                  fit(shown, view);
                  layoutChanged(source);
                }),
            ),
            Stream.runForEach(
              Stream.switchMap(
                Stream.changesWith(changes, (a, b) => a.playing === b.playing),
                ({ playing }) => moves(playing),
              ),
              (message) => Effect.sync(() => send(message)),
            ),
          ],
          { concurrency: "unbounded", discard: true },
        );
      }),
    ),
);
// Whether two image views stand at one place and extent.
const sameView = (a: InspectionView | null, b: InspectionView | null) =>
  a === b ||
  (a !== null && b !== null && a.width === b.width && a.x === b.x && a.y === b.y);

// The arrows pan the image the user is on.
const PAN_ROWS = (
  [
    ["trace.image.left", "ArrowLeft", "pan image left", -PAN, 0],
    ["trace.image.right", "ArrowRight", "pan image right", PAN, 0],
    ["trace.image.up", "ArrowUp", "pan image up", 0, -PAN],
    ["trace.image.down", "ArrowDown", "pan image down", 0, PAN],
  ] as const
).map(([id, key, title, x, y]) => ({
  id,
  keys: [key],
  title,
  message: Message.PannedImage({ x, y }),
}));

// The viewport's width, which a hidden recording reads as no room to show a capture.
const MeasureViewport = Mount.makeStream(
  "MeasureTraceViewport",
  {},
  (viewport: HTMLElement) =>
    Stream.callback<Msg>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          let width = -1;
          const sizes = sizeObserver(() => {
            if (viewport.clientWidth === width) return;
            width = viewport.clientWidth;
            Queue.offerUnsafe(queue, Message.MeasuredViewport({ width }));
          });
          sizes.observe(viewport);
          return sizes;
        }),
        (sizes) => Effect.sync(() => sizes.disconnect()),
      ),
    ),
);

// Fetch and decode a capture playback will show: the frame it waits on, which the view
// draws over the Viewer once decoded, and the next few, which warm it. One load per
// capture serves both, and goes with its delivery. A frame that fails to decode ends
// the wait without taking the image's place, so playback moves past it.
const loads = new WeakMap<TraceImage, Promise<boolean>>();
const decoded = (image: TraceImage) =>
  Effect.promise(() => {
    let load = loads.get(image);
    if (!load) {
      const loader = new globalThis.Image();
      loader.src = scopedMediaUrl(image.url);
      load = loader.decode().then(
        () => true,
        () => false,
      );
      loads.set(image, load);
    }
    return load;
  });
const decodeFrame = (image: TraceImage) =>
  Subscription.make(
    `frame:${image.id}`,
    Stream.fromEffect(
      Effect.map(decoded(image), (done) =>
        Message.DecodedFrame({ id: image.id, decoded: done }),
      ),
    ),
  );
const warm = (image: TraceImage) =>
  Subscription.make(
    `warm:${image.id}`,
    Stream.fromEffect(decoded(image)).pipe(Stream.drain),
  );

// Review gestures belong to evidence, independently of navigation layout. Native
// scroller input in the point's details belongs to the reader; a mouse press on the
// image freezes the pixels on screen before drawing or dragging claims it, as a
// stroke drawn on the recording (`lf-inspect`, which `ConnectTrace` hears) and a press
// among the image tools do. Page navigation never changes the recording. The evidence's
// parts a gesture lands in are told apart by their classes on the event's path, as the
// kit's Dismissal tells its inside (`insideSelector`); no recording nests another, so
// each part on a path through the evidence is its own.
const METADATA = "lf-trace-metadata";
const IMAGE_VIEWPORT = "lf-trace-image-viewport";
const IMAGE_TOOLS = "lf-trace-image-tools";
const lands = (path: readonly EventTarget[], part: string) =>
  path.some((target) => target instanceof Element && target.classList.contains(part));
// What a gesture in the evidence does: one in the point's details pauses for reading,
// and a stroke or a press on the image or its tools inspects the evidence.
const reviewed = (event: Event) => {
  const path = event.composedPath();
  return lands(path, METADATA)
    ? Message.PausedForReading()
    : event.type === "lf-inspect" ||
        lands(path, IMAGE_VIEWPORT) ||
        lands(path, IMAGE_TOOLS)
      ? Message.InspectedEvidence()
      : null;
};
const READING_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
]);
const ReviewGestures = Mount.makeStream(
  "WatchTraceReview",
  {},
  (evidence: HTMLElement) =>
    listenEvents<Msg>((send, signal) => {
      evidence.addEventListener(
        "click",
        (event) => {
          const message = reviewed(event);
          if (message) send(message);
        },
        { capture: true, signal },
      );
      // Input anywhere reaches this listener, so the details it pauses for are the
      // ones on a path through this evidence.
      return onUserInput((event: Event) => {
        const path = event.composedPath();
        if (
          path.includes(evidence) &&
          lands(path, METADATA) &&
          (event.type === "wheel" ||
            event.type === "pointerdown" ||
            (event instanceof KeyboardEvent && READING_KEYS.has(event.key)))
        )
          send(Message.PausedForReading());
      });
    }),
);

// What Leaf reads off the recording, on its own element, for as long as it stands: its
// parts, each labeled and revealed from the index; and, once each draw that changes the
// drawn data commits, the parts' new places (`lf-layout`). It says what a trip to a datum
// comes to (`trip`), since only the page shows when Viewer's image has committed its
// pixels: the datum, once it stands; or nothing, once the point that shows it is drawn
// with no capture pending and nothing will mark it, as where its image failed to load,
// once the playhead moves on from that point, or once a delivery lacks the key. `marked`
// says which datums the draw marks, as one key, and `viewer` the one Viewer's image
// will carry.
const ConnectTrace = Mount.makeStream(
  "ConnectTrace",
  {
    args: {
      value: Itself,
      selected: Schema.NullOr(Schema.String),
      marked: Schema.String,
      pending: Schema.Boolean,
      viewer: Schema.NullOr(Schema.String),
      compare: Schema.NullOr(TraceCompareState),
      trip: Schema.NullOr(Trip),
    },
  },
  (host: HTMLElement, initial, changes) =>
    Stream.merge(
      // A stroke drawn on the recording, which Leaf dispatches on the target it
      // claimed, the recording's own element among them (`lf-inspect`).
      listenEvents<Msg>((send, signal) =>
        host.addEventListener(
          "lf-inspect",
          (event) => {
            const message = reviewed(event);
            if (message) send(message);
          },
          { signal },
        ),
      ),
      Stream.callback<Msg>((queue) =>
        Effect.gen(function* () {
          const send = (message: Msg) => Queue.offerUnsafe(queue, message);
          let args = initial;
          if (initial.compare)
            send(Message.SyncedComparison({ shared: initial.compare }));
          const index = () => (isRecording(args.value) ? indexOf(args.value) : null);
          const stands = (key: string) =>
            [...host.querySelectorAll<HTMLElement>("[data-lf-datum]")].some(
              (element) => element.dataset.lfDatum === key,
            );
          // The trip under way, whether the playhead has reached its point, and whether
          // the trip has been answered.
          let asked: { trip: Trip; reached: boolean; answered: boolean } | null = null;
          const check = () => {
            if (args.trip && args.trip.id !== asked?.trip.id)
              asked = { trip: args.trip, reached: false, answered: false };
            if (!asked || asked.answered) return;
            const { id, key, selected } = asked.trip;
            const at = args.selected === selected;
            asked.reached ||= at;
            const drawn = stands(key);
            if (
              !drawn &&
              index()?.targets.has(key) &&
              (!asked.reached || (at && (args.pending || args.viewer === key)))
            )
              return;
            asked.answered = true;
            send(Message.Reached({ id, at: drawn ? key : null }));
          };
          const marks = new MutationObserver(check);
          marks.observe(host, {
            subtree: true,
            childList: true,
            attributeFilter: ["data-lf-datum"],
          });
          declare(host, {
            lfParts: {
              // The point's call and checkpoint, then the image on screen, then the
              // saved tree's rows.
              read: () =>
                [...host.querySelectorAll<HTMLElement>("[data-lf-datum]")]
                  .map((element) => ({
                    id: element.dataset.lfDatum ?? "",
                    element,
                    label: element.dataset.lfDatumLabel ?? "",
                    surface: element.matches(".lf-trace-canvas")
                      ? (element.querySelector(".lf-trace-playback-image") ?? element)
                      : element,
                  }))
                  .toSorted((a, b) => partRank(a.element) - partRank(b.element)),
              label: (id: string) => index()?.targets.get(id)?.label ?? null,
              reveal: (id: string) => send(Message.Revealed({ id })),
            },
          });
          const show = (shown: typeof args, previous: typeof args | null) => {
            check();
            if (
              previous &&
              previous.value === shown.value &&
              previous.marked === shown.marked
            )
              return;
            layoutChanged(host);
          };
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              marks.disconnect();
            }),
          );
          show(args, null);
          yield* Stream.runForEach(Stream.drop(changes, 1), (next) =>
            Effect.sync(() => {
              const previous = args;
              args = next;
              show(next, previous);
            }),
          );
        }),
      ),
    ),
);
const partRank = (element: Element) =>
  element.closest(".lf-trace-tree") ? 2 : element.closest(`.${METADATA}`) ? 0 : 1;
const isRecording = (value: unknown): value is Recording =>
  typeof value === "object" && value !== null && "archive" in value;

// A moment chosen from the Moments list travels to its evidence once its capture
// stands. The gesture behind it is captured as the travel starts, before any wait
// (dom/user-intent.js); the travel waits for the capture to decode, the load playback
// shares (`decoded`), and then tells `update` whether that gesture is still the user's
// latest intent and whether the image already shows whole in the viewport, or there is
// none to show, so `update` brings the evidence into view only for a user who hasn't
// moved on, reading no state of the Viewer's the travel doesn't wait for. The viewport's
// size is the scope's extent, which the capture doesn't change, so it reads the same as
// once the capture draws. A later travel replaces one still waiting (`mode: "switch"`),
// and a capture that fails to decode ends the wait, as its failure to show does. The
// moment's press says it travels, so the scroll it ends in may move the row it was
// pressed on.
const Wanted = strictRef(
  (value: unknown): value is TraceImage | null =>
    value === null || (typeof value === "object" && "url" in value),
);
const TravelToMoment = Command.make(
  "TravelToTraceMoment",
  { args: { bookmark: Schema.Number, image: Wanted }, mode: "switch" },
  ({ bookmark, image }) =>
    Effect.gen(function* () {
      const mayArrive = retainUserIntent();
      if (image) yield* decoded(image);
      const refs = yield* Renderer.Refs;
      const viewport = Option.getOrNull(yield* refs.lookup(ImageViewportRef));
      return Message.ReachedMoment({
        bookmark,
        stands: mayArrive(),
        shown: !image || !viewport || alreadyShown(viewport),
      });
    }),
);
// A moment naming a saved element lands on its row: the tree opens where the browser
// had it closed, and the row comes into the tree's own scroll box, which can hide it
// inside the window, and the tree into the page, nearest, so nothing that already shows
// it moves. Effect UI's reveal can't open the disclosure the row stands in first.
const LandOnRow = Command.make(
  "LandOnTraceRow",
  { args: { row: Schema.String } },
  ({ row }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const tree = Option.getOrNull(yield* refs.lookup(TreeRef));
      const node = Option.getOrNull(yield* refs.lookup(RowRef.at(row)));
      if (tree && !tree.open) tree.open = true;
      if (node) scrollIntoView(node, { block: "nearest", behavior: "smooth" });
      return Component.noop;
    }),
);

// The view ----------------------------------------------------------------------------

// A symbol press. One the view hears itself sends `pressed` and is live only while it
// has a message to send: unavailable, it wears `aria-disabled`. Its key sends the same
// message under the same condition (`steps` and `onTimeline` in `draw`). A quoted
// trace's presses are `disabled` and take no part.
const symbol = (
  h: Html.H<Msg>,
  className: string,
  label: string,
  action: string,
  disabled: boolean,
  pressed: Msg | null,
  key = action,
) =>
  actionPress(h, "symbol", className, label, { action, key }, (press) => {
    if (disabled) return press.attr("disabled", "");
    return pressed ? press.on("click", pressed) : press.attr("aria-disabled", "true");
  });

const timelineMarks = new WeakMap<
  ScopeIndex,
  { own: readonly Moment[]; marks: TimelineMarks }
>();
// The timeline's marks for a scope: every mark at its own recorded time.
function marksOf(ctx: Context, place: Place, scope: string | null): TimelineMarks {
  const { index } = place;
  const own = scopeMoments(ctx.moments, scope);
  const hit = timelineMarks.get(place.scope);
  if (hit?.own === own) return hit.marks;
  const { bounds } = place.scope;
  const origin = bounds.start;
  const time = (value: number, stream: string) => timeOf(index, value, stream);
  const span = (action: TraceAction) =>
    action.endTime === null
      ? `${time(action.startTime, action.stream)}, unfinished`
      : `${time(action.startTime, action.stream)}–${time(action.endTime, action.stream)}`;
  const inputs: InputMark[] = [];
  const calls: CallMark[] = [];
  for (const action of place.scope.actions.toSorted(
    (a, b) => a.startTime - b.startTime,
  )) {
    const mark = {
      id: action.id,
      start: action.startTime - origin,
      end: (action.endTime ?? action.startTime) - origin,
    };
    if (action.input) {
      // The notch is the Action snapshot's own time: the archive orders it, not its
      // image, before the input is sent.
      const send = action.phases.action?.timestamp ?? null;
      inputs.push({
        ...mark,
        send: send === null ? null : send - origin,
        label: !action.input.key
          ? inputLabel(action)
          : action.method === "keyboardDown"
            ? `${action.input.key}↓`
            : action.method === "keyboardUp"
              ? `${action.input.key}↑`
              : action.input.key,
        tip: {
          name: inputLabel(action),
          detail: [
            `Call ${span(action)}`,
            ...(send === null
              ? []
              : [
                  `Action checkpoint ${time(send, action.stream)}, just before it is sent`,
                ]),
          ],
        },
      });
    } else
      calls.push({
        ...mark,
        label: action.method,
        error: !!action.error,
        tip: {
          name: action.title,
          detail: [span(action), ...(action.error ? [action.error] : [])],
        },
      });
  }
  const marks: TimelineMarks = {
    signature: `${index.trace.archive.sha256}:${scope}:${origin}:${bounds.end}:${own.map((moment) => `${moment.number}@${moment.time}`).join(",")}`,
    duration: Math.max(1, bounds.end - origin),
    moments: own.map((moment) => ({
      id: String(moment.number),
      number: moment.number,
      time: moment.time - origin,
      tip: {
        name: moment.label ?? `Moment ${moment.number}`,
        detail: [`Moment ${moment.number} · ${time(moment.time, moment.stream)}`],
      },
    })),
    inputs,
    calls,
    captures: place.scope.items.map((item) => ({
      id: item.id,
      time: item.timestamp - origin,
      image: !!(item.image ?? checkpointOf(item.action, item.phase)?.imageId),
    })),
  };
  timelineMarks.set(place.scope, { own, marks });
  return marks;
}

// The moments the playhead stands on: those whose capture it is, or the one chosen.
const selectedMoments = (ctx: Context, model: Model) =>
  ctx.index
    ? momentsAt(ctx.index, ctx.moments, here(model).selected).filter(
        (moment) =>
          model.chosenBookmark === null || model.chosenBookmark === moment.index,
      )
    : [];

// The input the shown evidence concerns, which the image marks only once it is sent:
// the input call of the Action or After checkpoint the playhead stands on, or the
// latest input sent before the playhead, until its call has ended and INPUT_HOLD has
// passed. What is still to come stands in the timeline's Input lane, not on the image.
function currentInput(place: Place, time: number | null): TraceAction | null {
  const { point } = place;
  if (time === null) return null;
  if (
    point?.action?.input &&
    (point.phase === "action" || point.phase === "after") &&
    Math.abs(time - point.timestamp) < 0.5
  )
    return point.action;
  // A later input sent supersedes an earlier one, however long its call runs.
  const sent = sentOrder(place.scope);
  let low = 0;
  let high = sent.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    const at = sent[middle];
    if (at && inputSent(at) <= time) low = middle + 1;
    else high = middle;
  }
  const latest = sent[low - 1];
  if (!latest) return null;
  const at = inputSent(latest);
  return time <= Math.max(latest.endTime ?? at, at + INPUT_HOLD) ? latest : null;
}
// A scope's input calls in the order they sent their input, read once per scope.
const sentOrders = new WeakMap<ScopeIndex, InputAction[]>();
const sentOrder = (scope: ScopeIndex) => {
  let found = sentOrders.get(scope);
  if (!found)
    sentOrders.set(
      scope,
      (found = scope.inputs.toSorted((a, b) => inputSent(a) - inputSent(b))),
    );
  return found;
};

// How an image relates to an input call, from the image's own capture: its checkpoint
// phase when it is one of the call's, otherwise its time.
function inputRelation(image: TraceImage, action: TraceAction) {
  if (image.kind === "checkpoint" && image.callId === action.callId)
    return INPUT_PHASES[image.phase];
  // Before the Action checkpoint the input has not been sent; after it, and until the
  // call ends, it may have been.
  const send = action.phases.action?.timestamp ?? null;
  if (image.timestamp < (send ?? action.startTime)) return "before";
  if (send !== null && Math.abs(image.timestamp - send) < 0.5) return "next";
  if (image.timestamp > (action.endTime ?? action.startTime)) return "after";
  return "during";
}

// The marks that make a drawn part a datum on a Leaf page, of the recording `origin`
// names.
const marks = (datum: string, label: string, origin: DataOrigin | null) =>
  datumMarks(datum, origin, { label, identity: datum });

// The saved tree's rows, each a datum while the tree is open, drawn again only when
// the checkpoint or the disclosure changes.
function TreeRows(
  h: Html.H<Msg>,
  at: ActionPoint | null,
  index: Index | null,
  open: boolean,
  origin: DataOrigin | null,
) {
  const tree = checkpointOf(at?.action, at?.phase)?.tree;
  return h.ul.class("lf-trace-nodes").children(
    index && at && tree
      ? tree.nodes.map((node) => {
          const datum = nodeId(index, at.action, at.phase, node);
          return h.li
            .key(node.path)
            .ref(RowRef.at(datum))
            .class("lf-trace-node")
            .attrs(
              open
                ? marks(datum, index.targets.get(datum)?.label ?? datum, origin)
                : {},
            )
            .children(
              h.span.class("lf-trace-node-name").children(nodeName(node)),
              h.code.class("lf-trace-node-path").children(`path ${node.path}`),
            );
        })
      : [],
  );
}

// The Moments list: a row for each authored moment, those of another scope hidden and
// those the recording lacks unavailable, with `current`, the places of the moments the
// playhead stands on, comma-joined, as the current rows. Each row's press is a command
// that travels (`trace.moment-N`), since it brings the moment's evidence into view: the
// list is its own key scope, a row for each moment the recording holds, and each row's
// button is that command's control, so a click on it says it travels as a pick from `?`
// does. A quoted recording takes no input, so its list offers none. The list is drawn
// again only when the moments, the scope or the current ones change, so a playhead
// moving between captures draws none of it.
function MomentList(
  h: Html.H<Msg>,
  all: readonly Moment[],
  index: Index | null,
  scope: string | null,
  current: string,
  quoted: boolean,
) {
  const shown = new Set<Moment>(scopeMoments(all, scope));
  const standing = new Set(current ? current.split(",").map(Number) : []);
  const command = (one: Moment) => `trace.moment-${one.index + 1}`;
  const rows: DrawnRow<Msg>[] = quoted
    ? []
    : all.flatMap((one) =>
        one.scope
          ? [
              {
                id: command(one),
                title: one.label
                  ? `${one.label} (moment ${one.number})`
                  : `moment ${one.number}`,
                travels: true,
                when: shown.has(one),
                message: Message.PressedMoment({ index: one.index }),
              },
            ]
          : [],
      );
  return withKeys(h, { title: "In a recording's moments", rows }, (keys) =>
    keys
      .scope(h.div)
      .class("lf-trace-bookmark-list lf-rows")
      .attr("hidden", all.length ? undefined : "")
      .children(
        all.map((one) => {
          const at =
            one.scope && index ? timeOf(index, one.time, one.stream) : "Unavailable";
          // The spaces between the row's parts keep its words apart in the text its
          // `aria-label` must contain, as Label in Name asks.
          const drawn = h.button
            .attrs(pressAttributes("row", "lf-trace-bookmark"))
            .attrs({
              hidden: shown.has(one) || !one.scope ? undefined : "",
              disabled: quoted ? "" : undefined,
              "aria-disabled": one.scope || quoted ? undefined : "true",
              "aria-label": [`Moment ${one.number}`, one.label, at]
                .filter(Boolean)
                .join(" · "),
              "aria-current": standing.has(one.index) ? "true" : undefined,
            })
            .children(
              h.span
                .class("lf-row-lead")
                .children(
                  h.span.class("lf-trace-moment-number").children(String(one.number)),
                ),
              " ",
              h.span
                .class("lf-trace-moment-label lf-row-main")
                .children(one.label ?? ""),
              " ",
              h.span.class("lf-trace-moment-time lf-row-end").children(at),
            );
          const row = one.scope
            ? keys
                .control(drawn, command(one))
                .on("click", Message.PressedMoment({ index: one.index }))
            : drawn;
          return tooltip(h, row, { key: `moment:${one.index}`, side: "inline-end" });
        }),
        h.p
          .class("lf-rows-empty")
          .attr("hidden", shown.size || all.some((one) => !one.scope) ? "" : undefined)
          .children("No saved moments in this stream."),
      ),
  );
}

function draw(
  h: Html.H<Msg>,
  props: Props,
  stored: Model,
  compare: TraceCompareState | null,
) {
  const id = traceIdOf(props);
  // Where the recording came from, which every part drawn from it names.
  const dataOrigin = props.value?.origin ?? null;
  const quoted = Boolean(props.exhibit);
  const ctx = contextOf(props);
  const model = settle(ctx, stored);
  const { index } = ctx;
  const trace = index?.trace ?? null;
  const picture = pictureOf(ctx, model);
  const { place } = picture;
  const scope = place?.scope ?? null;
  const items = scope?.items ?? [];
  const point = place?.point ?? null;
  const evidence: Evidence = place
    ? evidenceAt(place.index, place.scope, point)
    : { image: null, tree: null, treePoint: null };
  const { tree, treePoint } = evidence;
  // The point whose details show: the selected one, or under a filmstrip frame, which
  // has no action, the last one with an action, whose fields stay in place, hidden, so
  // an inspected metadata scroll position is not clamped.
  const metadataPoint =
    scope && model.metadata !== null
      ? scope.items[scope.positions.get(model.metadata) ?? -1]
      : undefined;
  const metadataAction = metadataPoint?.action;
  const metadataPhase = metadataPoint?.phase;
  const extent = index?.sizes.get(model.scope);
  const origin =
    scope?.stream === undefined ? undefined : index?.origins.get(scope.stream);
  // The moments the playhead stands on, by their place among the authored ones.
  const standing = selectedMoments(ctx, model);
  const current = standing.map((one) => one.index).join(",");
  const playhead = playheadOf(place, model);
  const time = (value: number, stream: string | undefined) =>
    index ? timeOf(index, value, stream) : "";
  const shown = picture.shown;
  const displayed = picture.displayed;
  const viewed = model.viewed && !!shown;
  const fitView = !here(model).image;
  const percent = `${Math.round((viewed ? model.ratio : 1) * 100)}%`;
  const scaleWords = fitView ? "Fit" : percent;
  const preview =
    !!displayed &&
    point !== null &&
    displayed.timestamp > point.timestamp &&
    !checkpointOf(point.action, point.phase)?.imageId;

  // What the image is, where nothing else says it (the header's labels at rest).
  const caption = displayed
    ? [
        index && (index.trace.pages.length > 1 || index.trace.streams.length > 1)
          ? pageLabel(index, displayed.pageId)
          : "",
        displayed.kind === "frame" ? "Captured frame" : "",
        preview ? "First capture after this point" : "",
      ]
        .filter(Boolean)
        .join(" · ")
    : picture.pending
      ? "Loading captured image…"
      : "No captured image at this point.";
  // What the times count from, said only where it departs from the recording's start
  // (the header's "Words at rest").
  const fromStart =
    origin && origin.recordedStart !== null && origin.recordedStart === origin.start;
  const ownClocks = trace !== null && trace.streams.length > 1;
  const clockLabel = `${
    fromStart
      ? "Times are elapsed since the recording started"
      : "Times are elapsed from the first captured event"
  }${ownClocks ? " · each stream has its own clock" : ""}`;
  // When the image on screen was taken at another time than the playhead, say so:
  // between captures, at a checkpoint without its own image, or while the next image
  // prepares. What the playhead stands on is said by the selected moment's row and the
  // point's details (the header's labels at rest).
  const selection =
    displayed && playhead !== null && Math.abs(playhead - displayed.timestamp) >= 0.5
      ? `Image from ${time(displayed.timestamp, displayed.stream)}`
      : "";

  // The input the image names, once it was sent and the image shows it.
  const input = place ? currentInput(place, playhead) : null;
  const read = input && displayed ? inputRelation(displayed, input) : null;
  const relation = read === "before" ? null : read;
  const action = relation ? input : null;
  const imageReady = !!displayed && viewed;
  const callSpan = action
    ? `${time(action.startTime, action.stream)}–${time(action.endTime ?? action.startTime, action.stream)}`
    : "";
  const coordinate = action?.input?.point;
  const inputViewport = action?.input?.viewport;
  const pointShown =
    !!coordinate &&
    !!inputViewport &&
    imageReady &&
    displayed?.pageId === action?.pageId;

  // Only drawn evidence is marked as data (`extending-leaf.md`, "Verbs, `state`, obligations, and bound data").
  // Hidden parts keep their archive coordinate in the parts reader's label and reveal
  // routes, not in a second semantic fold.
  const pointAction = point?.action;
  const actionDatum =
    pointAction && index ? idOf(index, "action", pointAction.id) : null;
  const actionMarks =
    pointAction && actionDatum ? marks(actionDatum, pointAction.title, dataOrigin) : {};
  const phaseDatum =
    pointAction && point?.phase && index
      ? phaseId(index, pointAction, point.phase)
      : null;
  const phaseMarks =
    pointAction && point?.phase && phaseDatum
      ? marks(phaseDatum, `${pointAction.title} · ${PHASES[point.phase]}`, dataOrigin)
      : {};
  // Comments name the image on screen, during playback too: the frame's canvas is the
  // part there, with the frame its surface.
  const imageMarks = (image: TraceImage) => {
    if (!index) return null;
    const datum = idOf(index, "image", image.id);
    return {
      datum,
      attrs: marks(datum, index.targets.get(datum)?.label ?? datum, dataOrigin),
    };
  };
  const frameMarks = picture.frame && viewed ? imageMarks(picture.frame) : null;
  const viewerMarks = !picture.frame && viewed && shown ? imageMarks(shown) : null;
  const treeScope =
    treePoint && index ? phaseId(index, treePoint.action, treePoint.phase) : null;
  // Which datums the draw marks, and whether the frame's canvas or Viewer's image carries
  // the image's, as one key, so a draw that marks the same says nothing, and a pause,
  // which moves the image's mark from the frame to Viewer, says so.
  const marked = [
    actionDatum,
    phaseDatum,
    frameMarks ? `${frameMarks.datum} frame` : viewerMarks?.datum,
    model.treeOpen ? treeScope : null,
  ].join("|");

  const imageView = here(model).image;
  const surface = (image: TraceImage, standing: boolean) => {
    const pending = !standing;
    const failed = standing && !model.viewed;
    const label = index?.targets.get(idOf(index, "image", image.id))?.label ?? "";
    const canvas = h.div
      .class("lf-trace-canvas")
      .attrs(standing && frameMarks ? frameMarks.attrs : {})
      // A press on the image stops playback to inspect it, and puts the user on it,
      // since Viewer takes the press's default. A touch press may start page
      // scrolling; its tap or drawing claim decides.
      .on("pointerdown", ({ pointerType }) =>
        Message.GrabbedPicture({ touch: pointerType === "touch" }),
      )
      .children(
        h.img
          .attrs({
            src: scopedMediaUrl(image.url),
            alt: label,
            width: String(image.width),
            height: String(image.height),
          })
          .onMount(
            ViewPicture({
              id: image.id,
              width: image.width,
              height: image.height,
              view: imageView,
              marks: standing && viewerMarks ? viewerMarks.attrs : null,
              playing: model.playing,
            }),
          ),
        h.span
          .class("lf-trace-image-status")
          .children(
            failed ? "Captured image could not load." : "Loading captured image…",
          ),
        standing && picture.frame
          ? h.img.class("lf-trace-playback-image").attrs({
              src: scopedMediaUrl(picture.frame.url),
              alt: "",
              "aria-hidden": "true",
              width: String(picture.frame.width),
              height: String(picture.frame.height),
            })
          : null,
      );
    return h.figure
      .key(image.id)
      .class(
        [
          "lf-trace-image",
          pending ? "lf-trace-image-pending" : "",
          pending || failed ? "lf-trace-image-loading" : "",
        ]
          .filter(Boolean)
          .join(" "),
      )
      .attrs({
        inert: pending ? "" : undefined,
        "aria-hidden": pending ? "true" : undefined,
      })
      .children(canvas);
  };

  const choices = index?.choices ?? [];
  const playLabel = model.playing ? "Pause" : "Play";
  const position = positionOf(place, model);
  const scaleLabel = `Image scale, ${scaleWords}`;
  const scaleOptions = `${id}-image-scale-options`;
  const controls = h.div
    .attrs(offerAttributes("div", "lf-trace-controls"))
    .attr("hidden", trace ? undefined : "")
    .children(
      h.div
        .attrs(offerAttributes("div", "lf-trace-choices"))
        .attr("hidden", choices.length < 2 ? "" : undefined)
        .children(
          radioGroup(h, {
            className: "lf-trace-sources",
            label: "Recording scope",
            items: choices,
            optionClass: "lf-trace-source",
            value: ([value]) => value,
            checked: ([value]) => value === (model.scope ?? ""),
            disabled: !trace || quoted,
            onPick: ([value]) => Message.ChoseScope({ scope: value }),
            root: (group) => group.attr("hidden", choices.length < 2 ? "" : undefined),
            render: (button, [, label]) => button.children(label),
          }),
        ),
      h.section.class("lf-trace-bookmarks").children(
        h.div.class("lf-trace-options").children(
          h.p
            .class("lf-rows-head")
            .attr("hidden", ctx.moments.length ? undefined : "")
            .children("Moments"),
          h.a
            .attrs(offerAttributes("a", "lf-trace-viewer"))
            .attrs({
              target: "_blank",
              rel: "noopener noreferrer",
              href: trace?.viewerUrl,
              hidden: trace?.viewerUrl ? undefined : "",
            })
            .children("Open in Playwright"),
        ),
        h.lazy(MomentList, ctx.moments, index, model.scope, current, quoted),
      ),
    );

  const marks_ = scope && place ? marksOf(ctx, place, model.scope) : null;
  const view = here(model);
  const origin_ = scope?.bounds.start ?? 0;
  const timeline = marks_
    ? Timeline(h, {
        marks: marks_,
        time: playhead === null ? 0 : playhead - origin_,
        frame: frameOf(model),
        quoted,
        action: point?.action?.id ?? null,
        capture: view.selected,
        at: point ? point.timestamp - origin_ : 0,
        moments: standing.map((one) => String(one.number)).join(","),
      })
    : h.div.class("lf-trace-timeline");

  const zoomInto = marks_ !== null && view.zoom < maxZoom(marks_.duration, model.width);
  // Each runs what its button's click sends, while the button can. Back along the time
  // scale is the arrow toward its start. The scale runs left to right in every text
  // direction (defaults.css), so its arrows are fixed rather than read from the computed
  // direction.
  const steps: DrawnRow<Msg>[] = [
    {
      id: "trace.previous",
      keys: ["ArrowLeft"],
      title: "previous timeline point",
      when: position > 0 || view.cursorTime !== null,
      message: Message.Stepped({ delta: -1 }),
    },
    {
      id: "trace.next",
      keys: ["ArrowRight"],
      title: "next timeline point",
      when: position < items.length - 1,
      message: Message.Stepped({ delta: 1 }),
    },
  ];
  // The keys a press on the timeline takes, which elsewhere in the recording the page's
  // scroll or the box under the user keeps.
  const onTimeline: DrawnRow<Msg>[] = [
    {
      id: "trace.zoom-in",
      keys: ["="],
      title: "zoom the timeline in",
      when: zoomInto,
      message: Message.PressedZoom({ kind: "in" }),
    },
    {
      id: "trace.zoom-out",
      keys: ["-"],
      title: "zoom the timeline out",
      when: view.zoom > 1,
      message: Message.PressedZoom({ kind: "out" }),
    },
    {
      id: "trace.zoom-fit",
      keys: ["0"],
      title: "show the whole recording",
      when: view.zoom > 1,
      message: Message.PressedZoom({ kind: "fit" }),
    },
    {
      id: "trace.previous-event",
      keys: ["Shift+ArrowLeft"],
      title: "previous input or moment",
      when: eventStop(ctx, model, -1) !== null,
      message: Message.SteppedEvent({ delta: -1 }),
    },
    {
      id: "trace.next-event",
      keys: ["Shift+ArrowRight"],
      title: "next input or moment",
      when: eventStop(ctx, model, 1) !== null,
      message: Message.SteppedEvent({ delta: 1 }),
    },
    {
      id: "trace.play",
      keys: [" "],
      title: model.playing ? "pause recording" : "play recording",
      when: items.length > 1,
      message: Message.ClickedPlay({ pointerId: -1, pointer: false }),
    },
    {
      id: "trace.first",
      travels: true,
      keys: ["Home"],
      title: "first capture",
      when: items.length > 0,
      message: Message.PressedFirst(),
    },
    {
      id: "trace.last",
      travels: true,
      keys: ["End"],
      title: "last capture",
      message: Message.PressedLast(),
    },
  ];

  const body = h.div.class("lf-trace-body").children(
    h.div
      .class("lf-trace-evidence")
      .onMount(ReviewGestures())
      .children(
        h.div
          .ref(StageRef)
          .class("lf-trace-stage")
          .attr("data-lf-ready", trace ? "" : undefined)
          .children(
            h.div
              .class("lf-trace-heading")
              .attr("hidden", trace ? undefined : "")
              .children(
                h.div
                  .class("lf-trace-toolbar")
                  .attr("hidden", trace ? undefined : "")
                  .children(
                    h.div.class("lf-trace-transport").children(
                      symbol(
                        h,
                        "lf-trace-transport-button lf-trace-first",
                        "Start",
                        "start",
                        quoted,
                        items.length > 0 ? Message.PressedFirst() : null,
                      ),
                      actionPress(
                        h,
                        "symbol",
                        "lf-trace-transport-button lf-trace-play",
                        playLabel,
                        { key: "play", action: "play" },
                        (press) =>
                          press
                            .attrs({
                              "data-lf-playing": model.playing ? "" : undefined,
                              disabled: quoted ? "" : undefined,
                              "aria-disabled": items.length > 1 ? undefined : "true",
                            })
                            .on("pointerdown", ({ pointerId }) =>
                              Message.PressedPlay({ pointerId }),
                            )
                            .on("pointercancel", Message.CancelledPlayPress())
                            .on("click", ({ pointerId, pointerType }) =>
                              Message.ClickedPlay({
                                pointerId,
                                pointer: pointerType !== "",
                              }),
                            )
                            // Pause stands drawn beside Play, so the clock turning shows
                            // it at once (defaults.css, .lf-trace-play[data-lf-playing]).
                            .children(actionSvg(h, "pause", "lf-action-icon")),
                      ),
                      symbol(
                        h,
                        "lf-trace-transport-button lf-trace-previous",
                        "Previous capture",
                        "previous",
                        quoted,
                        position > 0 || view.cursorTime !== null
                          ? Message.Stepped({ delta: -1 })
                          : null,
                      ),
                      symbol(
                        h,
                        "lf-trace-transport-button lf-trace-next",
                        "Next capture",
                        "next",
                        quoted,
                        position < items.length - 1
                          ? Message.Stepped({ delta: 1 })
                          : null,
                      ),
                    ),
                    h.div.class("lf-trace-position-row").children(
                      h.span
                        .class("lf-trace-position")
                        .attr(
                          "style",
                          // The readout reserves the recording's longest time, so the
                          // selection beside it holds still while playback changes
                          // its digits.
                          // A recording with no origin, as one that captured nothing
                          // has, has no time to reserve.
                          `--lf-trace-position-chars: ${trace && scope && origin ? String(time(scope.bounds.end, scope.stream).length) : ""}`,
                        )
                        .children(
                          playhead === null
                            ? "No recorded points"
                            : time(playhead, scope?.stream),
                        ),
                      h.span
                        .class("lf-trace-selection")
                        // Cut to its line, it says itself whole when pointed at.
                        .onMount(TitleWhereCut({}))
                        .children(selection),
                    ),
                    h.div
                      .class("lf-trace-zoom-controls")
                      .attrs({ role: "group", "aria-label": "Timeline zoom" })
                      .children(
                        symbol(
                          h,
                          "lf-trace-transport-button lf-trace-zoom-out",
                          "Zoom out",
                          "zoom-out",
                          quoted,
                          view.zoom > 1 ? Message.PressedZoom({ kind: "out" }) : null,
                        ),
                        symbol(
                          h,
                          "lf-trace-transport-button lf-trace-zoom-in",
                          "Zoom in",
                          "zoom-in",
                          quoted,
                          zoomInto ? Message.PressedZoom({ kind: "in" }) : null,
                        ),
                        symbol(
                          h,
                          "lf-trace-transport-button lf-trace-zoom-fit",
                          "Whole recording",
                          "fit",
                          quoted,
                          view.zoom > 1 ? Message.PressedZoom({ kind: "fit" }) : null,
                        ),
                      ),
                    h.label.class("lf-trace-pace").children(
                      "Pace ",
                      h.select
                        .attrs(offerAttributes("select", ""))
                        .attrs({
                          name: `${id}-pace`,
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
                  ),
              ),
            h.p
              .class("lf-trace-waiting")
              .attr("hidden", trace ? "" : undefined)
              .children("Waiting for a Playwright recording."),
            withKeys(
              h,
              { title: "On a recording's timeline", rows: quoted ? [] : onTimeline },
              (keys) =>
                keys.scope(timeline).attrs({
                  tabindex: quoted ? "-1" : "0",
                  role: "group",
                  "aria-label": "Recording timeline",
                  "aria-description":
                    "Left and Right step through captures, Shift with Left and Right through inputs and moments, Home and End to the first and last capture. Space plays and pauses.",
                  hidden: !trace || !items.length ? "" : undefined,
                }),
            ),
            model.pointed
              ? placedTip(h, {
                  ...model.pointed,
                  dismissed: Message.PointedMark({ tip: null }),
                })
              : null,
            h.div
              .class("lf-trace-images")
              .attrs({
                hidden: trace ? undefined : "",
                "aria-busy":
                  picture.pending && model.viewportWidth !== 0 ? "true" : undefined,
              })
              .children(
                withKeys(
                  h,
                  {
                    title: "In a captured image",
                    rows: shown && !quoted ? PAN_ROWS : [],
                  },
                  // The viewport stands through every capture that takes its place, so
                  // the user stays on the image as captures change, and the arrows pan
                  // the one it shows.
                  (keys) =>
                    keys
                      .scope(
                        h.div
                          .ref(ImageViewportRef)
                          .class(`${IMAGE_VIEWPORT} lf-ring-overlay`)
                          .attrs({
                            style: extent
                              ? `aspect-ratio: ${extent.width} / ${extent.height}; max-width: ${extent.width}px`
                              : undefined,
                            "data-lf-sized": extent ? "" : undefined,
                            ...(shown
                              ? {
                                  tabindex: "0",
                                  role: "group",
                                  "aria-label":
                                    "Captured image. Arrow keys pan the image; use image controls to zoom or fit.",
                                }
                              : {}),
                          })
                          .onMount(MeasureViewport({})),
                      )
                      .children(
                        h.p
                          .class("lf-trace-missing-image")
                          .attr("hidden", shown ? "" : undefined)
                          .children(
                            !trace
                              ? "The recording has not arrived."
                              : picture.pending
                                ? "Loading captured image…"
                                : "No captured image is available at or before this timeline point.",
                          ),
                        shown ? surface(shown, true) : null,
                        picture.pending ? surface(picture.pending, false) : null,
                        h.span
                          .class("lf-trace-input-badge")
                          .attrs({
                            hidden: action && imageReady ? undefined : "",
                          })
                          .attr(
                            "title",
                            action && relation
                              ? `This image was captured ${relation === "next" ? "at the Action checkpoint, just before the input is sent" : `${relation} the input call`}. ${inputLabel(action)}${action.input?.selector ? ` · ${action.input.selector}` : ""} · call ${callSpan}. Key-down and hold times are not recorded.`
                              : undefined,
                          )
                          .children(
                            // At rest the badge says whether the input was next, under way
                            // or done; the toolbar says when (the header's labels at rest).
                            // Playing, those words would change within a few hundred
                            // milliseconds of each input, so the badge names the input
                            // alone.
                            !action || !relation
                              ? ""
                              : model.playing
                                ? inputLabel(action)
                                : `${relation === "next" ? "next:" : relation} ${inputLabel(action)}`,
                          ),
                        // The point marks where the input lands in the shown capture's
                        // viewport, which the stylesheet places on the capture as the
                        // reader pans and zooms it.
                        h.span
                          .class("lf-trace-input-point")
                          .attrs({
                            hidden: pointShown ? undefined : "",
                            "data-lf-x":
                              pointShown && coordinate && inputViewport
                                ? String(coordinate.x / inputViewport.width)
                                : undefined,
                            "data-lf-y":
                              pointShown && coordinate && inputViewport
                                ? String(coordinate.y / inputViewport.width)
                                : undefined,
                          })
                          .attr(
                            "title",
                            pointShown && action ? inputLabel(action) : undefined,
                          ),
                      ),
                ),
              ),
            h.div
              .class(IMAGE_TOOLS)
              .attr("hidden", extent ? undefined : "")
              .children(
                symbol(
                  h,
                  "",
                  "Zoom image out",
                  "zoom-out",
                  !viewed || quoted,
                  Message.ZoomedImage({ factor: 1 / 1.25 }),
                  "image-zoom-out",
                ),
                symbol(
                  h,
                  "",
                  "Zoom image in",
                  "zoom-in",
                  !viewed || quoted,
                  Message.ZoomedImage({ factor: 1.25 }),
                  "image-zoom-in",
                ),
                actionPress(
                  h,
                  "word",
                  "lf-trace-image-scale",
                  undefined,
                  { key: "lf-trace-image-scale" },
                  (press) =>
                    press
                      .ref(ScaleRef)
                      .attrs({
                        "aria-controls": scaleOptions,
                        popovertarget: scaleOptions,
                        "aria-expanded": "false",
                        // The press is named by what it opens and the scale it shows, so a
                        // user who speaks what they see reaches it (WCAG 2.5.3, Label in
                        // Name), and says beside its name the scale it stands at.
                        "aria-label": scaleLabel,
                        "aria-description": fitView ? `Fit · ${percent}` : percent,
                        disabled: !viewed || quoted ? "" : undefined,
                      })
                      .children(
                        h.span.children(scaleWords),
                        iconSvg(h, "down", "lf-action-icon"),
                      ),
                ),
                h.div
                  .class("lf-trace-scale-options lf-popover")
                  .attrs({
                    id: scaleOptions,
                    role: "group",
                    "aria-label": "Image scale",
                  })
                  .popover("auto", model.scaleOpen)
                  .on("toggle", ({ newState }) =>
                    Message.ToggledScale({ open: newState === "open" }),
                  )
                  .children(
                    (
                      [
                        ["fit", "Fit", "Fit image", fitView],
                        [
                          "actual",
                          "100%",
                          "Actual size",
                          !fitView && actualSize(model.ratio),
                        ],
                      ] as const
                    ).map(([scale, text, label, pressed]) =>
                      actionPress(
                        h,
                        "word",
                        "",
                        undefined,
                        { key: `scale:${scale}` },
                        (press) =>
                          press
                            .ref(ScaleOptionRef.at(scale))
                            .attrs({
                              "data-lf-scale": scale,
                              "aria-label": label,
                              "aria-pressed": pressed ? "true" : "false",
                            })
                            .on("click", Message.PressedScale({ scale }))
                            .children(text),
                      ),
                    ),
                  ),
                h.span
                  .class("lf-trace-tools-status")
                  .children(
                    viewed
                      ? ""
                      : picture.pending
                        ? "Loading capture…"
                        : shown
                          ? "Image unavailable"
                          : "No captured image",
                  ),
              ),
          ),
        h.div
          .class("lf-trace-capture-footer")
          .attr("hidden", trace ? undefined : "")
          .children(
            h.p
              .class("lf-trace-caption")
              .attr("hidden", extent ? undefined : "")
              .onMount(TitleWhereCut({}))
              .children(caption),
            h.a
              .attrs(offerAttributes("a", "lf-trace-full-image"))
              .attrs({
                target: "_blank",
                rel: "noopener noreferrer",
                hidden: extent ? undefined : "",
                inert: displayed ? undefined : "",
                "aria-hidden": displayed ? undefined : "true",
                href: displayed ? scopedMediaUrl(displayed.url) : undefined,
              })
              .children("Open full-size image"),
          ),
        controls,
        h.div
          .class(point?.action ? METADATA : `${METADATA} lf-trace-no-action`)
          .attrs({
            hidden: trace ? undefined : "",
            tabindex: "0",
            role: "group",
            "aria-label": "Selected point details",
          })
          .pipe(asReadingRegion({ name: "point-details" }))
          .children(
            h.details
              .ref(TreeRef)
              .class("lf-trace-tree")
              .attrs({
                "data-lf-open-key": id ? `trace-tree:${id}` : undefined,
              })
              // The tree shows one checkpoint's saved elements at a time, so it names
              // the checkpoint as its subject, and continuity keeps the reader's place
              // in each.
              .pipe(asReadingRegion({ name: "saved-elements", subject: treeScope }))
              .on("toggle", ({ newState }) =>
                Message.ToggledTree({ open: newState === "open" }),
              )
              .children(
                h.summary.class("lf-disclosure-marker").children("Saved elements"),
                h.p
                  .class("lf-trace-tree-clock")
                  .children(
                    tree && treePoint
                      ? `${tree.nodes.length} elements · ${PHASES[treePoint.phase]} checkpoint at ${time(tree.timestamp, treePoint.action.stream)}. Saved element boxes may differ from the image.`
                      : "No accessibility tree was saved at this point.",
                  ),
                h.lazy(TreeRows, treePoint, index, model.treeOpen, dataOrigin),
              ),
            h.p
              .class("lf-trace-readout")
              .children(
                !trace
                  ? "Waiting for a Playwright recording."
                  : !items.length
                    ? "No recorded checkpoints or frames in this recording scope."
                    : `Step ${position + 1} of ${items.length}`,
              ),
            h.p
              .class("lf-trace-action")
              .attrs(actionMarks)
              .children(metadataAction?.title ?? ""),
            h.h3
              .class("lf-trace-phase")
              .attrs(phaseMarks)
              .children(
                metadataAction && metadataPhase
                  ? `${PHASES[metadataPhase]}${checkpointOf(metadataAction, metadataPhase) ? " checkpoint" : ""}`
                  : "",
              ),
            h.p
              .class("lf-trace-error")
              .attr("hidden", metadataAction?.error ? undefined : "")
              .children(metadataAction?.error ?? ""),
            h.p
              .class("lf-trace-clock")
              .attr("hidden", !origin || (fromStart && !ownClocks) ? "" : undefined)
              .children(clockLabel),
          ),
      ),
  );
  // Element command scopes leave with their element; a quoted recording takes no input.
  const hold = picture.pending && model.viewportWidth !== 0 && Busy(h, {});
  // A labelled recording is a region, unless its author gave it a role of their own.
  const label = props.attrs?.["aria-label"]?.trim() || props.attrs?.label?.trim();
  return drawRoot(h, (root) =>
    root
      .attrs(
        label
          ? {
              "aria-label": label,
              ...(props.attrs?.role ? {} : { role: "region" as const }),
            }
          : {},
      )
      .onMount(
        ConnectTrace({
          value: props.value?.value ?? null,
          selected: here(model).selected,
          marked,
          pending: !!picture.pending,
          viewer: viewerMarks?.datum ?? null,
          compare,
          trip: model.trip,
        }),
      )
      .children(
        withKeys(
          h,
          { title: "In a Playwright recording", rows: quoted ? [] : steps, at: "host" },
          () => [hold, body],
        ),
      ),
  );
}

// The component ---------------------------------------------------------------------

const initialModel = (props: Props): Model => {
  const kept: KeptView = Option.getOrElse(readKept(props.kept?.view), () => ({
    archive: null,
    scope: null,
    chosenBookmark: null,
    views: {},
    pace: "recorded",
  }));
  return {
    ...kept,
    width: 0,
    font: "",
    pointed: null,
    playing: false,
    pressedPlay: null,
    scaleOpen: false,
    shown: null,
    viewed: false,
    ratio: 1,
    canvas: null,
    frame: null,
    failed: null,
    metadata: null,
    compared: null,
    pairing: null,
    pendingInspection: null,
    appliedPairSeq: 0,
    trip: null,
    answered: null,
    appliedInspectionSeq: 0,
    viewportWidth: -1,
    treeOpen: false,
  };
};

export const Trace = Html.component({
  name: "Trace",
  props: Props,
  model: Model,
  message: Message,
  reads: {
    compare: {
      provider: TraceCompareShare,
      optional: true,
      report: (model, props) => ({
        id: traceIdOf(props),
        // A view asked for before the recording arrives, a fit included, is the one it
        // will show.
        inspectionView: model.pendingInspection
          ? model.pendingInspection.view
          : here(model).image,
      }),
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
  init: ({ props }) => settle(contextOf(props), initialModel(props)),
  // Playback is a clock that runs while the Model plays, and stops as the page hides;
  // while it plays, the frame it waits on and the next few captures decode.
  subscriptions: ({ props, model }) => {
    const ctx = contextOf(props);
    const settled = settle(ctx, model);
    const picture = pictureOf(ctx, settled);
    if (!model.playing) return [];
    const place = picture.place;
    const at = positionOf(place, settled);
    const upcoming = new Map(
      place
        ? place.scope.items.slice(at + 1, at + 9).flatMap((next) => {
            const image = evidenceAt(place.index, place.scope, next).image;
            return image ? [[image.id, image] as const] : [];
          })
        : [],
    );
    return [
      HtmlSubscription.onAnimationFrame((delta) => Message.Ticked({ delta })),
      HtmlSubscription.onVisibility((visible) =>
        Message.ChangedVisibility({ visible }),
      ),
      picture.decoding && decodeFrame(picture.decoding),
      ...[...upcoming.values()].map(warm),
    ];
  },
  update: {
    MeasuredTimeline: ($, { width, font }) => {
      const ctx = contextOf($.props);
      const model = settle(ctx, $.model);
      const place = placeOf(ctx, model);
      const duration = place
        ? Math.max(1, place.scope.bounds.end - place.scope.bounds.start)
        : 1;
      return commit(
        $,
        withFrame(model, measured(duration, frameOf(model), width, font)),
      );
    },
    PointedMark: ($, { tip }) => $.evolve({ pointed: tip }),
    PannedTimeline: ($, { start }) => {
      const model = settle(contextOf($.props), $.model);
      return commit($, withHere(paused(model), { start }));
    },
    SeekedTimeline: ($, { time }) => {
      const ctx = contextOf($.props);
      return commit($, seek(ctx, settle(ctx, $.model), time));
    },
    PickedMark: ($, { lane, id, time }) => {
      const ctx = contextOf($.props);
      const model = settle(ctx, $.model);
      if (lane === "moments") {
        const moment = ctx.moments.find((one) => String(one.number) === id);
        if (moment?.scope) return visitMoment($, ctx, model, moment, false);
        return $;
      }
      return commit($, pick(ctx, model, lane, id, time));
    },
    ZoomedTimeline: ($, { factor, anchor }) =>
      zoomTimeline($, (duration, frame, time) =>
        zoomed(duration, frame, time, factor, anchor),
      ),
    PannedOverview: ($, { at }) =>
      zoomTimeline($, (duration, frame) => panned(duration, frame, at)),
    SeparatedMarks: ($, { from, to, gap }) =>
      zoomTimeline($, (duration, frame) => separated(duration, frame, from, to, gap)),
    PressedZoom: ($, { kind }) =>
      zoomTimeline($, (duration, frame, time) =>
        kind === "fit"
          ? fitted(frame)
          : zoomed(duration, frame, time, kind === "in" ? 2 : 0.5),
      ),
    PressedFirst: ($) => {
      const ctx = contextOf($.props);
      const model = settle(ctx, $.model);
      const place = placeOf(ctx, model);
      return commit($, navigate(ctx, model, place?.scope.items.at(0)?.id ?? null));
    },
    PressedLast: ($) => {
      const ctx = contextOf($.props);
      const model = settle(ctx, $.model);
      const place = placeOf(ctx, model);
      return commit($, navigate(ctx, model, place?.scope.items.at(-1)?.id ?? null));
    },
    Stepped: ($, { delta }) => {
      const ctx = contextOf($.props);
      return commit($, step(ctx, settle(ctx, $.model), delta));
    },
    SteppedEvent: ($, { delta }) => {
      const ctx = contextOf($.props);
      const model = settle(ctx, $.model);
      return commit($, navigate(ctx, model, eventStop(ctx, model, delta)));
    },
    PressedPlay: ($, { pointerId }) =>
      $.evolve({ pressedPlay: { pointerId, pause: $.model.playing } }),
    CancelledPlayPress: ($) => $.evolve({ pressedPlay: null }),
    // Only the matching pointer click carries its press across a clock change; a
    // canceled mouse press cannot decide a later keyboard or command action.
    ClickedPlay: ($, { pointerId, pointer }) => {
      const ctx = contextOf($.props);
      const model = settle(ctx, $.model);
      const pressed = model.pressedPlay;
      const pause =
        pressed && pointer && pressed.pointerId === pointerId
          ? pressed.pause
          : model.playing;
      const next = { ...model, pressedPlay: null };
      if ($.props.exhibit || (placeOf(ctx, model)?.scope.items.length ?? 0) < 2)
        return commit($, next);
      return commit($, pause ? paused(next) : play(ctx, next));
    },
    Played: ($) => {
      const ctx = contextOf($.props);
      return commit($, play(ctx, settle(ctx, $.model)));
    },
    Paused: ($) => commit($, paused(settle(contextOf($.props), $.model))),
    ChangedVisibility: ($, { visible }) =>
      visible ? $ : commit($, paused(settle(contextOf($.props), $.model))),
    PausedForReading: ($) =>
      $.model.playing ? commit($, paused(settle(contextOf($.props), $.model))) : $,
    InspectedEvidence: ($) => {
      const ctx = contextOf($.props);
      return commit($, inspectEvidence(ctx, settle(ctx, $.model)));
    },
    Ticked: ($, { delta }) => {
      const ctx = contextOf($.props);
      return commit($, tick(ctx, settle(ctx, $.model), delta));
    },
    ChosePace: ($, { pace }) =>
      pace === "recorded" || pace === "review"
        ? commit($, { ...settle(contextOf($.props), $.model), pace })
        : $,
    ChoseScope: ($, { scope }) => {
      const ctx = contextOf($.props);
      const model = settle(ctx, $.model);
      if (!ctx.index?.choices.some(([id]) => id === scope) || scope === model.scope)
        return $;
      return commit($, settle(ctx, selectScope(model, scope)));
    },
    PressedMoment: ($, { index }) => {
      const ctx = contextOf($.props);
      const model = settle(ctx, $.model);
      const moment = ctx.moments.find((one) => one.index === index);
      return moment?.scope ? visitMoment($, ctx, model, moment, true) : $;
    },
    ToggledTree: ($, { open }) =>
      open === $.model.treeOpen
        ? $
        : commit($, { ...settle(contextOf($.props), $.model), treeOpen: open }),
    ToggledScale: ($, { open }) => {
      if (open === $.model.scaleOpen) return $;
      const step = $.evolve({ scaleOpen: open });
      if (!open) return step;
      const fitView = !here($.model).image;
      return step.run(
        HtmlCommand.focus(
          ScaleOptionRef.at(!fitView && actualSize($.model.ratio) ? "actual" : "fit"),
          noop,
        ),
      );
    },
    PressedScale: ($, { scale }) => {
      const ctx = contextOf($.props);
      const model = settle(ctx, $.model);
      const image = ctx.index ? imageOf(ctx.index, model.shown) : null;
      const next =
        scale === "fit"
          ? withImageView(model, null)
          : image && model.canvas?.width
            ? zoomView(
                model,
                image,
                image.width / ((viewOf(model, image)?.width ?? 1) * model.canvas.width),
              )
            : model;
      return commit(
        $,
        { ...next, scaleOpen: false },
        HtmlCommand.focus(ScaleRef, noop),
      );
    },
    ZoomedImage: ($, { factor }) => {
      const ctx = contextOf($.props);
      const model = inspectEvidence(ctx, settle(ctx, $.model));
      return commit(
        $,
        zoomView(model, ctx.index ? imageOf(ctx.index, model.shown) : null, factor),
      );
    },
    PannedImage: ($, { x, y }) => {
      const ctx = contextOf($.props);
      const model = inspectEvidence(ctx, settle(ctx, $.model));
      const image = ctx.index ? imageOf(ctx.index, model.shown) : null;
      const view = viewOf(model, image);
      if (!view || !model.canvas?.width) return commit($, model);
      return commit(
        $,
        withImageView(model, {
          ...view,
          x: view.x + x / model.canvas.width,
          y: view.y + y / model.canvas.width,
        }),
      );
    },
    CommittedPicture: ($, { id, viewed }) => {
      const ctx = contextOf($.props);
      const model = settle(ctx, $.model);
      const next = { ...model, shown: id, viewed, frame: null };
      return commit($, next);
    },
    InspectedPicture: ($, { id, view, ratio }) =>
      id === $.model.shown ? commit($, { ...withImageView($.model, view), ratio }) : $,
    ScaledPicture: ($, { id, ratio, canvas }) =>
      id === $.model.shown ? $.evolve({ ratio, canvas }) : $,
    GrabbedPicture: ($, { touch }) => {
      const ctx = contextOf($.props);
      const model = settle(ctx, $.model);
      const step = touch ? $.set(model) : commit($, inspectEvidence(ctx, model));
      return model.shown ? step.run(HtmlCommand.focus(ImageViewportRef, noop)) : step;
    },
    DecodedFrame: ($, { id, decoded }) =>
      !decoded
        ? $.evolve({ failed: id })
        : $.model.playing && $.model.viewed
          ? $.evolve({ frame: id, failed: null })
          : $,
    MeasuredViewport: ($, { width }) =>
      width === 0 && $.model.playing
        ? commit($, {
            ...paused(settle(contextOf($.props), $.model)),
            viewportWidth: width,
          })
        : $.evolve({ viewportWidth: width }),
    Revealed: ($, { id, trip }) => {
      const ctx = contextOf($.props);
      const selected = ctx.index && destinationOf(ctx.index, id);
      if (trip !== undefined && !selected)
        return $.evolve({ answered: () => ({ id: trip, at: null }) });
      const model = reveal(ctx, settle(ctx, $.model), id);
      return commit(
        $,
        trip === undefined || !selected
          ? model
          : { ...model, trip: { id: trip, key: id, selected } },
      );
    },
    Reached: ($, { id, at }) => $.evolve({ answered: () => ({ id, at }) }),
    // A pairing lands once this recording's data holds its target (`settle`); `null`
    // clears it.
    Paired: ($, { key }) => {
      const ctx = contextOf($.props);
      return commit($, settle(ctx, { ...$.model, compared: key, pairing: key }));
    },
    SetInspection: ($, { view }) => {
      const ctx = contextOf($.props);
      if (!ctx.index) return $.evolve({ pendingInspection: { view } });
      return commit($, withImageView(settle(ctx, $.model), view));
    },
    SyncedComparison: ($, { shared }) => {
      const myId = traceIdOf($.props);
      const ctx = contextOf($.props);
      let next = $.model;
      let changed = false;
      if (shared.activeId !== null && shared.activeId !== myId && next.playing) {
        next = paused(settle(ctx, next));
        changed = true;
      }
      if (
        shared.paired &&
        shared.paired.sourceId !== myId &&
        shared.paired.seq > next.appliedPairSeq
      ) {
        next = settle(ctx, {
          ...next,
          compared: shared.paired.key,
          pairing: shared.paired.key,
          appliedPairSeq: shared.paired.seq,
        });
        changed = true;
      }
      if (
        shared.inspection &&
        shared.inspection.targetId === myId &&
        shared.inspection.seq > next.appliedInspectionSeq
      ) {
        const view = shared.inspection.view;
        next = ctx.index
          ? {
              ...withImageView(settle(ctx, next), view),
              appliedInspectionSeq: shared.inspection.seq,
            }
          : {
              ...next,
              pendingInspection: { view },
              appliedInspectionSeq: shared.inspection.seq,
            };
        changed = true;
      }
      return changed ? commit($, next) : $;
    },
    // A saved element lands on its row (`LandOnRow`). A picture comes to the middle of
    // the window where the user does not already see it whole, as a pane or the floating
    // panel can keep it from them.
    ReachedMoment: ($, { bookmark, stands, shown }) => {
      const ctx = contextOf($.props);
      const next = settle(ctx, $.model);
      const target =
        ctx.moments.find((moment) => moment.index === bookmark)?.target ?? null;
      if (!stands || next.chosenBookmark !== bookmark || !target)
        return commit($, next);
      if (ctx.index?.targets.get(target)?.node)
        return commit($, next, LandOnRow.make({ row: target }));
      return !shown
        ? commit(
            $,
            next,
            HtmlCommand.scrollIntoView(StageRef, noop, {
              block: "center",
              behavior: "smooth",
            }),
          )
        : commit($, next);
    },
  },
  view: (h, model) => draw(h, h.props, model, h.reads.compare ?? null),
});

// A change of the timeline's window, by the reader: playback stops, as any pan does.
function zoomTimeline(
  $: Update,
  change: (duration: number, frame: TimelineFrame, time: number) => TimelineFrame,
) {
  const ctx = contextOf($.props);
  const model = settle(ctx, $.model);
  const place = placeOf(ctx, model);
  const time = playheadOf(place, model);
  if (!place || time === null) return $.set(model);
  const duration = Math.max(1, place.scope.bounds.end - place.scope.bounds.start);
  return commit(
    $,
    withFrame(
      paused(model),
      change(duration, frameOf(model), time - place.scope.bounds.start),
    ),
  );
}

// A moment's visit: the recording settles on its evidence, tells a comparison its key,
// and, from the Moments list, brings the evidence into view once it stands.
function visitMoment(
  $: Update,
  ctx: Context,
  model: Model,
  moment: AvailableMoment,
  travel: boolean,
) {
  const key = ctx.bookmarks[moment.index]?.key ?? null;
  const next = {
    ...reveal(ctx, model, moment.target, moment.index),
    ...(key ? { compared: key, pairing: null } : {}),
  };
  const step = travel
    ? commit(
        $,
        next,
        TravelToMoment.make({
          bookmark: moment.index,
          image: pictureOf(ctx, next).wanted,
        }),
      )
    : commit($, next);
  return key && $.reads.compare !== undefined
    ? step.send(
        TraceCompareShare,
        TraceCompareMessage.ChoseMoment({ id: traceIdOf($.props), key }),
      )
    : step;
}

export default defineWidget("lf-trace", Trace, {
  kept: ["view"],
});
