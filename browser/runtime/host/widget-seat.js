/* Compiled from widget-seat.ts by build/typescript.mjs; edit that file. */ /* Leaf page widget `Seat` host rendered by `drawNodes` (`readings/authored-tree.ts`).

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
   - Loads `/widgets/<tag>.js` lazily via Effect UI `Component.lazy`, showing the
     authored children in an `inert` `<tag>` while waiting for the module or initial page
     data, and Leaf's failure box beside authored children on a load or render failure.
     A failed input gives the widget no value, so it stays drawn, with what the user did
     in it, and shows no old value as current, and the page says once why the input
     failed (`standInputFailure`).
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
  Queue,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { holdRendering } from "../base/rendering.js";
import { readAtom } from "../base/state-atom.js";
import { isWidgetHost, MESSAGE_BODY } from "../base/ui-marks.js";
import { drawingWidget } from "../base/widget-roots.js";
import { watchOwner } from "../dom/arrivals.js";
import { focused, getLastLocation, heldByLabel } from "../dom/focus.js";
import { holdFocus } from "../dom/focus-holds.js";
import { deepFocus } from "../dom/focus-targets.js";
import { strictRef } from "../lib/effect-helpers.js";
import {
  failureDetails,
  failureMessage,
  placesFailure,
  reportFailure,
  showFailure,
} from "../lib/failure.js";
import { describeFailure } from "../lib/exception.js";
import { PENDING_TASK,                       } from "../lib/pending-task.js";
import { holdingError } from "../transport/errors.js";
import { reportPageError } from "../transport/layer-client.js";
import { layoutChanged } from "../lib/widget-events.js";
import {
  drawSource,
  mergeSourceAttrs,
  sourceDataBody,
} from "../readings/authored-tree.js";
import { afterDraw } from "../readings/effect-root.js";
import { deferredArrival } from "../readings/presentation.js";
import { SeatFeature, SeatFlush,                    } from "../readings/seat.js";
import { clearHighlights } from "../readings/syntax.js";
import { ReadingRegions } from "../readings/reading-regions.js";
import {
  DispatchWidgetEvent,
  DrawingScope,
  FailedMount,
  HostMarks,
  PresentationReport,
  renderFailureBox,
  renderFailureWithAuthored,
  WidgetOutput,
  presentedHolds,
  WidgetPresentation,
} from "../readings/widget-primitives.js";
import {
  EMPTY_UNIT_ORIGINS,
  unitOriginsAtom,

} from "../records/projection/authored.js";
import { getService, WidgetProjection } from "./app-services.js";
import { releaseThreadSeats } from "../records/thread/surfaces.js";
import {
  initialViewId,
  matchesSourceSelector,
  readActiveView,
  sourceViewMemberId,
} from "../records/views.js";
import { widgetDescriptorFor } from "../records/widget-descriptors.js";
import { lazyWidgetFor } from "../records/widget-loader.js";
import { decisionFor, registry,                       } from "../state/registry.js";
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
  scopeKeyOf,
  selectedPath,
  widgetMetaAtom,


} from "../state/widget-output.js";
import {
  PAGE_OUTPUT_SCOPE,
  sealed,



} from "../state/page-source.js";
import { widgetStateWith } from "../state/widget-reading.js";

import {
  awaitsDataAttrs,
  joinDataDelivery,
  seatInput,


} from "./data.js";
import { leafServicesLayer } from "./leaf-services.js";

const SeatBoxPhaseSchema = Schema.Literals(["loading", "settled", "failed"]);

const SeatStatusSchema = Schema.Literals(["loading", "rendered", "failed"]);

// Keyed by a DOM `PendingTaskEvent`'s promise or a `HoldPresentation`'s id.




// Each property's primitive values, in the order the seat passed them, and the snapshot
// each came from.








const liveSeats = new WeakMap                   ();
// PendingTaskEvents dispatched by a child mount in the same `tree.committed` pass
// before the parent `<tag>`'s post-commit `SeatHostMount` registers in `liveSeats`.
const earlyPendingTasks = new WeakMap                                    ();
let seatRegions = 0;

/** Force a connected `Seat` to re-render with a fresh shallow copy of `state` so
 *  render-gate idempotence checks verify widgets do not mutate or accumulate across draws. */
export function replaySeat(host         )                       {
  return liveSeats.get(host)?.replay() ?? null;
}

// ---------- Derived external + kept atom families ----------

// An input the component reads under `property`, and the reading markup binds it to,
// or null where markup binds it to nothing.












const EMPTY_ORIGIN_MARKS                  = Object.freeze({});
const originPresentation = (
  origins                               ,
  surface                    ,
)                                                                         => {
  if (!origins.size) return { quietWords: "", originMarks: EMPTY_ORIGIN_MARKS };
  const words           = [];
  const marks                      = {};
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




















const settlementOutcomeFor = (
  tag        ,
  state                         ,
)                => {
  const decision = decisionFor(tag);
  const wanted = decision && state ? state[decision.verb]?.detail?.outcome : undefined;
  return typeof wanted === "string" && Object.hasOwn(decision .retires, wanted)
    ? wanted
    : null;
};

// Mark direct retired slot children declaratively on `Source` so every mounted copy of a
// deciding widget commits its host `data-lf-state` and its retired slots' `data-lf-retired`
// in one Effect UI pass, with no page-wide DOM sweep.
const applyRetiredChildren = (
  children                       ,
  tag        ,
  outcome               ,
)                        => {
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
  tag        ,
  state                         ,
)                                                      => {
  const verbs = registry[tag]?.verbs

               ;
  if (!verbs || !state) return null;
  let attrs                                            = null;
  for (const [verb, spec] of Object.entries(verbs)) {
    if (spec.record?.kind !== "value" || !spec.record.attr || !state[verb]) continue;
    attrs ??= {};
    const value = state[verb].value;
    attrs[spec.record.attr] =
      value === null || value === undefined ? undefined : String(value);
  }
  return attrs;
};

// The inputs the component reads, each at the place its module selects (`select`),
// which is the whole value until the module has registered.
const boundInputsFor = (
  node               ,
  outputScope             ,
  meta                        ,
)                             =>
  Object.entries                  (registry[node.tag]?.inputs ?? {}).flatMap(
    ([input, decl]) => {
      if (!decl.property) return [];
      const path = selectedPath(meta, input, node.attrs);
      const atom = seatInput(node.tag, input, decl, node.attrs, outputScope, path);
      return [{ input, property: decl.property, path, atom }];
    },
  );







const seatIdentity = (node               , drawing               )                 => {
  const scope              = node.scope ?? PAGE_OUTPUT_SCOPE;
  const outputScope              =
    scope.kind === "message" && drawing ? Object.freeze({ ...scope, drawing }) : scope;
  return Object.freeze({
    id: node.attrs.id ?? "",
    tag: node.tag,
    scope: outputScope,
    key: node.key,
  });
};

const seatExternalAtom = Atom.family(
  ({ node, drawing, replay }                 )                             => {
    const scope              = node.scope ?? PAGE_OUTPUT_SCOPE;
    const { id, tag, scope: outputScope } = seatIdentity(node, drawing);
    const decl = registry[tag];
    const scopeKey = scopeKeyOf(scope);
    const dataBody = decl?.content === "data" ? sourceDataBody(node) : null;

    // Structural equality keeps the reference `Seat` holds as its current snapshot when a
    // recomputation changes nothing, so `externalChanged()` reports only a real change.
    return Atom.make((get)                  => {
      const boundInputs = boundInputsFor(node, outputScope, get(widgetMetaAtom(tag)));
      const rawState = decl?.verbs && id ? widgetStateWith(get, id) : undefined;
      const state                          =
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

      const inputProps                          = {};
      const primitiveSnapshots                                                       =
        [];
      let inputError          = null;
      for (const entry of boundInputs) {
        if (!entry.atom) continue;
        // A failed reading passes no value, so the widget keeps drawing, with what
        // the user did in it, and shows no old value as current.
        const read = get(entry.atom);
        if (AsyncResult.isFailure(read)) inputError ??= Cause.squash(read.cause);
        const reading = AsyncResult.isSuccess(read) ? read.value : null;
        const value = reading ? reading.value : null;
        const snapshot = reading ? reading.snapshot : null;
        if (value !== null && typeof value === "object" && snapshot)
          supplied.set(value, snapshot);
        inputProps[entry.property] = value;
        primitiveSnapshots.push([entry.property, value, snapshot]);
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
        primitiveSnapshots,
        inputError,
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







const SeatKeptFamily = UiAtom.family(
  Atom.family(({ scopeKey, tag, id }             ) =>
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







const activeOutputCaptures = new Set            ();

function createSeatFocusHook()                {
  let held                  = [];
  const captured = new Set         ();
  const capture = (revising         ) => {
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

// The snapshot each object value a seat passed came from. Inputs bound to one source
// share its value, so the input a stamp names comes from the seat (`projectDrawn`).
const supplied = new WeakMap                       ();

function recordPrimitives(
  history                  ,
  entries                                                               ,
) {
  for (const [property, value, snapshot] of entries) {
    if (value === null || typeof value === "object" || !snapshot) continue;
    const primitives = history.get(property) ?? new Map();
    primitives.delete(value);
    primitives.set(value, snapshot);
    history.set(property, primitives);
  }
}

function projectDrawn(
  host         ,
  detail                         ,
  inputs                            ,
  history                  ,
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
  const { input, property, atom } = entry;
  const value = detail[property];
  let snapshot                                  ;
  if (!atom || value === null) snapshot = null;
  else if (typeof value === "object") snapshot = supplied.get(value);
  else {
    const primitives = history.get(property);
    if (primitives?.has(value)) {
      for (const candidate of primitives.keys()) {
        if (candidate === value) break;
        primitives.delete(candidate);
      }
      snapshot = primitives.get(value);
    }
  }
  if (snapshot === undefined) {
    throw new Error(
      `<${host.localName} id=${host.id}> drew a ${property} Leaf did not set`,
    );
  }
  // The origin names the place the input read, which each datum's own path extends.
  const at = snapshot && snapshot.path.length > 0 ? { path: snapshot.path } : {};
  getService(WidgetProjection, host.ownerDocument).projectMarked(
    host,
    snapshot === null
      ? null
      : "derived" in snapshot
        ? { origin: { derived: snapshot.derived, ...at } }
        : {
            source: snapshot.source,
            revision: snapshot.revision,
            origin: {
              input,
              source: snapshot.source,
              contract: snapshot.contract,
              revision: snapshot.revision,
              ...at,
            },
          },
  );
}

// ---------- Failed inputs ----------

// One error for each reason inputs fail for, as a source that fails or holds another
// contract, however many widgets read it: the user's Errors list holds it while any
// seat does (`holdingError`), and the agent hears it once.

const NO_INPUT_FAILURE                   = { reason: null, release: () => {} };
const inputFailures = new Map


 ();
const standInputFailure = (reason         )                   => {
  if (reason === null) return NO_INPUT_FAILURE;
  const words = describeFailure(reason);
  let held = inputFailures.get(words);
  if (!held) {
    held = { seats: 0, hold: holdingError() };
    held.hold(words);
    reportPageError(reason);
    inputFailures.set(words, held);
  }
  const standing = held;
  standing.seats++;
  let released = false;
  return {
    reason,
    release: () => {
      if (released) return;
      released = true;
      if (--standing.seats > 0) return;
      standing.hold(null);
      inputFailures.delete(words);
    },
  };
};

// ---------- Per-seat service, host mount, and components ----------




















class SeatHost extends Context.Service                           ()("leaf/SeatHost") {}

class PublishOutputs extends Command.Service                ()(
  "leaf/SeatPublishOutputs",
  { args: { reports: Schema.Array(Schema.Any) } },
) {}

class ProjectDrawn extends Command.Service              ()("leaf/SeatProjectDrawn", {
  args: { detail: Schema.Any, sent: Schema.Any },
}) {}

const makeSeatLayer = (identity                ) => {
  let bound                     = null;
  let disposed = false;
  const holds = new Set                      ();

  const trackHold = (
    complete                      ,
    onReject                            ,
  ) => {
    if (disposed || holds.has(complete)) return;
    holds.add(complete);
    bound?.syncHolds();
    const finish = (failed                               ) => {
      if (!holds.delete(complete)) return;
      if (failed && !disposed) onReject?.(failed.reason);
      if (!disposed) bound?.syncHolds();
    };
    Promise.resolve(complete).then(
      () => finish(),
      (reason) => finish({ reason }),
    );
  };

  const service                  = {
    holds,
    attach: (binding) => {
      bound = binding;
      return () => {
        if (bound === binding) {
          bound = null;
          disposed = true;
          holds.clear();
        }
      };
    },
    trackHold,
  };

  return Layer.mergeAll(
    Layer.succeed(SeatHost, service),
    leafServicesLayer(identity, () => bound?.host ?? null),
    PublishOutputs.toLayer(({ reports }) =>
      Effect.sync(() => {
        bound?.publishOutputs(reports);
      }),
    ),
    ProjectDrawn.toLayer(({ detail, sent }) =>
      Effect.sync(() => {
        bound?.handleDrawn(
          detail && typeof detail === "object"
            ? (detail                           )
            : {},
          sent                                         ,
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

const objRef =    () =>
  strictRef   ((v)         => typeof v === "object" && v !== null);
const ExtRef = objRef                 ();
const AtomRef = objRef                            ();
// Each failure by reference: Effect's `Equal` finds two Causes of same-message Errors
// equal, which would keep a retried draw's failure from reaching `reportOnce`, and
// leave it to the runtime's logger to report (base/effect-runtime.ts).
const FailureCauseRef = strictRef         ((_v)                => true);
const SoftFailureRecord = Schema.NullOr(
  Schema.Struct({
    message: Schema.String,
    source: Schema.String,
    ext: ExtRef,
  }),
);

const SeatMsg = UiSchema.TaggedEnum({
  PresentationChanged: {},
  BoxFailed: { cause: Schema.Any },
  ExternalChanged: { waitingData: Schema.Boolean },
  Drawn: { detail: Schema.Any },
  SoftFailed: { message: Schema.String, source: Schema.String },
  Replay: {},
});

const SeatInnerMsg = UiSchema.TaggedEnum({
  Failed: { cause: Schema.Any },
  Outputs: { reports: Schema.Array(Schema.Any) },
});

const SeatInnerEvent = UiSchema.TaggedEnum({
  Failed: { cause: Schema.Any },
});

const SeatModel = Schema.Struct({
  failed: Schema.Boolean,
  rendered: Schema.Boolean,
  failureCause: FailureCauseRef,
  softFailure: SoftFailureRecord,
  replay: Schema.Number,
});


const activeSoftFailure = (
  model           ,
  ext                 ,
)                                                               =>
  model.softFailure && model.softFailure.ext === ext
    ? { message: model.softFailure.message, source: model.softFailure.source }
    : null;

const seatStatus = (model           , ext                 )             =>
  activeSoftFailure(model, ext) || model.failed || ext.inputError !== null
    ? "failed"
    : ext.waitingData
      ? "loading"
      : model.rendered
        ? "rendered"
        : "loading";

// Custom element bindings per widget tag so `drawn` events attach declaratively during
// element creation, before any child mount runs.
const makeSeatElement = (tag        ) =>
  Html.customElement({
    tag: tag                         ,
    properties: { lfSourceNode: Schema.Any, lfWidgetHost: Schema.Boolean },
    events: { drawn: Schema.Unknown },
  });
const seatElements = new Map                                            ();
const seatElementFor = (tag        ) => {
  let bound = seatElements.get(tag);
  if (!bound) {
    bound = makeSeatElement(tag);
    seatElements.set(tag, bound);
  }
  return bound;
};

// Post-commit mount on `<tag>` acquiring and disposing host-backed Seat resources
// (presentation tickets, rendering holds, arrival holds, data delivery, output
// publication, and failure placement) in one scope driven by `SeatRoot` and external
// state.
const SeatHostMount = Mount.makeStream(
  "leaf/SeatHost",
  {
    args: {
      ext: ExtRef,
      externalAtom: AtomRef,
      drawing: Schema.NullOr(Schema.String),
      box: SeatBoxPhaseSchema,
      status: SeatStatusSchema,
      holdPresented: Schema.Array(Schema.Number),
      holdArrived: Schema.Boolean,
      failureCause: FailureCauseRef,
      hasSoftFailure: Schema.Boolean,
    },
  },
  (hostNode         , initial, changes) =>
    Stream.callback                                      ((queue) =>
      Effect.gen(function* () {
        const seatHost = yield* SeatHost;
        const activeHost = hostNode           ;
        const emit = (msg                     ) => Queue.offerUnsafe(queue, msg);
        const { drawing } = initial;
        let currentExt = initial.ext;
        let latestAtom = initial.externalAtom;
        let currentBox               = initial.box;
        let currentStatus             = initial.status;
        let currentHoldPresented = initial.holdPresented;
        let currentHoldArrived = initial.holdArrived;
        let currentHasSoftFailure = initial.hasSoftFailure;
        let disposed = false;
        let ownerConnected = false;
        let reportedError          = null;
        let lastOutputs                                           = null;
        let producer                                                = null;
        let renderRegion                                                     = null;
        let activeTicket

                 = null;
        let readyHold                                          = null;
        let arrivalHold                                    = null;
        let pendingPublish = 0;
        const producerHolds          = new Map();
        const sentPrimitives                   = new Map();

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
          // Each open DOM `PendingTaskEvent` and each widget `HoldPresentation`
          // (`until: "presented"`) holds rendering readiness on its own
          // (`base/rendering.js`), while `HoldPresentation` (`until: "arrived"`)
          // holds `deferredArrival`.
          if (currentHoldArrived && ownerConnected) {
            if (!arrivalHold) {
              arrivalHold = Promise.withResolvers      ();
              deferredArrival(arrivalHold.promise);
            }
          } else {
            arrivalHold?.resolve();
            arrivalHold = null;
          }
          const open = new Set                               ([
            ...seatHost.holds.keys(),
            ...currentHoldPresented,
          ]);
          for (const [complete, release] of producerHolds) {
            if (open.has(complete)) continue;
            producerHolds.delete(complete);
            release?.(activeHost.isConnected ? "settle" : "cancel");
          }
          for (const complete of open)
            if (!producerHolds.has(complete))
              producerHolds.set(complete, ownerConnected ? holdRendering() : null);
          const failed = currentStatus === "failed";
          const drawingBox =
            currentBox !== "settled" && !currentExt.waitingData && !failed;
          if (drawingBox || open.size > 0 || pendingPublish > 0) {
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
          if (currentBox === "settled" && currentStatus === "loading") return;
          const ticket = activeTicket;
          activeTicket = null;
          const release = readyHold;
          readyHold = null;
          ticket?.resolve(undefined);
          // A promise reaction can precede the observer delivering the host's departure.
          release?.(activeHost.isConnected ? "settle" : "cancel");
        };

        // The failure this seat's inputs stand in, held for the page while they do.
        let heldInput = NO_INPUT_FAILURE;
        // Report each failure once until the seat next draws: a retried draw can fail
        // with the reason it failed with before.
        const reportOnce = (cause         ) => {
          const reason = Cause.isCause(cause) ? Cause.squash(cause) : cause;
          if (reason === reportedError) return;
          reportedError = reason;
          releaseThreadSeats(activeHost);
          reportFailure(activeHost, reason);
        };

        const holdPendingTask = (complete                      ) => {
          if (disposed) return;
          const startedExt = currentExt;
          seatHost.trackHold(complete, (reason) => {
            if (startedExt === currentExt)
              emit(SeatMsg.SoftFailed(failureDetails(activeHost, reason)));
            reportPresentationError(reason, activeHost.ownerDocument);
          });
        };

        const publishOutputs = (reports                    ) => {
          if (disposed) return;
          const id = currentExt.node.attrs.id ?? "";
          if (!id) return;
          producer ??= mountOutputProducer(
            currentExt.outputScope,
            id,
            currentExt.node.tag,
            activeHost,
          );
          const merged                          = {};
          for (const report of reports) {
            if (report && typeof report === "object") Object.assign(merged, report);
          }
          if (lastOutputs && Equal.equals(lastOutputs, merged)) return;
          lastOutputs = merged;
          producer.publish(merged);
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

        // What the widget last reported drawing, by the property it named.
        let drew                                    = null;
        const handleDrawn = (
          detail                         ,
          sent                                       ,
        ) => {
          if (disposed || !hasInputs) return;
          // The widget can report a draw of the inputs this commit gave it before the
          // post-commit `changes` stream below has recorded them.
          recordPrimitives(sentPrimitives, sent);
          try {
            projectDrawn(activeHost, detail, currentExt.boundInputs, sentPrimitives);
            const [property] = Object.keys(detail);
            drew = property === undefined ? null : [property, detail[property]];
          } catch (error) {
            if (!disposed) {
              emit(SeatMsg.SoftFailed(failureDetails(activeHost, error)));
              reportFailure(activeHost, error);
            }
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
            const unplaceFailure = placesFailure(activeHost, (failure) => {
              emit(SeatMsg.SoftFailed(failure));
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
                arrivalHold?.resolve();
                arrivalHold = null;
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
              syncHolds: syncReadiness,
              publishOutputs,
              handleDrawn,
            });
            const early = earlyPendingTasks.get(activeHost);
            if (early) {
              earlyPendingTasks.delete(activeHost);
              for (const complete of early) holdPendingTask(complete);
            }
            return { stopOwner, leaveData, detach, unplaceFailure };
          }),
          ({ stopOwner, leaveData, detach, unplaceFailure }) =>
            Effect.sync(() => {
              disposed = true;
              unplaceFailure();
              detach();
              liveSeats.delete(activeHost);
              earlyPendingTasks.delete(activeHost);
              for (const release of producerHolds.values()) release?.("cancel");
              producerHolds.clear();
              arrivalHold?.resolve();
              arrivalHold = null;
              leaveData?.();
              heldInput.release();
              producer?.release();
              producer = null;
              stopOwner();
              clearHighlights(activeHost);
            }),
        );

        let seenFirst = false;
        yield* Stream.runForEach(
          changes,
          ({
            ext,
            externalAtom,
            box,
            status,
            holdPresented,
            holdArrived,
            failureCause,
            hasSoftFailure,
          }) =>
            Effect.sync(() => {
              const prevExt = currentExt;
              const prevStatus = currentStatus;
              const prevHasSoftFailure = currentHasSoftFailure;
              currentExt = ext;
              latestAtom = externalAtom;
              currentBox = box;
              currentStatus = status;
              currentHoldPresented = holdPresented;
              currentHoldArrived = holdArrived;
              currentHasSoftFailure = hasSoftFailure;
              if (seenFirst && ext !== prevExt) {
                if (ext.waitingData || prevHasSoftFailure)
                  emit(SeatMsg.ExternalChanged({ waitingData: ext.waitingData }));
              }
              recordPrimitives(sentPrimitives, ext.primitiveSnapshots);
              // A value equal to the one the widget drew, from another snapshot, as a
              // revision that selects an equal record gives, draws nothing new, so the
              // widget reports no draw: the seat stamps what stands with its snapshot.
              const now = drew && ext.primitiveSnapshots.find(([p]) => p === drew [0]);
              if (drew && now && now[1] !== drew[1] && Equal.equals(now[1], drew[1]))
                handleDrawn({ [now[0]]: now[1] }, ext.primitiveSnapshots);
              if (status === "rendered") reportedError = null;
              if (ext.inputError !== heldInput.reason) {
                heldInput.release();
                heldInput = standInputFailure(ext.inputError);
              }
              if (box === "failed" && failureCause !== null) reportOnce(failureCause);
              // Notify layout and presentation once the seat reaches `rendered`, since
              // initially held widgets mount `settled` while still showing placeholders.
              if (prevStatus !== "rendered" && status === "rendered") {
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

// The loading view, which says it stands, so `SeatRoot` keeps the `<tag>` inert for
// exactly as long as it does: while the widget's code or first data is on its way. A
// widget whose code has arrived mounts at once and never draws it.
const SeatLoading = Html.component({
  name: "leaf/SeatLoading",
  model: Schema.Null,
  message: Schema.Never,
  slots: ["children"],
  reads: {
    presentation: { provider: WidgetPresentation, report: () => "loading"          },
  },
}).make({ init: () => null, update: {}, view: (h) => h.slots.children });

// While a widget loads, its authored children show as written, with every view but the
// open one hidden as the loaded widget will hide them, inside the inert `<tag>`
// (`SeatRoot`).
const drawLoadingAuthored =      (
  h             ,
  node               ,
  authoredChildren                       ,
  activeView                           ,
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
    Failed: ($, { cause }) => $.emit(SeatInnerEvent.Failed({ cause })),
    Outputs: ($, { reports }) => $.run(PublishOutputs.make({ reports })),
  },
  view: (h) => {
    const { ext } = h.props;
    const { node, authoredChildren } = ext;
    const Target = lazyWidgetFor(node.tag);
    const drawBody = () => {
      if (ext.waitingData) {
        void Target.preload().catch(() => {});
        return drawLoadingAuthored(h, node, authoredChildren, ext.activeView);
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

const canRenderNow = (
  ext                 ,
  failed         ,
  reports                               ,
) =>
  !failed &&
  !ext.waitingData &&
  reports.includes("mounted") &&
  presentedHolds(reports).length === 0;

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
    },
  },
}).make({
  init: () => ({
    failed: false,
    rendered: false,
    failureCause: null,
    softFailure: null,
    replay: 0,
  }),
  update: {
    PresentationChanged: ($) => {
      const reports = $.reads.presentation;
      const mounted = reports.includes("mounted");
      const failed = $.model.failed && !mounted;
      const canRender = canRenderNow($.reads.external, failed, reports);
      return $.evolve({
        failed: () => failed,
        failureCause: (was         ) => (failed ? was : null),
        rendered: (was) => !failed && (was || canRender),
      });
    },
    BoxFailed: ($, { cause }) =>
      $.evolve({
        failed: () => true,
        rendered: () => false,
        failureCause: () => cause,
      }),
    ExternalChanged: ($, { waitingData }) => {
      if (waitingData) {
        return $.evolve({
          failed: () => false,
          failureCause: () => null,
          rendered: () => false,
          softFailure: () => null,
        });
      }
      const rendered =
        !$.model.failed &&
        ($.model.rendered ||
          canRenderNow($.reads.external, false, $.reads.presentation));
      return rendered !== $.model.rendered || $.model.softFailure
        ? $.evolve({ rendered: () => rendered, softFailure: () => null })
        : $;
    },
    Drawn: ($, { detail }) =>
      $.run(ProjectDrawn.make({ detail, sent: $.reads.external.primitiveSnapshots })),
    SoftFailed: ($, { message, source }) =>
      $.evolve({ softFailure: () => ({ message, source, ext: $.reads.external }) }),
    Replay: ($) => $.evolve({ replay: (n) => n + 1 }),
  },
  view: (h, model) => {
    const { node, overrides, drawing } = h.props;
    const ext = h.reads.external;
    const reports = h.reads.presentation;
    const host = h.reads.host;
    const hostError = host.error;
    const mounted = reports.includes("mounted");
    const box               =
      model.failed || hostError !== null
        ? "failed"
        : mounted && !ext.waitingData
          ? "settled"
          : "loading";
    const holdPresented = presentedHolds(reports);
    const holdArrived = reports.includes("arrived");
    const softFailure =
      activeSoftFailure(model, ext) ??
      (hostError !== null
        ? { message: failureMessage(node.tag, hostError), source: "" }
        : null);
    const status = hostError !== null ? "failed" : seatStatus(model, ext);
    // While the loading view stands, nothing in it takes focus or typing, which the
    // draw would replace. A failure view shown in its place stays readable and usable,
    // and takes no typing where the page around it is editable
    // (`renderFailureWithAuthored`).
    const loading = reports.includes("loading") && status !== "failed";
    const failureView = model.failed;
    const seatMarks                                     = {
      ...(loading ? { inert: "" } : {}),
      ...(failureView ? { contenteditable: "false" } : {}),
      "data-lf-rendered": status === "rendered" ? "" : undefined,
      "data-lf-failed": status === "failed" ? "" : undefined,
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
      drawing,
      box,
      status,
      holdPresented,
      holdArrived,
      failureCause: model.failureCause ?? hostError,
      hasSoftFailure: softFailure !== null,
    });
    const inner = SeatInner(h, {
      key: "inner",
      props: { ext },
      onEmit: {
        Failed: ({ cause }) => SeatMsg.BoxFailed({ cause }),
      },
    });
    const softFailureBox = softFailure
      ? renderFailureBox(h, softFailure).key("failure")
      : null;
    // A widget its marks make a reading region's body, as a pane's body or a
    // workspace's part, holds the region from a part's own layer for as long as the
    // marks name it, beside the host's own mount.
    const region = attrs[PAGE_PAINT_ATTRIBUTE.scrollSurface];
    return ReadingRegions(h, {
      view: (regions) => {
        const host = seatElementFor(node.tag)(h).key(node.key).attrs(attrs);
        return (region === undefined ? host : regions.region(host, { name: region }))
          .prop("lfSourceNode", node)
          .prop("lfWidgetHost", true)
          .onMount(mount)
          .on("drawn", (detail) => SeatMsg.Drawn({ detail }))
          .children(inner, softFailureBox);
      },
    });
  },
});

const SeatedRoot = Component.provide(SeatRoot, {
  key: ({ node, drawing }) => seatIdentity(node, drawing),
  layer: (identity) => makeSeatLayer(identity),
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

/** Document layer providing `SeatFeature` and `SeatFlush` to page and chrome roots. */
export const seatLayer = Layer.merge(
  SeatFeature.toLayer(Seat),
  Layer.succeed(SeatFlush, createSeatFocusHook),
);

// Document-level adapter for the Web Components `pending-task` protocol: routes events
// bubbling from inside a mounted `Seat` into that Seat's single `widget:${id}:render`
// readiness gate, and holds an element-scoped region for undeclared custom elements,
// non-module widgets, and `lf-sample` frames outside a Seat.





const unseatedTasks = new WeakMap                            ();
let unseatedRegions = 0;

function handlePendingTask(event                  ) {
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
      (node)                  =>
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
