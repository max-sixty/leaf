/* Leaf page widget `WidgetHost` placed by `drawNodes` (`readings/authored-tree.ts`).

   Every declared tag with a widget module renders through one shared `WidgetHost`, which draws
   no element of its own, and, after a widget in a thread message, the controls its
   contributions put beside it (features/inline-contributions.js, `InlineContributions`):
   - Places the widget's component, the `export default` of `/${registry.$modules[tag]}`, as an
     Effect UI `Component.lazy` child (`WidgetHostInner`), which draws the widget's own `<tag>`
     from what the seat computes for it once (`WidgetRoot`, readings/widget-primitives.js,
     `renderHost`): the authored attributes and any a view around the widget draws over
     them, recorded scalar values, the key scopes Leaf names there, declared registry
     marks and Leaf's own (`data-lf-rendered`, `data-lf-failed`, settlement and origin
     marks, `aria-busy` while a `Tell` reports `busy`), the Source with the data the widget draws
     from and its `standIn`, the provenance a listener hears before the drawing, and a
     failure that stands beside it. While the module is on its way,
     the loading view (`WidgetHostLoading`) draws `<tag>` inert, showing the authored children,
     each frame among them without its document (`unloaded`); Effect UI replaces it with
     the widget's own once its code arrives, so nothing in it takes focus or typing that
     the draw would replace.
   - Reads external state (`WidgetState`, `Views`, dynamic `source=` / `reference=`
     inputs, `content: data` `value`, provenance quiet words, and declared scalar/decision
     host attributes) through `WidgetExternalFamily` (`UiAtom.family`).
   - Where the module fails to load, the widget's code throws, or its view omits
     `renderHost`, the failure view (`WidgetHostFailure`) draws `<tag>` in the child's place,
     with the authored children and
     the failure, and reports the failure as the loading view reports that it stands.
     `WidgetHostRoot` keeps the failed try the page last heard of, and the failure view tells
     the page from its own `<tag>` unless that was an equal one (`TellTried`); `WidgetHostInner`,
     told by the child's `onFailure`, tries the widget again under a new key once what it
     would draw changes. Widgets inside the failure view stay usable, and the widget's
     own draw replaces them once it recovers. Recorded answers, Leaf drafts and the
     words typed in their fields survive; the rest is lost, such as an inner widget's
     own state, a ticked box or a frame it drew. The maintainer chose that rare loss
     over freezing them until the widget draws, which would pop them in on every load,
     and over carrying them across the draw, which would put an adoption step in every
     widget draw. A failed input gives the widget no value, so it stays drawn, with what
     the user did in it, and shows no old value as current, and the page says once why
     the input failed (`inputFailure`). Under each input's property the widget gets the
     input's reading (host/data.js, `InputReading`): its value and where the value came
     from, which the widget draws on the data it draws from that value (`itemMarks`,
     records/projection/data.js).
   - Holds what the widget tells Leaf in the seat's Layer (`makeWidgetHostLayer`), whose scope
     is the seat's life: the output producer (`PublishOutputs`), what it owes the page's
     presentation, whether it stands drawn at what it reads
     (`MarkRendered`), which that presentation waits on, and Leaf's Command services. None
     of it depends on the widget's element, so a page script that takes the element out
     changes nothing.
   - Shows a failure beside the widget's drawing, marks the widget failed and tells the
     page once for as long as the failure stands (`failureBeside`, drawn by `renderHost`):
     one the widget's view states (`/runtime/leaf.js`, `Tell`), rows no comment can
     name one of, which the reader of the drawn rows tells the seat of by the widget's
     element (`refuseData`), or threads the widget shows with no id to name it by.
   - Keeps per-seat lifecycle (`WidgetHostModel`) in `WidgetHostRoot`'s Effect UI Model, presenting
     the page as the widget first stands rendered; and stands at the trips Leaf makes to
     the widget's places for as long as its scope does (readings/widget-reveals.js,
     `widgetRevealLayer`), which its `WidgetHostLeaf` shares with the widget through `Leaf`. The events a
     package documents for page scripts go out from the widget's `<tag>` through the
     widget's own Commands. A visual widget says its parts moved itself (`declare`,
     `/runtime/leaf.js`). Focus stays on every node a draw keeps; a row whose identity
     outlives a change of parent is a bound child, which Effect UI moves with its nodes.

   Loaded only by Leaf's browser entry (`browser/leaf.ts`). */
import {
  AsyncResult,
  Atom,
  AtomRegistry,
  Cause,
  Command,
  Component,
  Context,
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
} from "/vendor/effect.js";
import { documentRuntime } from "../base/effect-runtime.js";
import { PAGE_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { immutable } from "../base/snapshot.js";
import { buttonView } from "../lib/controls.js";
import { contents, objectRef, registered } from "../lib/effect-helpers.js";
import { failureView, reportFailure } from "../lib/failure.js";
import { describeFailure } from "../lib/exception.js";
import { isViewElement } from "../lib/source-nodes.js";
import { PresentCopy } from "../transport/copy-control.js";
import { Errors, type ErrorsService } from "../transport/errors.js";
import { ServerClient, type ServerClientService } from "../transport/server-client.js";
import {
  renderSource,
  mergeSourceAttrs,
  sourceDataBody,
  SourceNodes,
} from "../readings/authored-tree.js";
import { finishDrawingLayer } from "../readings/code-highlighting.js";
import { WidgetHostFeature } from "../readings/widget-host-feature.js";
import {
  InlineContributions,
  inlineGroupKey,
} from "../features/inline-contributions.js";
import {
  invokeWidget,
  keyedTrip,
  type Trip,
  TripsFamily,
  widgetRevealLayer,
} from "../readings/widget-reveals.js";
import { widgetAround } from "../readings/references.js";
import { isWidgetTag } from "../base/ui-marks.js";
import {
  DrawingScope,
  renderHost,
  FailureBeside,
  failureIn,
  FailureRef,
  Leaf,
  LeafAsk,
  LeafReport,
  PresentationReport,
  WidgetPresentation,
  type WidgetRoot,
  WidgetRootRef,
} from "../readings/widget-primitives.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import {
  EMPTY_UNIT_ORIGINS,
  unitOriginsAtom,
  type ProjectionOrigin,
} from "../records/projection/authored.js";
import { activeDraft, draftsOfWidget } from "../records/drafts.js";
import { activeViewId, sourceViewMemberId } from "../records/views.js";
import { lazyWidgetFor } from "../records/widget-loader.js";
import {
  inputBinding,
  registry,
  upgrades,
  type InputDeclaration,
} from "../state/registry.js";
import { holdRendering } from "../base/rendering.js";
import {
  presentationOwed,
  whenApplicationPresented,
  widgetRegion,
} from "../state/semantic-state.js";
import {
  outputProducer,
  scopeKeyOf,
  widgetKey,
  widgetMetaAtom,
  type StandIn,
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
import type { AtomRead } from "../base/state-atom.js";
import type { WidgetState } from "../../types/domain.js";
import { NO_READING, seatInput, type InputReading } from "./data.js";
import {
  leafServicesLayer,
  type LeafServices,
  type PressMark,
} from "./leaf-services.js";
import { WidgetOutlets } from "../records/thread/outlets.js";
import { workAtom } from "../records/work/place.js";
import { runtimeAtoms } from "../state/context.js";
import { AnchorPlacement } from "../records/thread/anchor-placement.js";

type WidgetHostBoxPhase = "loading" | "settled" | "failed";
type WidgetHostStatus = "loading" | "rendered" | "failed";
let seatRegions = 0;

// Why no comment can name one row of the data a seat's widget draws, null while each can
// be named, for each seat: its Source's scope and key, which a revision keeps, and the
// drawing of the message it stands in. The widget's element carries its seat's member,
// and a member lasts while its seat reads it.
type WidgetHostAt = Readonly<{ scope: string; key: string; drawing: string | null }>;
const dataRefusal = Atom.family((_seat: WidgetHostAt) =>
  Atom.make<string | null>(null),
);
const widgetHostAt = (node: SourceElement, drawing: string | null): WidgetHostAt => ({
  scope: scopeKeyOf(node.scope ?? PAGE_OUTPUT_SCOPE),
  key: node.key,
  drawing,
});
const DataRefusalFamily = UiAtom.family(dataRefusal, {
  name: "leaf/WidgetHostDataRefusal",
});

/** Tell the seat that drew `widget` why no comment can name one row of the data it draws,
 *  or, with null, that each can be named (records/projection/data.ts): through the
 *  member its element carries. */
export const refuseData = (widget: Element, reason: string | null) => {
  const refusal = widget.lfDrawn?.widget?.refusal;
  if (refusal) documentRuntime.registry.set(refusal, reason);
};

// Moved by each replay (`replayWidgets`).
const replaysAtom = Atom.make(0).pipe(Atom.keepAlive);

/** Hand every seated widget an equal copy of its state, as the render check does to find
 *  one whose drawing builds on its last, and wait until the page stands presented with
 *  what they drew: each seat stands behind its copy until the commit of its draw of it,
 *  by when a busy `Tell` the widget's answer to the copy places holds its region. */
export async function replayWidgets(): Promise<void> {
  documentRuntime.registry.update(replaysAtom, (n) => n + 1);
  await whenApplicationPresented();
}

// ---------- Derived external atom family ----------

// An input the component reads under `property`, and the reading markup binds it to,
// or null where markup binds it to nothing.
type BoundInputEntry = Readonly<{
  property: string;
  atom: Atom.Atom<AsyncResult.AsyncResult<InputReading, unknown>> | null;
}>;

type UnitOriginMarks = Readonly<{
  readonly [PAGE_PAINT_ATTRIBUTE.invalidated]?: "1" | undefined;
  readonly [PAGE_PAINT_ATTRIBUTE.userOverride]?: "1" | undefined;
}>;
const EMPTY_ORIGIN_MARKS: UnitOriginMarks = Object.freeze({});
const originPresentation = (
  origins: ReadonlySet<ProjectionOrigin>,
  surface: "page" | "message",
): { readonly quietWords: string; readonly originMarks: UnitOriginMarks } => {
  if (!origins.size) return { quietWords: "", originMarks: EMPTY_ORIGIN_MARKS };
  const words: string[] = [];
  const marks: Record<string, "1"> = {};
  if (origins.has("invalidated")) {
    words.push("rewritten since the decision");
    marks[PAGE_PAINT_ATTRIBUTE.invalidated] = "1";
  }
  if (surface === "page" && origins.has("user")) {
    words.push("my change");
    marks[PAGE_PAINT_ATTRIBUTE.userOverride] = "1";
  }
  return { quietWords: words.join(", "), originMarks: Object.freeze(marks) };
};

type DerivedExternal = Readonly<{
  node: SourceElement;
  scope: OutputScope;
  scopeKey: string;
  authoredChildren: readonly SourceNode[];
  state: WidgetState | undefined;
  recorded: Readonly<Record<string, string | undefined>> | null;
  settlement: string | null;
  activeView: string | null | undefined;
  // Whether the page is an exported one, which records nothing.
  exported: boolean;
  // Whether it records what the user does (`verbs`), so an exported page shows what stands
  // and takes nothing, as where a page quotes it.
  records: boolean;
  // Whether it asks that reader something, which a note says they can't answer here.
  notLive: boolean;
  // The widget's id, scope and input readings, as its props carry them, with the authored
  // body's words under `value` where no input supplies it. From these its module says what
  // its data holds for a key it hasn't drawn (`standIn`, state/widget-output.js, `StandIn`).
  data: Readonly<Record<string, unknown>>;
  standIn: StandIn | undefined;
  inputFailed: boolean;
  quietWords: string;
  originMarks: UnitOriginMarks;
}>;

// Mark the slots a widget's decision retired declaratively on `Source`, so every mounted
// copy of it commits its host `data-lf-state` and its retired slots' `data-lf-retired` in
// one Effect UI pass, with no page-wide DOM sweep.
const applyRetiredChildren = (
  children: readonly SourceNode[],
  retires: string | undefined,
): readonly SourceNode[] => {
  if (!retires) return children;
  let changed = false;
  const next = children.map((child) => {
    if (typeof child === "string" || retires !== child.tag) return child;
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

type WidgetExternalKey = Readonly<{
  node: SourceElement;
  drawing: string | null;
}>;

const widgetHostIdentity = (
  node: SourceElement,
  drawing: string | null,
): WidgetIdentity => {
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

const asksStill = (get: AtomRead, id: string) =>
  get(workAtom).unanswered.some((question) => question.id === `widget:${id}`);

// One error the user is told for each reason an input fails, as a source that fails or
// holds another contract, however many inputs fail for it: each failed input reads its
// reason's member, which raises the error and tells the agent once, and the member's
// last reader letting go clears it.
function makeWidgetExternal(errors: ErrorsService, serverClient: ServerClientService) {
  const inputFailure = Atom.family((words: string) =>
    Atom.make((get) => {
      get.addFinalizer(errors.raiseError(words).clear);
      serverClient.reportPageError(words);
    }),
  );

  const widgetExternalAtom = Atom.family(
    ({ node, drawing }: WidgetExternalKey): Atom.Atom<DerivedExternal> => {
      const scope: OutputScope = node.scope ?? PAGE_OUTPUT_SCOPE;
      const { id, tag, scope: outputScope } = widgetHostIdentity(node, drawing);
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

      // Structural equality keeps the reference `WidgetHost` holds as its current snapshot when a
      // recomputation changes nothing.
      return Atom.make((get): DerivedExternal => {
        const meta = get(widgetMetaAtom(tag));
        const boundInputs = boundInputsFor(node, outputScope, meta);
        const rawState = decl?.verbs && id ? widgetStateWith(get, id) : undefined;
        const state: WidgetState | undefined =
          get(replaysAtom) > 0 && rawState
            ? Equal.byReferenceUnsafe({ ...rawState })
            : rawState;
        const activeView = decl?.views
          ? activeViewId(get, id, node.children)
          : undefined;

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
        const exported = !node.inReadonly && !get(runtimeAtoms.hostAvailable);

        return Object.freeze({
          node,
          scope,
          scopeKey,
          authoredChildren: applyRetiredChildren(node.children, settlement?.retires),
          state,
          recorded: recordedAttrsFor(tag, state),
          settlement: settlement?.outcome ?? null,
          activeView,
          exported,
          records: Boolean(decl?.verbs),
          // A question set in a line of prose, such as a suggestion, takes no note: it
          // has no box or send, and the note would break the sentence.
          notLive: exported && !decl?.inline && asksStill(get, id),
          data: Object.freeze({ id, scope: scopeKey, ...inputProps }),
          standIn: meta?.standIn,
          inputFailed,
          quietWords,
          originMarks,
        });
      }).pipe(Atom.withEquality(Equal.equals));
    },
  );

  const WidgetExternalFamily = UiAtom.family(widgetExternalAtom, {
    name: "leaf/WidgetHostExternal",
  });
  return { widgetExternalAtom, WidgetExternalFamily };
}

// ---------- Per-seat service, host mount, and components ----------

// What a seat says of its drawing (`MarkRendered`): its reading of what its widget draws
// from, what that reading held as the widget's place last drew, and whether the place
// has more to draw for it (`settle`).
type WidgetHostDrawing = Readonly<{
  external: Atom.Atom<DerivedExternal>;
  drew: DerivedExternal;
  owes: boolean;
}>;

class WidgetHostService extends Context.Service<
  WidgetHostService,
  {
    // Holds the page's rendering until interrupted.
    readonly draws: Effect.Effect<never>;
    // Takes what the host says of its drawing.
    readonly say: (drawing: WidgetHostDrawing) => void;
  }
>()("leaf/WidgetHostService") {}

class PublishOutputs extends Command.Service<PublishOutputs>()(
  "leaf/WidgetHostPublishOutputs",
  { args: { reports: Schema.Array(Schema.Any) } },
) {}

// Says what the seat's place drew, once the flush that drew it has committed, since
// Effect UI starts a flush's Commands after its commit.
class MarkRendered extends Command.Service<MarkRendered>()(
  "leaf/WidgetHostMarkRendered",
  {
    args: { external: Schema.Any, drew: Schema.Any, owes: Schema.Boolean },
  },
) {}

// A seat's identity and the presentation region it claims: the widget's own, by its
// id and drawing, where it has an id outside an exhibit, else one only this seat names.
type WidgetHostKey = WidgetIdentity & { readonly region: string | null };

const widgetHostKey = (node: SourceElement, drawing: string | null): WidgetHostKey => {
  const identity = widgetHostIdentity(node, drawing);
  return Object.freeze({
    ...identity,
    region: !node.inReadonly && identity.id ? widgetRegion(identity.id, drawing) : null,
  });
};

// What a seat's widget tells Leaf, and what Leaf does for it, for the seat's life.
const makeWidgetHostLayer = ({ region: named, ...identity }: WidgetHostKey) => {
  const region = named ?? `seat:${identity.tag}:${++seatRegions}`;
  const outputs = registry[identity.tag]?.outputs;

  const widgetHost = Effect.gen(function* () {
    const atoms = yield* AtomRegistry.AtomRegistry;
    // Whether the seat stands drawn at what it now reads, which the page's presentation
    // waits on. The seat is behind from its start until it has said what it drew, and
    // again from the step that changes its reading, such as a publication or a producer's
    // output. A change back to an equal reading brings it level with no draw, since
    // Effect UI draws nothing for one.
    const said = Atom.make<WidgetHostDrawing | null>(null);
    const stands = Atom.make((get) => {
      const drawing = get(said);
      return (
        drawing !== null &&
        !drawing.owes &&
        Equal.equals(get(drawing.external), drawing.drew)
      );
    });
    const owe = yield* presentationOwed(region);
    yield* registered(() =>
      atoms.subscribe(stands, (drawn) => owe(!drawn), { immediate: true }),
    );
    const scope = yield* Effect.scope;
    const service: Context.Service.Shape<typeof WidgetHostService> = {
      // The seat stops issuing the Subscription that runs this because its work landed, or
      // the seat itself goes, which the tests' watch over moving boxes tells apart. Effect
      // UI closes a component's Subscriptions before the Layer above it, in one task, so a
      // microtask later the seat's scope has closed if the seat is going.
      draws: Effect.acquireUseRelease(
        Effect.sync(holdRendering),
        () => Effect.never,
        (end) =>
          Effect.sync(() =>
            queueMicrotask(() =>
              end(scope.state._tag === "Closed" ? "cancel" : "settle"),
            ),
          ),
      ),
      say: (drawing) => atoms.set(said, drawing),
    };
    return service;
  });

  return Layer.mergeAll(
    leafServicesLayer(identity),
    PublishOutputs.toLayer(
      Effect.gen(function* () {
        const publish =
          outputs && identity.id ? yield* outputProducer(identity) : () => {};
        return ({ reports }: { readonly reports: readonly unknown[] }) =>
          Effect.sync(() => {
            const reported = Object.assign({}, ...reports);
            publish(reported);
            // A checking browser defines this before any page code runs, to judge what
            // the widget reports by its declaration (render-probes/outputs.js), what no
            // other widget could read included.
            const { id: widget, tag } = identity;
            window.lfOutputReported?.(
              { widget, tag, outputs: reported },
              outputs ?? {},
            );
          });
      }),
    ),
    // Work that finishes what the widget drew holds the seat's region, as a task
    // announced in it does.
    finishDrawingLayer(region),
    MarkRendered.toLayer(
      Effect.map(
        WidgetHostService,
        ({ say }) =>
          (drawing) =>
            Effect.sync(() => say(drawing)),
      ),
    ),
    widgetRevealLayer(identity),
  ).pipe(Layer.provideMerge(Layer.effect(WidgetHostService, widgetHost)));
};

const ExtRef = objectRef<DerivedExternal>();

const HostState = Schema.Struct({
  holds: Schema.Array(Schema.String),
  failure: Schema.NullOr(FailureBeside),
  keyScope: Schema.NullOr(Schema.String),
  shows: Schema.Boolean,
});
type HostState = typeof HostState.Type;
const EMPTY_HOST: HostState = {
  holds: [],
  failure: null,
  keyScope: null,
  shows: false,
};

const collectHost = (reports: readonly LeafReport[]): HostState => ({
  holds: reports.flatMap(({ busy }) => (busy ? [busy] : [])),
  failure: reports.find(({ failure }) => failure)?.failure ?? null,
  keyScope: reports.flatMap(({ keyScope }) => keyScope ?? []).join(" ") || null,
  shows: reports.some((report) => "shown" in report),
});

const WidgetHostLeafEvent = UiSchema.TaggedEnum({
  HostChanged: { host: HostState },
});
const WidgetHostLeafMsg = UiSchema.TaggedEnum({ Moved: {} });

// The travel trip to a place of the widget's own under way, where a report says the
// widget answers trips.
const showing = (trip: Trip | null, reports: readonly LeafReport[]) =>
  keyedTrip(trip) && reports.some((report) => "shown" in report) ? trip : null;

// The one share provider between each widget and its `WidgetHost` (`Leaf`): it hands the
// widget the trip under way, or the next invoker command, once the widget stands drawn,
// ends each, publishes declared `outputs`, and tells `WidgetHostRoot` of the rest.
const WidgetHostLeaf = Html.component({
  name: "leaf/Leaf",
  props: Schema.Struct({
    phase: Schema.Literals(["loading", "settled", "failed"]),
    widget: Schema.String,
    hasOutputs: Schema.Boolean,
  }),
  model: Schema.Null,
  message: WidgetHostLeafMsg,
  events: WidgetHostLeafEvent,
  shares: {
    key: Leaf,
    schema: LeafAsk,
    value: ({ props, reads, collected }) => {
      if (props.phase !== "settled") return null;
      const { trip, invokes } = reads.trips;
      const show = showing(trip, collected);
      return show ? { _tag: "Show" as const, ...show } : (invokes[0] ?? null);
    },
    collects: { schema: LeafReport, onChange: () => WidgetHostLeafMsg.Moved() },
  },
  reads: {
    trips: {
      provider: TripsFamily,
      select: (_model, props) => props.widget,
      onChange: () => WidgetHostLeafMsg.Moved(),
    },
  },
}).make({
  init: () => null,
  onPropsChange: () => WidgetHostLeafMsg.Moved(),
  update: {
    Moved: ($) => {
      const { phase, widget, hasOutputs } = $.props;
      const { trip, invokes } = $.reads.trips;
      const show = showing(trip, $.collected);
      const answer = $.collected.find(({ shown }) => shown && shown.id === trip?.id);
      const at = answer?.shown?.at;
      const ended =
        phase === "loading"
          ? undefined
          : trip && (phase === "failed" || answer || !show)
            ? trip.id
            : show
              ? undefined
              : invokes[0]?.id;
      const reports = $.collected.flatMap(({ outputs }) => outputs ?? []);
      return $.emit(
        WidgetHostLeafEvent.HostChanged({ host: collectHost($.collected) }),
      ).run(
        ...(hasOutputs || reports.length > 0 ? [PublishOutputs.make({ reports })] : []),
        ...(ended === undefined ? [] : [TripsFamily.set(widget, { end: ended, at })]),
      );
    },
  },
  parts: () => ({}),
});

const WidgetHostMsg = UiSchema.TaggedEnum({
  // What the widget's subtree reports, what it says of itself as a whole, or why no
  // comment can name one row of its data (`refuseData`), changed.
  PresentationChanged: {},
  // `WidgetHostLeaf` reported changed `busy` holds, `failure`, `keyScope`, or `shows`.
  HostChanged: { host: HostState },
  // The draw in which the seat's place reported `drew` has committed (`MarkRendered`).
  Committed: { drew: Schema.Any },
  // The widget drew a thread outlet with no id for a thread to name it by
  // (records/thread/outlets.js, `WidgetOutlets`).
  Unnamed: {},
});

export const WidgetHostInnerMsg = UiSchema.TaggedEnum({
  // The widget's own code threw while it drew `props` (Effect UI's `onFailure`).
  Failed: { props: Schema.Any },
  // What the widget would draw may have changed since it failed.
  Changed: {},
});

const WidgetHostModel = Schema.Struct({
  rendered: Schema.Boolean,
  // What the seat's place drew in the last draw known to have committed (`MarkRendered`).
  committed: Schema.NullOr(ExtRef),
  // The failed try the page last heard of, while one stands: a failure view that
  // stands for an equal one tells the page nothing more (`WidgetHostFailure`).
  told: Schema.NullOr(FailureRef),
  // The widget shows threads but has no id for a thread to name it by.
  unnamed: Schema.Boolean,
  // Current `busy` holds, `failure`, `keyScope`, and `shows` collected by `WidgetHostLeaf`.
  host: HostState,
});
type WidgetHostModel = typeof WidgetHostModel.Type;

// What the seat's reading held as the widget's place last drew, once it has drawn.
const drewWith = (reports: readonly PresentationReport[]) =>
  reports.find(
    (report): report is { readonly drew: DerivedExternal } =>
      typeof report === "object" && "drew" in report,
  )?.drew;

// The draw the seat knew to have committed as its place last drew.
const committedWith = (reports: readonly PresentationReport[]) =>
  reports.find(
    (report): report is { readonly committed: DerivedExternal | null } =>
      typeof report === "object" && "committed" in report,
  )?.committed;

// Whether the widget stands drawn in its place: the seat places it, its code has
// arrived, and no failure view stands there.
const widgetDrawn = (reports: readonly PresentationReport[]) =>
  drewWith(reports) !== undefined &&
  !reports.includes("loading") &&
  !failureIn(reports);

const UNNAMED = new TypeError(
  "a widget that shows threads needs an id on each element, and this one has none",
);

// A failure that stands beside the widget's drawing, outside any try of it: one its view
// states, rows no comment can name one of, or threads it shows with no id to name it by.
const failureBeside = (
  host: { readonly failure: FailureBeside | null },
  dataRefused: string | null,
  unnamed: boolean,
): FailureBeside | null =>
  host.failure ??
  (dataRefused !== null
    ? { reason: dataRefused }
    : unnamed
      ? { reason: UNNAMED }
      : null);

const widgetHostStatus = (
  model: WidgetHostModel,
  ext: DerivedExternal,
  failed: boolean,
): WidgetHostStatus =>
  failed || ext.inputFailed ? "failed" : model.rendered ? "rendered" : "loading";

// Has placement place every anchor again once a widget stands rendered, since a widget
// held at the page's first draw stands placed while it still shows placeholders
// (records/thread/anchor-placement.js, `placeAgain`).
class PlaceAgain extends Command.Service<PlaceAgain>()(
  "leaf/WidgetHostPlaceAgain",
  {},
) {}

// Holds the page's rendering while a component's `subscriptions` issue it.
const whileDrawing = Stream.fromEffectDrain(
  Effect.flatMap(WidgetHostService, ({ draws }) => draws),
);

// The authored children a view standing in for the widget draws, loading or failed, with
// `fix` applied to each element among them that `skips` doesn't hold back, with its
// descendants.
const standInSource = (
  nodes: readonly SourceNode[],
  fix: (node: SourceElement) => SourceElement,
  skips: (node: SourceElement) => boolean = () => false,
): readonly SourceNode[] =>
  nodes.map((node) => {
    if (typeof node === "string" || skips(node)) return node;
    const fixed = fix(node);
    const children = standInSource(fixed.children, fix, skips);
    if (fixed === node && children.every((child, i) => child === node.children[i]))
      return node;
    return sealed({ ...fixed, children: sealed(children) });
  });

// A widget Leaf seats, which its own seat draws.
const seated = (node: SourceElement) => !node.opaque && upgrades(node.tag);

// The elements that show another document inside them, and the attributes that give
// them one: its address, its markup, and the name a link or form loads one into it by.
const FRAMES = new Set(["iframe", "object", "embed"]);
const LOADS = ["src", "srcdoc", "data", "name"];
// A frame's start tag in serialized markup, whose tags are lowercase.
const FRAME_TAG = new RegExp(`<(?:${[...FRAMES].join("|")})[\\s/>]`);

// Markup Leaf holds as a string, each frame in it standing without its document, in the
// shadow roots it declares too.
const markupUnloaded = (markup: string) => {
  if (!FRAME_TAG.test(markup)) return markup;
  const scratch = document.createElement("template");
  scratch.innerHTML = markup;
  const unload = (root: DocumentFragment) => {
    for (const element of root.querySelectorAll([...FRAMES, "template"].join(", ")))
      if (element instanceof HTMLTemplateElement) unload(element.content);
      else for (const name of LOADS) element.removeAttribute(name);
  };
  unload(scratch.content);
  return scratch.innerHTML;
};

// An element as a view standing in for the widget draws it, loading or failed. A frame
// stands without its document, whether the frame is an element of the Source, sits in
// markup Leaf holds as a string, or belongs to a widget nested in this one. The widget's
// draw replaces the frame, and the frame's document with it, nested widgets included,
// and Leaf can't carry what the user did in that document as it carries their words in
// the page's own fields (records/typed-inputs.ts). With no document, a frame in a
// stand-in takes no typing, however the user reaches it: by a field the frame focuses
// as it loads, which Chromium and WebKit let through `inert`, in a modal dialog, which
// escapes the inert loading view, or in a nested widget or markup that no `inert` or
// `disabled` of Leaf's reaches. Each frame loads its document once, in the widget's own
// draw.
const unloaded = (node: SourceElement): SourceElement => {
  const loads =
    FRAMES.has(node.tag) && LOADS.some((name) => Object.hasOwn(node.attrs, name));
  const markup = node.markup && markupUnloaded(node.markup);
  const shadow = node.shadow && markupUnloaded(node.shadow.markup);
  if (!loads && markup === node.markup && shadow === node.shadow?.markup) return node;
  const attrs = Object.entries(node.attrs).filter(([name]) => !LOADS.includes(name));
  return {
    ...node,
    attrs: loads ? Object.freeze(Object.fromEntries(attrs)) : node.attrs,
    markup,
    ...(node.shadow && { shadow: sealed({ ...node.shadow, markup: shadow! }) }),
  };
};

// The controls HTML gives a value the user enters, and the button that sends them, which
// `disabled` takes out of use.
const FIELDS = new Set(["input", "textarea", "select", "button"]);

// An element as a failure view shows it, taking no typing or choices, as a page that
// can't start takes none (prepaint.ts, `lockPage`), since no working widget hears them:
// a field or button `disabled`, which keeps it visible and announced, and a box the
// author made editable fixed, since the host's own `contenteditable="false"` doesn't
// reach it. The rest of their prose and links stays readable, usable and announced, and
// words typed in anything else a drawing replaces are kept (records/typed-inputs.ts). A
// widget Leaf seats stands live (`seated`): its own seat draws it and answers for its
// own loading and failure.
const outOfUse = (node: SourceElement): SourceElement => {
  const { contenteditable } = node.attrs;
  const fix = FIELDS.has(node.tag)
    ? { disabled: "" }
    : contenteditable != null && contenteditable !== "false"
      ? { contenteditable: "false" }
      : null;
  return fix ? { ...node, attrs: Object.freeze({ ...node.attrs, ...fix }) } : node;
};

// The words the user wrote in a widget and hasn't sent, which Leaf keeps in the widget's
// drafts (`Draft`), outside the nodes a failure view replaces.
const WidgetHostDraftsFamily = UiAtom.family(
  Atom.family((id: string) =>
    Atom.make((get): readonly string[] =>
      draftsOfWidget(get, id).flatMap((ctx) => activeDraft(get, ctx)?.text ?? []),
    ).pipe(Atom.withEquality(Equal.equals)),
  ),
  { name: "leaf/WidgetHostDrafts" },
);

// The user's drafts in a widget whose failure view stands in its place, where its own
// boxes no longer show them, each selectable and copyable.
const WidgetHostDrafts = Html.component({
  name: "leaf/WidgetHostDrafts",
  props: Schema.Struct({ id: Schema.String }),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    drafts: {
      provider: WidgetHostDraftsFamily,
      select: (_model, props) => props.id,
    },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    contents(
      h,
      h.reads.drafts.map((words, i) =>
        h.div
          .key(`draft:${i}`)
          .class("lf-error-draft")
          .children(
            h.div.class("lf-error-draft-head").children(
              h.span.class("lf-error-draft-label").children("Your draft"),
              buttonView(
                h,
                "symbol",
                "lf-error-draft-copy",
                "Copy draft",
                { key: `copy:${i}`, action: "copy" },
                (press) =>
                  press.onMount(
                    PresentCopy({
                      value: words,
                      noun: "draft",
                    }),
                  ),
              ),
            ),
            h.pre.class("lf-unsent").children(words),
          ),
      ),
    ),
});

// Tells the page of the failed try a failure view stands for, with an `error` event on
// its `<tag>`, as the view first stands, unless the page last heard of an equal one
// (`WidgetHostModel.told`).
const TellTried = Mount.make(
  "leaf/WidgetHostTellTried",
  { args: { reason: Schema.Any, tell: Schema.Boolean } },
  (node: Element, { reason, tell }) =>
    Effect.sync(() => {
      if (tell) reportFailure(node, reason);
      return Component.noop;
    }),
);

// A member of a widget's views, without the mark its stylesheet lays views out by
// (`data-lf-view`): a widget that failed shows them all, and draws nothing that would name
// one or put one in another's place.
const unviewed = (node: SourceNode): SourceNode =>
  !isViewElement(node) ? node : sealed({ ...node, view: undefined });

// The view that stands in a widget's place while its module failed to load or its code
// threw: its own `<tag>`, holding Leaf's `.lf-error` box beside the widget's authored
// children, so a failure never hides authored content. Beneath the failure it shows the
// widget's drafts (`WidgetHostDrafts`). A value the widget keeps in the tab (`Kept`) waits there
// for the widget's next draw, which takes it up.
// The authored children stay readable and their links usable (`outOfUse`), their frames
// stand without their documents (`unloaded`), its views stand one after another as plain
// elements (`unviewed`), and the `<tag>` takes no typing where the page around it is
// editable.
// It reports the failure it shows to the seat (`WidgetPresentation`), as the loading view
// reports that it stands, so the seat counts the widget failed for exactly as long as
// this view stands, and tells the page of it from its `<tag>` (`TellTried`).
const WidgetHostFailure = Html.component({
  name: "leaf/WidgetHostFailure",
  props: Schema.Struct({
    root: WidgetRootRef,
    attempt: Schema.Number,
    reason: Schema.Any,
    told: Schema.NullOr(FailureRef),
    children: SourceNodes,
  }),
  // Whether the view tells the page of its failure: unless, as it first stood, the page
  // had last heard of an equal one.
  model: Schema.Boolean,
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
  init: ({ props: { attempt, reason, told } }) =>
    !Equal.equals(told, { attempt, reason }),
  update: {},
  view: (h, tell) => {
    const { root, reason } = h.props;
    return renderHost(h, (box) =>
      box
        .attr("contenteditable", "false")
        .onMount(TellTried({ reason, tell }))
        .children(
          renderSource(
            h,
            standInSource(
              standInSource(h.props.children.map(unviewed), unloaded),
              outOfUse,
              seated,
            ),
          ),
          failureView(h, root.source.tag, reason, {
            below: WidgetHostDrafts(h, {
              props: { id: root.source.attrs.id ?? "" },
            }),
          }),
        ),
    );
  },
});

// The loading view: its own `<tag>`, inert and busy, showing the authored children, so
// nothing in it takes focus or typing that the widget's draw would replace. It says it
// stands, while the widget's code is on its way. A widget whose code has
// arrived mounts at once and never draws it.
const WidgetHostLoading = Html.component({
  name: "leaf/WidgetHostLoading",
  props: Schema.Struct({ root: WidgetRootRef }),
  model: Schema.Null,
  message: Schema.Never,
  slots: ["children"],
  reads: {
    presentation: { provider: WidgetPresentation, report: () => "loading" as const },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    renderHost(h, (box) =>
      box.attr("inert", "").attr("aria-busy", "true").children(h.slots.children),
    ),
});

// What the loading and failure views draw of the widget's `<tag>`: Leaf's attributes and
// Source, without the provenance said before a drawing or a failure beside one.
const viewRoot = (root: WidgetRoot): WidgetRoot =>
  root.quiet || root.failure || root.notLive
    ? { ...root, quiet: "", failure: null, notLive: false }
    : root;

// While a widget loads, its authored children show as written, their frames without
// their documents (`unloaded`), with every view but the one it opens on (`activeView`,
// else its first) hidden as the loaded widget will hide them, inside the inert `<tag>`.
const drawLoadingAuthored = <Msg>(
  h: Html.H<Msg>,
  root: WidgetRoot,
  authoredChildren: readonly SourceNode[],
  activeView: string | null | undefined,
) => {
  let first = true;
  const children = standInSource(authoredChildren, unloaded).map((child) => {
    if (!isViewElement(child)) return renderSource(h, child);
    const isOpen = activeView ? sourceViewMemberId(child) === activeView : first;
    first = false;
    return renderSource(h, child, {
      attrs: { hidden: isOpen ? undefined : "" },
    });
  });
  return WidgetHostLoading(h, { props: { root: viewRoot(root) }, slots: { children } });
};

// The props a widget's component reads (`widgetProps` and its declared inputs).
const widgetPropsOf = (ext: DerivedExternal) => ({
  attrs: ext.node.attrs,
  children: ext.authoredChildren,
  readonly: Boolean(ext.node.inReadonly) || (ext.exported && ext.records),
  exported: ext.exported,
  surface: ext.scope.kind,
  ...(ext.state !== undefined && { state: ext.state }),
  ...(ext.activeView !== undefined && { activeView: ext.activeView }),
  ...ext.data,
});

const WidgetHostInnerModel = Schema.Struct({
  // The widget's key among its tries, which a retry moves on.
  attempt: Schema.Number,
  // The props the widget's code threw on, while its failure view stands for them.
  failedProps: Schema.Any,
});
type WidgetHostInnerModel = typeof WidgetHostInnerModel.Type;

// The seat tries a widget whose code threw again, under a new key, once the props it
// would draw differ from the props it threw on (`failedProps`). Effect UI's `onFailure`
// reports a failure of the child's own code and not of its module's load
// (`Component.lazy`), so a module that failed to load stays failed.
const retrying = (
  model: WidgetHostInnerModel,
  failedProps: unknown,
  ext: DerivedExternal,
): WidgetHostInnerModel =>
  Equal.equals(failedProps, widgetPropsOf(ext))
    ? { attempt: model.attempt, failedProps }
    : { attempt: model.attempt + 1, failedProps: null };

const RootedMsg = UiSchema.TaggedEnum({
  Check: {},
  Verify: {},
});

const CheckRoot = Command.make("leaf/CheckRoot", {}, () =>
  Effect.yieldNow.pipe(
    Effect.as(RootedMsg.Verify()),
    Effect.provide(documentRuntime.layer),
  ),
);

const requireRoot = (reports: readonly PresentationReport[]) => {
  if (widgetDrawn(reports) && !reports.includes("root"))
    throw new TypeError(
      `leaf: <${drewWith(reports)!.node.tag}>'s view must draw renderHost(h, (root) => …), whose callback returns the root it is given`,
    );
};

// Fails into `WidgetHostFailure` when a mounted widget omits `renderHost` or returns a different
// element from its callback (`RootStands` is absent from `WidgetPresentation`). Checking
// in a Command on the document's async scheduler runs after Effect UI's microtask
// failure propagation (`fallbackOf`), so a child component whose `fallback` rethrows
// fails the widget with its real error instead of this message.
const Rooted = Html.component({
  name: "leaf/Rooted",
  model: Schema.Null,
  message: RootedMsg,
  slots: ["widget"],
  reads: {
    presentation: {
      provider: WidgetPresentation,
      onChange: (reports) =>
        widgetDrawn(reports) && !reports.includes("root")
          ? RootedMsg.Check()
          : undefined,
    },
  },
}).make({
  init: () => null,
  update: {
    Check: ($) => $.run(CheckRoot.make()),
    Verify: ($) => {
      requireRoot($.reads.presentation);
      return $;
    },
  },
  view: (h) => h.slots.widget,
});

// A widget's component as the seat draws it: it may ask what `WidgetComponent` admits
// (`/runtime/leaf.js`, `WidgetRequirements`), and of that the seat's own Layer provides
// Leaf's services and the mark's press, which this names, so a seat that leaves one out
// fails to type-check. The rest the widget takes from the tree it draws in.
type LazyWidgetComponent = Component.Lazy<any, any, LeafServices | PressMark>;

// The widget's place in the seat: its loading view, its lazily loaded component, or the
// failure view that stands for it when its module fails to load or its code throws, each
// drawing the widget's `<tag>` from what the seat computes for it (`root`), and
// what the seat owes the page's rendering while it draws, held as the Subscriptions
// its props issue (`claiming`): while it is `drawing` and for each busy `Tell`
// (`holds`), so each producer owns its own hold. It reports the reading it drew
// (`drew`), so the host hears it back with whatever the widget's draw of it holds.
export const WidgetHostInner = Html.component({
  name: "leaf/WidgetHostInner",
  props: Schema.Struct({
    ext: ExtRef,
    root: WidgetRootRef,
    told: Schema.NullOr(FailureRef),
    drawing: Schema.Boolean,
    holds: Schema.Array(Schema.String),
  }),
  model: WidgetHostInnerModel,
  message: WidgetHostInnerMsg,
  reads: {
    presentation: {
      provider: WidgetPresentation,
      report: (_m, props) => ({ drew: props.ext }),
    },
  },
}).make({
  init: () => ({ attempt: 0, failedProps: null }),
  onPropsChange: (props, previous) =>
    props.ext === previous.ext ? undefined : WidgetHostInnerMsg.Changed(),
  update: {
    Failed: ($, { props }) => $.set(retrying($.model, props, $.props.ext)),
    Changed: ($) =>
      $.model.failedProps === null
        ? $
        : $.set(retrying($.model, $.model.failedProps, $.props.ext)),
  },
  subscriptions: ({ props }) => [
    props.drawing && Subscription.make("leaf/WidgetHostDrawing", whileDrawing),
    ...props.holds.map((id) =>
      Subscription.make("leaf/WidgetHostHold", id, () => whileDrawing),
    ),
  ],
  view: (h, model) => {
    const { ext, root, told } = h.props;
    const { node, authoredChildren } = ext;
    const drawFailure = (reason: unknown) =>
      WidgetHostFailure(h, {
        props: {
          root: viewRoot(root),
          attempt: model.attempt,
          reason,
          told,
          children: authoredChildren,
        },
      });
    const Widget: LazyWidgetComponent = lazyWidgetFor(node.tag);
    // What the widget's try is judged by leaves out its `root`, which moves with what
    // the host says of the try.
    const props = widgetPropsOf(ext);
    const onFailure = () => WidgetHostInnerMsg.Failed({ props });
    return Rooted(h, {
      key: `${node.tag}:${model.attempt}`,
      onFailure,
      fallback: (result) => drawFailure(Cause.squash(result.cause)),
      slots: {
        widget: Widget(h, {
          props: { ...props, root },
          onFailure,
          fallback: (result) =>
            result._tag === "Failure"
              ? drawFailure(Cause.squash(result.cause))
              : drawLoadingAuthored(h, root, authoredChildren, ext.activeView),
        }),
      },
    });
  },
});

const canRenderNow = (
  reports: readonly PresentationReport[],
  holds: readonly string[],
) => widgetDrawn(reports) && reports.includes("root") && holds.length === 0;

// Where the seat stands with what its widget's place reports, what the widget says of
// itself and its data, and whether it is marked rendered.
export const widgetHostPhase = (
  model: WidgetHostModel,
  ext: DerivedExternal,
  reports: readonly PresentationReport[],
  refused: string | null,
) => {
  const failureView = failureIn(reports) !== undefined;
  const beside = failureBeside(model.host, refused, model.unnamed);
  const box: WidgetHostBoxPhase = failureView
    ? "failed"
    : widgetDrawn(reports)
      ? "settled"
      : "loading";
  const status = widgetHostStatus(model, ext, failureView || beside !== null);
  const failed = status === "failed";
  // The seat owes the page's presentation a draw while its module loads, while the
  // widget's view places a `Tell` with `busy: true`, and until a drawn widget is marked
  // rendered; a failure shown in the widget's place owes nothing.
  const drawing = box === "loading" && !failed;
  const { holds } = model.host;
  const owes =
    drawing ||
    holds.length > 0 ||
    (box === "settled" &&
      !failed &&
      (!reports.includes("root") || status !== "rendered"));
  return { beside, box, status, failed, drawing, holds, owes };
};

const WidgetHostRootProps = Schema.Struct({
  ...WidgetHostFeature.props.fields,
  drawing: Schema.NullOr(Schema.String),
});

function makeWidgetHost(errors: ErrorsService, serverClient: ServerClientService) {
  const { widgetExternalAtom, WidgetExternalFamily } = makeWidgetExternal(
    errors,
    serverClient,
  );

  type WidgetHostUpdate = Component.Update<
    WidgetHostModel,
    typeof WidgetHostMsg.Type,
    never,
    typeof WidgetHostRootProps.Type,
    {},
    typeof WidgetHostMsg.Type,
    {
      readonly external: { readonly provider: typeof WidgetExternalFamily };
      readonly presentation: { readonly provider: typeof WidgetPresentation };
      readonly refused: { readonly provider: typeof DataRefusalFamily };
    }
  >;

  // The seat as its reports, what its widget says of itself and its data now leave it: it
  // keeps the failed try the page last heard of, which its failure view tells from its
  // `<tag>` unless an equal one was told (`WidgetHostFailure`); two that read alike are one
  // (`Equal`), as where a browser rejects a failed module anew for another seat. A failure
  // beside the drawing is told from the box that shows it (`renderHost`). It says what its
  // place drew and whether the place has more to draw for it (`MarkRendered`).
  const settle = ($: WidgetHostUpdate) => {
    const { external, presentation: reports, refused } = $.reads;
    const tried = failureIn(reports);
    const next = $.evolve({
      rendered:
        !tried && ($.model.rendered || canRenderNow(reports, $.model.host.holds)),
      told: () => tried ?? null,
    });
    const before = widgetHostPhase($.model, external, reports, refused).status;
    const phase = widgetHostPhase(next.model, external, reports, refused);
    // The host owes the page a draw while its widget is still drawing (`widgetHostPhase`). It
    // also owes one until its place has reported again after the draw committed: the seat
    // keeps the last committed draw in its Model (`committed`) and reports it, so each
    // committed draw brings that second report. A widget may answer the draw with a
    // Command whose answer places a `Tell` with `busy: true`. Effect UI starts Commands
    // in the order they were issued, the widget's ahead of the seat's, and answers one
    // that ends without waiting before it starts the next, so the second report includes
    // that hold.
    const drew = drewWith(reports);
    const said = drew
      ? next.run(
          MarkRendered.make({
            external: widgetExternalAtom({
              node: $.props.node,
              drawing: $.props.drawing,
            }),
            drew,
            owes: phase.owes || !Equal.equals(committedWith(reports), drew),
          }).pipe(Command.map(() => WidgetHostMsg.Committed({ drew }))),
        )
      : next;
    return before !== phase.status && phase.status === "rendered"
      ? said.run(PlaceAgain.make())
      : said;
  };

  // The seat draws no element: its widget's place draws the widget's `<tag>` from what
  // the seat computes for it once (`WidgetRoot`): the author's attributes and any a view
  // around the widget draws over them, recorded values, the key scopes Leaf names there and
  // Leaf's marks, the Source with the widget's data, the provenance said before the
  // drawing and a failure beside it.
  const WidgetHostRoot = Html.component({
    name: "leaf/WidgetHostRoot",
    props: WidgetHostRootProps,
    model: WidgetHostModel,
    message: WidgetHostMsg,
    reads: {
      external: {
        provider: WidgetExternalFamily,
        select: (_model, props) => ({ node: props.node, drawing: props.drawing }),
      },
      presentation: {
        provider: WidgetPresentation,
        report: ({ committed }) => ({ committed }),
        onChange: () => WidgetHostMsg.PresentationChanged(),
      },
      refused: {
        provider: DataRefusalFamily,
        select: (_model, props) => widgetHostAt(props.node, props.drawing),
        onChange: () => WidgetHostMsg.PresentationChanged(),
      },
    },
  }).make({
    init: () => ({
      rendered: false,
      committed: null,
      told: null,
      unnamed: false,
      host: EMPTY_HOST,
    }),
    update: {
      PresentationChanged: settle,
      HostChanged: ($, { host }) =>
        Equal.equals(host, $.model.host)
          ? $
          : $.combine(($) => $.evolve({ host }), settle),
      Committed: ($, { drew }) =>
        $.model.committed === drew ? $ : $.evolve({ committed: () => drew }),
      Unnamed: ($) => $.combine(($) => $.evolve({ unnamed: true }), settle),
    },
    view: (h, model) => {
      const { node, overrides, drawing } = h.props;
      const ext = h.reads.external;
      const reports = h.reads.presentation;
      const {
        beside,
        box,
        status,
        failed,
        drawing: drawingBox,
        holds,
      } = widgetHostPhase(model, ext, reports, h.reads.refused);
      // Readers outside Leaf, assistive technology and the render check among them, hear
      // that the widget is still drawing while it places a busy `Tell`; its loading view
      // says so of itself.
      // Preserve any scope passed on `overrides` (such as `AskingGroup`'s question scope)
      // after the widget's own `model.host.keyScope` (nearer first, key-location.ts).
      const keyScope = [model.host.keyScope, overrides?.attrs?.[KEY_SCOPE]]
        .filter(Boolean)
        .join(" ");
      const widgetHostMarks: Record<string, string | undefined> = {
        ...(holds.length > 0 ? { "aria-busy": "true" } : {}),
        ...(keyScope ? { [KEY_SCOPE]: keyScope } : {}),
        "data-lf-rendered": status === "rendered" ? "" : undefined,
        "data-lf-failed": failed ? "" : undefined,
        [PAGE_PAINT_ATTRIBUTE.invalidated]:
          ext.originMarks[PAGE_PAINT_ATTRIBUTE.invalidated],
        [PAGE_PAINT_ATTRIBUTE.userOverride]:
          ext.originMarks[PAGE_PAINT_ATTRIBUTE.userOverride],
        [PAGE_PAINT_ATTRIBUTE.settlement]: ext.settlement ?? undefined,
      };
      const root: WidgetRoot = {
        attrs: mergeSourceAttrs(node, {
          ...overrides?.attrs,
          ...ext.recorded,
          ...widgetHostMarks,
        }),
        source: node,
        widget: {
          data: ext.data,
          standIn: ext.standIn,
          shows: model.host.shows,
          refusal: dataRefusal(widgetHostAt(node, drawing)),
        },
        quiet: ext.quietWords,
        failure: beside,
        notLive: ext.notLive,
      };
      const { scope, id } = widgetHostIdentity(node, drawing);
      return WidgetOutlets(h, {
        key: "outlets",
        props: {
          widget: scope.kind === "page" ? id : null,
          seat: node.key,
        },
        onEmit: { Unnamed: () => WidgetHostMsg.Unnamed() },
        view: () =>
          WidgetHostLeaf(h, {
            key: "leaf",
            props: {
              phase: box,
              widget: widgetKey(scope, id),
              hasOutputs: Boolean(registry[node.tag]?.outputs),
            },
            onEmit: { HostChanged: ({ host }) => WidgetHostMsg.HostChanged({ host }) },
            view: () =>
              WidgetHostInner(h, {
                key: "inner",
                props: {
                  ext,
                  root,
                  told: model.told,
                  drawing: drawingBox,
                  holds,
                },
              }),
          }),
      });
    },
  });

  const ProvidedWidgetHostRoot = Component.provide(WidgetHostRoot, {
    key: ({ node, drawing }) => widgetHostKey(node, drawing),
    layer: (key) => makeWidgetHostLayer(key),
  });

  /** Shared `WidgetHost` component rendered by `drawNodes` for every declared widget tag. */
  return Html.component({
    name: "leaf/WidgetHost",
    props: WidgetHostFeature.props,
    model: Schema.Null,
    message: Schema.Never,
    reads: { drawing: { provider: DrawingScope, optional: true } },
  }).make({
    init: () => null,
    update: {},
    view: (h) => {
      const drawing = h.reads.drawing ?? null;
      const { id, tag, scope } = widgetHostIdentity(h.props.node, drawing);
      const seat = WidgetPresentation(h, {
        key: `${scopeKeyOf(scope)}:${tag}:${id}:${h.props.node.key}`,
        view: () =>
          ProvidedWidgetHostRoot(h, {
            key: "seat",
            props: {
              node: h.props.node,
              overrides: h.props.overrides,
              drawing,
            },
          }),
      });
      // A widget in a thread message has the controls its contributions put beside it
      // drawn right after it (features/inline-contributions.js).
      return scope.kind === "message" && drawing
        ? contents(h, [
            seat,
            InlineContributions(h, {
              key: "contributions",
              props: { seat: inlineGroupKey(drawing, h.props.node.key) },
            }),
          ])
        : seat;
    },
  });
}

// Hears each invoker command (`commandfor`) at the document as it is captured, since a
// `CommandEvent` doesn't bubble, and hands it to the widget whose element takes it.
const listenCommands = Layer.effectDiscard(
  Effect.gen(function* () {
    const signal = yield* Effect.abortSignal;
    document.addEventListener(
      "command",
      (event) => {
        const { target, command, source } = event as CommandEvent;
        const widget =
          target instanceof Element && isWidgetTag(target) && widgetAround(target);
        if (!widget) return;
        invokeWidget(widget, {
          command,
          value: source?.getAttribute("value") ?? "",
          label: source?.textContent?.trim() ?? "",
        });
      },
      { capture: true, signal },
    );
  }),
);

/** Document layer providing `WidgetHostFeature` to page and chrome roots, which the
 *  application builds on Effect UI's sync Scheduler (application.js, `applicationLayer`):
 *  a seat holds its region from the flush that first draws it, before the page's
 *  presentation reads whether it stands drawn (`makeWidgetHostLayer`). */
export const widgetHostLayer = Layer.merge(
  listenCommands,
  Layer.unwrap(
    Effect.gen(function* () {
      const errors = yield* Errors;
      const serverClient = yield* ServerClient;
      const placement = yield* AnchorPlacement;
      return WidgetHostFeature.toLayer(makeWidgetHost(errors, serverClient)).pipe(
        Layer.provide(PlaceAgain.toLayer(() => Effect.sync(placement.placeAgain))),
      );
    }),
  ),
);
