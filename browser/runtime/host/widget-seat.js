/* Compiled from widget-seat.ts by build/typescript.mjs; edit that file. */ /* Leaf page widget `Seat` host installed on `AuthoredTree` (`readings/authored-tree.ts`).

   Every declared tag with a widget module renders through one shared `Seat`:
   - Renders the outer `<tag>` once on first render (with authored attributes, declared
     registry marks, `.prop("lfSourceNode", node)`, and lazy host-backed services —
     no two-phase rebuild of nested children).
   - Loads `/widgets/<tag>.js` once per tag, rendering bare authored children while
     loading (preserving user edits made during slow loads via seat-scoped
     `FallbackCarry`) and Leaf's failure box beside authored children on failure.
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
import { afterSettling, holdRendering } from "../base/rendering.js";
import { share } from "../base/snapshot.js";
import { drawingWidget } from "../base/widget-roots.js";
import { strictRef } from "../lib/effect-helpers.js";
import { failSoft, reportFailure } from "../lib/failure.js";
import { PENDING_TASK, PendingTaskEvent } from "../lib/pending-task.js";
import { layoutChanged } from "../lib/widget-events.js";
import {
  drawNodes,
  mergeSourceAttrs,
  setSeatRenderer,
  sourceDataBody,
  SourceElementRef,



} from "../readings/authored-tree.js";
import { afterDraw, keepAcross } from "../readings/effect-root.js";
import { beginScopedCarry } from "../records/carry.js";
import { authoredStatesAtom } from "../records/projection/authored.js";
import { projectMarked } from "../records/projection/data.js";
import { currentProjectionAtom } from "../records/projection/state.js";
import { readActiveView } from "../records/views.js";
import { importWidgetModule } from "../records/widget-loader.js";
import { projectionOrigins } from "../state/projection/model.js";
import { bindingAttributes, registry,                       } from "../state/registry.js";
import { attachWidgetPresentation } from "../state/semantic-state.js";
import { readKeptMembers } from "../state/tab-store.js";
import {
  mountOutputProducer,
  PAGE_OUTPUT_SCOPE,
  scopeKeyOf,
  widgetComponent,
  widgetMeta,

} from "../state/widget-output.js";
import { widgetStateWith } from "../state/widget-reading.js";


import {
  awaitsDataAttrs,
  bindsInputAttrs,
  joinDataDelivery,
  seatInputReader,
  suppliedSnapshot,

} from "./data.js";
import { leafServices,                   } from "./leaf-services.js";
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























const LOADING_WIDGET               = Object.freeze({ _tag: "Loading" });

const loadedModuleAtoms = new Map                                                   ();

// Load each widget tag once via a cached `keepAlive` Atom rather than `Component.lazy`:
// stock Effect UI 4.2.0 `lazy.js` calls `Kernel.settle` before `Kernel.wake`, so every
// `onMount` inside an async-loaded lazy component fires synchronously inside `create()`
// while its DOM node is detached (`parentNode === null`). Transitioning through an Atom
// runs the swap inside `flushNow` (`tree.scheduled === true`), so mounts run post-commit
// on live connected nodes.
const loadedModuleAtom = (tag        )                          => {
  const existing = loadedModuleAtoms.get(tag);
  if (existing) return existing;
  const registered = widgetComponent(tag)                                       ;
  if (registered) {
    const ready = Atom.make              (
      Object.freeze({
        _tag: "Ready",
        Wrapped: wrapSeatedBox(tag, registered)                            ,
      }),
    ).pipe(Atom.keepAlive);
    loadedModuleAtoms.set(tag, ready);
    return ready;
  }
  const atom = Atom.make              (LOADING_WIDGET).pipe(Atom.keepAlive);
  loadedModuleAtoms.set(tag, atom);
  void importWidgetModule(tag).then(
    (mod) => {
      const Inner = mod?.default                                       ;
      if (!Inner) {
        documentRuntime.registry.set(
          atom,
          Object.freeze({
            _tag: "Failure",
            cause: new Error(
              `leaf: widget module /widgets/${tag}.js must export defineWidget(...) as default`,
            ),
          }),
        );
        return;
      }
      documentRuntime.registry.set(
        atom,
        Object.freeze({
          _tag: "Ready",
          Wrapped: wrapSeatedBox(tag, Inner)                            ,
        }),
      );
    },
    (cause         ) => {
      documentRuntime.registry.set(atom, Object.freeze({ _tag: "Failure", cause }));
    },
  );
  return atom;
};

/** Wait until every currently-loading rendered `Seat` has committed or failed
 *  (delegates to `holdRendering`'s shared readiness gate). */
export async function waitForRenderedSeats()                {
  await afterDraw(() => {});
  await new Promise      ((resolve) => {
    afterSettling(resolve);
  });
  await afterDraw(() => {});
}























const originsByUnitAtom = Atom.make((get) => {
  const projection = get(currentProjectionAtom);
  const authored = get(authoredStatesAtom);
  const byUnit = new Map                                               ();
  for (const entry of projectionOrigins(authored, projection)) {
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
  const frozen = new Map                                                             ();
  for (const [unit, bucket] of byUnit) {
    frozen.set(unit, {
      page: bucket.page.join(", "),
      message: bucket.message.join(", "),
    });
  }
  return frozen;
});

const unitQuietWordsAtom = Atom.family((key        ) => {
  const sep = key.indexOf(":");
  const surface = key.slice(0, sep)                      ;
  const id = key.slice(sep + 1);
  return Atom.make((get) => get(originsByUnitAtom).get(id)?.[surface] ?? "");
});

const provenanceWordsFor = (
  get          ,
  id        ,
  surface                    ,
)         => (id ? get(unitQuietWordsAtom(`${surface}:${id}`)) : "");




















function createSeatController(initialNode               )                 {
  const sourceAtom = Atom.make               (initialNode);
  const scope              = initialNode.scope ?? PAGE_OUTPUT_SCOPE;
  const scopeKey = scopeKeyOf(scope);

  let currentNode = initialNode;
  let host                 = null;
  let renderRegion                                                     = null;
  let activeTicket

           = null;
  let leaveData                      = null;
  let producer                                                = null;
  let keeper                                       = null;
  let readyHold                                          = null;
  let readySettled = false;
  let committedAtLeastOnce = false;
  let commitSeq = 0;
  let lastOutputs                                           = null;
  let reportedError          = null;
  const pendingDraws = new Set                      ();

  // Per-property primitive FIFO map for `drawn` provenance, updated on commit / external
  // notification rather than during pure atom reads.
  const sentPrimitives = new Map





   ();

  // Cache per-input readers keyed by the input's binding attributes so live revisions
  // changing `source=` / `for=` rebuild only the changed reader.
  const readerCache = new Map                      ();
  const readerFor = (
    node               ,
    input        ,
    decl                  ,
  )                      => {
    if (!decl.property) return null;
    const bound = bindsInputAttrs(node.attrs, decl);
    const key = bound
      ? bindingAttributes(decl)
          .map((attr) => `${attr}=${node.attrs[attr] ?? ""}`)
          .join("\0")
      : "";
    const cached = readerCache.get(input);
    if (cached && cached.bound === bound && cached.key === key) return cached;
    const next               = {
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

  const drainPendingDraws = async () => {
    while (pendingDraws.size) await Promise.allSettled([...pendingDraws]);
  };

  const resolveRenderTicket = () => {
    const ticket = activeTicket;
    if (!ticket) return;
    activeTicket = null;
    if (pendingDraws.size) ticket.resolve(drainPendingDraws());
    else ticket.resolve(undefined);
  };

  const stageRenderTicket = () => {
    if (!renderRegion || activeTicket) return;
    activeTicket = renderRegion.present();
  };

  const settleReady = () => {
    resolveRenderTicket();
    if (readySettled) return;
    readySettled = true;
    readyHold?.("settle");
    readyHold = null;
  };

  const recordPrimitiveSnapshots = (
    entries                                                              ,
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

  const handleDrawn = (detail                         ) => {
    if (!host) return;
    const entries = Object.entries(detail);
    if (!entries.length) {
      projectMarked(host, null);
      return;
    }
    const [property, value] = entries[0] ;
    if (value === null || value === undefined) {
      projectMarked(host, null);
      return;
    }
    if (typeof value === "object") {
      projectMarked(host, suppliedSnapshot(value) ?? null);
      return;
    }
    const record = sentPrimitives.get(property);
    if (!record || !record.primitives.has(value)) {
      projectMarked(host, null);
      return;
    }
    const snapshot = record.primitives.get(value) ?? null;
    for (const candidate of record.primitives.keys()) {
      if (candidate === value) break;
      record.primitives.delete(candidate);
    }
    projectMarked(host, snapshot);
  };

  // Pure external-state atom (source revision, WidgetState, inputs, Output, Views,
  // module load — explicitly EXCLUDING `Kept` so a widget's own `Kept.set` never triggers
  // focus capture or presentation holds).
  const externalAtom = Atom.make((get)                  => {
    const node = get(sourceAtom);
    const tag = node.tag;
    const id = node.attrs.id ?? "";
    const decl = registry[tag];
    get(metaVersion(tag));

    const state                          =
      decl?.verbs && id ? widgetStateWith(get, id) : undefined;
    const activeView = decl?.views && id ? (readActiveView(get, id) ?? null) : undefined;
    const waitingData = awaitsDataAttrs(tag, node.attrs, get);
    const loaded = get(loadedModuleAtom(tag));

    const inputProps                          = {};
    const primitiveSnapshots                                                      = [];
    let inputError          = null;
    for (const [input, inputDecl] of Object.entries                  (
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
      loaded,
      commitSeq: ++commitSeq,
    });
  });

  // Pure combined Seat props atom combining `externalAtom` + scoped `Kept`.
  const derivedAtom = Atom.make((get)                   => {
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

    const props                          = {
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
      quietWords: ext.quietWords,
      inputError: ext.inputError,
      waitingData: ext.waitingData,
      loaded: ext.loaded,
      commitSeq: ext.commitSeq,
    });
  });

  const onCommitted = () => {
    committedAtLeastOnce = true;
    keeper?.commit();
    settleReady();
  };

  const onWaitingOrFailed = (error          ) => {
    committedAtLeastOnce = true;
    if (error !== undefined && error !== null) {
      const reason = Cause.isCause(error) ? Cause.squash(error) : error;
      if (reason !== reportedError) {
        reportedError = reason;
        if (host) {
          mounted()?.releaseThreadSeats(host);
          reportFailure(host, reason);
        }
      }
    } else {
      reportedError = null;
    }
    settleReady();
  };

  const reportLazyFailure = (cause         ) => {
    onWaitingOrFailed(cause);
  };

  const publishOutputs = (reports                    ) => {
    const id = currentNode.attrs.id ?? "";
    if (!id) return;
    if (!producer) producer = mountOutputProducer(scope, id, currentNode.tag);
    const merged                          = {};
    for (const report of reports) {
      if (report && typeof report === "object") Object.assign(merged, report);
    }
    const next = share(lastOutputs, merged);
    if (next === lastOutputs) return;
    lastOutputs = next;
    producer.publish(next);
  };

  const mountHost = (activeHost         )               => {
    host = activeHost;
    if (!committedAtLeastOnce) {
      readySettled = false;
      readyHold = holdRendering();
    }
    const unmountSource = documentRuntime.registry.mount(sourceAtom);

    const id = currentNode.attrs.id ?? "";
    const decl = registry[currentNode.tag];
    const hasInputs = Boolean(decl?.inputs && Object.keys(decl.inputs).length > 0);
    const nextKeeper = keepAcross(
      activeHost,
      {
        key: "data-lf-datum",
        alike: false,
        owns: (item) =>
          item.parentNode !== null && drawingWidget(item.parentNode) === activeHost,
        standIns: [activeHost],
      },
      decl?.visual ? () => layoutChanged(activeHost) : undefined,
    );
    keeper = nextKeeper;
    registerCommitted(activeHost, () => nextKeeper.committed());

    if (id && (decl?.verbs || hasInputs)) {
      renderRegion = attachWidgetPresentation(id, "render");
      if (!committedAtLeastOnce) stageRenderTicket();
    }
    if (hasInputs && id) {
      leaveData = joinDataDelivery(`widget:${id}:render`);
    }
    if (id && decl?.outputs) {
      producer = mountOutputProducer(scope, id, currentNode.tag);
    }

    const drawnAbort = new AbortController();
    activeHost.addEventListener(
      PENDING_TASK,
      (event) => {
        const complete = (event                    ).complete;
        if (!complete || typeof complete.then !== "function") return;
        if (
          event.target !== activeHost &&
          drawingWidget(event.target        ) !== activeHost
        )
          return;
        pendingDraws.add(complete);
        const done = () => pendingDraws.delete(complete);
        complete.then(done, done);
        if (renderRegion) {
          const hadTicket = activeTicket !== null;
          stageRenderTicket();
          if (!hadTicket) resolveRenderTicket();
        }
      },
      { signal: drawnAbort.signal },
    );
    if (hasInputs) {
      activeHost.addEventListener(
        "drawn",
        (event) => {
          if (event.target === activeHost) {
            try {
              handleDrawn((event               ).detail ?? {});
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
        stageRenderTicket();
        if (
          activeHost.isConnected &&
          ext.loaded._tag === "Ready" &&
          !ext.waitingData &&
          !ext.inputError
        )
          nextKeeper.capture();
      },
      { immediate: true },
    );

    return () => {
      unsubscribeExternal();
      drawnAbort.abort();
      nextKeeper.cancel();
      if (keeper === nextKeeper) keeper = null;
      unregisterCommitted(activeHost);
      if (host === activeHost) host = null;
      leaveData?.();
      leaveData = null;
      const ticket = activeTicket;
      activeTicket = null;
      ticket?.resolve(undefined);
      renderRegion?.disconnect();
      renderRegion = null;
      producer?.release();
      producer = null;
      if (!readySettled) {
        readySettled = true;
        readyHold?.("settle");
        readyHold = null;
      }
      unmountSource();
    };
  };

  const controller                 = {
    get node() {
      return currentNode;
    },
    set node(value               ) {
      currentNode = value;
    },
    get host() {
      return host;
    },
    set host(value                ) {
      host = value;
    },
    derivedAtom,
    setSource(next               ) {
      if (next === currentNode) return;
      currentNode = next;
      documentRuntime.registry.set(sourceAtom, next);
    },
    mountHost,
    publishOutputs,
    onCommitted,
    onWaitingOrFailed,
    reportLazyFailure,
  };
  return Equal.byReferenceUnsafe(controller);
}

const ControllerRef = strictRef                (
  (v)                      => typeof v === "object" && v !== null,
);
const OverridesRef = strictRef                           (
  (v)                                 => v === undefined || typeof v === "object",
);

const SeatPropsFamily = UiAtom.family(
  (controller                ) => controller.derivedAtom,
  { name: "leaf/SeatProps" },
);

const SeatMsg = UiSchema.TaggedEnum({
  Outputs: { reports: Schema.Array(Schema.Any) },
  Failed: { cause: Schema.Any },
});

// Mount attached to the `Initial` fallback inside `<tag>` delegating fallback control
// carry to the canonical carry module (`records/carry.ts`, `beginScopedCarry`) and
// settling readiness once `settledWaiting` becomes true.
const FallbackCarry = Mount.make(
  "leaf/FallbackCarry",
  {
    args: {
      controller: ControllerRef,
      settledWaiting: Schema.Boolean,
      commitSeq: Schema.Number,
    },
  },
  (anchor         , { controller }, changes) =>
    Effect.gen(function* () {
      const restore = beginScopedCarry(anchor);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          restore(controller.host, (run) => {
            void afterDraw(run);
          });
        }),
      );
      yield* Stream.runForEach(changes, ({ controller: next, settledWaiting }) =>
        Effect.sync(() => {
          if (settledWaiting) next.onWaitingOrFailed(null);
        }),
      );
      return Component.noop;
    }),
);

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
  (_node         , _initial, changes) =>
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
  (host         , args, changes) =>
    Effect.suspend(() => {
      const dispose = args.controller.mountHost(host);
      return Stream.runForEach(Stream.drop(changes, 1), ({ controller, node }) =>
        Effect.sync(() => {
          controller.setSource(node);
        }),
      ).pipe(
        Effect.ensuring(Effect.sync(dispose)),
        Effect.as(Component.noop),
      );
    }),
);

const drawFallbackCarry = (
  h                             ,
  controller                ,
  node               ,
  settledWaiting         ,
  commitSeq        ,
) =>
  h.div
    .style({ display: "contents" })
    .onMount(FallbackCarry({ controller, settledWaiting, commitSeq })         )
    .children(drawNodes(h, node.children));

const drawSeatFailure = (
  h                             ,
  controller                ,
  node               ,
  cause         ,
  commitSeq        ,
) =>
  h.div
    .style({ display: "contents" })
    .onMount(SeatStatusMount({ controller, error: cause, commitSeq })         )
    .children(renderFailureWithAuthored(h, node.tag, cause, node.children));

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
    Failed: ($, { cause }) => {
      $.props.controller.reportLazyFailure(cause);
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
    if (derived.loaded._tag === "Failure") {
      return drawSeatFailure(
        h,
        controller,
        node,
        derived.loaded.cause,
        derived.commitSeq,
      );
    }
    return WidgetOutput(h, {
      onEmit: {
        Reported: ({ reports }) => SeatMsg.Outputs({ reports }),
      },
      view: () =>
        derived.waitingData || derived.loaded._tag !== "Ready"
          ? drawFallbackCarry(
              h,
              controller,
              node,
              derived.waitingData && derived.loaded._tag === "Ready",
              derived.commitSeq,
            )
          : derived.loaded.Wrapped(h, {
              key: node.tag,
              props: {
                innerProps: derived.props,
                quietWords: derived.quietWords,
                authoredChildren: node.children,
                commitSeq: derived.commitSeq,
                onSettled: controller.onCommitted,
                onFailure: controller.reportLazyFailure,
              },
              onFailure: (failure) => SeatMsg.Failed({ cause: failure.cause }),
              fallback: (result) =>
                drawSeatFailure(h, controller, node, result.cause, derived.commitSeq),
            }),
    });
  },
});









const SeatProvided                   = Component.provide(
  SeatInner         ,
  ((props                                ) =>
    Layer.mergeAll(
      Layer.effectContext(
        leafServices(() => props.controller.host)(Effect.context              ()),
      ),
      Layer.succeed(PresentationHost, ({ complete }                       ) =>
        Effect.sync(() => {
          props.controller.host?.dispatchEvent(
            new PendingTaskEvent(complete                 ),
          );
        }),
      ),
    ))         ,
)         ;

const drawSeatHost = (
  h                             ,
  node               ,
  overrides                           ,
  controller                ,
) => {
  let el = h
    .el(node.tag)
    .key(overrides?.key ?? node.key)
    .attrs(mergeSourceAttrs(node, overrides?.attrs))
    .prop("lfSourceNode"         , node         )
    .onMount(SeatHostMount({ controller, node })         );
  if (overrides?.props) {
    for (const [name, value] of Object.entries(overrides.props))
      el = el.prop(name         , value         );
  }
  if (overrides?.on) {
    for (const [event, handler] of Object.entries(overrides.on))
      if (handler !== undefined) el = el.on(event         , handler         );
  }
  return el.children(
    SeatProvided(h, {
      key: "provided",
      props: { controller, node },
    }),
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
}).make({
  init: ($) => ({
    controller: createSeatController($.props.node),
  }),
  update: {
    Outputs: ($) => $.model,
    Failed: ($) => $.model,
  },
  view: (h, model) =>
    drawSeatHost(h, h.props.node, h.props.overrides, model.controller),
});

/** Install `Seat` as `AuthoredTree`'s widget seat renderer. */
export function installWidgetSeats() {
  setSeatRenderer((h, node, overrides) =>
    Seat(h         , {
      key: overrides?.key ?? node.key,
      props: { node, overrides },
    }),
  );
}

installWidgetSeats();
