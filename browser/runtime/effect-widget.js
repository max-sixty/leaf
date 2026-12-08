/* Compiled from effect-widget.ts by build/typescript.mjs; edit that file. */ /* Public widget runtime API (`defineWidget`, `WidgetOutput`, `widgetProps`,
   `Contribute`, `declare`, `HoldReading`, `HoldPresentation`, `viewsOf`, `drawSource`,
   `Kept`, `Clock`, `PageSearch`, and Leaf Command services). Leaf's `Seat`
   (`host/widget-seat.ts`) mounts each widget component on a Leaf page. */
import {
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
  Subscription,
} from "/vendor/effect-ui.js";
import {
  bindDrawnScope,
  drawnControls,
  isElementRef,
  sameDrawn,
  sameDrawnKeys,





} from "./base/command-declaration.js";
import { readAtom,               } from "./base/state-atom.js";
import { isWidgetHost } from "./base/ui-marks.js";
import { subscribeViewReveal } from "./base/view-reveals.js";
import { drawingWidget } from "./base/widget-roots.js";

import {
  refreshContributedCommands,
  setContributedCommands,
} from "./dom/keyboard/scopes.js";
import { registerContribution } from "./features/contributions.js";
import {
  committedFor,
  invalidateMetaVersion,
  PresentationHost,
} from "./readings/widget-primitives.js";
import { afterCommit, listenEvents, strictRef } from "./lib/effect-helpers.js";
import { reportFailure } from "./lib/failure.js";
import { layoutChanged } from "./lib/widget-events.js";
import { deferredArrival } from "./readings/presentation.js";
import { createHeldReading } from "./records/thread/held-news.js";
import { openingView, showView, viewMembers } from "./records/views.js";
import { reportPageError } from "./transport/layer-client.js";
import { drawNodes, SourceNodes,                 } from "./readings/authored-tree.js";
import { registry } from "./state/registry.js";
import { registerWidgetMeta,                 } from "./state/widget-output.js";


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
export { WidgetOutput } from "./readings/widget-primitives.js";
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

/** Base props every `defineWidget` component receives from `Seat`. */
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
  box = box.style(options?.style ?? { display: "contents" });
  return box.children(drawNodes(h, children));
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
  also: Schema.optional(Schema.String),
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
    _args             ,
    changes                            ,
  )                                                         =>
    Stream.callback((queue     ) =>
      Effect.gen(function* () {
        const refs = yield* Renderer.Refs;
        // A top-level widget root container scopes its contributed keys to the widget
        // host so focus on `<tag>` or authored siblings sees them. An offered control
        // (`data-lf-offer`, such as `.lf-grip` or `.lf-tabstrip`) scopes its keys to
        // that control itself.
        const parent = node.parentElement;
        const at =
          parent && isWidgetHost(parent) && !node.hasAttribute("data-lf-offer")
            ? parent
            : node;
        const element = drawerOf(node);
        const send = (message         ) => Queue.offerUnsafe(queue, message);

        let installed                     = null;
        // The element inside `node` that `keys.also` names, which holds the same
        // declaration as `at` while it stands (`placeAlso`).
        let alsoAt                                             = null;
        let also                                                   = null;
        const placeAlso = () => {
          const el = installed && alsoAt ? alsoAt(readAtom) : null;
          if (also && also.el === el && also.held === installed) return;
          if (also) setContributedCommands(also.el, null, also.held);
          also = el ? { el, held: installed } : null;
          if (also) setContributedCommands(also.el, installed);
        };
        const say = () => {
          refreshContributedCommands(at);
          placeAlso();
        };
        let watched                                          = null;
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
          setContributedCommands(at, null, owned);
        };
        const stateKeys = (scope                                ) => {
          if (!scope) return withdrawKeys();
          const prev = watched;
          watched = null;
          try {
            validateDrawnKeys(scope);
            const { also: selector, ...keys } = scope;
            // The widget's own object stays the scope's identity, so a scope it gives to
            // both its host and a control inside it counts its commands once.
            installed = {
              ...bindDrawnScope(keys, node, controls, send),
              identity: scope,
            }         ;
            if (selector !== undefined) node.matches(selector);
            alsoAt = selector === undefined ? null : controls().at(selector);
          } catch (error) {
            stopControls();
            watched = prev;
            reportFailure(at, error);
            return;
          }
          prev?.stop();
          setContributedCommands(at, installed ?? null);
          placeAlso();
        };

        const margins = !!element && !element.matches("[data-lf-exhibit] *");
        let drawn                             = {};
        let registration                                                 = null;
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
              registration = registerContribution({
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

        let stated              = {};
        const state = (next             ) => {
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
      const { promise, resolve } = Promise.withResolvers      ();
      deferredArrival(promise);
      return () => resolve();
    }
    const { promise, resolve } = Promise.withResolvers      ();
    Effect.runSync(hold.value({ complete: promise })                       );
    return () => resolve();
  });
};








export function viewsOf(holder         )              {
  const opening = (fallback                 )                 =>
    openingView(holder, fallback);
  return {
    get members() {
      return viewMembers(holder);
    },
    opening,
    show(member                , leaving                 = null) {
      return showView(holder, member, leaving);
    },
    get reveals() {
      return listenEvents         ((send) => subscribeViewReveal(holder, send)).pipe(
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
          let latest = initial;
          const owner = drawerOf(node) ?? node;
          const wakes = yield* Queue.sliding           (1);
          let wakePending = false;
          let releasePending = false;
          const handle = yield* Effect.acquireRelease(
            Effect.sync(() =>
              createHeldReading   (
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

// ---------- `defineWidget` ----------

/** Define a Leaf widget component for `tag`: registers `options` (`answerWords`,
 *  `answered`, `kept`) in Leaf's descriptor table, checks that `tag` is declared in the
 *  composed registry, and returns `component` (export the return value as `default`). */
export function defineWidget                                   (
  tag        ,
  component   ,
  options                = {},
)    {
  registerWidgetMeta(tag, options);
  invalidateMetaVersion(tag);
  if (Object.keys(registry).length > 0 && !Object.hasOwn(registry, tag)) {
    const error = new Error(
      `leaf: defineWidget("${tag}") called for a tag absent from registry.json`,
    );
    reportPageError(error, `undeclared widget <${tag}>`);
  }
  return component;
}
