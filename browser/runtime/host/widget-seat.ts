/* Leaf page widget `Seat` host installed on `AuthoredTree` (`readings/authored-tree.ts`).

   Every declared tag with a widget module renders through one shared `Seat`:
   - Draws the outer `<tag>` once on first render (with authored attributes, declared
     registry marks, `.prop("lfSourceNode", node)`, and lazy host-backed services).
   - Reads external state (`WidgetState`, `Views`, dynamic `source=` / `reference=`
     inputs, `content: data` `value`, provenance quiet words, and declared scalar/decision
     host attributes) through `SeatExternalFamily` (`UiAtom.family`), and reads declared
     scoped `Kept` keys separately in `SeatInner` through `SeatKeptFamily` so `Kept.set`
     updates never re-render `<tag>` or touch focus.
   - Loads `/widgets/<tag>.js` lazily via Effect UI `Component.lazy` (showing `inert`
     authored children while waiting for the module or initial page data, and Leaf's
     failure box beside authored children on load, input, or render failure).
   - Keeps per-seat status (`loading` / `rendered` / `failed`), soft-failure box, and
     replay counter in `SeatRoot`'s Effect UI Model; acquires and disposes host resources
     inside `SeatHostMount` (`beforeCommit: true`); notifies `decl.visual` widgets with
     `lf-layout` after commit; and preserves `[data-lf-datum]` focus deepest-first through
     one tree-level `Renderer.onFlush` hook (`setSeatFlushFactory`).

   Loaded only by Leaf's browser entry (`browser/leaf.ts`). */
import {
  Atom,
  Cause,
  Component,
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
import {
  isWidgetHost,
  MESSAGE_BODY,
  registerWidgetHost,
  unregisterWidgetHost,
} from "../base/ui-marks.js";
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
  DrawingScope,
  metaVersion,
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
  widgetMeta,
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
import { leafServices, type LeafServices } from "./leaf-services.js";

type SeatStatus = "loading" | "rendered" | "failed";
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
      get(metaVersion(tag));
      const keptNames = widgetMeta(tag)?.kept;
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

// ---------- Seat bridge, host mount, and components ----------

type SeatBridge = {
  host: Element | null;
  readonly openHolds: Set<PromiseLike<unknown>>;
  pendingOutputs: readonly unknown[] | null;
  sync: (() => void) | null;
  onBoxChanged: ((mounted: boolean) => void) | null;
  onFailed: ((cause: unknown) => void) | null;
  publish: ((reports: readonly unknown[]) => void) | null;
  readonly holdPresentation: (complete: PromiseLike<unknown>) => void;
  readonly onBoxState: (mounted: boolean) => void;
  readonly onFailure: (cause: unknown) => void;
  readonly publishOutputs: (reports: readonly unknown[]) => void;
  readonly onEmit: (event: { readonly _tag: string }) => void;
};

function createSeatBridge(): SeatBridge {
  const openHolds = new Set<PromiseLike<unknown>>();
  const bridge: SeatBridge = {
    host: null,
    openHolds,
    pendingOutputs: null,
    sync: null,
    onBoxChanged: null,
    onFailed: null,
    publish: null,
    holdPresentation(complete) {
      openHolds.add(complete);
      bridge.sync?.();
      const release = () => {
        if (openHolds.delete(complete)) bridge.sync?.();
      };
      // Works around Effect: a failed widget's holds end before its box hears the failure.
      // A widget whose draw throws must read `failed` without first passing through
      // `rendered`. Effect UI's `fail` closes the instance, ending its `HoldPresentation`
      // and so resolving `complete`, before it queues the box's `onFailure`, so a release
      // in that reaction would mark the box rendered. Releasing one microtask later lets
      // the failure land first. Effect UI promises the box a failure message, not an order
      // against the child's teardown, so the change is Leaf's: removed by the box hearing a
      // draw's failure from a Mount on its error fallback, as `SeatLoadFailedMount` does
      // for a module that fails to load.
      const later = () => queueMicrotask(release);
      Promise.resolve(complete).then(later, later);
    },
    onBoxState(mounted) {
      bridge.onBoxChanged?.(mounted);
    },
    onFailure(cause) {
      bridge.onFailed?.(cause);
    },
    publishOutputs(reports) {
      if (bridge.publish) bridge.publish(reports);
      else bridge.pendingOutputs = reports;
    },
    // An event the widget sent with `$.emit`: a bubbling, composed CustomEvent named
    // for its `_tag` in lower case, with the event as `detail`, as Effect UI's
    // `defineElement` sends one.
    onEmit(event) {
      bridge.host?.dispatchEvent(
        new CustomEvent(event._tag.toLowerCase(), {
          bubbles: true,
          composed: true,
          detail: event,
        }),
      );
    },
  };
  return Equal.byReferenceUnsafe(bridge);
}

const objRef = <T>() =>
  strictRef<T>((v): v is T => typeof v === "object" && v !== null);
const BridgeRef = objRef<SeatBridge>();
const ExtRef = objRef<DerivedExternal>();
const AtomRef = objRef<Atom.Atom<DerivedExternal>>();
const OverridesRef = strictRef<DrawOverrides | undefined>(
  (v): v is DrawOverrides | undefined => v === undefined || typeof v === "object",
);
const SoftFailureRef = strictRef<HTMLDivElement | null>(
  (v): v is HTMLDivElement | null => v === null || v instanceof Element,
);

const SeatMsg = UiSchema.TaggedEnum({
  Status: {
    status: Schema.Literals(["loading", "rendered", "failed"]),
    softFailure: SoftFailureRef,
  },
  Replay: {},
});
const SeatInnerMsg = UiSchema.TaggedEnum({
  Outputs: { reports: Schema.Array(Schema.Any) },
});
const SeatModel = Schema.Struct({
  status: Schema.Literals(["loading", "rendered", "failed"]),
  softFailure: SoftFailureRef,
  replay: Schema.Number,
  bridge: BridgeRef,
});

// Mount on `<tag>` acquiring and disposing host-backed Seat resources in one scope.
// `beforeCommit: true` populates `bridge.host` and attaches presentation/data/output
// handles before child widget mounts run on the initial commit.
const SeatHostMount = Mount.makeStream(
  "leaf/SeatHost",
  {
    args: {
      bridge: BridgeRef,
      ext: ExtRef,
      externalAtom: AtomRef,
      drawing: Schema.NullOr(Schema.String),
    },
    beforeCommit: true,
  },
  (hostNode: unknown, initial, changes) =>
    Stream.callback<typeof SeatMsg.Type>((queue) =>
      Effect.gen(function* () {
        const activeHost = hostNode as Element;
        const emit = (msg: typeof SeatMsg.Type) => Queue.offerUnsafe(queue, msg);
        const { bridge, drawing } = initial;
        let currentExt = initial.ext;
        let latestAtom = initial.externalAtom;
        let disposed = false;
        let ownerConnected = false;
        let boxSettled = false;
        let boxGen = 0;
        let rendered = false;
        // A failure the box or its module reported stands until the box starts a new
        // attempt (`handleBoxChanged`), not until a new reading arrives: a reading that
        // leaves the box's props equal starts none, and a module that failed to load
        // never draws. An input error belongs to the reading (`currentExt.inputError`).
        let drawFailed = false;
        const failed = () => drawFailed || currentExt.inputError !== null;
        let softFailure: HTMLDivElement | null = null;
        let emittedStatus: SeatStatus = "loading";
        let emittedSoftFailure: HTMLDivElement | null = null;
        let reportedError: unknown = null;
        let lastOutputs: Readonly<Record<string, unknown>> | null = null;
        let producer: ReturnType<typeof mountOutputProducer> | null = null;
        let renderRegion: ReturnType<typeof attachWidgetPresentation> | null = null;
        let activeTicket: ReturnType<
          ReturnType<typeof attachWidgetPresentation>["present"]
        > | null = null;
        let readyHold: ReturnType<typeof holdRendering> | null = null;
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

        const publishStatus = (): boolean => {
          const nextStatus: SeatStatus =
            softFailure || failed()
              ? "failed"
              : currentExt.waitingData
                ? "loading"
                : rendered
                  ? "rendered"
                  : "loading";
          if (nextStatus === emittedStatus && softFailure === emittedSoftFailure)
            return false;
          const becameRendered =
            emittedStatus !== "rendered" && nextStatus === "rendered";
          emittedStatus = nextStatus;
          emittedSoftFailure = softFailure;
          emit(SeatMsg.Status({ status: nextStatus, softFailure }));
          return becameRendered;
        };

        const setSoftFailure = (box: HTMLDivElement | null) => {
          if (softFailure && softFailure !== box) softFailure.remove();
          softFailure = box;
          publishStatus();
        };

        const stageRenderTicket = () => {
          if (renderRegion && !activeTicket) activeTicket = renderRegion.present();
        };

        const syncReadiness = () => {
          if (disposed) return;
          // Each open hold, a `PendingTaskEvent`'s or a `HoldPresentation`'s, holds
          // rendering readiness of its own (`base/rendering.js`), so only the input that
          // began it owns its landing; `readyHold` holds the box's own drawing alone.
          for (const [complete, release] of producerHolds) {
            if (bridge.openHolds.has(complete)) continue;
            producerHolds.delete(complete);
            release?.(activeHost.isConnected ? "settle" : "cancel");
          }
          for (const complete of bridge.openHolds)
            if (!producerHolds.has(complete))
              producerHolds.set(complete, ownerConnected ? holdRendering() : null);
          const drawing = !boxSettled && !currentExt.waitingData && !failed();
          if (drawing || bridge.openHolds.size > 0) {
            if (ownerConnected) {
              if (drawing) readyHold ??= holdRendering();
              stageRenderTicket();
            }
            publishStatus();
            if (drawing) return;
            const release = readyHold;
            readyHold = null;
            release?.(activeHost.isConnected ? "settle" : "cancel");
            return;
          }
          if (boxSettled && !failed() && !currentExt.waitingData) {
            rendered = true;
            // The seat has drawn, so a failure from here on is a new one, even with
            // the reason already reported.
            reportedError = null;
          }
          const flippedRendered = publishStatus();
          const ticket = activeTicket;
          activeTicket = null;
          const release = readyHold;
          readyHold = null;
          if (flippedRendered) {
            const committed = afterDraw(() => {});
            ticket?.resolve(committed);
            if (release) {
              void committed.then(() =>
                release(activeHost.isConnected ? "settle" : "cancel"),
              );
            }
          } else {
            ticket?.resolve(undefined);
            // A promise reaction can precede the observer delivering the host's departure.
            release?.(activeHost.isConnected ? "settle" : "cancel");
          }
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

        // On mount, `UiAtom` routes a throwing `reads` getter here (widget shows
        // `.lf-error` and reports the failure). After mount in `effect` 4.2.1, a throw
        // inside a pure `Atom.make` getter behaves differently: `Atom.batch` rethrows to
        // the state writer as an uncaught page error (skipping this boundary), and
        // `Node.build()` calls `dropUnread(reads)`, detaching unread parent atoms rather
        // than recovering. Leaf adds no workaround and files nothing upstream until a
        // real widget hits this, since a throw in a pure `Atom.make` getter may count as
        // a programmer defect.
        const handleFailure = (cause: unknown) => {
          if (disposed) return;
          drawFailed = true;
          boxSettled = false;
          rendered = false;
          reportOnce(cause);
          syncReadiness();
        };

        const scheduleBoxSettle = () => {
          const gen = ++boxGen;
          // Settle after the current draw commits so `layoutChanged` and `rendered`
          // follow connected DOM and any synchronous failure delivery.
          void afterDraw(() => {
            if (disposed || gen !== boxGen) return;
            boxSettled = true;
            if (!failed() && !currentExt.waitingData) {
              void presentDocument();
              if (decl?.visual && activeHost.isConnected) layoutChanged(activeHost);
            }
            syncReadiness();
          });
        };

        const handleBoxChanged = (mounted: boolean) => {
          if (disposed) return;
          if (mounted) {
            drawFailed = false;
            return scheduleBoxSettle();
          }
          boxGen++;
          boxSettled = false;
          rendered = false;
          syncReadiness();
        };

        const holdPendingTask = (complete: PromiseLike<unknown>) => {
          if (disposed || bridge.openHolds.has(complete)) return;
          const startedExt = currentExt;
          bridge.openHolds.add(complete);
          syncReadiness();
          const finish = (failed?: { readonly reason: unknown }) => {
            if (!bridge.openHolds.delete(complete)) return;
            if (failed && !disposed) {
              if (startedExt === currentExt) showFailure(activeHost, failed.reason);
              reportPresentationError(failed.reason);
            }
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
        };

        yield* Effect.acquireRelease(
          Effect.sync(() => {
            bridge.host = activeHost;
            bridge.sync = syncReadiness;
            bridge.onBoxChanged = handleBoxChanged;
            bridge.onFailed = handleFailure;
            bridge.publish = publishOutputs;
            registerWidgetHost(activeHost);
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
              isRendered: () => rendered && !softFailure && !failed(),
            });
            placesFailure(activeHost, (box) => {
              activeHost.append(box);
              setSoftFailure(box);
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
            const drawnAbort = hasInputs ? new AbortController() : null;
            if (drawnAbort) {
              activeHost.addEventListener(
                "drawn",
                (event) => {
                  if (event.target !== activeHost) return;
                  try {
                    projectDrawn(
                      activeHost,
                      (event as CustomEvent).detail ?? {},
                      currentExt.boundInputs,
                      sentPrimitives,
                    );
                  } catch (error) {
                    if (!disposed) failSoft(activeHost, error);
                  }
                },
                { signal: drawnAbort.signal },
              );
            }
            if (bridge.pendingOutputs) {
              const queued = bridge.pendingOutputs;
              bridge.pendingOutputs = null;
              publishOutputs(queued);
            }
            return { stopOwner, leaveData, drawnAbort };
          }),
          ({ stopOwner, leaveData, drawnAbort }) =>
            Effect.sync(() => {
              disposed = true;
              boxGen++;
              softFailure?.remove();
              bridge.sync = null;
              bridge.onBoxChanged = null;
              bridge.onFailed = null;
              bridge.publish = null;
              if (bridge.host === activeHost) bridge.host = null;
              liveSeats.delete(activeHost);
              unregisterWidgetHost(activeHost);
              drawnAbort?.abort();
              bridge.openHolds.clear();
              for (const release of producerHolds.values()) release?.("cancel");
              producerHolds.clear();
              leaveData?.();
              producer?.release();
              producer = null;
              stopOwner();
            }),
        );

        let seenFirst = false;
        yield* Stream.runForEach(changes, ({ ext, externalAtom }) =>
          Effect.sync(() => {
            currentExt = ext;
            latestAtom = externalAtom;
            recordPrimitives(sentPrimitives, ext.primitiveSnapshots);
            if (seenFirst) {
              if (softFailure) setSoftFailure(null);
              if (decl?.visual) {
                void afterDraw(() => {
                  if (!disposed && activeHost.isConnected) layoutChanged(activeHost);
                });
              }
            } else {
              seenFirst = true;
            }
            if (ext.inputError !== null) reportOnce(ext.inputError);
            if (ext.waitingData) rendered = false;
            syncReadiness();
          }),
        );
      }),
    ),
);

// Notify `SeatHostMount` when `Component.lazy` fails to import a widget module.
const SeatLoadFailedMount = Mount.make(
  "leaf/SeatLoadFailed",
  { args: { bridge: BridgeRef, cause: Schema.Any } },
  (_node: Element, _initial, changes) =>
    Stream.runForEach(changes, ({ bridge, cause }) =>
      Effect.sync(() => bridge.onFailure(cause)),
    ).pipe(Effect.as(Component.noop)),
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
  props: Schema.Struct({ bridge: BridgeRef, ext: ExtRef }),
  model: Schema.Null,
  message: SeatInnerMsg,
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
    Outputs: ($, { reports }) => {
      $.props.bridge.publishOutputs(reports);
      return $.model;
    },
  },
  view: (h) => {
    const { bridge, ext } = h.props;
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
          onBoxState: bridge.onBoxState,
          onFailure: bridge.onFailure,
          onEmit: bridge.onEmit,
        },
        fallback: (result) =>
          result._tag === "Failure"
            ? renderFailureWithAuthored(
                h,
                node.tag,
                result.cause,
                authoredChildren,
                SeatLoadFailedMount({ bridge, cause: result.cause }),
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

const SeatProvided: (
  h: Html.H<typeof SeatMsg.Type>,
  options: { key: string; props: { bridge: SeatBridge; ext: DerivedExternal } },
) => never = Component.provide(
  SeatInner as never,
  ((props: { bridge: SeatBridge }) =>
    Layer.mergeAll(
      Layer.effectContext(
        leafServices(() => props.bridge.host)(Effect.context<LeafServices>()),
      ),
      Layer.succeed(PresentationHost, ({ complete }: { complete: unknown }) =>
        Effect.sync(() =>
          props.bridge.holdPresentation(complete as PromiseLike<unknown>),
        ),
      ),
    )) as never,
) as never;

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
    status: "loading" as const,
    softFailure: null,
    replay: 0,
    bridge: createSeatBridge(),
  }),
  update: {
    Status: ($, { status, softFailure }) =>
      $.evolve({ status: () => status, softFailure: () => softFailure }),
    Replay: ($) => $.evolve({ replay: (n) => n + 1 }),
  },
  view: (h, model) => {
    const { node, overrides, drawing } = h.props;
    const ext = h.reads.external;
    const { softFailure } = model;
    const seatMarks: Record<string, string | undefined> = {
      "data-lf-rendered": model.status === "rendered" ? "" : undefined,
      "data-lf-failed": model.status === "failed" ? "" : undefined,
      ...(decisionFor(node.tag)
        ? { [PAGE_PAINT_ATTRIBUTE.settlement]: ext.settlement ?? undefined }
        : {}),
    };
    const externalAtom = seatExternalAtom({ node, drawing, replay: model.replay });
    return h
      .el(node.tag)
      .key(overrides?.key ?? node.key)
      .attrs(
        mergeSourceAttrs(node, { ...overrides?.attrs, ...ext.recorded, ...seatMarks }),
      )
      .prop("lfSourceNode", node)
      .onMount(SeatHostMount({ bridge: model.bridge, ext, externalAtom, drawing }))
      .children(
        SeatProvided(h, { key: "provided", props: { bridge: model.bridge, ext } }),
        softFailure
          ? h.span
              .key("soft-failure")
              .attr("data-lf-gen", "1")
              .style({ display: "contents" })
              .onMount(Adopt({ nodes: [softFailure] }))
          : null,
      );
  },
});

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
    SeatRoot(h, {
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
    const seat = node instanceof Element ? liveSeats.get(node) : undefined;
    if (seat) return seat.holdPendingTask(event.complete);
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
