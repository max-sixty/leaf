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
     strictly after DOM commit (`SettledMount`).

   Loaded only by Leaf's browser entry (`browser/leaf.ts`), keeping
   `browser/runtime/effect-widget.ts` lightweight and 100% portable on plain HTML pages. */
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
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { holdRendering } from "../base/rendering.js";
import { sameFields, share } from "../base/snapshot.js";
import { drawingWidget } from "../base/widget-roots.js";
import { strictRef } from "../lib/effect-helpers.js";
import { failSoft, placesFailure, reportFailure, showFailure } from "../lib/failure.js";
import { PENDING_TASK, type PendingTaskEvent } from "../lib/pending-task.js";
import { layoutChanged } from "../lib/widget-events.js";
import { watchOwner } from "../dom/arrivals.js";
import {
  drawNodes,
  drawSource,
  mergeSourceAttrs,
  setSeatRenderer,
  sourceDataBody,
  SourceElementRef,
  type DrawOverrides,
  type SourceElement,
  type SourceNode,
} from "../readings/authored-tree.js";
import { Adopt, afterDraw, keepAcross } from "../readings/effect-root.js";
import { projectMarked } from "../records/projection/data.js";
import { projectionOriginsAtom } from "../records/projection/authored.js";
import {
  initialViewId,
  matchesSourceSelector,
  readActiveView,
  sourceViewMemberId,
} from "../records/views.js";
import { importWidgetModule, setWidgetPreloader } from "../records/widget-loader.js";
import { setMessagePendingTaskHandler } from "../records/thread/messages.js";
import { widgetDescriptor } from "../records/widget-descriptors.js";
import {
  bindingAttributes,
  registry,
  type InputDeclaration,
} from "../state/registry.js";
import {
  attachApplicationPresentation,
  attachWidgetPresentation,
  presentDocument,
  reportPresentationError,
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
import { mounted } from "./mounted.js";
import {
  metaVersion,
  PresentationHost,
  registerCommitted,
  renderFailureWithAuthored,
  unregisterCommitted,
  WidgetOutput,
  wrapSeatedBox,
} from "./widget-primitives.js";

type SeatedBoxCall = ((
  h: Html.H<typeof SeatMsg.Type>,
  options: {
    key: string;
    props: {
      innerProps: Readonly<Record<string, unknown>>;
      quietWords: string;
      flow: boolean;
      authoredChildren: readonly SourceNode[];
      commitSeq: number;
      onSettled: () => void;
      onFailure: (cause: unknown) => void;
      onEmit?: (event: { readonly _tag: string }) => void;
    };
    fallback: (result: { _tag: string; cause?: unknown }) => unknown;
  },
) => never) & { preload?: () => Promise<void> };

type SeatStatus = "loading" | "rendered" | "failed";

// Cache one `Component.lazy` descriptor per widget tag (relying on the two-line `lazy.js`
// mount-order fix in `build/vendor.mjs` so async mounts run post-commit on connected DOM
// nodes). The fulfilled ES module's `export default` is the sole component authority.
const lazyWidgets = new Map<string, SeatedBoxCall>();

const lazyWidgetFor = (tag: string): SeatedBoxCall => {
  let lazy = lazyWidgets.get(tag);
  if (!lazy) {
    lazy = Component.lazy(tag, async () => {
      const mod = await importWidgetModule(tag);
      const Inner = mod?.default as Component.Mountable.Any | undefined;
      if (!Inner) {
        throw new Error(
          `leaf: widget module /widgets/${tag}.js must export defineWidget(...) as default`,
        );
      }
      return wrapSeatedBox(tag, Inner) as never;
    }) as never;
    lazyWidgets.set(tag, lazy);
  }
  return lazy;
};

// Live Seat controllers keyed by their rendered `<tag>` host element (for render-gate
// replay idempotence checks).
const seatControllers = new WeakMap<Element, SeatController>();
let seatRegions = 0;

const isFlowNode = (node: SourceElement): boolean =>
  node.marks?.["data-lf-flow"] !== undefined ||
  Object.hasOwn(node.attrs, "data-lf-flow");

/** Force a connected `Seat` to re-render with a fresh shallow copy of `state` so
 *  render-gate idempotence checks verify widgets do not mutate or accumulate across draws. */
export function replaySeat(host: Element): Promise<void> | null {
  return seatControllers.get(host)?.replay() ?? null;
}

type DerivedExternal = Readonly<{
  node: SourceElement;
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
  softFailure: HTMLDivElement | null;
}>;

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

function createSeatController(initialNode: SourceElement): SeatController {
  const sourceAtom = Atom.make<SourceElement>(initialNode);
  const statusAtom = Atom.make<SeatStatus>("loading");
  const softFailureAtom = Atom.make<HTMLDivElement | null>(null);
  const replayAtom = Atom.make(0);
  const scope: OutputScope = initialNode.scope ?? PAGE_OUTPUT_SCOPE;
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
            scope,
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
    return !currentNode.inExhibit && Boolean(id)
      ? `widget:${id}:render`
      : `seat:${currentNode.tag}:${++seatRegions}`;
  };
  let assignedRegionName: string | null = null;
  const attachRegion = (): string => {
    const id = currentNode.attrs.id ?? "";
    const namedWidget = !currentNode.inExhibit && Boolean(id);
    const regionName = (assignedRegionName ??= regionNameOf());
    renderRegion ??= namedWidget
      ? attachWidgetPresentation(id)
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
    if (
      boxCommitted &&
      reportedError === null &&
      documentRuntime.registry.get(softFailureAtom) === null
    )
      setStatus("rendered");
    const ticket = activeTicket;
    activeTicket = null;
    ticket?.resolve(undefined);
    const release = readyHold;
    readyHold = null;
    release?.("settle");
  };

  const holdPresentation = (complete: PromiseLike<unknown>) => {
    openHolds.add(complete);
    syncReadiness();
    const release = () => {
      if (!openHolds.delete(complete)) return;
      syncReadiness();
    };
    Promise.resolve(complete).then(release, release);
  };

  const holdPendingTask = (complete: PromiseLike<unknown>) => {
    if (openHolds.has(complete)) return;
    const seq = commitSeq;
    openHolds.add(complete);
    syncReadiness();
    Promise.resolve(complete).then(
      () => {
        if (!openHolds.delete(complete)) return;
        syncReadiness();
      },
      (reason) => {
        if (!openHolds.delete(complete)) return;
        if (host) {
          if (seq === commitSeq) showFailure(host, reason);
          reportPresentationError(reason);
        }
        syncReadiness();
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

    return Object.freeze({
      node,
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
    const { node } = ext;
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
      children: node.children,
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
    return { status, recorded: recordedAttrsFor(node.tag, state), softFailure };
  }).pipe(Atom.withEquality(sameSeatHostState));

  const setStatus = (next: SeatStatus) => {
    if (documentRuntime.registry.get(statusAtom) !== next)
      documentRuntime.registry.set(statusAtom, next);
  };

  const setSoftFailure = (box: HTMLDivElement | null) => {
    const prior = documentRuntime.registry.get(softFailureAtom);
    if (box) Equal.byReferenceUnsafe(box);
    if (prior && prior !== box) prior.remove();
    if (prior !== box) documentRuntime.registry.set(softFailureAtom, box);
  };

  // A box that takes the place of the fallback draws the authored children anew, so
  // the marks the document's regions painted on the fallback's nodes, such as a
  // settlement's retired slots (records/projection/presentation.js), left with them.
  // The seat changed the document, so it presents it, before its own region settles.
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
          mounted()?.releaseThreadSeats(host);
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
    producer ??= mountOutputProducer(scope, id, currentNode.tag);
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
      },
    });
    if (hasInputs) leaveData = joinDataDelivery(regionName);
    if (id && decl?.outputs) {
      producer ??= mountOutputProducer(scope, id, currentNode.tag);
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

    // Subscribe to `externalAtom` so synchronous pre-mutation focus capture and
    // presentation-ticket staging run BEFORE Effect UI's microtask flush mutates DOM,
    // while `Kept.set` updates never disturb focus.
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
      unsubscribeExternal();
      drawnAbort?.abort();
      nextKeeper.cancel();
      if (keeper === nextKeeper) keeper = null;
      unregisterCommitted(activeHost);
      if (host === activeHost) host = null;
      openHolds.clear();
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
// BEFORE child widget mounts or `SettledMount` fire on the initial commit.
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

const drawInertAuthored = (
  h: Html.H<typeof SeatMsg.Type>,
  controller: SeatController,
  node: SourceElement,
  settledWaiting: boolean,
  commitSeq: number,
  activeView: string | null | undefined,
) => {
  const memberSelector = registry[node.tag]?.views?.members;
  const children =
    memberSelector && activeView !== undefined
      ? node.children.map((child) => {
          if (
            typeof child === "string" ||
            !matchesSourceSelector(child, memberSelector)
          )
            return drawSource(h, child);
          const isOpen =
            activeView !== null && sourceViewMemberId(child) === activeView;
          return drawSource(h, child, {
            attrs: {
              "data-lf-view": "",
              hidden: isOpen ? undefined : "",
            },
          });
        })
      : drawNodes(h, node.children);
  const span = h.span
    .attr("data-lf-authored", "")
    .attr("data-lf-flow", isFlowNode(node) ? "" : undefined)
    .attr("inert", "")
    .style({ display: "contents" });
  return (
    settledWaiting
      ? span.onMount(SeatStatusMount({ controller, error: null, commitSeq }) as never)
      : span
  ).children(children);
};

const drawSeatFailure = (
  h: Html.H<typeof SeatMsg.Type>,
  controller: SeatController,
  node: SourceElement,
  cause: unknown,
  commitSeq: number,
) =>
  renderFailureWithAuthored(
    h,
    node.tag,
    cause,
    node.children,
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
      owner: SeatPropsFamily,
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
        derived.inputError,
        derived.commitSeq,
      );
    }
    const Target = lazyWidgetFor(node.tag);
    const drawBody = () => {
      if (derived.waitingData) {
        void Target.preload?.();
        return drawInertAuthored(
          h,
          controller,
          node,
          true,
          derived.commitSeq,
          derived.activeView,
        );
      }
      return Target(h, {
        key: node.tag,
        props: {
          innerProps: derived.props,
          quietWords: derived.quietWords,
          flow: isFlowNode(node),
          authoredChildren: node.children,
          commitSeq: derived.commitSeq,
          onSettled: controller.onCommitted,
          onFailure: controller.onWaitingOrFailed,
          onEmit: controller.onEmit,
        },
        fallback: (result) =>
          result._tag === "Failure"
            ? drawSeatFailure(h, controller, node, result.cause, derived.commitSeq)
            : drawInertAuthored(
                h,
                controller,
                node,
                false,
                derived.commitSeq,
                derived.activeView,
              ),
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
  const { status, recorded } = hostState;
  const seatMarks: Record<string, string | undefined> =
    status === "rendered"
      ? { "data-lf-rendered": "", "data-lf-failed": undefined }
      : status === "failed"
        ? { "data-lf-rendered": undefined, "data-lf-failed": "" }
        : { "data-lf-rendered": undefined, "data-lf-failed": undefined };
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

/** Shared `Seat` component rendered by `AuthoredTree` for every declared widget tag. */
const Seat = Html.component({
  name: "leaf/Seat",
  props: Schema.Struct({
    node: SourceElementRef,
    overrides: OverridesRef,
  }),
  model: Schema.Struct({
    controller: ControllerRef,
  }),
  message: SeatMsg,
  reads: {
    hostState: {
      owner: SeatHostStateFamily,
      select: (model) => model.controller,
    },
  },
}).make({
  init: ($) => ({
    controller: createSeatController($.props.node),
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

/** Install `Seat` as `AuthoredTree`'s widget seat renderer and `Component.lazy.preload`
 *  as `widget-loader`'s warmer. */
export function installWidgetSeats() {
  setWidgetPreloader((tag) => lazyWidgetFor(tag).preload?.() ?? Promise.resolve());
  setSeatRenderer((h, node, overrides) =>
    Seat(h as never, {
      key: overrides?.key ?? node.key,
      props: { node, overrides },
    }),
  );
}

installWidgetSeats();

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
  const [origin] = path;
  if (!(origin instanceof Element)) return;
  let state = unseatedTasks.get(origin);
  if (!state) {
    const descriptor = widgetDescriptor(origin);
    const regionName =
      descriptor && !origin.matches("[data-lf-exhibit] *")
        ? `widget:${descriptor.id}:render`
        : `element:${origin.localName}:drawing:${++unseatedRegions}`;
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
    unseatedTasks.set(origin, entry);
    watchOwner(origin, {
      connect() {
        for (const [promise, release] of entry.holds)
          if (!release) entry.holds.set(promise, holdRendering());
        if (entry.holds.size && !entry.handle) {
          entry.handle = attachApplicationPresentation(entry.regionName);
          entry.handle
            .present((reason) => showFailure(origin, reason))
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
  entry.holds.set(event.complete, origin.isConnected ? holdRendering() : null);
  const done = () => {
    entry.holds.get(event.complete)?.(origin.isConnected ? "settle" : "cancel");
    entry.holds.delete(event.complete);
  };
  Promise.resolve(event.complete).then(done, done);
  if (origin.isConnected) {
    entry.handle ??= attachApplicationPresentation(entry.regionName);
    entry.handle
      .present((reason) => showFailure(origin, reason))
      .resolve(Promise.all(entry.holds.keys()));
  }
}

document.addEventListener(PENDING_TASK, handlePendingTask);
setMessagePendingTaskHandler(handlePendingTask);
