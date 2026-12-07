/* Public widget runtime API (`defineWidget`, `WidgetOutput`, `widgetProps`,
   `Contribute`, `declare`, `HoldReading`, `HoldPresentation`, `viewsOf`, `drawSource`,
   `Kept`, `Clock`, `PageSearch`, and Leaf Command services).

   100% portable: imports nothing that assumes Leaf's prepaint, storage, or page runtime,
   so widget modules work both inside Leaf's single-tree `Seat` (`host/widget-seat.ts`)
   and on plain non-Leaf HTML pages (via `defineWidget`'s custom-element fallback). */
import {
  Cause,
  Command as UiCommand,
  Component,
  Effect,
  Exit,
  Html,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Scope,
  Stream,
  Subscription,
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
import { drawingWidget } from "./base/widget-roots.js";
import type { EntryInput, ReadingOptions } from "./features/contribution-controls.js";
import { leafServices, type LeafServices } from "./host/leaf-services.js";
import { mounted } from "./host/mounted.js";
import {
  committedFor,
  FRAME_CLAIMS,
  invalidateMetaVersion,
  PresentationHost,
  WidgetOutput,
  wrapSeatedBox,
} from "./host/widget-primitives.js";
import { afterCommit, listenEvents, strictRef } from "./lib/effect-helpers.js";
import { reportFailure } from "./lib/failure.js";
import { keeps } from "./lib/keeps.js";
import { layoutChanged } from "./lib/widget-events.js";
import {
  drawSource,
  SourceNodes,
  walkSource,
  type SourceNode,
} from "./readings/authored-tree.js";
import { mountRoot } from "./readings/effect-root.js";
import { registry } from "./state/registry.js";
import {
  PAGE_OUTPUT_SCOPE,
  registerWidgetComponent,
  registerWidgetMeta,
  type WidgetMeta,
} from "./state/widget-output.js";
import type { WidgetState } from "../types/domain.js";

export {
  Announce,
  FetchFromConnection,
  Generate,
  Navigate,
  ReadFile,
  RecordAction,
  SaveFile,
  ShowHeld,
  TakeBack,
  type LeafServices,
} from "./host/leaf-services.js";
export { WidgetOutput } from "./host/widget-primitives.js";
export { PageSearch, type PageSearchState } from "./state/page-search.js";
export { Clock } from "./state/presence.js";
export { Kept } from "./state/tab-store.js";
export {
  drawSource,
  sourceDataBody,
  SourceElementRef,
  SourceNodes,
  sourceText,
  type DrawOverrides,
  type SourceElement,
  type SourceNode,
} from "./readings/authored-tree.js";
export type { WidgetState };

// ---------- Public props schema & widget options ----------

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === "object";

const isStringRecord = (value: unknown): value is Readonly<Record<string, string>> =>
  value !== null && typeof value === "object";

const isWidgetState = (value: unknown): value is WidgetState =>
  value !== null && typeof value === "object";

/** Base props every `defineWidget` component receives from `Seat` (or portable wrapper). */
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
};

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
  box = box.style(options?.style ?? FRAME_CLAIMS);
  return box.children(drawSource(h, children));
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
  keep: Schema.optional(FnSchema),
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
    args: Contributed,
    changes: Stream.Stream<Contributed>,
  ): Stream.Stream<any, never, Scope.Scope | Renderer.Refs> =>
    Stream.callback((queue: any) =>
      Effect.gen(function* () {
        const refs = yield* Renderer.Refs;
        const send = (message: unknown) => Queue.offerUnsafe(queue, message);
        const at =
          node.parentElement?.hasAttribute("data-lf-seat") &&
          node.parentElement.parentElement
            ? node.parentElement.parentElement
            : node;
        type ContributedCommand = Parameters<
          NonNullable<ReturnType<typeof mounted>>["setContributedCommands"]
        >[1];
        let installed: ContributedCommand = null;
        const say = () => {
          mounted()?.refreshContributedCommands(at);
        };
        let watched: ReturnType<typeof drawnControls> | null = null;
        const controls = () => (watched ??= drawnControls(node, refs, say));
        const stopControls = () => {
          watched?.stop();
          watched = null;
        };
        const withdrawKeys = () => {
          stopControls();
          if (!installed) return;
          const owned = installed;
          installed = null;
          mounted()?.setContributedCommands(at, null, owned);
        };
        const stateKeys = (scope: DrawnKeys<unknown> | undefined) => {
          if (!scope) return withdrawKeys();
          const prev = watched;
          watched = null;
          try {
            validateDrawnKeys(scope);
            installed = bindDrawnScope(scope, node, controls, send) as never;
          } catch (error) {
            stopControls();
            watched = prev;
            reportFailure(at, error);
            return;
          }
          prev?.stop();
          mounted()?.setContributedCommands(at, installed ?? null);
        };

        const element = drawerOf(node);
        const register = mounted()?.registerContribution;
        const margins =
          !!element && !!register && !element.matches("[data-lf-exhibit] *");
        let drawn: DrawnContribution<unknown> = {};
        let registration: ReturnType<NonNullable<typeof register>> | null = null;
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
              registration = register!({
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

        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            withdrawKeys();
            withdrawMargin();
            watched?.stop();
          }),
        );
        let stated: Contributed = {};
        const state = (next: Contributed) => {
          if (!sameDrawn(stated.keys, next.keys)) stateKeys(next.keys);
          else watched?.refreshRefs();
          if (!sameDrawn(stated.margin, next.margin)) stateMargin(next.margin);
          stated = next;
        };
        state(args);
        yield* Stream.runForEach(Stream.drop(changes, 1), (next) =>
          Effect.andThen(
            afterCommit,
            Effect.sync(() => state(next)),
          ),
        );
      }),
    ),
);

export const Contribute = ContributeMount as unknown as <Msg>(args: {
  readonly keys?: DrawnKeys<Msg> | undefined;
  readonly margin?: DrawnContribution<Msg> | undefined;
}) => Mount.Issued<Msg, never, Element>;

export const HoldPresentation = (
  key?: Subscription.Deps,
  options?: { readonly until?: "presented" | "arrived" },
): Subscription.Subscription<never> => {
  const until = options?.until ?? "presented";
  const name = until === "arrived" ? "HoldArrival" : "HoldPresentation";
  return Subscription.direct(name, key, undefined, (context) => {
    const hold = Effect.runSyncWith(context)(Effect.serviceOption(PresentationHost));
    if (Option.isNone(hold)) return () => {};
    if (until === "arrived") {
      const defer = mounted()?.deferredArrival;
      if (!defer) return () => {};
      const { promise, resolve } = Promise.withResolvers<void>();
      defer(promise);
      return () => resolve();
    }
    const { promise, resolve } = Promise.withResolvers<void>();
    Effect.runSync(hold.value({ complete: promise }) as Effect.Effect<void>);
    return () => resolve();
  });
};

export type HolderViews = {
  readonly members: readonly Element[];
  opening(fallback?: Element | null): Element | null;
  show(member: Element | null, leaving?: Element | null): () => void;
  readonly reveals: Stream.Stream<Element>;
};

export function viewsOf(holder: Element): HolderViews {
  const leafViews = () => mounted()?.views;
  const opening = (fallback?: Element | null): Element | null => {
    const host = leafViews();
    return host ? host.opening(holder, fallback) : (fallback ?? null);
  };
  return {
    get members() {
      return leafViews()?.members(holder) ?? [];
    },
    opening,
    show(member: Element | null, leaving: Element | null = null) {
      return leafViews()?.show(holder, member, leaving) ?? (() => {});
    },
    get reveals() {
      const host = leafViews();
      if (!host) return Stream.empty;
      return listenEvents<Element>((send) => host.onReveal(holder, send)).pipe(
        Stream.filter((member) => opening(null) === member),
      );
    },
  };
}

let nextHoldReading = 0;

export type HeldReadingOptions<Args, T> = {
  readonly current: (args: Args) => T;
  readonly shown?: (args: Args) => T | null;
  readonly regions?: (mount: Element, args: Args) => readonly Element[];
  readonly moves?: (shown: T, current: T, args: Args) => boolean;
};

export type HeldReadingState<T> = {
  readonly shown: T;
  readonly pending: boolean;
};

const afterOwnerCommit = (owner: Element) =>
  Effect.flatMap(afterCommit, () => {
    const committed = committedFor(owner);
    return committed ? Effect.promise(committed) : Effect.void;
  });

export function HoldReading<const In extends UiCommand.ArgsInput, T>(
  args: In,
  options: HeldReadingOptions<UiCommand.ArgsOf<In>, T>,
): Mount.Factory<UiCommand.ArgsOf<In>, HeldReadingState<T>, Element> {
  type Args = UiCommand.ArgsOf<In>;
  const { current, shown: readShown, regions, moves } = options;
  const hasShown = readShown !== undefined;
  const rememberedBy = new WeakMap<Element, { readonly value: T }>();
  return Mount.makeStream(
    `HoldReading:${++nextHoldReading}`,
    { args },
    (node: Element, initial: Args, changes: Stream.Stream<Args>) =>
      Stream.callback<HeldReadingState<T>>((queue) =>
        Effect.gen(function* () {
          const create = mounted()?.createHeldReading;
          if (!create) {
            yield* Stream.runForEach(changes, (next) =>
              Effect.sync(() => {
                Queue.offerUnsafe(queue, { shown: current(next), pending: false });
              }),
            );
            return;
          }
          let latest = initial;
          const owner = drawerOf(node) ?? node;
          const wakes = yield* Queue.sliding<undefined>(1);
          let wakePending = false;
          let releasePending = false;
          const handle = yield* Effect.acquireRelease(
            Effect.sync(() =>
              create<T>(
                owner,
                () => (regions ? regions(node, latest) : [node]),
                (reason) => {
                  wakePending = true;
                  if (reason === "show") releasePending = true;
                  Queue.offerUnsafe(wakes, undefined);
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
          let hasLast = false;
          let lastShown: T | undefined;
          let lastCurrent: T | undefined;
          let lastPending = false;
          const evaluate = (next: Args, released: boolean) => {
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
          };
          yield* Effect.forkScoped(
            Stream.runForEach(Stream.fromQueue(wakes), () =>
              Effect.flatMap(afterOwnerCommit(owner), () =>
                Effect.sync(() => {
                  if (!wakePending) return;
                  wakePending = false;
                  const released = releasePending;
                  releasePending = false;
                  evaluate(latest, released);
                }),
              ),
            ),
          );
          yield* Stream.runForEach(changes, (next) =>
            Effect.sync(() => {
              wakePending = false;
              const released = releasePending;
              releasePending = false;
              evaluate(next, released);
            }),
          );
        }),
      ),
  );
}

// ---------- Unified `defineWidget` (Leaf page + portable plain-page fallback) ----------

const isLeafDocument = () =>
  mounted() !== null || document.documentElement.hasAttribute("data-lf-interactive");

/** Define a Leaf widget component for `tag`.
 *
 *  - On a Leaf page: registers `options` (`answerWords`, `answered`, `kept`) in Leaf's
 *    descriptor table, checks that `tag` is declared in the composed registry, and
 *    returns `component` (export the return value as `default`).
 *  - On a plain non-Leaf HTML page: registers a thin custom element `<tag>` that parses
 *    its authored children into `Source` and mounts `component` directly inside `<tag>`
 *    with no-op Leaf services. */
export function defineWidget<C extends Component.Mountable.Any>(
  tag: string,
  component: C,
  options: WidgetOptions = {},
): C {
  registerWidgetMeta(tag, options);
  registerWidgetComponent(tag, component);
  invalidateMetaVersion(tag);

  if (isLeafDocument()) {
    if (Object.keys(registry).length > 0 && !Object.hasOwn(registry, tag)) {
      const error = new Error(
        `leaf: defineWidget("${tag}") called for a tag absent from registry.json`,
      );
      mounted()?.reportPageError(error, `undeclared widget <${tag}>`);
    }
    return component;
  }

  // Portable plain-page mode: custom element host IS `<tag>`, mounting `component`
  // inner contents directly without recursive self-mounting.
  if (typeof customElements !== "undefined" && !customElements.get(tag)) {
    const PortableBox = wrapSeatedBox(tag, component);
    // Off Leaf, the widget's outputs reach the host as properties of its element, with
    // `change` once any of them moves, as a form control's value does.
    const PortableRoot = Html.component({
      name: `${tag}:portable`,
      props: Schema.Struct({ box: Schema.Any, onReports: Schema.Any }),
      model: Schema.Null,
      message: Schema.Never,
    }).make({
      init: () => null,
      update: {},
      view: (h) =>
        WidgetOutput(h, {
          onEmit: ({ reports }: { reports: readonly Record<string, unknown>[] }) =>
            h.props.onReports(reports),
          view: () => PortableBox(h, { key: "box", props: h.props.box }),
        } as never),
    });

    class PortableWidgetElement extends HTMLElement {
      #scope: Scope.Closeable | null = null;
      #root: Renderer.Root<any, any, any> | null = null;
      #authored: readonly SourceNode[] | null = null;
      #value: unknown = undefined;
      #hasValue = false;

      get value(): unknown {
        return this.#value;
      }

      set value(next: unknown) {
        this.#value = next;
        this.#hasValue = true;
        this.#root?.setProps(this.#rootProps());
      }

      #reported = (reports: readonly Record<string, unknown>[]) => {
        let moved = false;
        for (const [name, now] of Object.entries(Object.assign({}, ...reports))) {
          if (Object.is((this as Record<string, unknown>)[name], now)) continue;
          Object.defineProperty(this, name, { value: now, configurable: true });
          moved = true;
        }
        if (moved) queueMicrotask(() => this.dispatchEvent(new Event("change")));
      };

      #rootProps() {
        return { box: this.#boxProps(), onReports: this.#reported };
      }

      #boxProps() {
        const attrs: Record<string, string> = {};
        for (const { name, value } of this.attributes) attrs[name] = value;
        const innerProps: Record<string, unknown> = {
          id: this.id,
          attrs: Object.freeze(attrs),
          children: this.#authored ?? [],
          exhibit: false,
          surface: "page" as const,
          scope: "page",
        };
        if (this.#hasValue) innerProps.value = this.#value;
        return {
          innerProps,
          quietWords: "",
          flow: this.hasAttribute("data-lf-flow"),
          authoredChildren: this.#authored ?? [],
          onSettled: () => {
            keeps(this, "data-lf-failed", null);
            keeps(this, "data-lf-rendered", "");
          },
          onFailure: (cause: unknown) => {
            keeps(this, "data-lf-rendered", null);
            keeps(this, "data-lf-failed", "");
            reportFailure(this, Cause.isCause(cause) ? Cause.squash(cause) : cause);
          },
          onEmit: (event: { readonly _tag: string }) => {
            this.dispatchEvent(
              new CustomEvent(event._tag.toLowerCase(), {
                bubbles: true,
                composed: true,
                detail: event,
              }),
            );
          },
        };
      }

      connectedCallback() {
        if (this.#scope) return;
        if (Object.hasOwn(this, "value")) {
          const preUpgrade = (this as unknown as { value: unknown }).value;
          delete (this as unknown as { value?: unknown }).value;
          this.#value = preUpgrade;
          this.#hasValue = true;
        }
        if (!this.#authored) {
          this.#authored = walkSource(this, {
            declarations: {},
            scope: PAGE_OUTPUT_SCOPE,
            allowHyphenated: true,
          });
        }
        if (!this.#hasValue) {
          const pre = this.querySelector(":scope > pre");
          if (pre) {
            this.#value = pre.textContent ?? "";
            this.#hasValue = true;
          }
        }
        const scope = Scope.makeUnsafe();
        this.#scope = scope;
        this.replaceChildren();
        const mountedRoot = mountRoot(
          PortableRoot as never,
          this.#rootProps() as never,
          this,
          {
            key: `portable:${tag}:${this.id || Math.random().toString(36).slice(2)}`,
          },
        ) as unknown as Effect.Effect<
          Renderer.Root<any, any, any>,
          never,
          LeafServices | PresentationHost | Scope.Scope
        >;
        this.#root = Effect.runSync(
          mountedRoot.pipe(
            Effect.provideService(PresentationHost, () => Effect.void),
            Scope.provide(scope),
            leafServices(this),
          ),
        );
      }

      disconnectedCallback() {
        const scope = this.#scope;
        if (!scope) return;
        // Defer disposal one microtask so reparenting (`parent.append(el)`) keeps local
        // Effect UI state and never re-runs `init`.
        queueMicrotask(() => {
          if (this.isConnected || this.#scope !== scope) return;
          this.#scope = null;
          this.#root = null;
          this.removeAttribute("data-lf-rendered");
          this.removeAttribute("data-lf-failed");
          void Effect.runFork(Scope.close(scope, Exit.void));
        });
      }
    }
    customElements.define(tag, PortableWidgetElement);
  }

  return component;
}
