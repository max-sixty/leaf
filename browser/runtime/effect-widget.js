/* Compiled from effect-widget.ts by build/typescript.mjs; edit that file. */ /* Public widget runtime API (`defineWidget`, `WidgetOutput`, `widgetProps`,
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





} from "./base/command-declaration.js";
import { drawingWidget } from "./base/widget-roots.js";

import { leafServices,                   } from "./host/leaf-services.js";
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

} from "./readings/authored-tree.js";
import { mountRoot } from "./readings/effect-root.js";
import { registry } from "./state/registry.js";
import {
  PAGE_OUTPUT_SCOPE,
  registerWidgetComponent,
  registerWidgetMeta,

} from "./state/widget-output.js";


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

} from "./host/leaf-services.js";
export { WidgetOutput } from "./host/widget-primitives.js";
export { PageSearch,                      } from "./state/page-search.js";
export { Clock } from "./state/presence.js";
export { Kept } from "./state/tab-store.js";
export {
  drawSource,
  sourceDataBody,
  SourceElementRef,
  SourceNodes,
  sourceText,



} from "./readings/authored-tree.js";


// ---------- Public props schema & widget options ----------

const isRecord = (value         )                                             =>
  value !== null && typeof value === "object";

const isStringRecord = (value         )                                            =>
  value !== null && typeof value === "object";

const isWidgetState = (value         )                       =>
  value !== null && typeof value === "object";

/** Base props every `defineWidget` component receives from `Seat` (or portable wrapper). */
export const widgetProps = {
  id: Schema.optional(Schema.String),
  attrs: Schema.optional(strictRef                                  (isStringRecord)),
  children: Schema.optional(SourceNodes),
  state: Schema.optional(strictRef             (isWidgetState)),
  kept: Schema.optional(strictRef                                   (isRecord)),
  exhibit: Schema.optional(Schema.Boolean),
  surface: Schema.optional(Schema.Literals(["page", "message"])),
  scope: Schema.optional(Schema.String),
  activeView: Schema.optional(Schema.NullOr(Schema.String)),
};

/** Draw authored `children` inside Leaf's standard `<div data-lf-authored>` slot so
 *  widgets do not repeat `data-lf-authored` wrappers by hand. */
export function drawAuthored     (
  h             ,
  children                       ,
  options



   ,
) {
  let box = h.span.attr("data-lf-authored", "");
  if (options?.key !== undefined) box = box.key(options.key);
  if (options?.class) box = box.class(options.class);
  box = box.style(options?.style ?? FRAME_CLAIMS);
  return box.children(drawSource(h, children));
}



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
]         ;



const declaredOn = new WeakMap                                       ();

const drawerOf = (at             )                          => {
  const owner = at ? drawingWidget(at) : null;
  return owner instanceof HTMLElement ? owner : undefined;
};

/** State `declarations` on the widget whose seat drew `node`, until cleanup or unmount. */
export function declare(node      , declarations              )             {
  const element = drawerOf(node);
  if (!element) throw new Error("declare: the node stands in no widget's seat");
  const keys = Reflect.ownKeys(declarations);
  const unread = keys.find(
    (key) => !(DECLARED                          ).includes(key),
  );
  if (unread !== undefined)
    throw new TypeError(`declare: Leaf reads no ${String(unread)} off an element`);
  Object.assign(element, declarations);
  const declared = declaredOn.get(element) ?? new Map                     ();
  const owner = Symbol("declare");
  for (const key of keys) declared.set(key, owner);
  declaredOn.set(element, declared);
  if (keys.some((key) => key !== "lfPreview")) layoutChanged(element);
  return () => {
    const current = declaredOn.get(element);
    if (!current) return;
    const own = element                                           ;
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
































const FnSchema = Schema.declare(
  (value)                                       => typeof value === "function",
);
const cellSchema =                       (value   ) => Schema.Union([value, FnSchema]);
const ElementTargetSchema = Schema.Union([
  Schema.String,
  Schema.Null,
  Schema.declare((value)                   => value instanceof Element),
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











let unnamed = 0;
const margined = new WeakSet         ();





const ContributeArgsSchema = Schema.Struct({
  keys: Schema.optional(Schema.Any),
  margin: Schema.optional(Schema.Any),
}).annotate({
  toEquivalence: () => (a             , b             ) =>
    sameDrawnKeys(a.keys, b.keys) && sameDrawn(a.margin, b.margin),
});

const ContributeMount = Mount.makeStream(
  "Contribute",
  { args: ContributeArgsSchema },
  (
    node         ,
    args             ,
    changes                            ,
  )                                                         =>
    Stream.callback((queue     ) =>
      Effect.gen(function* () {
        const refs = yield* Renderer.Refs;
        const send = (message         ) => Queue.offerUnsafe(queue, message);
        const at =
          node.parentElement?.hasAttribute("data-lf-seat") &&
          node.parentElement.parentElement
            ? node.parentElement.parentElement
            : node;



        let installed                     = null;
        const say = () => {
          mounted()?.refreshContributedCommands(at);
        };
        let watched                                          = null;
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
        const stateKeys = (scope                                ) => {
          if (!scope) return withdrawKeys();
          const prev = watched;
          watched = null;
          try {
            validateDrawnKeys(scope);
            installed = bindDrawnScope(scope, node, controls, send)         ;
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
        let drawn                             = {};
        let registration                                                  = null;
        const read = ()                 => {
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
          margined.delete(element );
          registration.unregister();
          registration = null;
        };
        const stateMargin = (contribution                                        ) => {
          if (!margins) return;
          if (!contribution) return withdrawMargin();
          if (!registration && margined.has(element )) {
            reportFailure(
              element ,
              new TypeError("leaf: a widget states one margin contribution"),
            );
            return;
          }
          const standing = drawn;
          drawn = contribution;
          try {
            if (registration) registration.update();
            else {
              registration = register ({
                key: `${element .localName}#${element .id || `unnamed-${++unnamed}`}`,
                target: element ,
                read,
                activate: (_, { entry }) => {
                  const message = drawn.entries?.find(
                    ({ key }) => key === entry.key,
                  )?.message;
                  if (message !== undefined) send(message);
                },
              });
              margined.add(element );
            }
          } catch (error) {
            drawn = standing;
            reportFailure(element , error);
          }
        };

        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            withdrawKeys();
            withdrawMargin();
            watched?.stop();
          }),
        );
        let stated              = {};
        const state = (next             ) => {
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

export const Contribute = ContributeMount


                                       ;

export const HoldPresentation = (
  key                    ,
  options                                               ,
)                                   => {
  const until = options?.until ?? "presented";
  const name = until === "arrived" ? "HoldArrival" : "HoldPresentation";
  return Subscription.direct(name, key, undefined, (context) => {
    const hold = Effect.runSyncWith(context)(Effect.serviceOption(PresentationHost));
    if (Option.isNone(hold)) return () => {};
    if (until === "arrived") {
      const defer = mounted()?.deferredArrival;
      if (!defer) return () => {};
      const { promise, resolve } = Promise.withResolvers      ();
      defer(promise);
      return () => resolve();
    }
    const { promise, resolve } = Promise.withResolvers      ();
    Effect.runSync(hold.value({ complete: promise })                       );
    return () => resolve();
  });
};








export function viewsOf(holder         )              {
  const leafViews = () => mounted()?.views;
  const opening = (fallback                 )                 => {
    const host = leafViews();
    return host ? host.opening(holder, fallback) : (fallback ?? null);
  };
  return {
    get members() {
      return leafViews()?.members(holder) ?? [];
    },
    opening,
    show(member                , leaving                 = null) {
      return leafViews()?.show(holder, member, leaving) ?? (() => {});
    },
    get reveals() {
      const host = leafViews();
      if (!host) return Stream.empty;
      return listenEvents         ((send) => host.onReveal(holder, send)).pipe(
        Stream.filter((member) => opening(null) === member),
      );
    },
  };
}

let nextHoldReading = 0;













const afterOwnerCommit = (owner         ) =>
  Effect.flatMap(afterCommit, () => {
    const committed = committedFor(owner);
    return committed ? Effect.promise(committed) : Effect.void;
  });

export function HoldReading                                         (
  args    ,
  options                                             ,
)                                                                    {

  const { current, shown: readShown, regions, moves } = options;
  const hasShown = readShown !== undefined;
  const rememberedBy = new WeakMap                                ();
  return Mount.makeStream(
    `HoldReading:${++nextHoldReading}`,
    { args },
    (node         , initial      , changes                     ) =>
      Stream.callback                     ((queue) =>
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
          const wakes = yield* Queue.sliding           (1);
          let wakePending = false;
          let releasePending = false;
          const handle = yield* Effect.acquireRelease(
            Effect.sync(() =>
              create   (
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
          let lastShown               ;
          let lastCurrent               ;
          let lastPending = false;
          const evaluate = (next      , released         ) => {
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
export function defineWidget                                   (
  tag        ,
  component   ,
  options                = {},
)    {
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
          onEmit: ({ reports }                                                 ) =>
            h.props.onReports(reports),
          view: () => PortableBox(h, { key: "box", props: h.props.box }),
        }         ),
    });

    class PortableWidgetElement extends HTMLElement {
      #scope                         = null;
      #root                                      = null;
      #authored                               = null;
      #value          = undefined;
      #hasValue = false;

      get value()          {
        return this.#value;
      }

      set value(next         ) {
        this.#value = next;
        this.#hasValue = true;
        this.#root?.setProps(this.#rootProps());
      }

      #reported = (reports                                    ) => {
        let moved = false;
        for (const [name, now] of Object.entries(Object.assign({}, ...reports))) {
          if (Object.is((this                           )[name], now)) continue;
          Object.defineProperty(this, name, { value: now, configurable: true });
          moved = true;
        }
        if (moved) queueMicrotask(() => this.dispatchEvent(new Event("change")));
      };

      #rootProps() {
        return { box: this.#boxProps(), onReports: this.#reported };
      }

      #boxProps() {
        const attrs                         = {};
        for (const { name, value } of this.attributes) attrs[name] = value;
        const innerProps                          = {
          id: this.id,
          attrs: Object.freeze(attrs),
          children: this.#authored ?? [],
          exhibit: false,
          surface: "page"         ,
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
          onFailure: (cause         ) => {
            keeps(this, "data-lf-rendered", null);
            keeps(this, "data-lf-failed", "");
            reportFailure(this, Cause.isCause(cause) ? Cause.squash(cause) : cause);
          },
          onEmit: (event                           ) => {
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
          const preUpgrade = (this                                 ).value;
          delete (this                                  ).value;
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
          PortableRoot         ,
          this.#rootProps()         ,
          this,
          {
            key: `portable:${tag}:${this.id || Math.random().toString(36).slice(2)}`,
          },
        )



         ;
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
