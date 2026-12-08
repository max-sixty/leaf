/* Leaf page widget `Seat` host installed on `AuthoredTree` (`readings/authored-tree.ts`).

   Every declared tag with a widget module renders through one shared `Seat`:
   - Renders the outer `<tag>` once on first render (with authored attributes, declared
     registry marks, `.prop("lfSourceNode", node)`, and lazy host-backed services —
     no two-phase rebuild of nested children).
   - Lazily loads `/widgets/<tag>.js` via Effect UI `Component.lazy` (rendering `inert`
     authored children while waiting for the module or initial page data, and Leaf's
     failure box beside authored children on load, input, or render failure).
   - Reads ONE pure per-seat derived props atom combining `WidgetState` (reusing
     `widgetStateWith`), declared `Kept` keys (scoped to page or message), dynamic
     `source=` data readings (`joinDataDelivery`), producer-scoped `Output(scopedId)`,
     `content: data` `value`, `Views(id)`, and provenance quiet words.
   - Acquires and disposes all host/runtime resources inside `SeatHostMount` (no leaked
     readiness holds if unmounted before commit); captures focus synchronously on
     external state changes (never on the widget's own `Kept.set`) and runs focus
     restoration, `lf-layout` (for `decl.visual`), and presentation acknowledgement
     strictly after DOM commit (`leaf/SeatSettled`, `leaf/SeatWaiting`).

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
  Schema,
  Stream,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { MESSAGE_BODY } from "../base/ui-marks.js";
import { holdRendering } from "../base/rendering.js";
import { sameFields, share } from "../base/snapshot.js";
import { registerWidgetHost, unregisterWidgetHost } from "../base/ui-marks.js";
import { drawingWidget } from "../base/widget-roots.js";
import { afterCommit, contents, strictRef } from "../lib/effect-helpers.js";
import { failSoft, placesFailure, reportFailure, showFailure } from "../lib/failure.js";
import { PENDING_TASK, type PendingTaskEvent } from "../lib/pending-task.js";
import { layoutChanged } from "../lib/widget-events.js";
import { watchOwner } from "../dom/arrivals.js";
import {
  drawSource,
  mergeSourceAttrs,
  sealed,
  setSeatRenderer,
  sourceDataBody,
  SourceElementRef,
  SourceNodes,
  type DrawOverrides,
  type SourceElement,
  type SourceNode,
} from "../readings/authored-tree.js";
import { Adopt, afterDraw, keepAcross } from "../readings/effect-root.js";
import { projectMarked } from "../records/projection/data.js";
import { projectionOriginsAtom } from "../records/projection/authored.js";
import { releaseThreadSeats } from "../records/thread/surfaces.js";
import {
  initialViewId,
  matchesSourceSelector,
  readActiveView,
  sourceViewMemberId,
} from "../records/views.js";
import { lazyWidgetFor } from "../records/widget-loader.js";
import { widgetDescriptor } from "../records/widget-descriptors.js";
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
import type { AtomRead } from "../base/state-atom.js";
import {
  awaitsDataAttrs,
  bindsInputAttrs,
  joinDataDelivery,
  seatInputReader,
  suppliedSnapshot,
  type DataSnapshot,
} from "./data.js";
import { leafServices, type LeafServices } from "./leaf-services.js";
import {
  DrawingScope,
  metaVersion,
  PresentationHost,
  registerCommitted,
  renderFailureWithAuthored,
  unregisterCommitted,
  WidgetOutput,
} from "../readings/widget-primitives.js";

type SeatStatus = "loading" | "rendered" | "failed";

// Live Seat controllers keyed by their rendered `<tag>` host element (for render-gate
// replay idempotence checks).
const seatControllers = new WeakMap<Element, SeatController>();
let seatRegions = 0;

/** Force a connected `Seat` to re-render with a fresh shallow copy of `state` so
 *  render-gate idempotence checks verify widgets do not mutate or accumulate across draws. */
export function replaySeat(host: Element): Promise<void> | null {
  return seatControllers.get(host)?.replay() ?? null;
}

type DerivedExternal = Readonly<{
  node: SourceElement;
  authoredChildren: readonly SourceNode[];
  state: WidgetState | undefined;
  activeView: string | null | undefined;
  inputProps: Readonly<Record<string, unknown>>;
  primitiveSnapshots: readonly (readonly [string, unknown, DataSnapshot | null])[];
  inputError: unknown;
  waitingData: boolean;
  quietWords: string;
  commitSeq: number;
}>;

type DerivedSeatState = Readonly<{
  props: Readonly<Record<string, unknown>>;
  authoredChildren: readonly SourceNode[];
  activeView: string | null | undefined;
  quietWords: string;
  inputError: unknown;
  waitingData: boolean;
  commitSeq: number;
}>;

const originsByUnitAtom = Atom.make((get) => {
  const byUnit = new Map<string, { page: string[]; message: string[] }>();
  for (const entry of get(projectionOriginsAtom)) {
    let bucket = byUnit.get(entry.unit);
    if (!bucket) {
      bucket = { page: [], message: [] };
      byUnit.set(entry.unit, bucket);
    }
    if (entry.origin === "restated") {
      bucket.page.push("rewritten since the decision");
      bucket.message.push("rewritten since the decision");
    } else if (entry.origin === "user") {
      bucket.page.push("my change");
    } else if (entry.origin === "reported") {
      bucket.page.push("reported state");
    }
  }
  const frozen = new Map<string, { readonly page: string; readonly message: string }>();
  for (const [unit, bucket] of byUnit) {
    frozen.set(unit, {
      page: bucket.page.join(", "),
      message: bucket.message.join(", "),
    });
  }
  return frozen;
});

const unitQuietWordsAtom = Atom.family((key: string) => {
  const sep = key.indexOf(":");
  const surface = key.slice(0, sep) as "page" | "message";
  const id = key.slice(sep + 1);
  return Atom.make((get) => get(originsByUnitAtom).get(id)?.[surface] ?? "");
});

const provenanceWordsFor = (
  get: AtomRead,
  id: string,
  surface: "page" | "message",
): string => (id ? get(unitQuietWordsAtom(`${surface}:${id}`)) : "");

type SeatHostState = Readonly<{
  status: SeatStatus;
  recorded: Readonly<Record<string, string | undefined>> | null;
  settlement: string | null;
  softFailure: HTMLDivElement | null;
}>;

const settlementOutcomeFor = (
  tag: string,
  state: WidgetState | undefined,
): string | null => {
  const decision = decisionFor(tag);
  if (!decision || !state) return null;
  const wanted = state[decision.verb]?.detail?.outcome;
  return (
    Object.keys(decision.retires).find((candidate) => candidate === wanted) ?? null
  );
};

// Mark direct retired slot children declaratively on `Source` so every mounted copy of a
// deciding widget commits its host `data-lf-state` and its retired slots' `data-lf-retired`
// in one Effect UI pass, with no page-wide DOM sweep.
const applyRetiredChildren = (
  children: readonly SourceNode[],
  tag: string,
  outcome: string | null,
): readonly SourceNode[] => {
  if (!outcome) return children;
  const retired = decisionFor(tag)?.retires[outcome];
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
    if (spec.record?.kind !== "value" || !spec.record.attr) continue;
    const entry = state[verb];
    if (!entry) continue;
    attrs ??= {};
    const value = entry.value;
    attrs[spec.record.attr] =
      value === null || value === undefined ? undefined : String(value);
  }
  return attrs;
};

const sameSeatHostState = (a: SeatHostState, b: SeatHostState): boolean =>
  a.status === b.status &&
  a.settlement === b.settlement &&
  a.softFailure === b.softFailure &&
  (a.recorded === b.recorded ||
    (a.recorded !== null && b.recorded !== null && sameFields(a.recorded, b.recorded)));

type SeatController = {
  readonly host: Element | null;
  readonly derivedAtom: Atom.Atom<DerivedSeatState>;
  readonly hostStateAtom: Atom.Atom<SeatHostState>;
  readonly setSource: (next: SourceElement) => void;
  readonly mountHost: (host: Element) => () => void;
  readonly holdPresentation: (complete: PromiseLike<unknown>) => void;
  readonly holdPendingTask: (complete: PromiseLike<unknown>) => void;
  readonly publishOutputs: (reports: readonly unknown[]) => void;
  readonly onCommitted: () => void;
  readonly onWaitingOrFailed: (error?: unknown) => void;
  readonly onEmit: (event: { readonly _tag: string }) => void;
  readonly replay: () => Promise<void>;
};

type CachedReader = {
  readonly key: string;
  readonly property: string;
  readonly bound: boolean;
  readonly reader: ReturnType<typeof seatInputReader> | null;
};

// Microtask batch flushing post-commit focus restores and readiness settlement
// deepest-Seat-first (strict total order by DOM depth) so an inner Seat restores focus
// onto its moved datum before an outer Seat's stand-in fallback runs.
const domDepth = (node: Node): number => {
  let depth = 0;
  for (let at = node.parentNode; at; at = at.parentNode) depth++;
  return depth;
};
const pendingSeatCommits = new Map<Element, () => void>();
let seatCommitQueued = false;
const flushSeatCommits = () => {
  seatCommitQueued = false;
  const entries = [...pendingSeatCommits.entries()];
  pendingSeatCommits.clear();
  entries.sort(([a], [b]) => domDepth(b) - domDepth(a));
  for (const [, run] of entries) run();
};
const scheduleSeatCommit = (hostEl: Element, run: () => void) => {
  pendingSeatCommits.set(hostEl, run);
  if (!seatCommitQueued) {
    seatCommitQueued = true;
    queueMicrotask(flushSeatCommits);
  }
};

function createSeatController(
  initialNode: SourceElement,
  drawing: string | null = null,
): SeatController {
  const sourceAtom = Atom.make<SourceElement>(initialNode);
  const statusAtom = Atom.make<SeatStatus>("loading");
  const softFailureAtom = Atom.make<HTMLDivElement | null>(null);
  const replayAtom = Atom.make(0);
  const scope: OutputScope = initialNode.scope ?? PAGE_OUTPUT_SCOPE;
  const outputScope: OutputScope =
    scope.kind === "message" && drawing ? Object.freeze({ ...scope, drawing }) : scope;
  const scopeKey = scopeKeyOf(scope);

  let currentNode = initialNode;
  let host: Element | null = null;
  let ownerConnected = false;
  let disposed = false;
  let renderRegion: ReturnType<typeof attachWidgetPresentation> | null = null;
  let activeTicket: ReturnType<
    ReturnType<typeof attachWidgetPresentation>["present"]
  > | null = null;
  let leaveData: (() => void) | null = null;
  let producer: ReturnType<typeof mountOutputProducer> | null = null;
  let keeper: ReturnType<typeof keepAcross> | null = null;
  let readyHold: ReturnType<typeof holdRendering> | null = null;
  let committed = false;
  let boxCommitted = false;
  // Whether the box replaced the fallback and the document hasn't been presented since
  // (`onCommitted`). Kept on the seat because a later commit's settlement replaces an
  // earlier one still queued (`scheduleSeatCommit`).
  let presentOwed = false;
  let commitSeq = 0;
  let replayTick = 0;
  let lastOutputs: Readonly<Record<string, unknown>> | null = null;
  let reportedError: unknown = null;
  const openHolds = new Set<PromiseLike<unknown>>();

  // Per-property primitive FIFO map for `drawn` provenance, updated on commit / external
  // notification rather than during pure atom reads.
  const sentPrimitives = new Map<
    string,
    {
      snapshot: DataSnapshot | null;
      primitives: Map<unknown, DataSnapshot | null>;
    }
  >();

  // Cache per-input readers keyed by the input's binding attributes so live revisions
  // changing `source=` / `for=` rebuild only the changed reader.
  const readerCache = new Map<string, CachedReader>();
  const readerFor = (
    node: SourceElement,
    input: string,
    decl: InputDeclaration,
  ): CachedReader | null => {
    if (!decl.property) return null;
    const bound = bindsInputAttrs(node.attrs, decl);
    const key = bound
      ? bindingAttributes(decl)
          .map((attr) => `${attr}=${node.attrs[attr] ?? ""}`)
          .join("\0")
      : "";
    const cached = readerCache.get(input);
    if (cached && cached.bound === bound && cached.key === key) return cached;
    const next: CachedReader = {
      key,
      property: decl.property,
      bound,
      reader: bound
        ? seatInputReader(
            node.tag,
            outputScope,
            node.attrs,
            input,
            stageRenderTicket,
            () => host,
          )
        : null,
    };
    readerCache.set(input, next);
    return next;
  };

  const regionNameOf = (): string => {
    const id = currentNode.attrs.id ?? "";
    if (!currentNode.inExhibit && Boolean(id)) return widgetRegion(id, drawing);
    return `seat:${currentNode.tag}:${++seatRegions}`;
  };
  let assignedRegionName: string | null = null;
  const attachRegion = (): string => {
    const id = currentNode.attrs.id ?? "";
    const namedWidget = !currentNode.inExhibit && Boolean(id);
    const regionName = (assignedRegionName ??= regionNameOf());
    renderRegion ??= namedWidget
      ? attachWidgetPresentation(id, drawing)
      : attachApplicationPresentation(regionName);
    return regionName;
  };

  const stageRenderTicket = () => {
    if (!renderRegion || activeTicket) return;
    activeTicket = renderRegion.present();
  };

  // Single state-driven readiness gate: a connected Seat holds `holdRendering()` and its
  // presentation region ticket whenever it has not yet committed its latest external
  // state or a child `HoldPresentation()` / `PendingTaskEvent` hold is still open.
  const syncReadiness = () => {
    if (!host) return;
    if (!committed || openHolds.size > 0) {
      if (ownerConnected) {
        readyHold ??= holdRendering();
        stageRenderTicket();
      }
      return;
    }
    // A soft failure shows as `failed` over this (`hostStateAtom`), so the box that
    // replaces it is drawn rendered from its first frame.
    if (boxCommitted && reportedError === null) setStatus("rendered");
    const ticket = activeTicket;
    activeTicket = null;
    ticket?.resolve(undefined);
    const release = readyHold;
    readyHold = null;
    // A promise reaction can precede the observer delivering the host's departure.
    release?.(host.isConnected ? "settle" : "cancel");
  };

  const holdPresentation = (complete: PromiseLike<unknown>) => {
    openHolds.add(complete);
    syncReadiness();
    const release = () => {
      if (!openHolds.delete(complete)) return;
      syncReadiness();
    };
    // Works around Effect: a failed widget's holds end before its box hears the failure.
    // A widget whose draw throws must read `failed` without first passing through
    // `rendered`. Effect UI's `fail` closes the instance, ending its `HoldPresentation`
    // and so resolving `complete`, before it queues the box's `onFailure`, so a release
    // in that reaction would mark the box rendered. Releasing one microtask later lets
    // the failure land first. Removed by Effect telling the box before closing the child,
    // or by the Seat reading a box's failure and its holds together.
    const later = () => queueMicrotask(release);
    Promise.resolve(complete).then(later, later);
  };

  // Each `PendingTaskEvent` producer also holds rendering readiness of its own
  // (`base/rendering.js`: capable work owns one hold per producer), so the input that
  // began it owns its landing even while a sibling stays pending or has failed. The
  // hold lets go while the host is out of the page (`watchOwner` below) and cancels
  // where the promise settles after the host left.
  const taskHolds = new Map<
    PromiseLike<unknown>,
    ReturnType<typeof holdRendering> | null
  >();
  const holdPendingTask = (complete: PromiseLike<unknown>) => {
    if (openHolds.has(complete)) return;
    const seq = commitSeq;
    openHolds.add(complete);
    taskHolds.set(complete, ownerConnected ? holdRendering() : null);
    syncReadiness();
    const landed = () => {
      taskHolds.get(complete)?.(host?.isConnected ? "settle" : "cancel");
      taskHolds.delete(complete);
    };
    Promise.resolve(complete).then(
      () => {
        if (!openHolds.delete(complete)) return;
        syncReadiness();
        landed();
      },
      (reason) => {
        if (!openHolds.delete(complete)) return;
        if (host) {
          if (seq === commitSeq) showFailure(host, reason);
          reportPresentationError(reason);
        }
        syncReadiness();
        landed();
      },
    );
  };

  const recordPrimitiveSnapshots = (
    entries: readonly (readonly [string, unknown, DataSnapshot | null])[],
  ) => {
    for (const [property, value, snapshot] of entries) {
      const existing = sentPrimitives.get(property);
      const primitives = existing?.primitives ?? new Map();
      if (value !== null && typeof value !== "object") {
        primitives.delete(value);
        primitives.set(value, snapshot);
      }
      sentPrimitives.set(property, { snapshot, primitives });
    }
  };

  const handleDrawn = (detail: Record<string, unknown>) => {
    if (!host) return;
    const inputs = [...readerCache.values()];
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
    if (!bound || value === null) {
      snapshot = null;
    } else if (typeof value === "object") {
      snapshot = suppliedSnapshot(value);
    } else {
      const primitives = sentPrimitives.get(property)?.primitives;
      if (primitives?.has(value)) {
        for (const candidate of primitives.keys()) {
          if (candidate === value) break;
          primitives.delete(candidate);
        }
        snapshot = primitives.get(value) ?? null;
      } else {
        snapshot = undefined;
      }
    }
    if (snapshot === undefined) {
      throw new Error(
        `<${host.localName} id=${host.id}> drew a ${property} Leaf did not set`,
      );
    }
    projectMarked(host, snapshot);
  };

  // Pure external-state atom (source revision, WidgetState, inputs, Output, Views,
  // module load — explicitly EXCLUDING `Kept` so a widget's own `Kept.set` never triggers
  // focus capture or presentation holds).
  const externalAtom = Atom.make((get): DerivedExternal => {
    const node = get(sourceAtom);
    const tag = node.tag;
    const id = node.attrs.id ?? "";
    const decl = registry[tag];
    get(metaVersion(tag));

    const replay = get(replayAtom);
    const rawState = decl?.verbs && id ? widgetStateWith(get, id) : undefined;
    const state: WidgetState | undefined =
      rawState && replay > 0 ? Equal.byReferenceUnsafe({ ...rawState }) : rawState;
    const activeView = decl?.views
      ? ((id ? readActiveView(get, id) : undefined) ??
        initialViewId(id, node.children, decl.views.members))
      : undefined;
    const waitingData = awaitsDataAttrs(tag, node.attrs, get);

    const inputProps: Record<string, unknown> = {};
    const primitiveSnapshots: (readonly [string, unknown, DataSnapshot | null])[] = [];
    let inputError: unknown = null;
    for (const [input, inputDecl] of Object.entries<InputDeclaration>(
      decl?.inputs ?? {},
    )) {
      const entry = readerFor(node, input, inputDecl);
      if (!entry) continue;
      if (entry.bound && entry.reader) {
        const read = entry.reader(get);
        if (!read.ok) {
          inputError ??= read.error;
          continue;
        }
        const snapshot = read.snapshot;
        const value = snapshot ? snapshot.value : null;
        if (value !== null && typeof value === "object") Equal.byReferenceUnsafe(value);
        inputProps[entry.property] = value;
        primitiveSnapshots.push([entry.property, value, snapshot]);
      }
    }
    // `content: data` always supplies `value` from the authored `<pre>` when no bound
    // input already provided `value` (even on widgets that declare no `inputs`).
    if (decl?.content === "data" && inputProps.value === undefined) {
      const body = sourceDataBody(node);
      if (body !== null) inputProps.value = body;
    }

    const quietWords =
      id && (decl?.verbs || decl?.owners?.length)
        ? provenanceWordsFor(get, id, scope.kind)
        : "";
    const authoredChildren = applyRetiredChildren(
      node.children,
      tag,
      settlementOutcomeFor(tag, state),
    );

    return Object.freeze({
      node,
      authoredChildren,
      state,
      activeView,
      inputProps: Object.freeze(inputProps),
      primitiveSnapshots,
      inputError,
      waitingData,
      quietWords,
      commitSeq: ++commitSeq,
    });
  });

  // Pure combined Seat props atom combining `externalAtom` + scoped `Kept`.
  const derivedAtom = Atom.make((get): DerivedSeatState => {
    const ext = get(externalAtom);
    const { node, authoredChildren } = ext;
    const tag = node.tag;
    const id = node.attrs.id ?? "";
    const meta = widgetMeta(tag);
    const keptNames = meta?.kept ?? [];
    const kept =
      keptNames.length && id
        ? readKeptMembers(get, tag, id, keptNames, scopeKey)
        : undefined;

    const props: Record<string, unknown> = {
      id,
      attrs: node.attrs,
      children: authoredChildren,
      exhibit: Boolean(node.inExhibit),
      surface: scope.kind,
      scope: scopeKey,
      ...(ext.state !== undefined && { state: ext.state }),
      ...(kept !== undefined && { kept }),
      ...(ext.activeView !== undefined && { activeView: ext.activeView }),
      ...ext.inputProps,
    };

    return Object.freeze({
      props: Object.freeze(props),
      authoredChildren,
      activeView: ext.activeView,
      quietWords: ext.quietWords,
      inputError: ext.inputError,
      waitingData: ext.waitingData,
      commitSeq: ext.commitSeq,
    });
  });

  const hostStateAtom = Atom.make((get): SeatHostState => {
    const softFailure = get(softFailureAtom);
    const status: SeatStatus = softFailure ? "failed" : get(statusAtom);
    const node = get(sourceAtom);
    const id = node.attrs.id ?? "";
    const decl = registry[node.tag];
    const state = decl?.verbs && id ? widgetStateWith(get, id) : undefined;
    return {
      status,
      recorded: recordedAttrsFor(node.tag, state),
      settlement: settlementOutcomeFor(node.tag, state),
      softFailure,
    };
  }).pipe(Atom.withEquality(sameSeatHostState));

  const setStatus = (next: SeatStatus) => {
    if (documentRuntime.registry.get(statusAtom) !== next)
      documentRuntime.registry.set(statusAtom, next);
  };

  const setSoftFailure = (box: HTMLDivElement | null) => {
    const prior = documentRuntime.registry.get(softFailureAtom);
    if (prior && prior !== box) prior.remove();
    if (prior !== box) documentRuntime.registry.set(softFailureAtom, box);
  };

  // A box that takes the place of the fallback draws the authored children anew, so
  // origin marks painted on the fallback's member nodes (`projection:chrome`) left with
  // them. The seat changed the document, so it presents it before its own region settles.
  const onCommitted = () => {
    if (!boxCommitted) presentOwed = true;
    committed = true;
    boxCommitted = true;
    const settle = () => {
      keeper?.commit();
      if (presentOwed) {
        presentOwed = false;
        void presentDocument();
      }
      syncReadiness();
    };
    const active = host;
    if (active) {
      scheduleSeatCommit(active, () => {
        if (host !== active || !committed) return;
        settle();
      });
    } else {
      settle();
    }
  };

  const onWaitingOrFailed = (error?: unknown) => {
    committed = true;
    boxCommitted = false;
    if (error !== undefined && error !== null) {
      const reason = Cause.isCause(error) ? Cause.squash(error) : error;
      setStatus("failed");
      if (reason !== reportedError) {
        reportedError = reason;
        if (host) {
          releaseThreadSeats(host);
          reportFailure(host, reason);
        }
      }
    } else {
      reportedError = null;
      setStatus("loading");
    }
    syncReadiness();
  };

  const publishOutputs = (reports: readonly unknown[]) => {
    if (disposed) return;
    const id = currentNode.attrs.id ?? "";
    if (!id) return;
    producer ??= mountOutputProducer(outputScope, id, currentNode.tag);
    const merged: Record<string, unknown> = {};
    for (const report of reports) {
      if (report && typeof report === "object") Object.assign(merged, report);
    }
    const next = share(lastOutputs, merged);
    if (next === lastOutputs) return;
    lastOutputs = next;
    producer.publish(next);
  };

  const mountHost = (activeHost: Element): (() => void) => {
    disposed = false;
    host = activeHost;
    registerWidgetHost(activeHost);
    seatControllers.set(activeHost, controller);
    placesFailure(activeHost, (box) => {
      activeHost.append(box);
      setSoftFailure(box);
      return true;
    });
    const unmountSource = documentRuntime.registry.mount(sourceAtom);
    const unmountStatus = documentRuntime.registry.mount(statusAtom);
    const unmountSoftFailure = documentRuntime.registry.mount(softFailureAtom);
    const unmountReplay = documentRuntime.registry.mount(replayAtom);

    const id = currentNode.attrs.id ?? "";
    const decl = registry[currentNode.tag];
    const hasInputs = Boolean(decl?.inputs && Object.keys(decl.inputs).length > 0);
    const nextKeeper = keepAcross(
      activeHost,
      {
        key: "data-lf-datum",
        alike: false,
        owns: (item) => drawingWidget(item) === activeHost,
        standIns: [activeHost],
      },
      decl?.visual ? () => layoutChanged(activeHost) : undefined,
    );
    keeper = nextKeeper;
    registerCommitted(activeHost, () => nextKeeper.committed());

    // Every connected Seat attaches one presentation region (`widget:${id}:render` for
    // named non-exhibit widgets, `seat:${tag}:${n}` otherwise) so `whenApplicationPresented()`
    // and thread-scoped `whenWidgetsPresented()` wait for initial draw, `HoldPresentation()`,
    // and any bubbling `PendingTaskEvent` through one path. `watchOwner` pauses the region
    // and cancels active holds while a script imperatively detaches the host from DOM, and
    // re-holds any unresolved `openHolds` on reconnect.
    const regionName = (assignedRegionName ??= regionNameOf());
    const stopOwner = watchOwner(activeHost, {
      connect() {
        ownerConnected = true;
        for (const [task, release] of taskHolds)
          if (!release) taskHolds.set(task, holdRendering());
        attachRegion();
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
        for (const [task, release] of taskHolds) {
          release?.("cancel");
          taskHolds.set(task, null);
        }
      },
    });
    if (hasInputs) leaveData = joinDataDelivery(regionName);
    if (id && decl?.outputs) {
      producer ??= mountOutputProducer(outputScope, id, currentNode.tag);
    }

    const drawnAbort = hasInputs ? new AbortController() : null;
    if (drawnAbort) {
      activeHost.addEventListener(
        "drawn",
        (event) => {
          if (event.target === activeHost) {
            try {
              handleDrawn((event as CustomEvent).detail ?? {});
            } catch (error) {
              if (host) failSoft(host, error);
            }
          }
        },
        { signal: drawnAbort.signal },
      );
    }

    // Works around Effect: a Seat hears no per-instance flush or initial-mount commit.
    // Subscribe to `externalAtom` so synchronous pre-mutation focus capture and
    // presentation-ticket staging run BEFORE `applicationPresented()` is read and before
    // Effect UI's microtask flush mutates DOM, while `Kept.set` updates never disturb
    // focus. The after half is `commitSeq`: each build of `externalAtom` takes the next
    // one, and its new value restarts `leaf/SeatSettled` and `leaf/SeatWaiting`, which
    // hear the commit (`afterCommit`). Effect 4.2.1's `Renderer.onFlush`
    // (Effect-TS/effect#11577) is per-tree (O(seats) per flush if registered per Seat),
    // skips initial `Renderer.mount`, and runs too late for synchronous
    // `applicationPresented()`, so replacing this requires a tree-level flush
    // coordinator plus initial-mount settlement or redesigning Seat presentation tracking.
    let seenFirst = false;
    const unsubscribeExternal = documentRuntime.registry.subscribe(
      externalAtom,
      (ext) => {
        recordPrimitiveSnapshots(ext.primitiveSnapshots);
        if (!seenFirst) {
          seenFirst = true;
          return;
        }
        committed = false;
        reportedError = null;
        setSoftFailure(null);
        syncReadiness();
        if (
          activeHost.isConnected &&
          documentRuntime.registry.get(statusAtom) === "rendered" &&
          !ext.waitingData &&
          !ext.inputError
        )
          nextKeeper.capture();
      },
      { immediate: true },
    );

    return () => {
      disposed = true;
      pendingSeatCommits.delete(activeHost);
      setSoftFailure(null);
      seatControllers.delete(activeHost);
      unregisterWidgetHost(activeHost);
      unsubscribeExternal();
      drawnAbort?.abort();
      nextKeeper.cancel();
      if (keeper === nextKeeper) keeper = null;
      unregisterCommitted(activeHost);
      if (host === activeHost) host = null;
      openHolds.clear();
      for (const release of taskHolds.values()) release?.("cancel");
      taskHolds.clear();
      leaveData?.();
      leaveData = null;
      producer?.release();
      producer = null;
      stopOwner();
      unmountReplay();
      unmountSoftFailure();
      unmountStatus();
      unmountSource();
    };
  };

  const controller: SeatController = {
    get host() {
      return host;
    },
    derivedAtom,
    hostStateAtom,
    setSource(next: SourceElement) {
      if (next === currentNode) return;
      currentNode = next;
      documentRuntime.registry.set(sourceAtom, next);
    },
    mountHost,
    holdPresentation,
    holdPendingTask,
    publishOutputs,
    onCommitted,
    onWaitingOrFailed,
    // An event the widget sent with `$.emit`: a bubbling, composed CustomEvent named
    // for its `_tag` in lower case, with the event as `detail`, as Effect UI's
    // `defineElement` sends one.
    onEmit(event) {
      host?.dispatchEvent(
        new CustomEvent(event._tag.toLowerCase(), {
          bubbles: true,
          composed: true,
          detail: event,
        }),
      );
    },
    replay() {
      documentRuntime.registry.set(replayAtom, ++replayTick);
      return afterDraw(() => {});
    },
  };
  return Equal.byReferenceUnsafe(controller);
}

const ControllerRef = strictRef<SeatController>(
  (v): v is SeatController => typeof v === "object" && v !== null,
);
const OverridesRef = strictRef<DrawOverrides | undefined>(
  (v): v is DrawOverrides | undefined => v === undefined || typeof v === "object",
);

const SeatPropsFamily = UiAtom.family(
  (controller: SeatController) => controller.derivedAtom,
  { name: "leaf/SeatProps" },
);

const SeatHostStateFamily = UiAtom.family(
  (controller: SeatController) => controller.hostStateAtom,
  { name: "leaf/SeatHostState" },
);

const SeatMsg = UiSchema.TaggedEnum({
  Outputs: { reports: Schema.Array(Schema.Any) },
});

// Mount that notifies the controller when a Seat renders a failure or waiting-data state
// (keeps `view` 100% pure with zero side effects during render).
const SeatStatusMount = Mount.make(
  "leaf/SeatStatus",
  {
    args: {
      controller: ControllerRef,
      error: Schema.Any,
      commitSeq: Schema.Number,
    },
  },
  (_node: Element, _initial, changes) =>
    Stream.runForEach(changes, ({ controller, error }) =>
      Effect.sync(() => {
        controller.onWaitingOrFailed(error);
      }),
    ).pipe(Effect.as(Component.noop)),
);

// Mount on `<tag>` itself acquiring and disposing the Seat controller's live resources.
// `beforeCommit: true` ensures `controller.host` is populated and `mountHost` runs
// BEFORE child widget mounts or `leaf/SeatSettled` fire on the initial commit.
const SeatHostMount = Mount.make(
  "leaf/SeatHost",
  { args: { controller: ControllerRef, node: SourceElementRef }, beforeCommit: true },
  (host: Element, args, changes) =>
    Effect.suspend(() => {
      const dispose = args.controller.mountHost(host);
      return Stream.runForEach(Stream.drop(changes, 1), ({ controller, node }) =>
        Effect.sync(() => {
          controller.setSource(node);
        }),
      ).pipe(Effect.ensuring(Effect.sync(dispose)), Effect.as(Component.noop));
    }),
);

// While a widget loads, its authored children stand inert, with every view but the
// open one hidden as the loaded widget will hide them.
const drawSeatAuthored = <Msg>(
  h: Html.H<Msg>,
  node: SourceElement,
  authoredChildren: readonly SourceNode[],
  activeView: string | null | undefined,
): readonly unknown[] => {
  const memberSelector = registry[node.tag]?.views?.members;
  return authoredChildren.map((child) => {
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
  });
};

const SeatWaiting = Html.component({
  name: "leaf/SeatWaiting",
  props: Schema.Struct({
    controller: ControllerRef,
    node: SourceElementRef,
    authoredChildren: SourceNodes,
    activeView: Schema.optional(Schema.NullOr(Schema.String)),
    commitSeq: Schema.Number,
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  subscriptions: ({ props }) => [
    Subscription.make("leaf/SeatWaiting", [props.commitSeq], () =>
      Stream.fromEffect(
        Effect.andThen(
          afterCommit,
          Effect.sync(() => {
            props.controller.onWaitingOrFailed(null);
          }),
        ),
      ).pipe(Stream.drain),
    ),
  ],
  view: (h) =>
    contents(
      h,
      drawSeatAuthored(h, h.props.node, h.props.authoredChildren, h.props.activeView),
    ),
});

const drawInertAuthored = (
  h: Html.H<typeof SeatMsg.Type>,
  node: SourceElement,
  authoredChildren: readonly SourceNode[],
  activeView: string | null | undefined,
) => contents(h, drawSeatAuthored(h, node, authoredChildren, activeView));

// A failed widget will draw no strip or control to reach a hidden view, so its fallback
// draws every authored child as written, with no view hidden.
const drawSeatFailure = (
  h: Html.H<typeof SeatMsg.Type>,
  controller: SeatController,
  node: SourceElement,
  authoredChildren: readonly SourceNode[],
  cause: unknown,
  commitSeq: number,
) =>
  renderFailureWithAuthored(
    h,
    node.tag,
    cause,
    authoredChildren,
    SeatStatusMount({ controller, error: cause, commitSeq }) as never,
  );

const SeatInner = Html.component({
  name: "leaf/SeatInner",
  props: Schema.Struct({
    controller: ControllerRef,
    node: SourceElementRef,
  }),
  model: Schema.Null,
  message: SeatMsg,
  reads: {
    derived: {
      provider: SeatPropsFamily,
      select: (_m, props) => props.controller,
    },
  },
}).make({
  init: () => null,
  update: {
    Outputs: ($, { reports }) => {
      $.props.controller.publishOutputs(reports);
      return $.model;
    },
  },
  view: (h) => {
    const { node, controller } = h.props;
    const derived = h.reads.derived;
    if (derived.inputError) {
      return drawSeatFailure(
        h,
        controller,
        node,
        derived.authoredChildren,
        derived.inputError,
        derived.commitSeq,
      );
    }
    const Target = lazyWidgetFor(node.tag);
    const drawBody = () => {
      if (derived.waitingData) {
        void Target.preload().catch(() => {});
        return SeatWaiting(h, {
          key: "waiting",
          props: {
            controller,
            node,
            authoredChildren: derived.authoredChildren,
            activeView: derived.activeView,
            commitSeq: derived.commitSeq,
          },
        });
      }
      return Target(h, {
        key: node.tag,
        props: {
          innerProps: derived.props,
          quietWords: derived.quietWords,
          authoredChildren: derived.authoredChildren,
          commitSeq: derived.commitSeq,
          onSettled: controller.onCommitted,
          onFailure: controller.onWaitingOrFailed,
          onEmit: controller.onEmit,
        },
        fallback: (result) =>
          result._tag === "Failure"
            ? drawSeatFailure(
                h,
                controller,
                node,
                derived.authoredChildren,
                result.cause,
                derived.commitSeq,
              )
            : drawInertAuthored(h, node, derived.authoredChildren, derived.activeView),
      });
    };
    if (!registry[node.tag]?.outputs) return drawBody();
    return WidgetOutput(h, {
      onEmit: {
        Reported: ({ reports }) => SeatMsg.Outputs({ reports }),
      },
      view: drawBody,
    });
  },
});

type SeatProvidedCall = (
  h: Html.H<typeof SeatMsg.Type>,
  options: {
    key: string;
    props: { controller: SeatController; node: SourceElement };
  },
) => never;

const SeatProvided: SeatProvidedCall = Component.provide(
  SeatInner as never,
  ((props: { controller: SeatController }) =>
    Layer.mergeAll(
      Layer.effectContext(
        leafServices(() => props.controller.host)(Effect.context<LeafServices>()),
      ),
      Layer.succeed(PresentationHost, ({ complete }: { complete: unknown }) =>
        Effect.sync(() => {
          props.controller.holdPresentation(complete as PromiseLike<unknown>);
        }),
      ),
    )) as never,
) as never;

const drawSeatHost = (
  h: Html.H<typeof SeatMsg.Type>,
  node: SourceElement,
  overrides: DrawOverrides | undefined,
  controller: SeatController,
  hostState: SeatHostState,
) => {
  const { status, recorded, settlement } = hostState;
  const seatMarks: Record<string, string | undefined> = {
    ...(status === "rendered"
      ? { "data-lf-rendered": "", "data-lf-failed": undefined }
      : status === "failed"
        ? { "data-lf-rendered": undefined, "data-lf-failed": "" }
        : { "data-lf-rendered": undefined, "data-lf-failed": undefined }),
    ...(decisionFor(node.tag)
      ? { [PAGE_PAINT_ATTRIBUTE.settlement]: settlement ?? undefined }
      : {}),
  };
  const el = h
    .el(node.tag)
    .key(overrides?.key ?? node.key)
    .attrs(mergeSourceAttrs(node, { ...overrides?.attrs, ...recorded, ...seatMarks }))
    .prop("lfSourceNode" as never, node as never)
    .onMount(SeatHostMount({ controller, node }) as never);
  return el.children(
    SeatProvided(h, {
      key: "provided",
      props: { controller, node },
    }),
    hostState.softFailure
      ? h.span
          .key("soft-failure")
          .attr("data-lf-gen", "1")
          .style({ display: "contents" })
          .onMount(Adopt({ nodes: [hostState.softFailure] }) as never)
      : null,
  );
};

const SeatRoot = Html.component({
  name: "leaf/SeatRoot",
  props: Schema.Struct({
    node: SourceElementRef,
    overrides: OverridesRef,
    drawing: Schema.NullOr(Schema.String),
  }),
  model: Schema.Struct({
    controller: ControllerRef,
  }),
  message: SeatMsg,
  reads: {
    hostState: {
      provider: SeatHostStateFamily,
      select: (model) => model.controller,
    },
  },
}).make({
  init: ($) => ({
    controller: createSeatController($.props.node, $.props.drawing),
  }),
  update: {
    Outputs: ($) => $.model,
  },
  view: (h, model) =>
    drawSeatHost(
      h,
      h.props.node,
      h.props.overrides,
      model.controller,
      h.reads.hostState,
    ),
});

/** Shared `Seat` component rendered by `AuthoredTree` for every declared widget tag. */
const Seat = Html.component({
  name: "leaf/Seat",
  props: Schema.Struct({
    node: SourceElementRef,
    overrides: OverridesRef,
  }),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    drawing: {
      provider: DrawingScope,
      optional: true,
    },
  },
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
const unseatedTasks = new WeakMap<
  Element,
  {
    readonly holds: Map<PromiseLike<unknown>, ReturnType<typeof holdRendering> | null>;
    handle: ReturnType<typeof attachApplicationPresentation> | null;
    readonly regionName: string;
  }
>();
let unseatedRegions = 0;

function handlePendingTask(event: PendingTaskEvent) {
  const path = event.composedPath();
  for (const node of path) {
    if (node instanceof Element) {
      const seat = seatControllers.get(node);
      if (seat) {
        seat.holdPendingTask(event.complete);
        return;
      }
    }
  }
  // Walk the composed path for an enclosing declared widget (e.g., a page-script widget
  // with no module whose child button dispatches `PendingTaskEvent`), falling back to the
  // dispatching element for undeclared custom elements and `lf-sample` frames.
  const owner =
    path.find(
      (node): node is Element =>
        node instanceof Element && Boolean(widgetDescriptor(node)),
    ) ?? (path[0] instanceof Element ? path[0] : null);
  if (!owner) return;
  let state = unseatedTasks.get(owner);
  if (!state) {
    const descriptor = widgetDescriptor(owner);
    const regionName =
      descriptor && !owner.matches("[data-lf-exhibit] *")
        ? widgetRegion(
            descriptor.id,
            owner.closest(MESSAGE_BODY) ? String(++unseatedRegions) : null,
          )
        : `element:${owner.localName}:drawing:${++unseatedRegions}`;
    const entry: {
      readonly holds: Map<
        PromiseLike<unknown>,
        ReturnType<typeof holdRendering> | null
      >;
      handle: ReturnType<typeof attachApplicationPresentation> | null;
      readonly regionName: string;
    } = (state = {
      holds: new Map(),
      handle: null,
      regionName,
    });
    unseatedTasks.set(owner, entry);
    watchOwner(owner, {
      connect() {
        for (const [promise, release] of entry.holds)
          if (!release) entry.holds.set(promise, holdRendering());
        if (entry.holds.size && !entry.handle) {
          entry.handle = attachApplicationPresentation(entry.regionName);
          entry.handle
            .present((reason) => showFailure(owner, reason))
            .resolve(Promise.all(entry.holds.keys()));
        }
      },
      disconnect() {
        entry.handle?.disconnect();
        entry.handle = null;
        for (const [promise, release] of entry.holds) {
          release?.("cancel");
          entry.holds.set(promise, null);
        }
      },
    });
  }
  const entry = state;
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
