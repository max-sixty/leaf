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
     once why the input failed (`inputFailure`). Under each input's property the
     widget gets the input's reading (host/data.js, `InputReading`): its value and
     where the value came from, which the widget draws on the data it draws from that
     value (`datumMarks`, records/projection/data.js).
   - Holds what the widget tells Leaf in the seat's Layer (`makeSeatLayer`), whose scope
     is the seat's life: the output producer (`PublishOutputs`), what it owes the page's
     presentation (host/presentation-claims.js), and Leaf's Command services. None of it
     asks whether the widget's element stands in the document, so a page script that takes
     the element out changes nothing.
   - Draws a failure the widget's drawing stands beside, in a box after the drawing, marks
     the widget failed and tells the page once, for as long as the failure stands
     (`failureBeside`): one the widget's view states (`MarkHost`), as it states its marks,
     or rows no comment can name one of, which the reader of the drawn rows tells the seat
     of (`refuseData`) and `SeatRoot` keeps in its Model until they recover.
   - Keeps per-seat lifecycle (`SeatModel`) in `SeatRoot`'s Effect UI Model; gives Leaf's
     services the element they act on from the post-commit `SeatHostMount`; notifies
     `decl.visual` widgets with `lf-layout` after commit; and preserves `[data-lf-datum]`
     focus deepest-first through one tree-level `Renderer.onFlush` hook (`SeatFlush`).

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
import { immutable } from "../base/snapshot.js";
import { readAtom } from "../base/state-atom.js";
import { isWidgetHost } from "../base/ui-marks.js";
import { drawingWidget } from "../base/widget-roots.js";
import { focused, getLastLocation, heldByLabel } from "../dom/focus.js";
import { holdFocus } from "../dom/focus-holds.js";
import { deepFocus } from "../dom/focus-targets.js";
import { contents, strictRef } from "../lib/effect-helpers.js";
import { failureMessage, reportFailure } from "../lib/failure.js";
import { describeFailure } from "../lib/exception.js";
import { Errors } from "../transport/errors.js";
import { LayerClient } from "../transport/layer-client.js";
import { layoutChanged } from "../lib/widget-events.js";
import {
  drawSource,
  mergeSourceAttrs,
  sourceDataBody,
  SourceNodes,
} from "../readings/authored-tree.js";
import { FinishDrawing } from "../readings/code-dressing.js";
import { afterDraw } from "../readings/effect-root.js";
import { SeatFeature, SeatFlush, type SeatFlushHook } from "../readings/seat.js";
import { clearHighlights } from "../readings/syntax.js";
import { ReadingRegions, regionArgs } from "../readings/reading-regions.js";
import {
  DispatchWidgetEvent,
  DrawingScope,
  EmittedEventRef,
  type FailureBeside,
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
import { getService } from "../base/document-context.js";
import { readActiveDraft, widgetDraft } from "../records/drafts.js";
import { releaseThreadSeats } from "../records/thread/surfaces.js";
import {
  initialViewId,
  matchesSourceSelector,
  readActiveView,
  sourceViewMemberId,
} from "../records/views.js";
import { lazyWidgetFor } from "../records/widget-loader.js";
import {
  decisionFor,
  inputBinding,
  registry,
  upgrades,
  type InputDeclaration,
} from "../state/registry.js";
import {
  presentDocument,
  whenApplicationPresented,
  widgetRegion,
} from "../state/semantic-state.js";
import { readKeptMembers } from "../state/tab-store.js";
import {
  outputProducer,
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
import { settlementOf, widgetStateWith } from "../state/widget-reading.js";
import type { WidgetState } from "../../types/domain.js";
import {
  awaitsDataAttrs,
  joinDataDelivery,
  NO_READING,
  seatInput,
  type InputReading,
} from "./data.js";
import { leafServicesLayer } from "./leaf-services.js";
import {
  presentationClaims,
  type Claim,
  type PresentationClaims,
} from "./presentation-claims.js";

type SeatBoxPhase = "loading" | "settled" | "failed";
const SeatStatusSchema = Schema.Literals(["loading", "rendered", "failed"]);
type SeatStatus = typeof SeatStatusSchema.Type;
// What a reader of the page asks or tells a seat, by its widget's element: the focus hook
// (`createSeatFocusHook`), the reader of the rows it drew (`refuseData`), and an
// arrival waiting for its draw (`onceDrawn`).
type LiveSeat = {
  readonly externalChanged: () => boolean;
  readonly isRendered: () => boolean;
  readonly refuseData: (reason: string | null) => void;
  readonly onDrawn: (land: () => unknown) => void;
};

const liveSeats = new WeakMap<Element, LiveSeat>();
let seatRegions = 0;

/** Tell the seat that drew `widget` why no comment can name one row of the data it draws,
 *  or, with null, that each can be named (records/projection/data.ts). */
export const refuseData = (widget: Element, reason: string | null) =>
  liveSeats.get(widget)?.refuseData(reason);

/** Run `land` once the nearest seat at or around `node` that hasn't drawn its widget yet
 *  draws it, in place of what an earlier call left it, and answer whether one will. A
 *  widget's `<tag>` stands inert while its loading view stands, so nothing in it takes
 *  focus until then (features/anchor-travel.js, `arrive`). A seat that fails or leaves
 *  the page first runs nothing. */
export function onceDrawn(node: Element, land: () => unknown) {
  for (
    let w = isWidgetHost(node) ? node : drawingWidget(node);
    w;
    w = drawingWidget(w)
  ) {
    const seat = liveSeats.get(w);
    if (!seat || seat.isRendered()) continue;
    seat.onDrawn(land);
    return true;
  }
  return false;
}

// Moved by each replay (`replayWidgets`).
const replaysAtom = Atom.make(0).pipe(Atom.keepAlive);

/** Hand every seated widget an equal copy of its state, as the render check does to find
 *  one whose drawing builds on its last, and wait until the page stands presented with
 *  what they drew. */
export async function replayWidgets(): Promise<void> {
  documentRuntime.registry.update(replaysAtom, (n) => n + 1);
  await afterDraw(whenApplicationPresented);
}

// ---------- Derived external + kept atom families ----------

// An input the component reads under `property`, and the reading markup binds it to,
// or null where markup binds it to nothing.
type BoundInputEntry = Readonly<{
  property: string;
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
  // Each input's reading, its value and where the value came from, under its property,
  // and the authored body's words under `value` where no input supplies it.
  inputProps: Readonly<Record<string, unknown>>;
  inputFailed: boolean;
  waitingData: boolean;
  quietWords: string;
  originMarks: UnitOriginMarks;
}>;

// Mark the slots a widget's decision retired declaratively on `Source`, so every mounted
// copy of it commits its host `data-lf-state` and its retired slots' `data-lf-retired` in
// one Effect UI pass, with no page-wide DOM sweep.
const applyRetiredChildren = (
  children: readonly SourceNode[],
  retires: readonly string[] | undefined,
): readonly SourceNode[] => {
  if (!retires?.length) return children;
  let changed = false;
  const next = children.map((child) => {
    if (typeof child === "string" || !retires.includes(child.tag)) return child;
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
      return [{ property: decl.property, atom }];
    },
  );

type SeatExternalKey = Readonly<{
  node: SourceElement;
  drawing: string | null;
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
  ({ node, drawing }: SeatExternalKey): Atom.Atom<DerivedExternal> => {
    const scope: OutputScope = node.scope ?? PAGE_OUTPUT_SCOPE;
    const { id, tag, scope: outputScope } = seatIdentity(node, drawing);
    const decl = registry[tag];
    const scopeKey = scopeKeyOf(scope);
    // The value the element's authored body holds, under `value` while no input
    // supplies it: the reading of an input declared there, as words no source supplied,
    // with no origin, and otherwise the words alone.
    const dataBody = decl?.content === "data" ? sourceDataBody(node) : null;
    const authoredData =
      dataBody === null
        ? null
        : Object.values<InputDeclaration>(decl?.inputs ?? {}).some(
              ({ property }) => property === "value",
            )
          ? immutable({ value: dataBody, origin: null })
          : dataBody;

    // Structural equality keeps the reference `Seat` holds as its current snapshot when a
    // recomputation changes nothing, so `externalChanged()` reports only a real change.
    return Atom.make((get): DerivedExternal => {
      const boundInputs = boundInputsFor(node, outputScope, get(widgetMetaAtom(tag)));
      const rawState = decl?.verbs && id ? widgetStateWith(get, id) : undefined;
      const state: WidgetState | undefined =
        get(replaysAtom) > 0 && rawState
          ? Equal.byReferenceUnsafe({ ...rawState })
          : rawState;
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
        inputProps[entry.property] = AsyncResult.isSuccess(read)
          ? read.value
          : NO_READING;
      }
      if (authoredData !== null && inputProps.value === undefined)
        inputProps.value = authoredData;

      const origins =
        id && (decl?.verbs || decl?.owners?.length)
          ? get(unitOriginsAtom(id))
          : EMPTY_UNIT_ORIGINS;
      const { quietWords, originMarks } = originPresentation(origins, scope.kind);
      const settlement = settlementOf(get, node);

      return Object.freeze({
        node,
        scope,
        outputScope,
        scopeKey,
        authoredChildren: applyRetiredChildren(node.children, settlement?.retires),
        state,
        recorded: recordedAttrsFor(tag, state),
        settlement: settlement?.outcome ?? null,
        activeView,
        inputProps: Object.freeze(inputProps),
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

// ---------- Per-seat service, host mount, and components ----------

type SeatHostService = {
  // What the seat owes the page's presentation, until its scope closes.
  readonly claims: PresentationClaims;
  // Gives Leaf's services the widget's element to act on, until the returned detach.
  readonly attach: (host: Element) => () => void;
};

class SeatHost extends Context.Service<SeatHost, SeatHostService>()("leaf/SeatHost") {}

class PublishOutputs extends Command.Service<PublishOutputs>()(
  "leaf/SeatPublishOutputs",
  { args: { reports: Schema.Array(Schema.Any) } },
) {}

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

// What a seat's widget tells Leaf, and what Leaf does for it, for the seat's life. Its
// region of the presentation stands from the seat's first draw, unfinished while any claim
// on it is held.
const makeSeatLayer = ({ region: named, ...identity }: SeatKey) => {
  let bound: Element | null = null;
  const region = named ?? `seat:${identity.tag}:${++seatRegions}`;
  const { inputs = {}, outputs } = registry[identity.tag] ?? {};

  const seatHost = Effect.gen(function* () {
    const claims = yield* presentationClaims(region);
    if (Object.keys(inputs).length)
      yield* Effect.acquireRelease(
        Effect.sync(() => joinDataDelivery(region)),
        (leave) => Effect.sync(leave),
      );
    const service: SeatHostService = {
      claims,
      attach: (host) => {
        bound = host;
        return () => {
          if (bound === host) bound = null;
        };
      },
    };
    return service;
  });

  return Layer.mergeAll(
    leafServicesLayer(identity, () => bound),
    // A publication that reached its consumers holds the seat's region until they
    // have drawn, so data-delivery readiness includes their own asynchronous work.
    PublishOutputs.toLayer(
      Effect.gen(function* () {
        const { claims } = yield* SeatHost;
        const publish =
          outputs && identity.id ? yield* outputProducer(identity) : () => false;
        return ({ reports }: { readonly reports: readonly unknown[] }) =>
          Effect.suspend(() => {
            if (!publish(Object.assign({}, ...reports))) return Effect.void;
            for (const capture of activeOutputCaptures) capture();
            return claims.during(
              { region: true },
              Effect.promise(() => afterDraw(() => {})),
            );
          });
      }),
    ),
    Layer.effect(
      FinishDrawing,
      Effect.map(
        SeatHost,
        ({ claims }) =>
          (work) =>
            claims.during({ region: true, rendering: true }, work),
      ),
    ),
    DispatchWidgetEvent.toLayer(({ event }) =>
      Effect.sync(() => {
        bound?.dispatchEvent(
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

const SeatMsg = UiSchema.TaggedEnum({
  // What the widget's subtree reports, or the marks it sets on `<tag>`, changed.
  PresentationChanged: {},
  // A reader of the rows the widget draws found why no comment can name one of them, or,
  // with null, that each can be named (`refuseData`).
  ReadData: { refused: Schema.NullOr(Schema.String) },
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
  // Why no comment can name one row of the data the widget draws, while that stands.
  dataRefused: Schema.NullOr(Schema.String),
});
type SeatModel = typeof SeatModel.Type;

// Whether the widget stands drawn in its place: the seat places it, its code has
// arrived, and no failure view stands there.
const widgetDrawn = (reports: readonly PresentationReport[]) =>
  reports.includes("mounted") && !reports.includes("loading") && !failureIn(reports);

// A failure that stands beside the widget's drawing, outside any try of it: one its view
// states, a mark of its that Leaf refuses, or rows no comment can name one of.
const failureBeside = (
  host: { readonly failure: FailureBeside | null },
  dataRefused: string | null,
): FailureBeside | null =>
  host.failure ?? (dataRefused === null ? null : { reason: dataRefused });

const seatStatus = (
  model: SeatModel,
  ext: DerivedExternal,
  failed: boolean,
): SeatStatus =>
  failed || ext.inputFailed
    ? "failed"
    : ext.waitingData
      ? "loading"
      : model.rendered
        ? "rendered"
        : "loading";

// The `<tag>` `SeatRoot` draws, which its own Commands act on.
const SeatElement = Renderer.ref<HTMLElement>("leaf/Seat.element");

// Tells the page the widget failed with an `error` event on `<tag>`, which names the
// widget to the agent. Where a failure view replaces the widget's drawing, it first
// releases the threads seated there (`releaseThreadSeats`), which rescues a reply being
// written in one.
const ReportFailure = Command.make(
  "leaf/SeatReportFailure",
  { args: { reason: Schema.Any, replaced: Schema.Boolean } },
  ({ reason, replaced }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const host = Option.getOrNull(yield* refs.lookup(SeatElement));
      if (host) {
        if (replaced) releaseThreadSeats(host);
        reportFailure(host, reason);
      }
      return Component.noop;
    }),
);

// Custom element bindings per widget tag, which type the properties `Seat` sets on it.
const makeSeatElement = (tag: string) =>
  Html.customElement({
    tag: tag as `${string}-${string}`,
    properties: {
      lfSourceNode: Schema.Any,
      lfWidgetHost: Schema.Boolean,
    },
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

// Post-commit mount on `<tag>` holding what Leaf does to the widget's element for as long
// as it stands: the element Leaf's services act on, what a reader of the page asks or
// tells the seat by it, and its notice of each new drawing. What the widget tells Leaf is
// the seat's own (`makeSeatLayer`, `SeatRoot`).
const SeatHostMount = Mount.makeStream(
  "leaf/SeatHost",
  {
    args: {
      ext: ExtRef,
      externalAtom: AtomRef,
      status: SeatStatusSchema,
    },
  },
  (hostNode: unknown, initial, changes) =>
    Stream.callback<typeof SeatMsg.Type, never, SeatHost>((queue) =>
      Effect.gen(function* () {
        const seatHost = yield* SeatHost;
        const host = hostNode as Element;
        const visual = Boolean(registry[initial.ext.node.tag]?.visual);
        let seen = initial;
        // What waits for the widget's first draw (`onceDrawn`).
        let landing: (() => unknown) | null = null;
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            liveSeats.set(host, {
              externalChanged: () => {
                const next = documentRuntime.registry.get(seen.externalAtom);
                return next !== seen.ext && !next.waitingData && !next.inputFailed;
              },
              isRendered: () => seen.status === "rendered",
              refuseData: (refused) =>
                void Queue.offerUnsafe(queue, SeatMsg.ReadData({ refused })),
              onDrawn: (land) => {
                landing = land;
              },
            });
            return seatHost.attach(host);
          }),
          (detach) =>
            Effect.sync(() => {
              detach();
              liveSeats.delete(host);
              clearHighlights(host);
            }),
        );
        // Notify layout, presentation and what waits for the draw once the seat reaches
        // `rendered`, since initially held widgets mount `settled` while still showing
        // placeholders.
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            const before = seen;
            seen = next;
            const drawn = before.status !== "rendered" && next.status === "rendered";
            if (drawn) {
              void presentDocument();
              const land = landing;
              landing = null;
              land?.();
            }
            if (visual && host.isConnected && (drawn || next.ext !== before.ext))
              layoutChanged(host);
          }),
        );
      }),
    ),
);

// A Stream that holds `claim` while a component's `subscriptions` issue it.
const claiming = (claim: Claim) =>
  Stream.fromEffectDrain(
    Effect.flatMap(SeatHost, ({ claims }) => claims.issued(claim)),
  );

// Leaf's declarative `.lf-error` view, for a failure of `<tag>` the seat or its failure
// view shows, with the text it failed on and what else the failure view shows beneath the
// failure (`below`). It takes no typing where the page around it is editable.
const renderFailureBox = <Msg, R = never>(
  h: Html.H<Msg>,
  tag: string,
  { reason, source }: FailureBeside,
  below: View.Input<Msg, R> = null,
) =>
  h.div
    .class("lf-error")
    .attr("data-lf-gen", "1")
    .attr("role", "alert")
    .attr("contenteditable", "false")
    .children(
      failureMessage(tag, reason),
      source ? h.pre.children(source) : null,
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
        h.props.tag,
        { reason: h.props.reason },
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
// its props issue (`claiming`): the seat's region while it `owes`, the page's rendering
// while it is `drawing` and for each of its `holds`, and an arrival while one is
// `arrived`. It reports `"mounted"` while it places the widget.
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
    props.owes && Subscription.make("leaf/SeatOwes", claiming({ region: true })),
    props.drawing &&
      Subscription.make("leaf/SeatDrawing", claiming({ rendering: true })),
    ...props.holds.map((id) =>
      Subscription.make("leaf/SeatHold", id, () => claiming({ rendering: true })),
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

const SeatRootProps = Schema.Struct({
  ...SeatFeature.props.fields,
  drawing: Schema.NullOr(Schema.String),
});

type SeatUpdate = Component.Update<
  SeatModel,
  typeof SeatMsg.Type,
  never,
  typeof SeatRootProps.Type,
  {},
  typeof SeatMsg.Type,
  {
    readonly external: { readonly provider: typeof SeatExternalFamily };
    readonly presentation: { readonly provider: typeof WidgetPresentation };
    readonly host: { readonly provider: typeof HostMarks };
  }
>;

// The seat as its reports, its host's marks and its data now leave it. The page hears of
// each failure once while it stands: of each try that failed, whatever it threw, and of
// each failure beside the drawing. Two that read alike are one (`Equal`), as where a
// browser rejects a failed module anew for another seat.
const settle = ($: SeatUpdate) => {
  const { external, presentation: reports, host } = $.reads;
  const tried = failureIn(reports);
  const beside = failureBeside(host, $.model.dataRefused);
  const failure = tried ?? (beside && { attempt: -1, reason: beside.reason });
  const next = $.evolve({
    rendered:
      !tried &&
      !external.waitingData &&
      ($.model.rendered || canRenderNow(external, reports)),
    told: () => failure,
  });
  return failure && !Equal.equals($.model.told, failure)
    ? next.run(
        ReportFailure.make({ reason: failure.reason, replaced: tried !== undefined }),
      )
    : next;
};

const SeatRoot = Html.component({
  name: "leaf/SeatRoot",
  props: SeatRootProps,
  model: SeatModel,
  message: SeatMsg,
  reads: {
    external: {
      provider: SeatExternalFamily,
      select: (_model, props) => ({ node: props.node, drawing: props.drawing }),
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
  init: () => ({ rendered: false, told: null, dataRefused: null }),
  update: {
    PresentationChanged: settle,
    ReadData: ($, { refused }) =>
      $.combine(($) => $.evolve({ dataRefused: refused }), settle),
  },
  view: (h, model) => {
    const { node, overrides, drawing } = h.props;
    const ext = h.reads.external;
    const reports = h.reads.presentation;
    const host = h.reads.host;
    const failureView = failureIn(reports) !== undefined;
    const beside = failureBeside(host, model.dataRefused);
    const drawn = widgetDrawn(reports);
    const box: SeatBoxPhase = failureView
      ? "failed"
      : drawn && !ext.waitingData
        ? "settled"
        : "loading";
    const status = seatStatus(model, ext, failureView || beside !== null);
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
    const externalAtom = seatExternalAtom({ node, drawing });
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
    const mount = SeatHostMount({ ext, externalAtom, status });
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
    const besideBox = beside && renderFailureBox(h, node.tag, beside).key("failure");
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
          .onMount(mount)
          .children(quiet, inner, besideBox);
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
