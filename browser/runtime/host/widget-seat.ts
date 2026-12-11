/* Leaf page widget `Seat` host rendered by `drawNodes` (`readings/authored-tree.ts`).

   Every declared tag with a widget module renders through one shared `Seat`:
   - Draws the outer `<tag>` once on first render (with authored attributes, declared
     registry marks, widget-owned `data-<tag>-*` marks and `--<tag>-*` custom properties
     collected via `HostMarks` / `MarkHost`, `.prop("lfSourceNode", node)`,
     `.prop("lfWidgetHost", true)`, and a per-seat scoped Layer providing `LeafServices`
     and `SeatHost`).
   - Reads external state (`WidgetState`, `Views`, dynamic `source=` / `reference=`
     inputs, `content: data` `value`, provenance quiet words, and declared scalar/decision
     host attributes) through `SeatExternalFamily` (`UiAtom.family`), and reads declared
     scoped `Kept` keys separately in `SeatInner` through `SeatKeptFamily` so `Kept.set`
     updates never re-render `<tag>` or touch focus.
   - Places the widget's component, the `export default` of `/widgets/<tag>.js`, as an
     Effect UI `Component.lazy` child (`SeatInner`), showing the authored children in an
     `inert` `<tag>` while waiting for the module or initial page data. Where the module
     fails to load or the widget's code throws, the failure view (`SeatFailure`) stands
     in the child's place, beside the authored children, and reports the reason as the
     loading view reports that it stands; `SeatRoot` reads the failure from those reports
     and tells the page once from its own update (`ReportFailure`), and `SeatInner`, told
     by the child's `onFailure`, tries the widget again under a new key once what it
     would draw changes. A failed input gives the widget no value, so it stays drawn,
     with what the user did in it, and shows no old value as current, and the page says
     once why the input failed (`inputFailure`).
   - Keeps per-seat lifecycle (`SeatModel`) in `SeatRoot`'s Effect UI Model; acquires and disposes host resources inside
     post-commit `SeatHostMount`; notifies `decl.visual` widgets with `lf-layout` after
     commit; and preserves `[data-lf-datum]` focus deepest-first through one tree-level
     `Renderer.onFlush` hook (`SeatFlush`).

   Loaded only by Leaf's browser entry (`browser/leaf.ts`). */
import {
  AsyncResult,
  Atom,
  Cause,
  Command,
  Component,
  Context,
  Effect,
  Equal,
  Html,
  Layer,
  Mount,
  Option,
  Queue,
  Renderer,
  Scheduler,
  Schema,
  Stream,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import type { View } from "effect/ui";
import { documentRuntime, syncScheduler } from "../base/effect-runtime.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import type { PresentationTicket } from "../base/presentation.js";
import { holdRendering, type PreparationPhase } from "../base/rendering.js";
import { readAtom } from "../base/state-atom.js";
import { isWidgetHost, MESSAGE_BODY } from "../base/ui-marks.js";
import { drawingWidget } from "../base/widget-roots.js";
import { watchOwner } from "../dom/arrivals.js";
import { focused, getLastLocation, heldByLabel } from "../dom/focus.js";
import { holdFocus } from "../dom/focus-holds.js";
import { deepFocus } from "../dom/focus-targets.js";
import { contents, strictRef } from "../lib/effect-helpers.js";
import {
  failureDetails,
  failureMessage,
  placesFailure,
  reportFailure,
  showFailure,
  type FailureDetails,
} from "../lib/failure.js";
import { describeFailure } from "../lib/exception.js";
import { PENDING_TASK, type PendingTaskEvent } from "../lib/pending-task.js";
import { Errors } from "../transport/errors.js";
import { LayerClient } from "../transport/layer-client.js";
import { layoutChanged } from "../lib/widget-events.js";
import {
  drawSource,
  mergeSourceAttrs,
  sourceDataBody,
  SourceNodes,
} from "../readings/authored-tree.js";
import { afterDraw } from "../readings/effect-root.js";
import { deferredArrival } from "../readings/presentation.js";
import { SeatFeature, SeatFlush, type SeatFlushHook } from "../readings/seat.js";
import { clearHighlights } from "../readings/syntax.js";
import { ReadingRegions, regionArgs } from "../readings/reading-regions.js";
import {
  DispatchWidgetEvent,
  DrawingScope,
  EmittedEventRef,
  type Failure,
  failureIn,
  FailureRef,
  HostMarks,
  PresentationReport,
  WidgetOutput,
  presentedHolds,
  WidgetPresentation,
} from "../readings/widget-primitives.js";
import {
  EMPTY_UNIT_ORIGINS,
  unitOriginsAtom,
  type ProjectionOrigin,
} from "../records/projection/authored.js";
import { WidgetProjection } from "./app-services.js";
import { getService } from "../base/document-context.js";
import { readActiveDraft, widgetDraft } from "../records/drafts.js";
import { releaseThreadSeats } from "../records/thread/surfaces.js";
import {
  initialViewId,
  matchesSourceSelector,
  readActiveView,
  sourceViewMemberId,
} from "../records/views.js";
import { widgetDescriptorFor } from "../records/widget-descriptors.js";
import { lazyWidgetFor } from "../records/widget-loader.js";
import {
  decisionFor,
  inputBinding,
  registry,
  upgrades,
  type InputBinding,
  type InputDeclaration,
} from "../state/registry.js";
import {
  attachApplicationPresentation,
  presentDocument,
  reportPresentationError,
  widgetRegion,
} from "../state/semantic-state.js";
import { readKeptMembers } from "../state/tab-store.js";
import {
  mountOutputProducer,
  scopeKeyOf,
  widgetMetaAtom,
  type WidgetMeta,
  type WidgetIdentity,
} from "../state/widget-output.js";
import {
  PAGE_OUTPUT_SCOPE,
  sealed,
  type OutputScope,
  type SourceElement,
  type SourceNode,
} from "../state/page-source.js";
import { widgetStateWith } from "../state/widget-reading.js";
import type { WidgetState } from "../../types/domain.js";
import {
  awaitsDataAttrs,
  joinDataDelivery,
  seatInput,
  type InputReading,
  type InputSnapshot,
} from "./data.js";
import { leafServicesLayer } from "./leaf-services.js";

type SeatBoxPhase = "loading" | "settled" | "failed";
const SeatStatusSchema = Schema.Literals(["loading", "rendered", "failed"]);
type SeatStatus = typeof SeatStatusSchema.Type;
// Keyed by the one native promise each `PendingTaskEvent`'s task settles through.
type HoldMap = Map<Promise<unknown>, ReturnType<typeof holdRendering> | null>;
// Where a value a seat passed came from: the binding it was read through and its
// snapshot there.
type Delivery = Readonly<{ binding: InputBinding; snapshot: InputSnapshot }>;
// The values a seat passed under each property and the delivery each came in: its
// primitive values in the order it passed them, and its object values, kept only while
// the objects live. A drawn value is matched under the property the report names, so
// a value another input supplied is one Leaf did not set there, and a value that came
// through an earlier binding names that binding.
type SentHistory = Map<
  string,
  { primitives: Map<unknown, Delivery>; objects: WeakMap<object, Delivery> }
>;
type LiveSeat = {
  readonly holdPendingTask: (
    complete: PromiseLike<unknown>,
    began: DerivedExternal,
  ) => void;
  readonly replay: () => Promise<void>;
  readonly externalChanged: () => boolean;
  readonly isRendered: () => boolean;
};

const liveSeats = new WeakMap<Element, LiveSeat>();
// PendingTaskEvents dispatched by a child mount in the same `tree.committed` pass
// before the parent `<tag>`'s post-commit `SeatHostMount` registers in `liveSeats`,
// each with the reading it began on.
const earlyPendingTasks = new WeakMap<
  Element,
  Map<PromiseLike<unknown>, DerivedExternal>
>();
let seatRegions = 0;

/** Force a connected `Seat` to re-render with a fresh shallow copy of `state` so
 *  render-gate idempotence checks verify widgets do not mutate or accumulate across draws. */
export function replaySeat(host: Element): Promise<void> | null {
  return liveSeats.get(host)?.replay() ?? null;
}

// ---------- Derived external + kept atom families ----------

// An input the component reads under `property`, and the reading markup binds it to,
// or null where markup binds it to nothing.
type BoundInputEntry = Readonly<{
  input: string;
  property: string;
  binding: InputBinding | null;
  atom: Atom.Atom<AsyncResult.AsyncResult<InputReading, unknown>> | null;
}>;

type UnitOriginMarks = Readonly<{
  readonly [PAGE_PAINT_ATTRIBUTE.restated]?: "1" | undefined;
  readonly [PAGE_PAINT_ATTRIBUTE.userOverride]?: "1" | undefined;
  readonly [PAGE_PAINT_ATTRIBUTE.reported]?: "1" | undefined;
}>;
const EMPTY_ORIGIN_MARKS: UnitOriginMarks = Object.freeze({});
const originPresentation = (
  origins: ReadonlySet<ProjectionOrigin>,
  surface: "page" | "message",
): { readonly quietWords: string; readonly originMarks: UnitOriginMarks } => {
  if (!origins.size) return { quietWords: "", originMarks: EMPTY_ORIGIN_MARKS };
  const words: string[] = [];
  const marks: Record<string, "1"> = {};
  if (origins.has("restated")) {
    words.push("rewritten since the decision");
    marks[PAGE_PAINT_ATTRIBUTE.restated] = "1";
  }
  if (surface === "page") {
    if (origins.has("user")) {
      words.push("my change");
      marks[PAGE_PAINT_ATTRIBUTE.userOverride] = "1";
    }
    if (origins.has("reported")) {
      words.push("reported state");
      marks[PAGE_PAINT_ATTRIBUTE.reported] = "1";
    }
  }
  return { quietWords: words.join(", "), originMarks: Object.freeze(marks) };
};

type DerivedExternal = Readonly<{
  node: SourceElement;
  scope: OutputScope;
  outputScope: OutputScope;
  scopeKey: string;
  authoredChildren: readonly SourceNode[];
  state: WidgetState | undefined;
  recorded: Readonly<Record<string, string | undefined>> | null;
  settlement: string | null;
  activeView: string | null | undefined;
  inputProps: Readonly<Record<string, unknown>>;
  boundInputs: readonly BoundInputEntry[];
  sentReadings: readonly (readonly [string, unknown, Delivery | null])[];
  inputFailed: boolean;
  waitingData: boolean;
  quietWords: string;
  originMarks: UnitOriginMarks;
}>;

const settlementOutcomeFor = (
  tag: string,
  state: WidgetState | undefined,
): string | null => {
  const decision = decisionFor(tag);
  const wanted = decision && state ? state[decision.verb]?.detail?.outcome : undefined;
  return typeof wanted === "string" && Object.hasOwn(decision!.retires, wanted)
    ? wanted
    : null;
};

// Mark direct retired slot children declaratively on `Source` so every mounted copy of a
// deciding widget commits its host `data-lf-state` and its retired slots' `data-lf-retired`
// in one Effect UI pass, with no page-wide DOM sweep.
const applyRetiredChildren = (
  children: readonly SourceNode[],
  tag: string,
  outcome: string | null,
): readonly SourceNode[] => {
  const retired = outcome ? decisionFor(tag)?.retires[outcome] : undefined;
  if (!retired?.length) return children;
  let changed = false;
  const next = children.map((child) => {
    if (typeof child === "string" || !retired.includes(child.tag)) return child;
    changed = true;
    return sealed({
      ...child,
      marks: Object.freeze({
        ...(child.marks ?? {}),
        [PAGE_PAINT_ATTRIBUTE.retired]: "",
      }),
    });
  });
  return changed ? sealed(next) : children;
};

const recordedAttrsFor = (
  tag: string,
  state: WidgetState | undefined,
): Readonly<Record<string, string | undefined>> | null => {
  const verbs = registry[tag]?.verbs as
    | Record<string, { record?: { kind?: string; attr?: string } }>
    | undefined;
  if (!verbs || !state) return null;
  let attrs: Record<string, string | undefined> | null = null;
  for (const [verb, spec] of Object.entries(verbs)) {
    if (spec.record?.kind !== "value" || !spec.record.attr || !state[verb]) continue;
    attrs ??= {};
    const value = state[verb].value;
    attrs[spec.record.attr] =
      value === null || value === undefined ? undefined : String(value);
  }
  return attrs;
};

// The inputs the component reads, each under its binding (`inputBinding`), whose place
// is the whole value until the module has registered its `select`.
const boundInputsFor = (
  node: SourceElement,
  outputScope: OutputScope,
  meta: WidgetMeta | undefined,
): readonly BoundInputEntry[] =>
  Object.entries<InputDeclaration>(registry[node.tag]?.inputs ?? {}).flatMap(
    ([input, decl]) => {
      if (!decl.property) return [];
      const binding = inputBinding(decl, input, node.attrs, meta);
      const atom = binding && seatInput(node.tag, input, binding, outputScope);
      return [{ input, property: decl.property, binding, atom }];
    },
  );

type SeatExternalKey = Readonly<{
  node: SourceElement;
  drawing: string | null;
  replay: number;
}>;

const seatIdentity = (node: SourceElement, drawing: string | null): WidgetIdentity => {
  const scope: OutputScope = node.scope ?? PAGE_OUTPUT_SCOPE;
  const outputScope: OutputScope =
    scope.kind === "message" && drawing ? Object.freeze({ ...scope, drawing }) : scope;
  return Object.freeze({
    id: node.attrs.id ?? "",
    tag: node.tag,
    scope: outputScope,
    key: node.key,
  });
};

// One error the user is told for each reason an input fails, as a source that fails or
// holds another contract, however many inputs fail for it: each failed input reads its
// reason's member, which raises the error and tells the agent once, and the member's
// last reader letting go clears it.
const inputFailure = Atom.family((words: string) =>
  Atom.make((get) => {
    get.addFinalizer(getService(Errors).raiseError(words).clear);
    getService(LayerClient).reportPageError(words);
  }),
);

const seatExternalAtom = Atom.family(
  ({ node, drawing, replay }: SeatExternalKey): Atom.Atom<DerivedExternal> => {
    const scope: OutputScope = node.scope ?? PAGE_OUTPUT_SCOPE;
    const { id, tag, scope: outputScope } = seatIdentity(node, drawing);
    const decl = registry[tag];
    const scopeKey = scopeKeyOf(scope);
    const dataBody = decl?.content === "data" ? sourceDataBody(node) : null;

    // Structural equality keeps the reference `Seat` holds as its current snapshot when a
    // recomputation changes nothing, so `externalChanged()` reports only a real change.
    return Atom.make((get): DerivedExternal => {
      const boundInputs = boundInputsFor(node, outputScope, get(widgetMetaAtom(tag)));
      const rawState = decl?.verbs && id ? widgetStateWith(get, id) : undefined;
      const state: WidgetState | undefined =
        rawState && replay > 0 ? Equal.byReferenceUnsafe({ ...rawState }) : rawState;
      // A stored `null` means the holder shows no view; only `undefined` (no selection
      // yet) falls back to the authored opening view.
      const storedView = decl?.views && id ? readActiveView(get, id) : undefined;
      const activeView = decl?.views
        ? storedView !== undefined
          ? storedView
          : initialViewId(id, node.children, decl.views.members)
        : undefined;
      const waitingData = awaitsDataAttrs(tag, node.attrs, get);

      const inputProps: Record<string, unknown> = {};
      const sentReadings: (readonly [string, unknown, Delivery | null])[] = [];
      let inputFailed = false;
      for (const entry of boundInputs) {
        if (!entry.atom) continue;
        // A failed reading passes no value, so the widget keeps drawing, with what
        // the user did in it, and shows no old value as current.
        const read = get(entry.atom);
        if (AsyncResult.isFailure(read)) {
          inputFailed = true;
          get(inputFailure(describeFailure(Cause.squash(read.cause))));
        }
        const reading = AsyncResult.isSuccess(read) ? read.value : null;
        const value = reading ? reading.value : null;
        inputProps[entry.property] = value;
        sentReadings.push([
          entry.property,
          value,
          reading?.snapshot && entry.binding
            ? { binding: entry.binding, snapshot: reading.snapshot }
            : null,
        ]);
      }
      if (dataBody !== null && inputProps.value === undefined)
        inputProps.value = dataBody;

      const origins =
        id && (decl?.verbs || decl?.owners?.length)
          ? get(unitOriginsAtom(id))
          : EMPTY_UNIT_ORIGINS;
      const { quietWords, originMarks } = originPresentation(origins, scope.kind);
      const settlement = settlementOutcomeFor(tag, state);

      return Object.freeze({
        node,
        scope,
        outputScope,
        scopeKey,
        authoredChildren: applyRetiredChildren(node.children, tag, settlement),
        state,
        recorded: recordedAttrsFor(tag, state),
        settlement,
        activeView,
        inputProps: Object.freeze(inputProps),
        boundInputs,
        sentReadings,
        inputFailed,
        waitingData,
        quietWords,
        originMarks,
      });
    }).pipe(Atom.withEquality(Equal.equals));
  },
);

const SeatExternalFamily = UiAtom.family(seatExternalAtom, {
  name: "leaf/SeatExternal",
});

type SeatKeptKey = Readonly<{
  scopeKey: string;
  tag: string;
  id: string;
}>;

const SeatKeptFamily = UiAtom.family(
  Atom.family(({ scopeKey, tag, id }: SeatKeptKey) =>
    Atom.make((get) => {
      const keptNames = get(widgetMetaAtom(tag))?.kept;
      return keptNames?.length && id
        ? readKeptMembers(get, tag, id, keptNames, scopeKey)
        : undefined;
    }),
  ),
  { name: "leaf/SeatKept" },
);

// ---------- Tree-level flush focus hook ----------

type HeldSeatFocus = Readonly<{
  host: Element;
  restore: NonNullable<ReturnType<typeof holdFocus>>;
  stays: Element | null;
}>;

const activeOutputCaptures = new Set<() => void>();

function createSeatFocusHook(): SeatFlushHook {
  let held: HeldSeatFocus[] = [];
  const captured = new Set<Element>();
  const capture = (revising: boolean) => {
    const raw = heldByLabel() ?? deepFocus();
    const at = raw && raw !== document.body ? raw : getLastLocation();
    if (!at) return;
    for (let w = isWidgetHost(at) ? at : drawingWidget(at); w; w = drawingWidget(w)) {
      if (captured.has(w)) continue;
      const seat = liveSeats.get(w);
      if (!w.isConnected || !seat || !seat.isRendered()) continue;
      if (!revising && !seat.externalChanged()) continue;
      const restore = holdFocus(w, {
        key: "data-lf-datum",
        alike: false,
        owns: (item) => drawingWidget(item) === w,
      });
      if (!restore) continue;
      captured.add(w);
      held.push({
        host: w,
        restore,
        stays: focused(readAtom) === w ? deepFocus() : null,
      });
    }
  };
  const captureOutputs = () => capture(false);
  return {
    before(revising) {
      activeOutputCaptures.add(captureOutputs);
      capture(revising);
    },
    after() {
      activeOutputCaptures.delete(captureOutputs);
      if (held.length) {
        const pending = held;
        held = [];
        captured.clear();
        // `capture` walked upward from the active element, so `pending` is already
        // deepest-Seat-first: an inner widget restores its datum before an outer fallback.
        for (const { host, restore, stays } of pending) {
          if (!stays || deepFocus() !== stays) restore(host);
        }
      }
    },
    dispose() {
      activeOutputCaptures.delete(captureOutputs);
      held = [];
      captured.clear();
    },
  };
}

// ---------- Drawn provenance projection ----------

function recordSent(
  history: SentHistory,
  entries: readonly (readonly [string, unknown, Delivery | null])[],
) {
  for (const [property, value, delivery] of entries) {
    if (value === null || !delivery) continue;
    let sent = history.get(property);
    if (!sent)
      history.set(property, (sent = { primitives: new Map(), objects: new WeakMap() }));
    if (typeof value === "object") sent.objects.set(value, delivery);
    else {
      sent.primitives.delete(value);
      sent.primitives.set(value, delivery);
    }
  }
}

function projectDrawn(
  host: Element,
  detail: Record<string, unknown>,
  inputs: readonly BoundInputEntry[],
  history: SentHistory,
) {
  const named = inputs.filter(({ property }) => Object.hasOwn(detail, property));
  const entry = named[0];
  if (!entry || named.length !== 1 || Object.keys(detail).length !== 1) {
    throw new Error(
      `<${host.localName}> drawn must name one bound property (${inputs
        .map(({ property }) => property)
        .join(", ")}) with the value it drew`,
    );
  }
  const { input, property } = entry;
  const value = detail[property];
  const sent = history.get(property);
  let delivery: Delivery | null | undefined;
  if (value === null) delivery = null;
  else if (typeof value === "object") delivery = sent?.objects.get(value);
  else if (sent?.primitives.has(value)) {
    for (const candidate of sent.primitives.keys()) {
      if (candidate === value) break;
      sent.primitives.delete(candidate);
    }
    delivery = sent.primitives.get(value);
  }
  // An input markup binds to nothing passes the widget no value, and what it draws
  // there comes from no source.
  if (delivery === undefined && !entry.binding) delivery = null;
  if (delivery === undefined) {
    throw new Error(
      `<${host.localName} id=${host.id}> drew a ${property} Leaf did not set`,
    );
  }
  const projection = getService(WidgetProjection, host.ownerDocument);
  if (delivery === null) {
    projection.projectMarked(host, null);
    return;
  }
  // The binding the drawn value came through names the place it read, which each
  // datum's own path extends.
  const { binding, snapshot } = delivery;
  const at = binding.path.length > 0 ? { path: binding.path } : {};
  projection.projectMarked(
    host,
    "derived" in snapshot
      ? { origin: { derived: snapshot.derived, ...at } }
      : {
          source: binding.source!,
          revision: snapshot.revision,
          origin: {
            input,
            source: binding.source!,
            contract: binding.contract,
            revision: snapshot.revision,
            ...at,
          },
        },
  );
}

// ---------- Per-seat service, host mount, and components ----------

type SeatBinding = Readonly<{
  host: Element;
  // Whether the outputs changed and went to their consumers.
  publishOutputs: (reports: readonly unknown[]) => boolean;
  handleDrawn: (
    detail: Record<string, unknown>,
    sent: DerivedExternal["sentReadings"],
  ) => void;
}>;

// What one piece of a seat's work holds while it runs: the seat's region of the page's
// presentation (`ticket`), the page's rendering (`render`), or the widget's arrival
// (`arrival`).
type SeatClaim = Readonly<{ ticket?: true; render?: true; arrival?: true }>;
type ReleaseClaim = (phase?: Exclude<PreparationPhase, "begin">) => void;

type SeatHostService = {
  // Hold `claim` until the returned release. A release says whether the work landed
  // (`settle`) or was given up (`cancel`); by default, whether the widget's element
  // still stands in the document.
  readonly claim: (claim: SeatClaim) => ReleaseClaim;
  // The seat has said what it owes for the first time (`SeatInner`): the region's
  // claim from the seat's start, until then, lets go.
  readonly begin: ReleaseClaim;
  // Whether the widget's element stands in the document. One a page script takes out
  // holds nothing until it returns.
  readonly connect: (connected: boolean) => void;
  readonly attach: (binding: SeatBinding) => () => void;
};

class SeatHost extends Context.Service<SeatHost, SeatHostService>()("leaf/SeatHost") {}

class PublishOutputs extends Command.Service<PublishOutputs>()(
  "leaf/SeatPublishOutputs",
  { args: { reports: Schema.Array(Schema.Any) } },
) {}

class ProjectDrawn extends Command.Service<ProjectDrawn>()("leaf/SeatProjectDrawn", {
  args: { detail: Schema.Any, sent: Schema.Any },
}) {}

// A seat's identity and the presentation region it claims: the widget's own, by its
// id and drawing, where it has an id outside an exhibit, else one only this seat names.
type SeatKey = WidgetIdentity & { readonly region: string | null };

const seatKey = (node: SourceElement, drawing: string | null): SeatKey => {
  const identity = seatIdentity(node, drawing);
  return Object.freeze({
    ...identity,
    region: !node.inExhibit && identity.id ? widgetRegion(identity.id, drawing) : null,
  });
};

type Held = {
  readonly claim: SeatClaim;
  hold: ReleaseClaim | null;
  arrival: PromiseWithResolvers<void> | null;
};

// What a seat owes the page's presentation lives for the seat's life, across the
// nodes its widget's element is drawn as. Its region stands from the seat's first
// draw and holds one ticket while any claim on it is outstanding, the seat's start
// among them, and while the element stands in the document.
const makeSeatLayer = ({ region: named, ...identity }: SeatKey) => {
  let bound: SeatBinding | null = null;
  const regionName = named ?? `seat:${identity.tag}:${++seatRegions}`;
  const hasInputs = Object.keys(registry[identity.tag]?.inputs ?? {}).length > 0;

  const seatHost = Effect.acquireRelease(
    Effect.sync(() => {
      const region = attachApplicationPresentation(regionName);
      const leaveData = hasInputs ? joinDataDelivery(regionName) : null;
      const claims = new Set<Held>();
      let connected = true;
      let ticket: PresentationTicket | null = null;
      const sync = () => {
        const owes = connected && [...claims].some(({ claim }) => claim.ticket);
        if (owes) ticket ??= region.present();
        else {
          ticket?.resolve(undefined);
          ticket = null;
        }
      };
      const resume = (held: Held) => {
        if (held.claim.render) held.hold = holdRendering();
        if (held.claim.arrival) {
          held.arrival = Promise.withResolvers<void>();
          deferredArrival(held.arrival.promise);
        }
      };
      const pause = (held: Held, phase: Exclude<PreparationPhase, "begin">) => {
        held.hold?.(phase);
        held.hold = null;
        held.arrival?.resolve();
        held.arrival = null;
      };
      const claim = (claim: SeatClaim): ReleaseClaim => {
        const held: Held = { claim, hold: null, arrival: null };
        claims.add(held);
        if (connected) resume(held);
        sync();
        return (phase = bound?.host.isConnected ? "settle" : "cancel") => {
          if (!claims.delete(held)) return;
          pause(held, phase);
          sync();
        };
      };
      const service: SeatHostService = {
        claim,
        begin: claim({ ticket: true }),
        connect: (now) => {
          if (now === connected) return;
          connected = now;
          for (const held of claims) {
            if (now) resume(held);
            else pause(held, "cancel");
          }
          sync();
        },
        attach: (binding) => {
          bound = binding;
          return () => {
            if (bound === binding) bound = null;
          };
        },
      };
      return { service, region, leaveData, claims, pause };
    }),
    ({ region, leaveData, claims, pause }) =>
      Effect.sync(() => {
        bound = null;
        for (const held of claims) pause(held, "cancel");
        claims.clear();
        leaveData?.();
        region.disconnect();
      }),
  ).pipe(Effect.map(({ service }) => service));

  return Layer.mergeAll(
    leafServicesLayer(identity, () => bound?.host ?? null),
    // A publication that reached its consumers holds the seat's region until they
    // have drawn, so data-delivery readiness includes their own asynchronous work.
    PublishOutputs.toLayer(
      Effect.gen(function* () {
        const seat = yield* SeatHost;
        return ({ reports }: { readonly reports: readonly unknown[] }) =>
          Effect.promise(() => {
            if (!bound?.publishOutputs(reports)) return Promise.resolve();
            const release = seat.claim({ ticket: true });
            return afterDraw(() => release("settle"));
          });
      }),
    ),
    ProjectDrawn.toLayer(({ detail, sent }) =>
      Effect.sync(() => {
        bound?.handleDrawn(
          detail && typeof detail === "object"
            ? (detail as Record<string, unknown>)
            : {},
          sent as DerivedExternal["sentReadings"],
        );
      }),
    ),
    DispatchWidgetEvent.toLayer(({ event }) =>
      Effect.sync(() => {
        bound?.host.dispatchEvent(
          new CustomEvent(event._tag.toLowerCase(), {
            bubbles: true,
            composed: true,
            detail: event,
          }),
        );
      }),
    ),
  ).pipe(Layer.provideMerge(Layer.effect(SeatHost, seatHost)));
};

const objRef = <T>() =>
  strictRef<T>((v): v is T => typeof v === "object" && v !== null);
const ExtRef = objRef<DerivedExternal>();
const AtomRef = objRef<Atom.Atom<DerivedExternal>>();
const SoftFailureRecord = Schema.NullOr(
  Schema.Struct({
    message: Schema.String,
    source: Schema.String,
    ext: ExtRef,
  }),
);

const SeatMsg = UiSchema.TaggedEnum({
  // What the widget's subtree reports, or the marks it sets on `<tag>`, changed.
  PresentationChanged: {},
  ExternalChanged: { waitingData: Schema.Boolean },
  Drawn: { detail: Schema.Any },
  SoftFailed: { message: Schema.String, source: Schema.String },
  // A task the widget began (`pending-task`) on the reading `began` failed.
  TaskFailed: { reason: Schema.Any, began: ExtRef },
  Replay: {},
});

const SeatInnerMsg = UiSchema.TaggedEnum({
  // The widget's own code threw while it drew `props` (Effect UI's `onFailure`).
  Failed: { props: Schema.Any },
  // What the widget would draw may have changed since it failed.
  Changed: {},
  Outputs: { reports: Schema.Array(Schema.Any) },
  Emitted: { event: EmittedEventRef },
});

const SeatModel = Schema.Struct({
  rendered: Schema.Boolean,
  // The failure the seat last told the page of, while a failure stands.
  told: Schema.NullOr(FailureRef),
  softFailure: SoftFailureRecord,
  replay: Schema.Number,
});
type SeatModel = typeof SeatModel.Type;

const activeSoftFailure = (
  model: SeatModel,
  ext: DerivedExternal,
): { readonly message: string; readonly source: string } | null =>
  model.softFailure && model.softFailure.ext === ext
    ? { message: model.softFailure.message, source: model.softFailure.source }
    : null;

// Whether the widget stands drawn in its place: the seat places it, its code has
// arrived, and no failure view stands there.
const widgetDrawn = (reports: readonly PresentationReport[]) =>
  reports.includes("mounted") && !reports.includes("loading") && !failureIn(reports);

const seatStatus = (
  model: SeatModel,
  ext: DerivedExternal,
  reports: readonly PresentationReport[],
  hostError: string | null,
): SeatStatus =>
  activeSoftFailure(model, ext) ||
  failureIn(reports) ||
  hostError !== null ||
  ext.inputFailed
    ? "failed"
    : ext.waitingData
      ? "loading"
      : model.rendered
        ? "rendered"
        : "loading";

// The failure standing in the seat: the one its failure view stands for, or a mark on
// `<tag>` that Leaf refuses (`MarkHost`), which stands outside any try.
const failureStanding = (
  reports: readonly PresentationReport[],
  hostError: string | null,
): Failure | null =>
  failureIn(reports) ??
  (hostError === null ? null : { attempt: -1, reason: hostError });

// The seat tells the page of each failure of a try of the widget once while a failure
// stands. It hears a standing failure change only where the failure view's report does,
// and Effect UI compares a provider's reports with `Equal` (`collects`), which finds two
// errors with one message alike. So a failure view drawn anew for an alike failure at
// the same try leaves the report as it was, as for a module whose failed load another
// seat's mount retries, which a browser rejects anew, and the seat tells nothing more.
// Each try that fails is told, whatever it threw, and a failure that goes and comes back
// is told again.
const toldBefore = (told: Failure | null, failure: Failure) =>
  told !== null &&
  told.attempt === failure.attempt &&
  Object.is(told.reason, failure.reason);

// The `<tag>` `SeatRoot` draws, which its own Commands act on.
const SeatElement = Renderer.ref<HTMLElement>("leaf/Seat.element");

// Tells the page the widget failed with an `error` event on `<tag>`, which names the
// widget to the agent. It first releases the threads seated in the widget's drawing
// (`releaseThreadSeats`), which rescues a reply being written in one.
const ReportFailure = Command.make(
  "leaf/SeatReportFailure",
  { args: { reason: Schema.Any } },
  ({ reason }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const host = Option.getOrNull(yield* refs.lookup(SeatElement));
      if (host) {
        releaseThreadSeats(host);
        reportFailure(host, reason);
      }
      return Component.noop;
    }),
);

// Custom element bindings per widget tag so `drawn` events attach declaratively during
// element creation, before any child mount runs.
const makeSeatElement = (tag: string) =>
  Html.customElement({
    tag: tag as `${string}-${string}`,
    properties: {
      lfSourceNode: Schema.Any,
      lfWidgetHost: Schema.Boolean,
      lfReading: ExtRef,
    },
    events: { drawn: Schema.Unknown },
  });
const seatElements = new Map<string, ReturnType<typeof makeSeatElement>>();
const seatElementFor = (tag: string) => {
  let bound = seatElements.get(tag);
  if (!bound) {
    bound = makeSeatElement(tag);
    seatElements.set(tag, bound);
  }
  return bound;
};

// Post-commit mount on `<tag>` holding what Leaf registers on the widget's element for
// as long as it stands: the seat its `pending-task`s, `failSoft` calls and replays
// reach, its output producer, the element Leaf's services act on, whether the element
// stands in the document, and its notice of a first draw. What the seat owes the page's
// presentation (`makeSeatLayer`, `SeatInner`) and its report of a failure (`SeatRoot`)
// are the seat's own.
const SeatHostMount = Mount.makeStream(
  "leaf/SeatHost",
  {
    args: {
      ext: ExtRef,
      externalAtom: AtomRef,
      status: SeatStatusSchema,
      hasSoftFailure: Schema.Boolean,
    },
  },
  (hostNode: unknown, initial, changes) =>
    Stream.callback<typeof SeatMsg.Type, never, SeatHost>((queue) =>
      Effect.gen(function* () {
        const seatHost = yield* SeatHost;
        const activeHost = hostNode as Element;
        const emit = (msg: typeof SeatMsg.Type) => Queue.offerUnsafe(queue, msg);
        let currentExt = initial.ext;
        let latestAtom = initial.externalAtom;
        let currentStatus: SeatStatus = initial.status;
        let currentHasSoftFailure = initial.hasSoftFailure;
        let disposed = false;
        let lastOutputs: Readonly<Record<string, unknown>> | null = null;
        let producer: ReturnType<typeof mountOutputProducer> | null = null;
        const sentHistory: SentHistory = new Map();
        const tasks = new Map<
          PromiseLike<unknown>,
          ReturnType<SeatHostService["claim"]>
        >();

        const initialNode = initial.ext.node;
        const initialId = initialNode.attrs.id ?? "";
        const decl = registry[initialNode.tag];
        const hasInputs = Boolean(decl?.inputs && Object.keys(decl.inputs).length > 0);

        const publishOutputs = (reports: readonly unknown[]) => {
          if (disposed) return false;
          const id = currentExt.node.attrs.id ?? "";
          if (!id) return false;
          producer ??= mountOutputProducer(
            currentExt.outputScope,
            id,
            currentExt.node.tag,
            activeHost,
          );
          const merged: Record<string, unknown> = {};
          for (const report of reports) {
            if (report && typeof report === "object") Object.assign(merged, report);
          }
          if (lastOutputs && Equal.equals(lastOutputs, merged)) return false;
          lastOutputs = merged;
          producer.publish(merged);
          for (const capture of activeOutputCaptures) capture();
          return true;
        };

        const handleDrawn = (
          detail: Record<string, unknown>,
          sent: DerivedExternal["sentReadings"],
        ) => {
          if (disposed || !hasInputs) return;
          // The widget can report a draw of the inputs this commit gave it before the
          // post-commit `changes` stream below has recorded them.
          recordSent(sentHistory, sent);
          try {
            projectDrawn(activeHost, detail, currentExt.boundInputs, sentHistory);
          } catch (error) {
            if (!disposed) {
              emit(SeatMsg.SoftFailed(failureDetails(activeHost, error)));
              reportFailure(activeHost, error);
            }
          }
        };

        // A `pending-task` holds the seat's region and the page's rendering until it
        // settles, and once the element has gone its failure is nobody's to report.
        // The seat says whether a failure fails the widget from the reading the task
        // began on (`TaskFailed`). Leaf observes `complete` once, since a lazy thenable
        // starts its work each time it is asked.
        const holdPendingTask = (
          complete: PromiseLike<unknown>,
          began: DerivedExternal,
        ) => {
          if (disposed || tasks.has(complete)) return;
          tasks.set(complete, seatHost.claim({ ticket: true, render: true }));
          // A task that lands after a page script took the element away gave
          // nothing to the page, as the claim's own release tells.
          const settle = () => {
            tasks.get(complete)?.();
            tasks.delete(complete);
          };
          Promise.resolve(complete).then(settle, (reason: unknown) => {
            if (!disposed) {
              emit(SeatMsg.TaskFailed({ reason, began }));
              reportPresentationError(reason, activeHost.ownerDocument);
            }
            settle();
          });
        };

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            liveSeats.set(activeHost, {
              holdPendingTask,
              replay: () => {
                emit(SeatMsg.Replay());
                return afterDraw(() => {});
              },
              externalChanged: () => {
                const next = documentRuntime.registry.get(latestAtom);
                return next !== currentExt && !next.waitingData && !next.inputFailed;
              },
              isRendered: () => currentStatus === "rendered",
            });
            const unplaceFailure = placesFailure(activeHost, (failure) => {
              emit(SeatMsg.SoftFailed(failure));
            });
            if (initialId && decl?.outputs) {
              producer ??= mountOutputProducer(
                initial.ext.outputScope,
                initialId,
                initialNode.tag,
                activeHost,
              );
            }
            const detach = seatHost.attach({
              host: activeHost,
              publishOutputs,
              handleDrawn,
            });
            // The seat holds its claims while the element stands in the document, and
            // takes them up again, in the task that brings it back, once it returns.
            seatHost.connect(activeHost.isConnected);
            const stopOwner = watchOwner(activeHost, {
              connect: () => seatHost.connect(true),
              // The renderer letting the element go ends this Mount, not the seat's
              // claims, which carry on to the node that replaces it.
              disconnect: () => {
                if (!disposed) seatHost.connect(false);
              },
            });
            const early = earlyPendingTasks.get(activeHost);
            if (early) {
              earlyPendingTasks.delete(activeHost);
              for (const [complete, began] of early) holdPendingTask(complete, began);
            }
            return { detach, unplaceFailure, stopOwner };
          }),
          ({ detach, unplaceFailure, stopOwner }) =>
            Effect.sync(() => {
              disposed = true;
              unplaceFailure();
              detach();
              liveSeats.delete(activeHost);
              earlyPendingTasks.delete(activeHost);
              for (const release of tasks.values()) release("cancel");
              tasks.clear();
              stopOwner();
              producer?.release();
              producer = null;
              clearHighlights(activeHost);
            }),
        );

        let seenFirst = false;
        yield* Stream.runForEach(
          changes,
          ({ ext, externalAtom, status, hasSoftFailure }) =>
            Effect.sync(() => {
              const prevExt = currentExt;
              const prevStatus = currentStatus;
              const prevHasSoftFailure = currentHasSoftFailure;
              currentExt = ext;
              latestAtom = externalAtom;
              currentStatus = status;
              currentHasSoftFailure = hasSoftFailure;
              if (
                seenFirst &&
                ext !== prevExt &&
                (ext.waitingData || prevHasSoftFailure)
              )
                emit(SeatMsg.ExternalChanged({ waitingData: ext.waitingData }));
              recordSent(sentHistory, ext.sentReadings);
              // Notify layout and presentation once the seat reaches `rendered`, since
              // initially held widgets mount `settled` while still showing placeholders.
              if (prevStatus !== "rendered" && status === "rendered") {
                void presentDocument();
                if (decl?.visual && activeHost.isConnected) layoutChanged(activeHost);
              } else if (seenFirst && ext !== prevExt) {
                if (decl?.visual && activeHost.isConnected) layoutChanged(activeHost);
              }
              seenFirst = true;
            }),
        );
      }),
    ),
);

// A Stream that holds `claim` of the seat while a component's `subscriptions` issue it,
// and first tells the seat it has said what it owes.
const claiming = (claim: SeatClaim | null) =>
  Stream.callback<never, never, SeatHost>(() =>
    Effect.gen(function* () {
      const seat = yield* SeatHost;
      if (claim)
        yield* Effect.acquireRelease(
          Effect.sync(() => seat.claim(claim)),
          (release) => Effect.sync(() => release()),
        );
      seat.begin();
    }),
  );

// Leaf's declarative `.lf-error` view, shared by load, runtime and soft (`failSoft`)
// failures on a `Seat`, with what else the failure view shows beneath the failure
// (`below`). It takes no typing where the page around it is editable.
const renderFailureBox = <Msg, R = never>(
  h: Html.H<Msg>,
  failure: FailureDetails,
  below: View.Input<Msg, R> = null,
) =>
  h.div
    .class("lf-error")
    .attr("data-lf-gen", "1")
    .attr("role", "alert")
    .attr("contenteditable", "false")
    .children(
      failure.message,
      failure.source ? h.pre.children(failure.source) : null,
      below,
    );

// The controls HTML gives a value the user enters, which `disabled` takes out of use.
const FIELDS = new Set(["input", "textarea", "select"]);
// The elements that draw another document inside them.
const FRAMES = new Set(["iframe", "object", "embed"]);

// The attribute a failure view sets on an element so it takes no input the widget's
// recovery would replace: `inert` where Leaf can't see what the element draws (a custom
// element no seat draws, which may draw its own shadow root, or a frame's document),
// `disabled` on a field, which keeps it visible and announced, and
// `contenteditable="false"` on a box the author made editable.
const fixFor = (
  tag: string,
  editable: string | null | undefined,
): readonly [string, string] | null =>
  tag.includes("-") || FRAMES.has(tag)
    ? ["inert", ""]
    : FIELDS.has(tag)
      ? ["disabled", ""]
      : editable != null && editable !== "false"
        ? ["contenteditable", "false"]
        : null;

// Markup Leaf holds as a string (`<pre>`, math), with each element in it fixed as a
// source element is, so a code block stays selectable and announced.
const fixedMarkup = (markup: string): string => {
  const template = document.createElement("template");
  template.innerHTML = markup;
  let changed = false;
  for (const element of template.content.querySelectorAll("*")) {
    const fix = fixFor(element.localName, element.getAttribute("contenteditable"));
    if (!fix || element.getAttribute(fix[0]) === fix[1]) continue;
    element.setAttribute(fix[0], fix[1]);
    changed = true;
  }
  return changed ? template.innerHTML : markup;
};

// Authored children as a failure view shows them, each element fixed (`fixFor`) and a
// declared shadow root's host inert, so none takes input the widget's recovery would
// replace, while the rest of its prose, links and fields stay readable, usable where
// they are links, and announced. The host itself takes no typing either (`SeatRoot`).
// A widget Leaf seats stands as it is: its own seat draws it, live, and answers for its
// own loading and failure.
const fixedSource = (nodes: readonly SourceNode[]): readonly SourceNode[] =>
  nodes.map((node) => (typeof node === "string" ? node : fixedElement(node)));
const fixedElement = (node: SourceElement): SourceElement => {
  if (!node.opaque && upgrades(node.tag)) return node;
  const fix = node.shadow
    ? (["inert", ""] as const)
    : fixFor(node.tag, node.attrs.contenteditable);
  const attrs = fix ? Object.freeze({ ...node.attrs, [fix[0]]: fix[1] }) : node.attrs;
  if (fix?.[0] === "inert") return sealed({ ...node, attrs });
  const markup = node.markup === undefined ? undefined : fixedMarkup(node.markup);
  const children = fixedSource(node.children);
  return attrs === node.attrs &&
    markup === node.markup &&
    children.every((child, i) => child === node.children[i])
    ? node
    : sealed({ ...node, attrs, markup, children: sealed(children) });
};

type SeatDraftsKey = Readonly<{ tag: string; id: string }>;

// The words the user wrote in a widget and hasn't sent, which Leaf keeps for each verb
// the widget declares (`draft(id, verb)`), outside the nodes a failure view replaces.
const SeatDraftsFamily = UiAtom.family(
  Atom.family(({ tag, id }: SeatDraftsKey) =>
    Atom.make((get): readonly string[] =>
      id
        ? Object.keys(registry[tag]?.verbs ?? {}).flatMap((verb) => {
            const words = readActiveDraft(get, widgetDraft(id, verb))?.text;
            return words ? [words] : [];
          })
        : [],
    ).pipe(Atom.withEquality(Equal.equals)),
  ),
  { name: "leaf/SeatDrafts" },
);

// The user's drafts in a widget whose failure view stands in its place, where its own
// boxes no longer show them, each kept as written and selectable.
const SeatDrafts = Html.component({
  name: "leaf/SeatDrafts",
  props: Schema.Struct({ tag: Schema.String, id: Schema.String }),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    drafts: {
      provider: SeatDraftsFamily,
      select: (_model, props) => ({ tag: props.tag, id: props.id }),
    },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    contents(
      h,
      h.reads.drafts.flatMap((words, i) => [
        h.div.key(`says:${i}`).children("Your draft:"),
        h.pre.key(`words:${i}`).class("lf-unsent").children(words),
      ]),
    ),
});

// The view that stands in a widget's place while its module failed to load or its code
// threw: Leaf's `.lf-error` box beside the widget's authored children, so a failure never
// hides authored content. Beneath the failure it shows the drafts of the verbs the
// widget declares (`SeatDrafts`). A value the widget keeps in the tab (`Kept`), such as
// a file editor's unsaved text, waits there for the widget's next draw, which takes it
// up. The authored children stay readable, and their links usable by pointer, keyboard
// and screen reader outside inert subtrees (`fixFor`); their fields and editable boxes
// take no input that the widget's recovery would replace. It reports the failure it
// shows to the seat (`WidgetPresentation`), as the loading view reports that it stands,
// so the seat counts the widget failed for exactly as long as this view stands.
const SeatFailure = Html.component({
  name: "leaf/SeatFailure",
  props: Schema.Struct({
    tag: Schema.String,
    id: Schema.String,
    attempt: Schema.Number,
    reason: Schema.Any,
    children: SourceNodes,
  }),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    presentation: {
      provider: WidgetPresentation,
      report: (_model, props) => ({
        failed: { attempt: props.attempt, reason: props.reason },
      }),
    },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    contents(h, [
      ...drawSource(h, fixedSource(h.props.children)),
      renderFailureBox(
        h,
        { message: failureMessage(h.props.tag, h.props.reason), source: "" },
        SeatDrafts(h, { props: { tag: h.props.tag, id: h.props.id } }),
      ),
    ]),
});

// The loading view, which says it stands, so `SeatRoot` keeps the `<tag>` inert for
// exactly as long as it does: while the widget's code or first data is on its way. A
// widget whose code has arrived mounts at once and never draws it.
const SeatLoading = Html.component({
  name: "leaf/SeatLoading",
  model: Schema.Null,
  message: Schema.Never,
  slots: ["children"],
  reads: {
    presentation: { provider: WidgetPresentation, report: () => "loading" as const },
  },
}).make({ init: () => null, update: {}, view: (h) => h.slots.children });

// While a widget loads, its authored children show as written, with every view but the
// open one hidden as the loaded widget will hide them, inside the inert `<tag>`
// (`SeatRoot`).
const drawLoadingAuthored = <Msg>(
  h: Html.H<Msg>,
  node: SourceElement,
  authoredChildren: readonly SourceNode[],
  activeView: string | null | undefined,
) => {
  const memberSelector = registry[node.tag]?.views?.members;
  const children = authoredChildren.map((child) => {
    if (
      typeof child === "string" ||
      !memberSelector ||
      activeView === undefined ||
      !matchesSourceSelector(child, memberSelector)
    )
      return drawSource(h, child);
    const isOpen = activeView !== null && sourceViewMemberId(child) === activeView;
    return drawSource(h, child, {
      attrs: { "data-lf-view": "", hidden: isOpen ? undefined : "" },
    });
  });
  return SeatLoading(h, { slots: { children } });
};

// The props a widget's component reads (`widgetProps` and its declared inputs).
const widgetPropsOf = (
  ext: DerivedExternal,
  kept: Readonly<Record<string, unknown>> | undefined,
) => ({
  id: ext.node.attrs.id ?? "",
  attrs: ext.node.attrs,
  children: ext.authoredChildren,
  exhibit: Boolean(ext.node.inExhibit),
  surface: ext.scope.kind,
  scope: ext.scopeKey,
  ...(ext.state !== undefined && { state: ext.state }),
  ...(kept !== undefined && { kept }),
  ...(ext.activeView !== undefined && { activeView: ext.activeView }),
  ...ext.inputProps,
});

const SeatInnerModel = Schema.Struct({
  // The widget's key among its tries, which a retry moves on.
  attempt: Schema.Number,
  // The props the widget's code threw on, while its failure view stands for them.
  failedProps: Schema.Any,
});
type SeatInnerModel = typeof SeatInnerModel.Type;

// The seat tries a widget whose code threw again, under a new key, once the props it
// would draw differ from the props it threw on (`failedProps`). Effect UI's `onFailure`
// reports a failure of the child's own code and not of its module's load
// (`Component.lazy`), so a module that failed to load stays failed.
const retrying = (
  model: SeatInnerModel,
  failedProps: unknown,
  ext: DerivedExternal,
  kept: Readonly<Record<string, unknown>> | undefined,
): SeatInnerModel =>
  Equal.equals(failedProps, widgetPropsOf(ext, kept))
    ? { attempt: model.attempt, failedProps }
    : { attempt: model.attempt + 1, failedProps: null };

// The widget's place in the seat: its loading view, its lazily loaded component, or the
// failure view that stands for it when its module fails to load or its code throws, and
// what the seat owes the page's presentation while it draws, held as the Subscriptions
// its props issue (`makeSeatLayer`): a ticket on the seat's region while it `owes`, a
// hold on the page's rendering while it is `drawing` and for each of its `holds`, and an
// arrival while one is `arrived`. It reports `"mounted"` while it places the widget.
const SeatInner = Html.component({
  name: "leaf/SeatInner",
  props: Schema.Struct({
    ext: ExtRef,
    owes: Schema.Boolean,
    drawing: Schema.Boolean,
    holds: Schema.Array(Schema.Number),
    arrived: Schema.Boolean,
  }),
  model: SeatInnerModel,
  message: SeatInnerMsg,
  reads: {
    kept: {
      provider: SeatKeptFamily,
      select: (_m, props) => ({
        scopeKey: props.ext.scopeKey,
        tag: props.ext.node.tag,
        id: props.ext.node.attrs.id ?? "",
      }),
      onChange: () => SeatInnerMsg.Changed(),
    },
    presentation: {
      provider: WidgetPresentation,
      report: (_m, props) => (props.ext.waitingData ? null : ("mounted" as const)),
    },
  },
}).make({
  init: () => ({ attempt: 0, failedProps: null }),
  onPropsChange: (props, previous) =>
    props.ext === previous.ext ? undefined : SeatInnerMsg.Changed(),
  update: {
    Failed: ($, { props }) =>
      $.set(retrying($.model, props, $.props.ext, $.reads.kept)),
    Changed: ($) =>
      $.model.failedProps === null
        ? $
        : $.set(retrying($.model, $.model.failedProps, $.props.ext, $.reads.kept)),
    Outputs: ($, { reports }) => $.run(PublishOutputs.make({ reports })),
    Emitted: ($, { event }) => $.run(DispatchWidgetEvent.make({ event })),
  },
  subscriptions: ({ props }) => [
    Subscription.make("leaf/SeatOwes", props.owes, (owes) =>
      claiming(owes ? { ticket: true } : null),
    ),
    props.drawing && Subscription.make("leaf/SeatDrawing", claiming({ render: true })),
    ...props.holds.map((id) =>
      Subscription.make("leaf/SeatHold", id, () => claiming({ render: true })),
    ),
    props.arrived && Subscription.make("leaf/SeatArrival", claiming({ arrival: true })),
  ],
  view: (h, model) => {
    const { ext } = h.props;
    const { node, authoredChildren } = ext;
    const Widget = lazyWidgetFor(node.tag);
    const drawBody = () => {
      if (ext.waitingData) {
        void Widget.preload();
        return drawLoadingAuthored(h, node, authoredChildren, ext.activeView);
      }
      const props = widgetPropsOf(ext, h.reads.kept);
      return Widget(h, {
        key: `${node.tag}:${model.attempt}`,
        props,
        onEmit: (event: { readonly _tag: string }) => SeatInnerMsg.Emitted({ event }),
        onFailure: () => SeatInnerMsg.Failed({ props }),
        fallback: (result) =>
          result._tag === "Failure"
            ? SeatFailure(h, {
                props: {
                  tag: node.tag,
                  id: node.attrs.id ?? "",
                  attempt: model.attempt,
                  reason: Cause.squash(result.cause),
                  children: authoredChildren,
                },
              })
            : drawLoadingAuthored(h, node, authoredChildren, ext.activeView),
      });
    };
    return registry[node.tag]?.outputs
      ? WidgetOutput(h, {
          onEmit: { Reported: ({ reports }) => SeatInnerMsg.Outputs({ reports }) },
          view: drawBody,
        })
      : drawBody();
  },
});

const canRenderNow = (ext: DerivedExternal, reports: readonly PresentationReport[]) =>
  !ext.waitingData && widgetDrawn(reports) && presentedHolds(reports).length === 0;

const SeatRoot = Html.component({
  name: "leaf/SeatRoot",
  props: Schema.Struct({
    ...SeatFeature.props.fields,
    drawing: Schema.NullOr(Schema.String),
  }),
  model: SeatModel,
  message: SeatMsg,
  reads: {
    external: {
      provider: SeatExternalFamily,
      select: (model, props) => ({
        node: props.node,
        drawing: props.drawing,
        replay: model.replay,
      }),
    },
    presentation: {
      provider: WidgetPresentation,
      onChange: () => SeatMsg.PresentationChanged(),
    },
    host: {
      provider: HostMarks,
      onChange: () => SeatMsg.PresentationChanged(),
    },
  },
}).make({
  init: () => ({
    rendered: false,
    told: null,
    softFailure: null,
    replay: 0,
  }),
  update: {
    PresentationChanged: ($) => {
      const reports = $.reads.presentation;
      const failure = failureStanding(reports, $.reads.host.error);
      const tell = failure && !toldBefore($.model.told, failure) ? failure : null;
      const next = $.evolve({
        rendered:
          !failureIn(reports) &&
          ($.model.rendered || canRenderNow($.reads.external, reports)),
        told: failure && (tell ?? $.model.told),
      });
      return tell ? next.run(ReportFailure.make({ reason: tell.reason })) : next;
    },
    ExternalChanged: ($, { waitingData }) => {
      const reports = $.reads.presentation;
      const rendered =
        !waitingData &&
        !failureIn(reports) &&
        ($.model.rendered || canRenderNow($.reads.external, reports));
      return $.evolve({ rendered, softFailure: null });
    },
    Drawn: ($, { detail }) =>
      $.run(ProjectDrawn.make({ detail, sent: $.reads.external.sentReadings })),
    SoftFailed: ($, { message, source }) =>
      $.evolve({ softFailure: () => ({ message, source, ext: $.reads.external }) }),
    // A task's failure fails the widget only while the seat still holds the reading
    // the task began on.
    TaskFailed: ($, { reason, began }) =>
      began === $.reads.external
        ? $.evolve({
            softFailure: () => ({
              message: failureMessage($.props.node.tag, reason),
              source: "",
              ext: began,
            }),
          })
        : $,
    Replay: ($) => $.evolve({ replay: (n) => n + 1 }),
  },
  view: (h, model) => {
    const { node, overrides, drawing } = h.props;
    const ext = h.reads.external;
    const reports = h.reads.presentation;
    const host = h.reads.host;
    const hostError = host.error;
    const failureView = failureIn(reports) !== undefined;
    const drawn = widgetDrawn(reports);
    const box: SeatBoxPhase =
      failureView || hostError !== null
        ? "failed"
        : drawn && !ext.waitingData
          ? "settled"
          : "loading";
    const softFailure =
      activeSoftFailure(model, ext) ??
      (hostError !== null
        ? { message: failureMessage(node.tag, hostError), source: "" }
        : null);
    const status = seatStatus(model, ext, reports, hostError);
    // While the loading view stands, nothing in it takes focus or typing, which the
    // draw would replace. A failure view shown in its place stays readable and usable,
    // and takes no typing where the page around it is editable (`SeatFailure`).
    const failed = status === "failed";
    const loading = reports.includes("loading") && !failed;
    // The seat owes the page's presentation a draw while its module loads, while a
    // `HoldPresentation` holds it, and until a drawn widget is marked rendered; a
    // failure shown in the widget's place owes nothing.
    const drawingBox = box === "loading" && !failed && !ext.waitingData;
    const holds = presentedHolds(reports);
    const owes =
      drawingBox ||
      holds.length > 0 ||
      (box === "settled" && !failed && status !== "rendered");
    const seatMarks: Record<string, string | undefined> = {
      ...(loading ? { inert: "", "aria-busy": "true" } : {}),
      ...(failureView ? { contenteditable: "false" } : {}),
      "data-lf-rendered": status === "rendered" ? "" : undefined,
      "data-lf-failed": failed ? "" : undefined,
      [PAGE_PAINT_ATTRIBUTE.restated]: ext.originMarks[PAGE_PAINT_ATTRIBUTE.restated],
      [PAGE_PAINT_ATTRIBUTE.userOverride]:
        ext.originMarks[PAGE_PAINT_ATTRIBUTE.userOverride],
      [PAGE_PAINT_ATTRIBUTE.reported]: ext.originMarks[PAGE_PAINT_ATTRIBUTE.reported],
      ...(decisionFor(node.tag)
        ? { [PAGE_PAINT_ATTRIBUTE.settlement]: ext.settlement ?? undefined }
        : {}),
    };
    const externalAtom = seatExternalAtom({ node, drawing, replay: model.replay });
    const attrs = mergeSourceAttrs(node, {
      ...host.attrs,
      ...overrides?.attrs,
      ...ext.recorded,
      ...seatMarks,
    });
    if (host.style) {
      const authoredStyle = attrs.style?.trim();
      attrs.style = authoredStyle ? `${host.style};${authoredStyle}` : host.style;
    }
    const mount = SeatHostMount({
      ext,
      externalAtom,
      status,
      hasSoftFailure: softFailure !== null,
    });
    const inner = SeatInner(h, {
      key: "inner",
      props: {
        ext,
        owes,
        drawing: drawingBox,
        holds,
        arrived: reports.includes("arrived"),
      },
    });
    // Provenance the widget's view says to a listener before what it draws.
    const quiet =
      box === "settled" && ext.quietWords
        ? h.span
            .key("quiet")
            .class("lf-ui lf-quiet")
            .attr("data-lf-gen", "1")
            .children(ext.quietWords)
        : null;
    const softFailureBox = softFailure
      ? renderFailureBox(h, softFailure).key("failure")
      : null;
    // A widget its marks make a reading region's body, as a pane's body or a
    // workspace's part, holds the region from a part's own layer for as long as the
    // marks name it, beside the host's own mount.
    const region = regionArgs(attrs);
    return ReadingRegions(h, {
      view: (regions) => {
        const host = seatElementFor(node.tag)(h)
          .key(node.key)
          .ref(SeatElement)
          .attrs(attrs);
        return (region === undefined ? host : regions.region(host, region))
          .prop("lfSourceNode", node)
          .prop("lfWidgetHost", true)
          .prop("lfReading", ext)
          .onMount(mount)
          .on("drawn", (detail) => SeatMsg.Drawn({ detail }))
          .children(quiet, inner, softFailureBox);
      },
    });
  },
});

const SeatedRoot = Component.provide(SeatRoot, {
  key: ({ node, drawing }) => seatKey(node, drawing),
  layer: (key) => makeSeatLayer(key),
});

/** Shared `Seat` component rendered by `drawNodes` for every declared widget tag. */
const Seat = Html.component({
  name: "leaf/Seat",
  props: SeatFeature.props,
  model: Schema.Null,
  message: Schema.Never,
  reads: { drawing: { provider: DrawingScope, optional: true } },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const drawing = h.reads.drawing ?? null;
    const { id, tag, scope } = seatIdentity(h.props.node, drawing);
    return WidgetPresentation(h, {
      key: `${scopeKeyOf(scope)}:${tag}:${id}:${h.props.node.key}`,
      view: () =>
        HostMarks(h, {
          key: "host",
          props: { tag },
          view: () =>
            SeatedRoot(h, {
              key: "seat",
              props: {
                node: h.props.node,
                overrides: h.props.overrides,
                drawing,
              },
            }),
        }),
    });
  },
});

/** Document layer providing `SeatFeature` and `SeatFlush` to page and chrome roots.
 *  A seat's Subscriptions run on the Scheduler of the context this layer is built in,
 *  not of the root that draws the seat, so the layer brings Effect UI's sync Scheduler
 *  rather than the document's async one: a seat that owes the page a draw claims its
 *  region in the task that drew it, before data delivery or presentation reads the
 *  region (`makeSeatLayer`). */
export const seatLayer = Layer.merge(
  SeatFeature.toLayer(Seat),
  Layer.succeed(SeatFlush, createSeatFocusHook),
).pipe(Layer.provide(Layer.succeed(Scheduler.Scheduler, syncScheduler)));

// Document-level adapter for the Web Components `pending-task` protocol: routes events
// bubbling from inside a mounted `Seat` into that Seat's single `widget:${id}:render`
// readiness gate, and holds an element-scoped region for undeclared custom elements,
// non-module widgets, and `lf-sample` frames outside a Seat.
type UnseatedTaskState = {
  readonly holds: HoldMap;
  handle: ReturnType<typeof attachApplicationPresentation> | null;
  readonly regionName: string;
};
const unseatedTasks = new WeakMap<Element, UnseatedTaskState>();
let unseatedRegions = 0;

function handlePendingTask(event: PendingTaskEvent) {
  const path = event.composedPath();
  for (const node of path) {
    if (!(node instanceof Element) || !isWidgetHost(node)) continue;
    // A task begins on the reading the seat's last commit drew on `<tag>`, which the
    // args its Mount last heard may not carry yet: a widget's own Mount starts a task
    // in the commit that draws a new reading.
    const began = node.lfReading as DerivedExternal;
    const seat = liveSeats.get(node);
    if (seat) return seat.holdPendingTask(event.complete, began);
    let early = earlyPendingTasks.get(node);
    if (!early) earlyPendingTasks.set(node, (early = new Map()));
    early.set(event.complete, began);
    return;
  }
  const owner =
    path.find(
      (node): node is Element =>
        node instanceof Element &&
        Boolean(widgetDescriptorFor({ id: node.id, tag: node.localName })),
    ) ?? (path[0] instanceof Element ? path[0] : null);
  if (!owner) return;
  let entry = unseatedTasks.get(owner);
  if (!entry) {
    const descriptor = widgetDescriptorFor({ id: owner.id, tag: owner.localName });
    const regionName =
      descriptor && !owner.matches("[data-lf-exhibit] *")
        ? widgetRegion(
            descriptor.id,
            owner.closest(MESSAGE_BODY) ? String(++unseatedRegions) : null,
          )
        : `element:${owner.localName}:drawing:${++unseatedRegions}`;
    entry = { holds: new Map(), handle: null, regionName };
    unseatedTasks.set(owner, entry);
    const current = entry;
    watchOwner(owner, {
      connect() {
        for (const [promise, release] of current.holds)
          if (!release) current.holds.set(promise, holdRendering());
        if (current.holds.size && !current.handle) {
          current.handle = attachApplicationPresentation(current.regionName);
          current.handle
            .present((reason) => showFailure(owner, reason))
            .resolve(Promise.all(current.holds.keys()));
        }
      },
      disconnect() {
        current.handle?.disconnect();
        current.handle = null;
        for (const [promise, release] of current.holds) {
          release?.("cancel");
          current.holds.set(promise, null);
        }
      },
    });
  }
  // Each later `Promise.all` over the holds asks this promise, not the task, so a lazy
  // thenable, which starts its work each time it is asked, runs once.
  const complete = Promise.resolve(event.complete);
  if (entry.holds.has(complete)) return;
  entry.holds.set(complete, owner.isConnected ? holdRendering() : null);
  const done = () => {
    entry.holds.get(complete)?.(owner.isConnected ? "settle" : "cancel");
    entry.holds.delete(complete);
  };
  complete.then(done, done);
  if (owner.isConnected) {
    entry.handle ??= attachApplicationPresentation(entry.regionName);
    entry.handle
      .present((reason) => showFailure(owner, reason))
      .resolve(Promise.all(entry.holds.keys()));
  }
}

document.addEventListener(PENDING_TASK, handlePendingTask);
