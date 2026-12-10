/* Leaf page widget `Seat` host installed on `AuthoredTree` (`readings/authored-tree.ts`).

   Every declared tag with a widget module renders through one shared `Seat`:
   - Draws the outer `<tag>` once on first render (with authored attributes, declared
     registry marks, `.prop("lfSourceNode", node)`, `.prop("lfWidgetHost", true)`, and a
     per-seat scoped Layer providing `LeafServices`, `PresentationHost`, and `SeatHost`).
   - Reads external state (`WidgetState`, `Views`, dynamic `source=` / `reference=`
     inputs, `content: data` `value`, provenance quiet words, and declared scalar/decision
     host attributes) through `SeatExternalFamily` (`UiAtom.family`), and reads declared
     scoped `Kept` keys separately in `SeatInner` through `SeatKeptFamily` so `Kept.set`
     updates never re-render `<tag>` or touch focus.
   - Loads `/widgets/<tag>.js` lazily via Effect UI `Component.lazy` (showing `inert`
     authored children while waiting for the module or initial page data, and Leaf's
     failure box beside authored children on load, input, or render failure).
   - Keeps per-seat lifecycle (`box`, `rendered`, `failureCause`, `softFailure`, `replay`)
     in `SeatRoot`'s Effect UI Model; acquires and disposes host resources inside
     post-commit `SeatHostMount`; notifies `decl.visual` widgets with `lf-layout` after
     commit; and preserves `[data-lf-datum]` focus deepest-first through one tree-level
     `Renderer.onFlush` hook (`setSeatFlushFactory`).

   Loaded only by Leaf's browser entry (`browser/leaf.ts`). */
import {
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
  Queue,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { holdRendering } from "../base/rendering.js";
import { share } from "../base/snapshot.js";
import { readAtom } from "../base/state-atom.js";
import { isWidgetHost, MESSAGE_BODY } from "../base/ui-marks.js";
import { drawingWidget } from "../base/widget-roots.js";
import { watchOwner } from "../dom/arrivals.js";
import { focused, getLastLocation, heldByLabel } from "../dom/focus.js";
import { holdFocus } from "../dom/focus-holds.js";
import { deepFocus } from "../dom/focus-targets.js";
import { contents, strictRef } from "../lib/effect-helpers.js";
import { failSoft, placesFailure, reportFailure, showFailure } from "../lib/failure.js";
import { PENDING_TASK, type PendingTaskEvent } from "../lib/pending-task.js";
import { layoutChanged } from "../lib/widget-events.js";
import {
  drawSource,
  mergeSourceAttrs,
  sealed,
  setSeatFlushFactory,
  setSeatRenderer,
  sourceDataBody,
  SourceElementRef,
  type DrawOverrides,
  type SeatFlushHook,
  type SourceElement,
  type SourceNode,
} from "../readings/authored-tree.js";
import { Adopt, afterDraw } from "../readings/effect-root.js";
import {
  DispatchWidgetEvent,
  DrawingScope,
  FailedMount,
  PresentationHost,
  renderFailureWithAuthored,
  WidgetOutput,
} from "../readings/widget-primitives.js";
import { projectionOriginsAtom } from "../records/projection/authored.js";
import { projectMarked } from "../records/projection/data.js";
import { releaseThreadSeats } from "../records/thread/surfaces.js";
import {
  initialViewId,
  matchesSourceSelector,
  readActiveView,
  sourceViewMemberId,
} from "../records/views.js";
import { widgetDescriptor } from "../records/widget-descriptors.js";
import { lazyWidgetFor } from "../records/widget-loader.js";
import {
  bindingAttributes,
  decisionFor,
  registry,
  type InputDeclaration,
} from "../state/registry.js";
import {
  attachApplicationPresentation,
  attachWidgetPresentation,
  presentDocument,
  reportPresentationError,
  widgetRegion,
} from "../state/semantic-state.js";
import { readKeptMembers } from "../state/tab-store.js";
import {
  mountOutputProducer,
  PAGE_OUTPUT_SCOPE,
  scopeKeyOf,
  widgetMetaAtom,
  type OutputScope,
} from "../state/widget-output.js";
import { widgetStateWith } from "../state/widget-reading.js";
import type { WidgetState } from "../../types/domain.js";
import {
  awaitsDataAttrs,
  bindsInputAttrs,
  joinDataDelivery,
  seatInputReader,
  suppliedSnapshot,
  type DataSnapshot,
} from "./data.js";
import { leafServicesLayer } from "./leaf-services.js";

const SeatBoxPhaseSchema = Schema.Literals([
  "loading",
  "mounting",
  "settled",
  "failed",
]);
type SeatBoxPhase = typeof SeatBoxPhaseSchema.Type;
const SeatStatusSchema = Schema.Literals(["loading", "rendered", "failed"]);
type SeatStatus = typeof SeatStatusSchema.Type;
type HoldMap = Map<PromiseLike<unknown>, ReturnType<typeof holdRendering> | null>;
type PrimitiveHistory = Map<
  string,
  { snapshot: DataSnapshot | null; primitives: Map<unknown, DataSnapshot | null> }
>;
type LiveSeat = {
  readonly holdPendingTask: (complete: PromiseLike<unknown>) => void;
  readonly replay: () => Promise<void>;
  readonly externalChanged: () => boolean;
  readonly isRendered: () => boolean;
};

const liveSeats = new WeakMap<Element, LiveSeat>();
// PendingTaskEvents dispatched by a child mount in the same `tree.committed` pass
// before the parent `<tag>`'s post-commit `SeatHostMount` registers in `liveSeats`.
const earlyPendingTasks = new WeakMap<Element, Set<PromiseLike<unknown>>>();
let seatRegions = 0;

/** Force a connected `Seat` to re-render with a fresh shallow copy of `state` so
 *  render-gate idempotence checks verify widgets do not mutate or accumulate across draws. */
export function replaySeat(host: Element): Promise<void> | null {
  return liveSeats.get(host)?.replay() ?? null;
}

// ---------- Derived external + kept atom families ----------

type BoundInputEntry = Readonly<{
  property: string;
  bound: boolean;
  atom: Atom.Atom<ReturnType<ReturnType<typeof seatInputReader>>> | null;
}>;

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
  primitiveSnapshots: readonly (readonly [string, unknown, DataSnapshot | null])[];
  inputError: unknown;
  waitingData: boolean;
  quietWords: string;
}>;

const originsByUnitAtom = Atom.make((get) => {
  const byUnit = new Map<string, { page: string[]; message: string[] }>();
  for (const { unit, origin } of get(projectionOriginsAtom)) {
    let bucket = byUnit.get(unit);
    if (!bucket) byUnit.set(unit, (bucket = { page: [], message: [] }));
    if (origin === "restated") {
      bucket.page.push("rewritten since the decision");
      bucket.message.push("rewritten since the decision");
    } else if (origin === "user") bucket.page.push("my change");
    else if (origin === "reported") bucket.page.push("reported state");
  }
  return new Map(
    [...byUnit].map(([unit, b]) => [
      unit,
      { page: b.page.join(", "), message: b.message.join(", ") },
    ]),
  );
});

const unitQuietWordsAtom = Atom.family((key: string) => {
  const sep = key.indexOf(":");
  const surface = key.slice(0, sep) as "page" | "message";
  const id = key.slice(sep + 1);
  return Atom.make((get) => get(originsByUnitAtom).get(id)?.[surface] ?? "");
});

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

// Per-(scope, seatKey, tag, input, binding) reader atoms so revisions preserving binding
// attributes keep their `structuredClone` cache while distinct seats stay isolated and
// departed seats are reclaimed by `Atom.family`'s `WeakRef` table.
type SeatInputKey = Readonly<{
  scope: OutputScope;
  seatKey: string;
  tag: string;
  input: string;
  attrs: Readonly<Record<string, string>>;
}>;

const seatInputAtom = Atom.family(({ scope, tag, input, attrs }: SeatInputKey) => {
  const reader = seatInputReader(tag, scope, attrs, input);
  return Atom.make((get) => reader(get));
});

const boundInputsFor = (
  node: SourceElement,
  outputScope: OutputScope,
): readonly BoundInputEntry[] => {
  const inputs = registry[node.tag]?.inputs;
  if (!inputs) return [];
  const entries: BoundInputEntry[] = [];
  for (const [input, decl] of Object.entries<InputDeclaration>(inputs)) {
    if (!decl.property) continue;
    const bound = bindsInputAttrs(node.attrs, decl);
    const attrs: Record<string, string> = {};
    if (bound) {
      for (const attr of bindingAttributes(decl)) {
        const value = node.attrs[attr];
        if (value) attrs[attr] = value;
      }
    }
    entries.push({
      property: decl.property,
      bound,
      atom: bound
        ? seatInputAtom({
            scope: outputScope,
            seatKey: node.key,
            tag: node.tag,
            input,
            attrs,
          })
        : null,
    });
  }
  return entries;
};

type SeatExternalKey = Readonly<{
  node: SourceElement;
  drawing: string | null;
  replay: number;
}>;

const seatExternalAtom = Atom.family(
  ({ node, drawing, replay }: SeatExternalKey): Atom.Atom<DerivedExternal> => {
    const tag = node.tag;
    const id = node.attrs.id ?? "";
    const decl = registry[tag];
    const scope: OutputScope = node.scope ?? PAGE_OUTPUT_SCOPE;
    const outputScope: OutputScope =
      scope.kind === "message" && drawing
        ? Object.freeze({ ...scope, drawing })
        : scope;
    const scopeKey = scopeKeyOf(scope);
    const boundInputs = boundInputsFor(node, outputScope);
    const dataBody = decl?.content === "data" ? sourceDataBody(node) : null;

    // Structural equality keeps the reference `Seat` holds as its current snapshot when a
    // recomputation changes nothing, so `externalChanged()` reports only a real change.
    return Atom.make((get): DerivedExternal => {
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
      const primitiveSnapshots: (readonly [string, unknown, DataSnapshot | null])[] =
        [];
      let inputError: unknown = null;
      for (const entry of boundInputs) {
        if (!entry.bound || !entry.atom) continue;
        const read = get(entry.atom);
        if (!read.ok) {
          inputError ??= read.error;
          continue;
        }
        const value = read.snapshot ? read.snapshot.value : null;
        if (value !== null && typeof value === "object") Equal.byReferenceUnsafe(value);
        inputProps[entry.property] = value;
        primitiveSnapshots.push([entry.property, value, read.snapshot]);
      }
      if (dataBody !== null && inputProps.value === undefined)
        inputProps.value = dataBody;

      const quietWords =
        id && (decl?.verbs || decl?.owners?.length)
          ? get(unitQuietWordsAtom(`${scope.kind}:${id}`))
          : "";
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
        primitiveSnapshots,
        inputError,
        waitingData,
        quietWords,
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

setSeatFlushFactory(createSeatFocusHook);

// ---------- Drawn provenance projection ----------

function recordPrimitives(
  history: PrimitiveHistory,
  entries: readonly (readonly [string, unknown, DataSnapshot | null])[],
) {
  for (const [property, value, snapshot] of entries) {
    const primitives = history.get(property)?.primitives ?? new Map();
    if (value !== null && typeof value !== "object") {
      primitives.delete(value);
      primitives.set(value, snapshot);
    }
    history.set(property, { snapshot, primitives });
  }
}

function projectDrawn(
  host: Element,
  detail: Record<string, unknown>,
  inputs: readonly BoundInputEntry[],
  history: PrimitiveHistory,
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
  const { property, bound } = entry;
  const value = detail[property];
  let snapshot: DataSnapshot | null | undefined;
  if (!bound || value === null) snapshot = null;
  else if (typeof value === "object") snapshot = suppliedSnapshot(value);
  else {
    const primitives = history.get(property)?.primitives;
    if (primitives?.has(value)) {
      for (const candidate of primitives.keys()) {
        if (candidate === value) break;
        primitives.delete(candidate);
      }
      snapshot = primitives.get(value) ?? null;
    }
  }
  if (snapshot === undefined) {
    throw new Error(
      `<${host.localName} id=${host.id}> drew a ${property} Leaf did not set`,
    );
  }
  projectMarked(host, snapshot);
}

// ---------- Per-seat service, host mount, and components ----------

type SeatBinding = Readonly<{
  host: Element;
  hold: (complete: PromiseLike<unknown>) => void;
  holdCount: () => number;
  publishOutputs: (reports: readonly unknown[]) => void;
  handleDrawn: (
    detail: Record<string, unknown>,
    sent: DerivedExternal["primitiveSnapshots"],
  ) => void;
}>;

type SeatHostService = {
  readonly attach: (binding: SeatBinding) => () => void;
};

class SeatHost extends Context.Service<SeatHost, SeatHostService>()("leaf/SeatHost") {}

class SettleBox extends Command.Service<SettleBox>()("leaf/SeatSettle", {
  args: {},
  mode: "switch",
  success: Schema.Number,
}) {}

class PublishOutputs extends Command.Service<PublishOutputs>()(
  "leaf/SeatPublishOutputs",
  { args: { reports: Schema.Array(Schema.Any) } },
) {}

class ProjectDrawn extends Command.Service<ProjectDrawn>()("leaf/SeatProjectDrawn", {
  args: { detail: Schema.Any, sent: Schema.Any },
}) {}

const makeSeatLayer = () => {
  let bound: SeatBinding | null = null;
  const queuedHolds = new Set<PromiseLike<unknown>>();

  const service: SeatHostService = {
    attach: (binding) => {
      bound = binding;
      for (const complete of queuedHolds) binding.hold(complete);
      queuedHolds.clear();
      return () => {
        if (bound === binding) bound = null;
        queuedHolds.clear();
      };
    },
  };

  return Layer.mergeAll(
    Layer.succeed(SeatHost, service),
    leafServicesLayer(() => bound?.host ?? null),
    Layer.succeed(PresentationHost, ({ complete }: { complete: unknown }) =>
      Effect.sync(() => {
        const promise = complete as PromiseLike<unknown>;
        if (bound) bound.hold(promise);
        else queuedHolds.add(promise);
      }),
    ),
    // Settle after the current draw and child subscription startup (`HoldPresentation`)
    // have finished, returning the live hold count at that point.
    SettleBox.toLayer(() =>
      Effect.promise(() =>
        afterDraw(() => (bound ? bound.holdCount() : queuedHolds.size)),
      ),
    ),
    PublishOutputs.toLayer(({ reports }) =>
      Effect.sync(() => {
        bound?.publishOutputs(reports);
      }),
    ),
    ProjectDrawn.toLayer(({ detail, sent }) =>
      Effect.sync(() => {
        bound?.handleDrawn(
          detail && typeof detail === "object"
            ? (detail as Record<string, unknown>)
            : {},
          sent as DerivedExternal["primitiveSnapshots"],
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
  );
};

const objRef = <T>() =>
  strictRef<T>((v): v is T => typeof v === "object" && v !== null);
const ExtRef = objRef<DerivedExternal>();
const AtomRef = objRef<Atom.Atom<DerivedExternal>>();
const OverridesRef = strictRef<DrawOverrides | undefined>(
  (v): v is DrawOverrides | undefined => v === undefined || typeof v === "object",
);
const SoftFailureBoxRef = strictRef<HTMLDivElement>(
  (v): v is HTMLDivElement => v instanceof Element,
);
const SoftFailureRef = Schema.NullOr(SoftFailureBoxRef);
const SoftFailureRecord = Schema.NullOr(
  Schema.Struct({ box: SoftFailureBoxRef, ext: ExtRef }),
);

const SeatMsg = UiSchema.TaggedEnum({
  BoxMounted: {},
  BoxSettled: { openHolds: Schema.Number },
  BoxFailed: { cause: Schema.Any },
  ExternalChanged: {
    waitingData: Schema.Boolean,
    hasInputError: Schema.Boolean,
  },
  HoldsCleared: {},
  Drawn: { detail: Schema.Any },
  SoftFailed: { box: SoftFailureBoxRef },
  Replay: {},
});

const SeatInnerMsg = UiSchema.TaggedEnum({
  Mounted: {},
  Failed: { cause: Schema.Any },
  Outputs: { reports: Schema.Array(Schema.Any) },
});

const SeatInnerEvent = UiSchema.TaggedEnum({
  Mounted: {},
  Failed: { cause: Schema.Any },
});

const SeatModel = Schema.Struct({
  box: SeatBoxPhaseSchema,
  rendered: Schema.Boolean,
  failureCause: Schema.Any,
  softFailure: SoftFailureRecord,
  replay: Schema.Number,
});
type SeatModel = typeof SeatModel.Type;

const activeSoftFailure = (
  model: SeatModel,
  ext: DerivedExternal,
): HTMLDivElement | null =>
  model.softFailure && model.softFailure.ext === ext ? model.softFailure.box : null;

const seatStatus = (model: SeatModel, ext: DerivedExternal): SeatStatus =>
  activeSoftFailure(model, ext) || model.box === "failed" || ext.inputError !== null
    ? "failed"
    : ext.waitingData
      ? "loading"
      : model.rendered
        ? "rendered"
        : "loading";

// Custom element bindings per widget tag so `drawn` events attach declaratively during
// element creation, before any child mount runs.
const makeSeatElement = (tag: string) =>
  Html.customElement({
    tag: tag as `${string}-${string}`,
    properties: { lfSourceNode: Schema.Any, lfWidgetHost: Schema.Boolean },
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

// Post-commit mount on `<tag>` acquiring and disposing host-backed Seat resources
// (presentation tickets, rendering holds, data delivery, output publication, and failure
// placement) in one scope driven by `SeatRoot`'s Model and external state.
const SeatHostMount = Mount.makeStream(
  "leaf/SeatHost",
  {
    args: {
      ext: ExtRef,
      externalAtom: AtomRef,
      drawing: Schema.NullOr(Schema.String),
      box: SeatBoxPhaseSchema,
      status: SeatStatusSchema,
      failureCause: Schema.Any,
      softFailure: SoftFailureRef,
    },
  },
  (hostNode: unknown, initial, changes) =>
    Stream.callback<typeof SeatMsg.Type, never, SeatHost>((queue) =>
      Effect.gen(function* () {
        const seatHost = yield* SeatHost;
        const activeHost = hostNode as Element;
        const emit = (msg: typeof SeatMsg.Type) => Queue.offerUnsafe(queue, msg);
        const { drawing } = initial;
        let currentExt = initial.ext;
        let latestAtom = initial.externalAtom;
        let currentBox: SeatBoxPhase = initial.box;
        let currentStatus: SeatStatus = initial.status;
        let currentSoftFailure: HTMLDivElement | null = initial.softFailure;
        let placedSoftFailure: HTMLDivElement | null = initial.softFailure;
        let disposed = false;
        let ownerConnected = false;
        let reportedError: unknown = null;
        let lastOutputs: Readonly<Record<string, unknown>> | null = null;
        let producer: ReturnType<typeof mountOutputProducer> | null = null;
        let renderRegion: ReturnType<typeof attachWidgetPresentation> | null = null;
        let activeTicket: ReturnType<
          ReturnType<typeof attachWidgetPresentation>["present"]
        > | null = null;
        let readyHold: ReturnType<typeof holdRendering> | null = null;
        let pendingPublish = 0;
        const openHolds = new Set<PromiseLike<unknown>>();
        const producerHolds: HoldMap = new Map();
        const sentPrimitives: PrimitiveHistory = new Map();

        const initialNode = initial.ext.node;
        const initialId = initialNode.attrs.id ?? "";
        const decl = registry[initialNode.tag];
        const hasInputs = Boolean(decl?.inputs && Object.keys(decl.inputs).length > 0);
        const namedWidget = !initialNode.inExhibit && Boolean(initialId);
        const regionName = namedWidget
          ? widgetRegion(initialId, drawing)
          : `seat:${initialNode.tag}:${++seatRegions}`;

        const stageRenderTicket = () => {
          if (renderRegion && !activeTicket) activeTicket = renderRegion.present();
        };

        const syncReadiness = () => {
          if (disposed) return;
          // Each open hold, a `PendingTaskEvent`'s or a `HoldPresentation`'s, holds
          // rendering readiness of its own (`base/rendering.js`), so only the input that
          // began it owns its landing; `readyHold` holds the box's own drawing alone.
          for (const [complete, release] of producerHolds) {
            if (openHolds.has(complete)) continue;
            producerHolds.delete(complete);
            release?.(activeHost.isConnected ? "settle" : "cancel");
          }
          for (const complete of openHolds)
            if (!producerHolds.has(complete))
              producerHolds.set(complete, ownerConnected ? holdRendering() : null);
          const failed =
            currentBox === "failed" ||
            currentExt.inputError !== null ||
            currentSoftFailure !== null;
          const drawingBox =
            currentBox !== "settled" && !currentExt.waitingData && !failed;
          if (drawingBox || openHolds.size > 0 || pendingPublish > 0) {
            if (ownerConnected) {
              if (drawingBox) readyHold ??= holdRendering();
              stageRenderTicket();
            }
            if (drawingBox) return;
            const release = readyHold;
            readyHold = null;
            release?.(activeHost.isConnected ? "settle" : "cancel");
            return;
          }
          // Wait until `SeatRoot` has committed `data-lf-rendered` before settling the
          // render ticket when the box is ready to render.
          if (currentBox === "settled" && !failed && !currentExt.waitingData) {
            if (currentStatus !== "rendered") return;
          }
          const ticket = activeTicket;
          activeTicket = null;
          const release = readyHold;
          readyHold = null;
          ticket?.resolve(undefined);
          // A promise reaction can precede the observer delivering the host's departure.
          release?.(activeHost.isConnected ? "settle" : "cancel");
        };

        // Report each failure once until the seat next draws: an input error is heard
        // again with each reading that still carries it, and a retried draw can fail
        // with the reason it failed with before.
        const reportOnce = (cause: unknown) => {
          const reason = Cause.isCause(cause) ? Cause.squash(cause) : cause;
          if (reason === reportedError) return;
          reportedError = reason;
          releaseThreadSeats(activeHost);
          reportFailure(activeHost, reason);
        };

        const holdPresentation = (complete: PromiseLike<unknown>) => {
          if (disposed || openHolds.has(complete)) return;
          openHolds.add(complete);
          syncReadiness();
          const release = () => {
            if (!openHolds.delete(complete)) return;
            if (openHolds.size === 0) emit(SeatMsg.HoldsCleared());
            syncReadiness();
          };
          Promise.resolve(complete).then(release, release);
        };

        const holdPendingTask = (complete: PromiseLike<unknown>) => {
          if (disposed || openHolds.has(complete)) return;
          const startedExt = currentExt;
          openHolds.add(complete);
          syncReadiness();
          const finish = (failed?: { readonly reason: unknown }) => {
            if (!openHolds.delete(complete)) return;
            if (failed && !disposed) {
              if (startedExt === currentExt) showFailure(activeHost, failed.reason);
              reportPresentationError(failed.reason);
            }
            if (openHolds.size === 0) emit(SeatMsg.HoldsCleared());
            syncReadiness();
          };
          Promise.resolve(complete).then(
            () => finish(),
            (reason) => finish({ reason }),
          );
        };

        const publishOutputs = (reports: readonly unknown[]) => {
          if (disposed) return;
          const id = currentExt.node.attrs.id ?? "";
          if (!id) return;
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
          const next = share(lastOutputs, merged);
          if (next === lastOutputs) return;
          lastOutputs = next;
          producer.publish(next);
          for (const capture of activeOutputCaptures) capture();
          // Keep the producer's presentation region open through the consumer flush that
          // `producer.publish` just queued so data-delivery readiness includes derived
          // consumers' own asynchronous work.
          pendingPublish++;
          syncReadiness();
          void afterDraw(() => {
            pendingPublish--;
            syncReadiness();
          });
        };

        const handleDrawn = (
          detail: Record<string, unknown>,
          sent: DerivedExternal["primitiveSnapshots"],
        ) => {
          if (disposed || !hasInputs) return;
          // The widget can report a draw of the inputs this commit gave it before the
          // post-commit `changes` stream below has recorded them.
          recordPrimitives(sentPrimitives, sent);
          try {
            projectDrawn(activeHost, detail, currentExt.boundInputs, sentPrimitives);
          } catch (error) {
            if (!disposed) failSoft(activeHost, error);
          }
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
                return next !== currentExt && !next.waitingData && !next.inputError;
              },
              isRendered: () => currentStatus === "rendered",
            });
            placesFailure(activeHost, (box) => {
              placedSoftFailure?.remove();
              placedSoftFailure = box;
              activeHost.append(box);
              emit(SeatMsg.SoftFailed({ box }));
              return true;
            });
            const stopOwner = watchOwner(activeHost, {
              connect() {
                ownerConnected = true;
                for (const [task, release] of producerHolds)
                  if (!release) producerHolds.set(task, holdRendering());
                renderRegion ??= namedWidget
                  ? attachWidgetPresentation(initialId, drawing)
                  : attachApplicationPresentation(regionName);
                stageRenderTicket();
                syncReadiness();
              },
              disconnect() {
                ownerConnected = false;
                const ticket = activeTicket;
                activeTicket = null;
                ticket?.resolve(undefined);
                renderRegion?.disconnect();
                renderRegion = null;
                readyHold?.("cancel");
                readyHold = null;
                for (const [task, release] of producerHolds) {
                  release?.("cancel");
                  producerHolds.set(task, null);
                }
              },
            });
            const leaveData = hasInputs ? joinDataDelivery(regionName) : null;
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
              hold: holdPresentation,
              holdCount: () => openHolds.size,
              publishOutputs,
              handleDrawn,
            });
            const early = earlyPendingTasks.get(activeHost);
            if (early) {
              earlyPendingTasks.delete(activeHost);
              for (const complete of early) holdPendingTask(complete);
            }
            return { stopOwner, leaveData, detach };
          }),
          ({ stopOwner, leaveData, detach }) =>
            Effect.sync(() => {
              disposed = true;
              placedSoftFailure?.remove();
              placedSoftFailure = null;
              currentSoftFailure?.remove();
              detach();
              liveSeats.delete(activeHost);
              earlyPendingTasks.delete(activeHost);
              openHolds.clear();
              for (const release of producerHolds.values()) release?.("cancel");
              producerHolds.clear();
              leaveData?.();
              producer?.release();
              producer = null;
              stopOwner();
            }),
        );

        let seenFirst = false;
        yield* Stream.runForEach(
          changes,
          ({ ext, externalAtom, box, status, failureCause, softFailure }) =>
            Effect.sync(() => {
              const prevExt = currentExt;
              const prevBox = currentBox;
              const prevSoftFailure = currentSoftFailure;
              currentExt = ext;
              latestAtom = externalAtom;
              currentBox = box;
              currentStatus = status;
              currentSoftFailure = softFailure;
              if (prevSoftFailure && prevSoftFailure !== softFailure) {
                prevSoftFailure.remove();
                if (placedSoftFailure === prevSoftFailure) placedSoftFailure = null;
              }
              if (seenFirst && ext !== prevExt) {
                if (softFailure === null && placedSoftFailure) {
                  placedSoftFailure.remove();
                  placedSoftFailure = null;
                }
                if (
                  ext.waitingData ||
                  ext.inputError !== null ||
                  prevSoftFailure !== null
                ) {
                  emit(
                    SeatMsg.ExternalChanged({
                      waitingData: ext.waitingData,
                      hasInputError: ext.inputError !== null,
                    }),
                  );
                }
              }
              recordPrimitives(sentPrimitives, ext.primitiveSnapshots);
              if (status === "rendered") reportedError = null;
              if (ext.inputError !== null) reportOnce(ext.inputError);
              else if (box === "failed" && failureCause !== null)
                reportOnce(failureCause);
              if (
                prevBox !== "settled" &&
                box === "settled" &&
                !ext.waitingData &&
                ext.inputError === null
              ) {
                void presentDocument();
                if (decl?.visual && activeHost.isConnected) layoutChanged(activeHost);
              } else if (seenFirst && ext !== prevExt) {
                if (decl?.visual && activeHost.isConnected) layoutChanged(activeHost);
              }
              seenFirst = true;
              syncReadiness();
            }),
        );
      }),
    ),
);

// While a widget loads, its authored children stand inert, with every view but the
// open one hidden as the loaded widget will hide them.
const drawInertAuthored = <Msg>(
  h: Html.H<Msg>,
  node: SourceElement,
  authoredChildren: readonly SourceNode[],
  activeView: string | null | undefined,
) => {
  const memberSelector = registry[node.tag]?.views?.members;
  return contents(
    h,
    authoredChildren.map((child) => {
      if (typeof child === "string") return drawSource(h, child);
      const isMember =
        memberSelector &&
        activeView !== undefined &&
        matchesSourceSelector(child, memberSelector);
      if (!isMember) return drawSource(h, child, { attrs: { inert: "" } });
      const isOpen = activeView !== null && sourceViewMemberId(child) === activeView;
      return drawSource(h, child, {
        attrs: { "data-lf-view": "", hidden: isOpen ? undefined : "", inert: "" },
      });
    }),
  );
};

const SeatInner = Html.component({
  name: "leaf/SeatInner",
  props: Schema.Struct({ ext: ExtRef }),
  model: Schema.Null,
  message: SeatInnerMsg,
  events: SeatInnerEvent,
  reads: {
    kept: {
      provider: SeatKeptFamily,
      select: (_m, props) => ({
        scopeKey: props.ext.scopeKey,
        tag: props.ext.node.tag,
        id: props.ext.node.attrs.id ?? "",
      }),
    },
  },
}).make({
  init: () => null,
  update: {
    Mounted: ($) => $.emit(SeatInnerEvent.Mounted()),
    Failed: ($, { cause }) => $.emit(SeatInnerEvent.Failed({ cause })),
    Outputs: ($, { reports }) => $.run(PublishOutputs.make({ reports })),
  },
  view: (h) => {
    const { ext } = h.props;
    const { node, authoredChildren } = ext;
    if (ext.inputError !== null)
      return renderFailureWithAuthored(h, node.tag, ext.inputError, authoredChildren);
    const Target = lazyWidgetFor(node.tag);
    const drawBody = () => {
      if (ext.waitingData) {
        void Target.preload().catch(() => {});
        return drawInertAuthored(h, node, authoredChildren, ext.activeView);
      }
      const kept = h.reads.kept;
      return Target(h, {
        key: node.tag,
        props: {
          innerProps: {
            id: node.attrs.id ?? "",
            attrs: node.attrs,
            children: authoredChildren,
            exhibit: Boolean(node.inExhibit),
            surface: ext.scope.kind,
            scope: ext.scopeKey,
            ...(ext.state !== undefined && { state: ext.state }),
            ...(kept !== undefined && { kept }),
            ...(ext.activeView !== undefined && { activeView: ext.activeView }),
            ...ext.inputProps,
          },
          quietWords: ext.quietWords,
          authoredChildren,
        },
        onEmit: {
          Mounted: () => SeatInnerMsg.Mounted(),
          Failed: ({ cause }) => SeatInnerMsg.Failed({ cause }),
        },
        fallback: (result) =>
          result._tag === "Failure"
            ? renderFailureWithAuthored(
                h,
                node.tag,
                result.cause,
                authoredChildren,
                FailedMount({ cause: result.cause }),
              )
            : drawInertAuthored(h, node, authoredChildren, ext.activeView),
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

const SeatRoot = Html.component({
  name: "leaf/SeatRoot",
  props: Schema.Struct({
    node: SourceElementRef,
    overrides: OverridesRef,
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
  },
}).make({
  init: () => ({
    box: "loading" as const,
    rendered: false,
    failureCause: null,
    softFailure: null,
    replay: 0,
  }),
  update: {
    BoxMounted: ($) =>
      $.evolve({
        box: () => "mounting" as const,
        failureCause: () => null,
      }).run(
        SettleBox.make({}).pipe(
          Command.map((openHolds) => SeatMsg.BoxSettled({ openHolds })),
        ),
      ),
    BoxSettled: ($, { openHolds }) => {
      if ($.model.box !== "mounting") return $;
      const ext = $.reads.external;
      const canRender =
        !ext.waitingData &&
        ext.inputError === null &&
        activeSoftFailure($.model, ext) === null &&
        openHolds === 0;
      return $.evolve({
        box: () => "settled" as const,
        rendered: (was) => was || canRender,
      });
    },
    BoxFailed: ($, { cause }) =>
      $.evolve({
        box: () => "failed" as const,
        rendered: () => false,
        failureCause: () => cause,
      }),
    ExternalChanged: ($, { waitingData, hasInputError }) => {
      if (waitingData) {
        return $.evolve({
          box: () => "loading" as const,
          rendered: () => false,
          softFailure: () => null,
        });
      }
      if (hasInputError) {
        return $.evolve({
          rendered: () => false,
          softFailure: () => null,
        });
      }
      return $.model.softFailure ? $.evolve({ softFailure: () => null }) : $;
    },
    HoldsCleared: ($) => {
      if ($.model.rendered || $.model.box !== "settled") return $;
      const ext = $.reads.external;
      if (
        ext.waitingData ||
        ext.inputError !== null ||
        activeSoftFailure($.model, ext) !== null
      )
        return $;
      return $.evolve({ rendered: () => true });
    },
    Drawn: ($, { detail }) =>
      $.run(
        ProjectDrawn.make({ detail, sent: $.reads.external.primitiveSnapshots }),
      ),
    SoftFailed: ($, { box }) =>
      $.evolve({ softFailure: () => ({ box, ext: $.reads.external }) }),
    Replay: ($) => $.evolve({ replay: (n) => n + 1 }),
  },
  view: (h, model) => {
    const { node, overrides, drawing } = h.props;
    const ext = h.reads.external;
    const softFailure = activeSoftFailure(model, ext);
    const status = seatStatus(model, ext);
    const seatMarks: Record<string, string | undefined> = {
      "data-lf-rendered": status === "rendered" ? "" : undefined,
      "data-lf-failed": status === "failed" ? "" : undefined,
      ...(decisionFor(node.tag)
        ? { [PAGE_PAINT_ATTRIBUTE.settlement]: ext.settlement ?? undefined }
        : {}),
    };
    const externalAtom = seatExternalAtom({ node, drawing, replay: model.replay });
    const attrs = mergeSourceAttrs(node, {
      ...overrides?.attrs,
      ...ext.recorded,
      ...seatMarks,
    });
    const mount = SeatHostMount({
      ext,
      externalAtom,
      drawing,
      box: model.box,
      status,
      failureCause: model.failureCause,
      softFailure,
    });
    const inner = SeatInner(h, {
      key: "inner",
      props: { ext },
      onEmit: {
        Mounted: () => SeatMsg.BoxMounted(),
        Failed: ({ cause }) => SeatMsg.BoxFailed({ cause }),
      },
    });
    const softFailureBox = softFailure
      ? h.span
          .key("soft-failure")
          .attr("data-lf-gen", "1")
          .style({ display: "contents" })
          .onMount(Adopt({ nodes: [softFailure] }))
      : null;
    return seatElementFor(node.tag)(h)
      .key(overrides?.key ?? node.key)
      .attrs(attrs)
      .prop("lfSourceNode", node)
      .prop("lfWidgetHost", true)
      .onMount(mount)
      .on("drawn", (detail) => SeatMsg.Drawn({ detail }))
      .children(inner, softFailureBox);
  },
});

const SeatedRoot = Component.provide(SeatRoot, () => makeSeatLayer());

/** Shared `Seat` component rendered by `AuthoredTree` for every declared widget tag. */
const Seat = Html.component({
  name: "leaf/Seat",
  props: Schema.Struct({ node: SourceElementRef, overrides: OverridesRef }),
  model: Schema.Null,
  message: Schema.Never,
  reads: { drawing: { provider: DrawingScope, optional: true } },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    SeatedRoot(h, {
      key: "seat",
      props: {
        node: h.props.node,
        overrides: h.props.overrides,
        drawing: h.reads.drawing ?? null,
      },
    }),
});

// `AuthoredTree` draws each widget it seats through `Seat`.
setSeatRenderer((h, node, overrides) =>
  Seat(h as never, {
    key: overrides?.key ?? node.key,
    props: { node, overrides },
  }),
);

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
    if (!(node instanceof Element)) continue;
    const seat = liveSeats.get(node);
    if (seat) return seat.holdPendingTask(event.complete);
    if (isWidgetHost(node)) {
      let early = earlyPendingTasks.get(node);
      if (!early) earlyPendingTasks.set(node, (early = new Set()));
      early.add(event.complete);
      return;
    }
  }
  const owner =
    path.find(
      (node): node is Element =>
        node instanceof Element && Boolean(widgetDescriptor(node)),
    ) ?? (path[0] instanceof Element ? path[0] : null);
  if (!owner) return;
  let entry = unseatedTasks.get(owner);
  if (!entry) {
    const descriptor = widgetDescriptor(owner);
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
  if (entry.holds.has(event.complete)) return;
  entry.holds.set(event.complete, owner.isConnected ? holdRendering() : null);
  const done = () => {
    entry.holds.get(event.complete)?.(owner.isConnected ? "settle" : "cancel");
    entry.holds.delete(event.complete);
  };
  Promise.resolve(event.complete).then(done, done);
  if (owner.isConnected) {
    entry.handle ??= attachApplicationPresentation(entry.regionName);
    entry.handle
      .present((reason) => showFailure(owner, reason))
      .resolve(Promise.all(entry.holds.keys()));
  }
}

document.addEventListener(PENDING_TASK, handlePendingTask);
