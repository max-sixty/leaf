/* Public widget runtime API (`defineWidget`, `WidgetOutput`, `MarkHost`, `widgetProps`,
   `Contribute`, `DrawnData`, `declare`, `HoldReading`, `HoldPresentation`, `viewsOf`, `drawSource`,
   `Kept`, `Clock`, `PageSearch`, and Leaf Command services). Leaf's `Seat`
   (`host/widget-seat.ts`) mounts each widget component on a Leaf page. */
import {
  type AtomRegistry,
  Command as UiCommand,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Scope,
  Stream,
} from "/vendor/effect-ui.js";
import {
  bindDrawnScope,
  drawnControls,
  isElementRef,
  sameDrawn,
  sameDrawnKeys,
  type DrawnBadgeTarget,
  type DrawnControlTarget,
  type DrawnWhen,
  type ScopeOptions,
  type WidgetCommandFields,
} from "./base/command-declaration.js";
import { readAtom, type AtomRead } from "./base/state-atom.js";
import { isWidgetHost } from "./base/ui-marks.js";
import { subscribeViewReveal } from "./base/view-reveals.js";
import { drawingWidget } from "./base/widget-roots.js";
import type { EntryInput, ReadingOptions } from "./features/contribution-controls.js";
import {
  refreshContributedCommands,
  setContributedCommands,
} from "./dom/keyboard/scopes.js";
import { registerContribution } from "./features/contributions.js";
import type { LeafServices } from "./host/leaf-services.js";
import {
  HostMarks,
  HostReport,
  WidgetPresentation,
} from "./readings/widget-primitives.js";
import { listenEvents, strictRef } from "./lib/effect-helpers.js";
import { failSoft, reportFailure } from "./lib/failure.js";
import { WidgetProjection } from "./host/app-services.js";
import { dataOwner } from "./records/projection/data.js";
import { layoutChanged } from "./lib/widget-events.js";
import { createHeldReading } from "./records/thread/held-news.js";
import { openingView, showView, viewMembers } from "./records/views.js";
import { getService } from "./base/document-context.js";
import { LayerClient } from "./transport/layer-client.js";
import {
  drawNodes,
  sourceDataBody,
  SourceNodes,
  sourceText,
} from "./readings/authored-tree.js";
import type { SourceNode } from "./state/page-source.js";
import { registry } from "./state/registry.js";
import { registerWidgetMeta, type WidgetMeta } from "./state/widget-output.js";
import type { DataOrigin, WidgetState } from "../types/domain.js";

export {
  Announce,
  FetchFromConnection,
  Generate,
  Navigate,
  ReadFile,
  RecordAction,
  SaveFile,
  TakeBack,
  type LeafServices,
} from "./host/leaf-services.js";
export { WidgetOutput } from "./readings/widget-primitives.js";
export { asReadingRegion, ReadingRegions } from "./readings/reading-regions.js";
export { PageSearch, type PageSearchState } from "./state/page-search.js";
export { Clock } from "./state/presence.js";
export { Kept } from "./state/tab-store.js";
export { drawSource, SourceNodes } from "./readings/authored-tree.js";
export { markdownSource } from "./records/page-markdown.js";
export { SourceElementRef, type DrawOverrides } from "./readings/seat.js";
export { type SourceElement, type SourceNode } from "./state/page-source.js";
export type { DataOrigin };
export { sourceDataBody, sourceText };
export type { WidgetState };

// ---------- Public props schema & widget options ----------

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === "object";

const isStringRecord = (value: unknown): value is Readonly<Record<string, string>> =>
  value !== null && typeof value === "object";

const isWidgetState = (value: unknown): value is WidgetState =>
  value !== null && typeof value === "object";

/** Base props every `defineWidget` component receives from `Seat`. */
export const widgetProps = {
  id: Schema.optional(Schema.String),
  attrs: Schema.optional(strictRef<Readonly<Record<string, string>>>(isStringRecord)),
  children: Schema.optional(SourceNodes),
  state: Schema.optional(strictRef<WidgetState>(isWidgetState)),
  kept: Schema.optional(strictRef<Readonly<Record<string, unknown>>>(isRecord)),
  exhibit: Schema.optional(Schema.Boolean),
  surface: Schema.optional(Schema.Literals(["page", "message"])),
  scope: Schema.optional(Schema.String),
  activeView: Schema.optional(Schema.NullOr(Schema.String)),
  // Where each declared input's value came from, under the input's property, for
  // `DrawnData` to name with what the widget draws from the value.
  origins: Schema.optional(
    strictRef((value: unknown): value is Readonly<Record<string, DataOrigin | null>> =>
      isRecord(value),
    ),
  ),
};

// An origin as a widget received it, compared as itself: one reading's origin is one
// object (`DataOrigin`).
const OriginRef = Schema.NullOr(
  strictRef((value: unknown): value is DataOrigin => isRecord(value)),
);

/** Draw authored `children` inside Leaf's standard `<div data-lf-authored>` slot so
 *  widgets do not repeat `data-lf-authored` wrappers by hand. */
export function drawAuthored<Msg>(
  h: Html.H<Msg>,
  children: readonly SourceNode[],
  options?: {
    readonly class?: string;
    readonly key?: string;
    readonly style?: Readonly<Record<string, string>>;
  },
) {
  let box = h.span.attr("data-lf-authored", "");
  if (options?.key !== undefined) box = box.key(options.key);
  if (options?.class) box = box.class(options.class);
  box = box.style(options?.style ?? { display: "contents" });
  return box.children(drawNodes(h, children));
}

export type WidgetOptions = WidgetMeta;

// ---------- Declarations, Contribute, HoldPresentation, HoldReading, viewsOf ----------

const DECLARED = [
  "lfParts",
  "lfPreview",
  "lfCopy",
  "lfBar",
  "lfWord",
  "lfSays",
  "lfRevealDatum",
  "lfElementsFor",
  "lfDataDatum",
  "lfDatumLabel",
] as const;

export type Declarations = Partial<Pick<HTMLElement, (typeof DECLARED)[number]>>;

const declaredOn = new WeakMap<HTMLElement, Map<PropertyKey, symbol>>();

const drawerOf = (at: Node | null): HTMLElement | undefined => {
  const owner = at ? drawingWidget(at) : null;
  return owner instanceof HTMLElement ? owner : undefined;
};

/** State `declarations` on the widget whose seat drew `node`, until cleanup or unmount. */
export function declare(node: Node, declarations: Declarations): () => void {
  const element = drawerOf(node);
  if (!element) throw new Error("declare: the node stands in no widget's seat");
  const keys = Reflect.ownKeys(declarations);
  const unread = keys.find(
    (key) => !(DECLARED as readonly PropertyKey[]).includes(key),
  );
  if (unread !== undefined)
    throw new TypeError(`declare: Leaf reads no ${String(unread)} off an element`);
  Object.assign(element, declarations);
  const declared = declaredOn.get(element) ?? new Map<PropertyKey, symbol>();
  const owner = Symbol("declare");
  for (const key of keys) declared.set(key, owner);
  declaredOn.set(element, declared);
  if (keys.some((key) => key !== "lfPreview")) layoutChanged(element);
  return () => {
    const current = declaredOn.get(element);
    if (!current) return;
    const own = element as unknown as Record<PropertyKey, unknown>;
    let layout = false;
    for (const key of keys) {
      if (current.get(key) !== owner) continue;
      current.delete(key);
      own[key] = undefined;
      if (key !== "lfPreview") layout = true;
    }
    if (current.size === 0) declaredOn.delete(element);
    if (layout) layoutChanged(element);
  };
}

/** One route of a multi-key widget row (`DrawnRow.routes`). */
export type DrawnRoute<Msg = never> = Omit<
  WidgetCommandFields,
  "control" | "bindingBadge" | "when"
> & {
  binding?: string;
  message?: Msg;
  control?: DrawnControlTarget;
  bindingBadge?: DrawnBadgeTarget;
  when?: DrawnWhen;
};

export type DrawnRow<Msg> = Omit<
  WidgetCommandFields,
  "control" | "bindingBadge" | "when"
> & {
  control?: DrawnControlTarget;
  bindingBadge?: DrawnBadgeTarget;
  when?: DrawnWhen;
  routes?: readonly DrawnRoute<Msg>[];
} & (
    | { message: Msg | ((binding: string) => Msg); run?: never; runKey?: never }
    | { message?: never; run: () => unknown; runKey?: never }
    | { message?: never; run?: never; runKey: (binding: string) => unknown }
    | { message?: never; run?: never; runKey?: never }
  );

export type DrawnKeys<Msg> = Omit<ScopeOptions, "when"> & {
  title: string | null;
  when?: DrawnWhen;
  rows: readonly DrawnRow<Msg>[];
  /** Scope these keys to the widget host (`<tag>`) even when `Contribute` sits on an
   *  offered control (`data-lf-offer`) or a nested element inside `<tag>`. */
  at?: "host";
  /** A selector for an element the widget draws inside the `Contribute` node, such as
   *  an editor it opens, on which the same keys stand while it does. There they come
   *  before the keys a text field claims, as the keys of the element itself. */
  also?: string;
};

const FnSchema = Schema.declare(
  (value): value is (...args: any[]) => unknown => typeof value === "function",
);
const cellSchema = <S extends Schema.Top>(value: S) => Schema.Union([value, FnSchema]);
const ElementTargetSchema = Schema.Union([
  Schema.String,
  Schema.Null,
  Schema.declare((value): value is Element => value instanceof Element),
  Schema.declare(isElementRef),
  FnSchema,
]);
const WhenSchema = Schema.Union([Schema.Boolean, FnSchema]);
const widgetRowFields = {
  id: Schema.String,
  title: cellSchema(Schema.String),
  keys: Schema.optional(cellSchema(Schema.Array(Schema.String))),
  contextKeys: Schema.optional(cellSchema(Schema.Array(Schema.String))),
  description: Schema.optional(cellSchema(Schema.NullOr(Schema.String))),
  reach: Schema.optional(cellSchema(Schema.String)),
  label: Schema.optional(cellSchema(Schema.NullOr(Schema.String))),
  control: Schema.optional(ElementTargetSchema),
  bindingBadge: Schema.optional(ElementTargetSchema),
  ready: Schema.optional(FnSchema),
  when: Schema.optional(WhenSchema),
  decision: Schema.optional(Schema.Boolean),
  commits: Schema.optional(Schema.Boolean),
  recommended: Schema.optional(Schema.Boolean),
  travels: Schema.optional(Schema.Boolean),
  native: Schema.optional(Schema.Boolean),
  repeat: Schema.optional(Schema.Boolean),
  runFromCommandReference: Schema.optional(Schema.Boolean),
};
const DrawnRouteSchema = Schema.Struct({
  ...widgetRowFields,
  binding: Schema.optional(Schema.String),
  message: Schema.optional(Schema.Any),
});
const DrawnRowSchema = Schema.Struct({
  ...widgetRowFields,
  routes: Schema.optional(Schema.Array(DrawnRouteSchema)),
  message: Schema.optional(Schema.Any),
  run: Schema.optional(FnSchema),
  runKey: Schema.optional(FnSchema),
});
const DrawnKeysSchema = Schema.Struct({
  title: Schema.NullOr(Schema.String),
  rows: Schema.Array(DrawnRowSchema),
  when: Schema.optional(WhenSchema),
  ready: Schema.optional(FnSchema),
  escape: Schema.optional(Schema.Literal("inner")),
  claims: Schema.optional(FnSchema),
  at: Schema.optional(Schema.Literal("host")),
  also: Schema.optional(Schema.String),
});
const validateDrawnKeys = Schema.decodeUnknownSync(DrawnKeysSchema, {
  onExcessProperty: "error",
});

export type DrawnContribution<Msg> = Omit<ReadingOptions, "entries" | "readings"> & {
  entries?: readonly (Omit<EntryInput, "scope" | "activation"> & { message?: Msg })[];
  readings?: readonly (Omit<
    NonNullable<ReadingOptions["readings"]>[number],
    "activate"
  > & {
    message?: Msg;
  })[];
};

let unnamed = 0;
const margined = new WeakSet<Element>();

type Contributed = {
  keys?: DrawnKeys<unknown> | undefined;
  margin?: DrawnContribution<unknown> | undefined;
};
const ContributeArgsSchema = Schema.Struct({
  keys: Schema.optional(Schema.Any),
  margin: Schema.optional(Schema.Any),
}).annotate({
  toEquivalence: () => (a: Contributed, b: Contributed) =>
    sameDrawnKeys(a.keys, b.keys) && sameDrawn(a.margin, b.margin),
});

const ContributeMount = Mount.makeStream(
  "Contribute",
  { args: ContributeArgsSchema },
  (
    node: Element,
    _args: Contributed,
    changes: Stream.Stream<Contributed>,
  ): Stream.Stream<any, never, Scope.Scope | Renderer.Refs> =>
    Stream.callback((queue: any) =>
      Effect.gen(function* () {
        const refs = yield* Renderer.Refs;
        // A top-level widget root container scopes its contributed keys to the widget
        // host so focus on `<tag>` or authored siblings sees them. An offered control
        // (`data-lf-offer`, such as `.lf-grip` or `.lf-tabstrip`) scopes its keys to
        // that control itself unless the keys declare `at: "host"`.
        const parent = node.parentElement;
        const defaultAt =
          parent && isWidgetHost(parent) && !node.hasAttribute("data-lf-offer")
            ? parent
            : node;
        const element = drawerOf(node);
        let installedAt: Element = defaultAt;
        const send = (message: unknown) => Queue.offerUnsafe(queue, message);
        type ContributedCommand = Parameters<typeof setContributedCommands>[1];
        let installed: ContributedCommand = null;
        // The element inside `node` that `keys.also` names, which holds the same
        // declaration as `installedAt` while it stands (`placeAlso`).
        let alsoAt: ((get: AtomRead) => Element | null) | null = null;
        let also: { el: Element; held: ContributedCommand } | null = null;
        const placeAlso = () => {
          const el = installed && alsoAt ? alsoAt(readAtom) : null;
          if (also && also.el === el && also.held === installed) return;
          if (also) setContributedCommands(also.el, null, also.held);
          also = el ? { el, held: installed } : null;
          if (also) setContributedCommands(also.el, installed);
        };
        const say = () => {
          refreshContributedCommands(installedAt);
          placeAlso();
        };
        let watched: ReturnType<typeof drawnControls> | null = null;
        const controls = () => (watched ??= drawnControls(node, refs, say));
        const stopControls = () => {
          watched?.stop();
          watched = null;
        };
        const withdrawKeys = () => {
          stopControls();
          alsoAt = null;
          if (!installed) return placeAlso();
          const owned = installed;
          installed = null;
          placeAlso();
          setContributedCommands(installedAt, null, owned);
        };
        const stateKeys = (scope: DrawnKeys<unknown> | undefined) => {
          if (!scope) return withdrawKeys();
          const prev = watched;
          const prevAt = installedAt;
          const prevInstalled = installed;
          watched = null;
          let nextAt: Element = defaultAt;
          try {
            validateDrawnKeys(scope);
            const { also: selector, at: target, ...keys } = scope;
            nextAt = target === "host" && element ? element : defaultAt;
            // The widget's own object stays the scope's identity, so a scope it gives to
            // both its host and a control inside it counts its commands once.
            installed = {
              ...bindDrawnScope(keys, node, controls, send),
              identity: scope,
            } as never;
            if (selector !== undefined) node.matches(selector);
            alsoAt = selector === undefined ? null : controls().at(selector);
          } catch (error) {
            stopControls();
            watched = prev;
            installed = prevInstalled;
            reportFailure(nextAt, error);
            return;
          }
          prev?.stop();
          if (prevInstalled && prevAt !== nextAt) {
            setContributedCommands(prevAt, null, prevInstalled);
          }
          installedAt = nextAt;
          setContributedCommands(installedAt, installed ?? null);
          placeAlso();
        };

        const margins = !!element && !element.matches("[data-lf-exhibit] *");
        let drawn: DrawnContribution<unknown> = {};
        let registration: ReturnType<typeof registerContribution> | null = null;
        const read = (): ReadingOptions => {
          const { entries = [], readings = [], ...fields } = drawn;
          return {
            ...fields,
            entries: entries.map(({ message, ...entry }) => {
              if (message === undefined && entry.behavior !== "status")
                throw new TypeError(`leaf: margin entry ${entry.key} sends no message`);
              return entry;
            }),
            readings: readings.map(({ message, ...reading }) =>
              message === undefined
                ? reading
                : { ...reading, activate: () => send(message) },
            ),
          };
        };
        const withdrawMargin = () => {
          if (!registration) return;
          margined.delete(element!);
          registration.unregister();
          registration = null;
        };
        const stateMargin = (contribution: DrawnContribution<unknown> | undefined) => {
          if (!margins) return;
          if (!contribution) return withdrawMargin();
          if (!registration && margined.has(element!)) {
            reportFailure(
              element!,
              new TypeError("leaf: a widget states one margin contribution"),
            );
            return;
          }
          const standing = drawn;
          drawn = contribution;
          try {
            if (registration) registration.update();
            else {
              registration = registerContribution({
                key: `${element!.localName}#${element!.id || `unnamed-${++unnamed}`}`,
                target: element!,
                read,
                activate: (_, { entry }) => {
                  const message = drawn.entries?.find(
                    ({ key }) => key === entry.key,
                  )?.message;
                  if (message !== undefined) send(message);
                },
              });
              margined.add(element!);
            }
          } catch (error) {
            drawn = standing;
            reportFailure(element!, error);
          }
        };

        let stated: Contributed = {};
        const state = (next: Contributed) => {
          if (!sameDrawn(stated.keys, next.keys)) stateKeys(next.keys);
          else watched?.refreshRefs();
          if (!sameDrawn(stated.margin, next.margin)) stateMargin(next.margin);
          stated = next;
        };

        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            withdrawKeys();
            withdrawMargin();
            watched?.stop();
          }),
        );
        yield* Stream.runForEach(changes, (next) => Effect.sync(() => state(next)));
      }),
    ),
);

// A view issues `Contribute` with its message type, which checks the keys and margin
// it declares; a Mount that runs it with `Mount.run` needs its definition too.
export const Contribute = ContributeMount as unknown as (<Msg>(args?: {
  readonly keys?: DrawnKeys<Msg> | undefined;
  readonly margin?: DrawnContribution<Msg> | undefined;
}) => Mount.Issued<Msg, never, Element>) &
  Mount.Definition<Contributed, unknown, Element, Renderer.Refs>;

/** Place in a widget's `view` (at most once per widget) to set widget-owned
 *  `data-<tag>-*` attributes and `--<tag>-*` custom properties on `<tag>` without
 *  wrapping authored children. */
export const MarkHost = Component.define({
  name: "MarkHost",
  props: HostReport,
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    host: {
      provider: HostMarks,
      optional: true,
      report: (_, props) => props,
    },
  },
}).logic({
  init: () => null,
  update: {},
});

/** Mount once on any element of a widget's view that draws data: Leaf makes the items
 *  the widget marks as data (`data-lf-datum`) ones a comment, a link or `ComposeThread`
 *  can stand on, naming where the value they show came from. `origin` is that value's
 *  origin as the widget received it beside the value (`h.props.origins[property]`),
 *  kept with the value where the widget draws it later, or null for items no bound
 *  value supplied. A widget that marks one value's items over several draws, such as a
 *  file's lines as the file opens, names which items a draw marks in `marked`, and
 *  gives `null` until it has drawn them, which leaves the items as Leaf last stamped
 *  them. Leaf stamps the items once the flush that drew them has run, its Mounts
 *  included, so a Mount that writes items itself needs nothing more. A mark Leaf
 *  refuses, such as a key drawn twice, fails the widget softly and leaves none of its
 *  items data (records/projection/data.js). */
export const DrawnData = Mount.make(
  "leaf/DrawnData",
  {
    args: {
      origin: OriginRef,
      marked: Schema.optional(Schema.NullOr(Schema.String)),
    },
  },
  (node: Element, initial, changes) =>
    Effect.gen(function* () {
      // A story draws a widget with no page to stamp.
      const projection = yield* Effect.serviceOption(WidgetProjection);
      if (Option.isNone(projection)) return Component.noop;
      let drawn = initial;
      let stamped: typeof initial | null = null;
      const stamp = () => {
        if (drawn === stamped || drawn.marked === null) return;
        stamped = drawn;
        const root = dataOwner(node);
        if (!root) return;
        try {
          projection.value.projectMarked(root, drawn.origin);
        } catch (error) {
          failSoft(root, error);
        }
      };
      stamp();
      yield* Renderer.onFlush({ after: stamp });
      yield* Stream.runForEach(Stream.drop(changes, 1), (next) =>
        Effect.sync(() => {
          drawn = next;
        }),
      );
      return Component.noop;
    }),
);

let nextHold = 0;

/** Place in a widget's `view` while asynchronous work holds first drawing (`until`:
 *  `"presented"`, default) or deferred arrival (`"arrived"`). Each mounted
 *  `"presented"` hold is a rendering hold of its own, so a widget whose work different
 *  inputs can begin places one keyed hold per piece of work. */
export const HoldPresentation = Component.define({
  name: "HoldPresentation",
  props: Schema.Struct({
    until: Schema.optional(Schema.Literals(["presented", "arrived"])),
  }),
  model: Schema.Number,
  message: Schema.Never,
  reads: {
    presentation: {
      provider: WidgetPresentation,
      optional: true,
      report: (model, props) =>
        props.until === "arrived" ? ("arrived" as const) : { presented: model },
    },
  },
}).logic({
  init: () => ++nextHold,
  update: {},
});

export type HolderViews = {
  readonly members: readonly Element[];
  opening(fallback?: Element | null): Element | null;
  show(member: Element | null, leaving?: Element | null): () => void;
  readonly reveals: Stream.Stream<Element>;
};

export function viewsOf(holder: Element): HolderViews {
  const opening = (fallback?: Element | null): Element | null =>
    openingView(holder, fallback);
  return {
    get members() {
      return viewMembers(holder);
    },
    opening,
    show(member: Element | null, leaving: Element | null = null) {
      return showView(holder, member, leaving);
    },
    get reveals() {
      return listenEvents<Element>((send) => subscribeViewReveal(holder, send)).pipe(
        Stream.filter((member) => opening(null) === member),
      );
    },
  };
}

let nextHoldReading = 0;

export type HeldReadingOptions<Args, T> = {
  readonly current: (args: Args) => T;
  readonly shown?: (args: Args) => T | null;
  /** Release token read from the Mount's args: each change since the Mount's last args
   *  admits the current reading once, equal values count as one request, and the value
   *  the Mount starts with admits nothing. */
  readonly release?: (args: Args) => number;
  readonly regions?: (mount: Element, args: Args) => readonly Element[];
  readonly moves?: (shown: T, current: T, args: Args) => boolean;
};

export type HeldReadingState<T> = {
  readonly shown: T;
  readonly pending: boolean;
};

export function HoldReading<const In extends UiCommand.ArgsInput, T>(
  args: In,
  options: HeldReadingOptions<UiCommand.ArgsOf<In>, T>,
): Mount.Factory<UiCommand.ArgsOf<In>, HeldReadingState<T>, Element> {
  type Args = UiCommand.ArgsOf<In>;
  const { current, shown: readShown, release: readRelease, regions, moves } = options;
  const hasShown = readShown !== undefined;
  const rememberedBy = new WeakMap<Element, { readonly value: T }>();
  return Mount.makeStream(
    `HoldReading:${++nextHoldReading}`,
    { args },
    (node: Element, initial: Args, changes: Stream.Stream<Args>) =>
      Stream.callback<HeldReadingState<T>>((queue) =>
        Effect.gen(function* () {
          let latest = initial;
          let lastRelease = readRelease?.(initial);
          const owner = drawerOf(node) ?? node;
          let hasLast = false;
          let lastShown: T | undefined;
          let lastCurrent: T | undefined;
          let lastPending = false;
          const handle = yield* Effect.acquireRelease(
            Effect.sync(() =>
              createHeldReading<T>(
                owner,
                () => (regions ? regions(node, latest) : [node]),
                (reason) => {
                  evaluate(latest, reason === "show");
                },
                hasShown ? undefined : rememberedBy.get(owner),
              ),
            ),
            (held) =>
              Effect.sync(() => {
                if (!hasShown) {
                  const accepted = held.baseline();
                  if (accepted.set) rememberedBy.set(owner, { value: accepted.value });
                }
                held.dispose();
              }),
          );
          function evaluate(next: Args, released: boolean) {
            latest = next;
            const value = current(next);
            const decision = handle.hold(value, {
              hasShown,
              released,
              ...(hasShown && { shown: readShown(next) }),
              ...(moves && {
                moves: (shownValue, currentValue) =>
                  moves(shownValue, currentValue, next),
              }),
            });
            if (!hasShown) {
              const accepted = handle.baseline();
              if (accepted.set) rememberedBy.set(owner, { value: accepted.value });
            }
            if (
              hasLast &&
              Object.is(decision.shown, lastShown) &&
              Object.is(value, lastCurrent) &&
              decision.pending === lastPending
            )
              return;
            hasLast = true;
            lastShown = decision.shown;
            lastCurrent = value;
            lastPending = decision.pending;
            Queue.offerUnsafe(queue, decision);
          }
          yield* Stream.runForEach(changes, (next) =>
            Effect.sync(() => {
              const nextRelease = readRelease?.(next);
              const released = nextRelease !== lastRelease;
              lastRelease = nextRelease;
              evaluate(next, released);
            }),
          );
        }),
      ),
  );
}

// ---------- `defineWidget` ----------

/** All requirements a `defineWidget` component may declare: Leaf's provided services,
 *  the shared document `AtomRegistry`, and any ancestor widget's `Component.SharedKey`. */
type WidgetRequirements =
  | LeafServices
  | AtomRegistry.AtomRegistry
  | Component.Shared.Any;

/** Define a Leaf widget component for `tag`: registers `options` (`answerWords`,
 *  `answered`, `kept`) in Leaf's descriptor table, checks that `tag` is declared in the
 *  composed registry, and returns `component` (export the return value as `default`). */
export function defineWidget<
  C extends Component.Mountable.Members<any, any, WidgetRequirements>,
>(tag: string, component: C, options: WidgetOptions = {}): C {
  registerWidgetMeta(tag, options);
  if (Object.keys(registry).length > 0 && !Object.hasOwn(registry, tag)) {
    const error = new Error(
      `leaf: defineWidget("${tag}") called for a tag absent from registry.json`,
    );
    getService(LayerClient).reportPageError(error, `undeclared widget <${tag}>`);
  }
  return component;
}
