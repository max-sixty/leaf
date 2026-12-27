/* Compiled from effect-widget.ts by build/typescript.mjs; edit that file. */ /* Public widget runtime API (`defineWidget`, `drawRoot`, `widgetProps`, `WidgetOutput`,
   `ShowFailure`, `InputReading`, `datumMarks`, `WidgetReveal`, `withKeys`, `Contribute`,
   `declare`, `HoldReading`, `Busy`, `viewsOf`, `drawSource`, `Kept`, `Clock`,
   `PageSearch`, `WalkStop`, and Leaf Command services). Leaf's `Seat`
   (`host/widget-seat.ts`) places each widget component on a Leaf page, and the widget
   draws its own `<tag>`. */

import {
  AtomRegistry,
  Command as UiCommand,
  Component,
  Effect,
  Html,
  Mount,
  Queue,
  Renderer,
  Schema,
  Scope,
  Stream,
} from "/vendor/effect-ui.js";
import { Views } from "./base/views.js";
import { isWidgetHost } from "./base/ui-marks.js";
import { drawingWidget } from "./base/widget-roots.js";

import { registerContribution } from "./features/contributions.js";

import {
  FailureBeside,
  failWidget,
  HostMarks,
  WidgetPresentation,
  WidgetRootRef,
} from "./readings/widget-primitives.js";
import { contents, strictRef } from "./lib/effect-helpers.js";


import { describeFailure } from "./lib/exception.js";
import { reportFailure } from "./lib/failure.js";
import { inlineText,             } from "./lib/inline.js";
import { layoutChanged } from "./lib/widget-events.js";
import { growthMovesReading } from "./records/thread/held-news.js";
import { growthIsSeen, whenChanges } from "./dom/geometry.js";
import { runtime } from "./state/context.js";
import { viewMembers } from "./records/views.js";
import { getService } from "./base/document-context.js";
import { ServerClient } from "./transport/server-client.js";
import {
  drawNodes,
  SourceNodes,
  sourceText,

} from "./readings/authored-tree.js";
import { sourceInline } from "./readings/passages.js";
import { ariaKeys } from "./dom/keyboard/bindings.js";
import { KEY_SCOPE } from "./dom/keyboard/key-location.js";

import { KeyScopeHere } from "./dom/keyboard/key-scopes.js";
import { OfferAnswers } from "./records/questions/offered.js";
import { questionScope } from "./state/work/source.js";
import { ScopeKeys,                     } from "./dom/keyboard/shown-keys.js";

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
  TakeBack,

} from "./host/leaf-services.js";
export { drawRoot, quietWord, WidgetOutput } from "./readings/widget-primitives.js";
export { WidgetReveal } from "./readings/widget-reveals.js";
export { asReadingRegion, ReadingRegions } from "./readings/reading-regions.js";
export { WalkStop } from "./records/walk-position.js";

export { PageSearch } from "./annotations/composing/page-search.js";

export { Clock } from "./state/clock.js";
export { Kept } from "./state/tab-store.js";
export { drawSource, SourceNodes } from "./readings/authored-tree.js";
export { markdownSource } from "./records/page-markdown.js";
export { SourceElementRef,                    } from "./readings/seat.js";
export {                                     } from "./state/page-source.js";


export { datumMarks } from "./records/projection/data.js";
export { sourceInline, sourceText };


// ---------- Public props schema & widget options ----------

const isRecord = (value         )                                             =>
  value !== null && typeof value === "object";

const isStringRecord = (value         )                                            =>
  value !== null && typeof value === "object";

const isWidgetState = (value         )                       =>
  value !== null && typeof value === "object";

/** Base props every `defineWidget` component receives from `Seat`: `root` is what Leaf
 *  computes for the widget's own `<tag>`, which its view draws with `drawRoot`. */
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
  root: Schema.optional(WidgetRootRef),
};

/** The schema of a declared input's prop, `Schema.optional(InputReading<T>())`: the
 *  input's reading (host/data.js, `InputReading`), whose origin the widget draws on each
 *  item it shows from the value (`datumMarks`). */

export const InputReading =              () =>
  strictRef(
    (reading         )                        =>
      isRecord(reading) && "value" in reading && "origin" in reading,
  );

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



// ---------- Declarations, Contribute, Busy, HoldReading, viewsOf ----------

const DECLARED = ["lfParts"]         ;



const declaredOn = new WeakMap                                       ();

// The widget whose view drew `at`: `at` itself where it is the widget's own `<tag>`.
const drawerOf = (at             )                          => {
  const owner =
    at instanceof Element && isWidgetHost(at) ? at : at ? drawingWidget(at) : null;
  return owner instanceof HTMLElement ? owner : undefined;
};

/** State `declarations` on the widget whose view drew `node`, until cleanup or unmount. */
export function declare(node      , declarations              )             {
  const element = drawerOf(node);
  if (!element) throw new Error("declare: the node stands in no widget's drawing");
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
  if (keys.length) layoutChanged(element);
  return () => {
    const current = declaredOn.get(element);
    if (!current) return;
    const own = element                                           ;
    let layout = false;
    for (const key of keys) {
      if (current.get(key) !== owner) continue;
      current.delete(key);
      own[key] = undefined;
      layout = true;
    }
    if (current.size === 0) declaredOn.delete(element);
    if (layout) layoutChanged(element);
  };
}

/** One command of a widget's keys, as the view knows it now (`withKeys`). */










































/** A widget's keys: the heading `?` lists them under, and its commands. `at: "host"` puts
 *  them on the widget's own element, `<tag>`, so they work anywhere in the widget, its
 *  authored children included, wherever the view draws `withKeys`. */






/** The parts a view draws its keys with (`withKeys`): `scope` marks the element where
 *  they work, `control` puts the keys that run its commands on a control as
 *  `aria-keyshortcuts`, `keys` gives a command's keys, and `badge` draws the key that
 *  runs a command now in Leaf's key face, or nothing where none does or the page shows
 *  no keys, naming the command (`data-lf-key-for`). `field` is the attributes of an
 *  element the keys work in that the view doesn't draw, such as an editor or a library's
 *  tree its mount creates: the scope's name, so the keys stand on it, and the keys that
 *  run there now. */



















/** Puts the name of a key scope on the widget's element, which Leaf draws with the rest
 *  of its attributes (`HostMarks`). */
const HostKeyScope = Component.define({
  name: "HostKeyScope",
  props: Schema.Struct({ keyScope: Schema.String }),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    host: { provider: HostMarks, optional: true, report: (_, props) => props },
  },
}).logic({ init: () => null, update: {} });

const keyRow =      (row               , keys                   )         => {
  const description = inlineText(row.description);
  return {
    command: row.id,
    title: inlineText(row.title),
    ...(description && { description }),
    keys,
    ...(row.label && { label: row.label }),
    does:
      row.when === false
        ? "unavailable"
        : row.message === undefined
          ? "browser"
          : "runs",
    ...(row.repeat && { repeat: true }),
    ...(row.native && { native: true }),
    ...(row.travels && { travels: true }),
    ...(row.itself && { itself: true }),
  };
};

// The attributes of a field a view's mount creates: the scope's name, so the keys stand
// on the field ahead of the keys typing claims, and the keys that run there now.
const fieldMarks = (scope        , bindings                   ) => {
  const shortcuts = ariaKeys(bindings);
  return {
    [KEY_SCOPE]: scope,
    ...(shortcuts && { "aria-keyshortcuts": shortcuts }),
  };
};

/** What `view` draws, with the keys that work in it (dom/keyboard/key-scopes.ts): `view`
 *  gets the parts that mark the element they stand on and the controls they run
 *  (`WidgetKeys`). The rows are what the view knows now, so a row says `when: false`
 *  from the same Model that disables its button, and each press sends its row's
 *  message, as a click on the control does.
 *
 *  The keys report while the user is where the view's `scope` stands. A widget that asks
 *  a question (`awaits`, as `h.props.id` names it) offers its answers, the rows marked
 *  `decision`, to a surface that answers it away from the widget, as Questions does
 *  (records/questions/offered.ts), and their `contextKeys` report while the user is in
 *  the question's own scope, whose name Leaf puts on the widget's host and on each place
 *  that stands for the question (state/work/source.ts, `questionScope`). */
export function withKeys


 (h             , { title, rows, at }                , view                         ) {
  // A view that draws two scopes gives each its own title, which tells them apart.
  const name = `widget:${h.id("keys", title ?? "")}`;
  const pressed = (scoped                          ) => ({
    Pressed: ({ command }                     ) =>
      scoped.find(({ id }) => id === command)?.message       ,
  });
  // An answer whose keys answer the question wherever the user is in it stands only in
  // the question's scope; any other row stands where the view's scope does.
  const local = rows.filter(({ decision, contextKeys }) => !decision || !contextKeys);
  const scope           = {
    scope: name,
    title,
    stands: "around",
    rows: local.map((row) => keyRow(row, row.keys ?? [])),
  };
  const answers = rows.filter(({ decision }) => decision);
  const { id: asking, exhibit } = (h.props ?? {})


   ;
  const question =
    answers.length && asking && !exhibit ? questionScope(`widget:${asking}`) : null;
  const keyed = answers.filter(({ contextKeys }) => contextKeys?.length);
  return ScopeKeys(h, {
    key: `keys:${title ?? ""}`,
    // The keys stand around the widget's own drawing, so a failure there is the
    // widget's.
    fallback: failWidget,
    // The keys of the question's answers too, for a badge or a tooltip to show.
    props: { scope: name, ...(question && { answers: { scope: question, of: name } }) },
    view: (keys) =>
      contents(h, [
        KeyScopeHere(h, { key: "keys", props: { scope }, onEmit: pressed(local) }),
        at === "host" && HostKeyScope(h, { key: "host", props: { keyScope: name } }),
        question &&
          keyed.length > 0 &&
          KeyScopeHere(h, {
            key: "answers",
            props: {
              scope: {
                scope: question,
                of: name,
                title,
                stands: "around",
                rows: keyed.map((row) => keyRow(row, row.contextKeys ?? [])),
              },
            },
            onEmit: pressed(keyed),
          }),
        question &&
          OfferAnswers(h, {
            key: "offer",
            props: {
              offer: {
                question,
                of: name,
                // An answer with no message is one the browser gives itself.
                answers: answers
                  .filter(({ message }) => message !== undefined)
                  .map((row) => ({
                    command: row.id,
                    title: row.title,
                    ...(row.description && { description: row.description }),
                    keys: row.contextKeys ?? [],
                    available: row.when !== false,
                    recommended: Boolean(row.recommended),
                    chosen: Boolean(row.chosen),
                    commits: Boolean(row.commits),
                  })),
              },
            },
            onEmit: pressed(answers),
          }),
        question && HostKeyScope(h, { key: "question", props: { keyScope: question } }),
        // A view may give several nodes as an array, which stand in its place in order.
        ...([
          view({
            ...keys,
            field: fieldMarks(
              name,
              rows.flatMap(({ id }) => keys.keys(id)),
            ),
          }),
        ].flat(Infinity)                                            ),
      ]),
  });
}

let unnamed = 0;
const margined = new WeakSet         ();

/** Any Effect UI element `Renderer.Ref` (`Renderer.Ref` is invariant in its node type). */


/** Whether `value` is an Effect UI element `Renderer.Ref`. */
const isElementRef = Schema.is(Renderer.Ref)                                           ;

const isPlainObject = (value        ) => {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/** Works around Effect: `Html.ref(...).at(k)` makes a new, unequal ref on each call.
 *  Whether two drawn contribution values are equal: data by value, `Renderer.Ref`
 *  by `.key` (so `Row.at(id)` stays equal across renders, though each render's call
 *  returns a fresh object that `Equal.equals` finds unequal to the last), and functions
 *  or DOM nodes by identity. Removed by an `at` whose refs for one key are equal, as
 *  one on a shared prototype implementing `Equal` would be (Effect-TS/effect#11759). */
function sameDrawn(a         , b         )          {
  if (Object.is(a, b)) return true;
  if (isElementRef(a) && isElementRef(b)) return a.key === b.key;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object")
    return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, index) => sameDrawn(item, b[index]))
    );
  }
  if (!isPlainObject(a) || !isPlainObject(b)) return false;
  const x = a                           ;
  const y = b                           ;
  const keys = Object.keys(x);
  return (
    keys.length === Object.keys(y).length &&
    keys.every((key) => Object.hasOwn(y, key) && sameDrawn(x[key], y[key]))
  );
}

const ContributeArgsSchema = Schema.Struct({
  margin: Schema.optional(Schema.Any),
}).annotate({
  toEquivalence: () => (a             , b             ) =>
    sameDrawn(a.margin, b.margin),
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
        const element = drawerOf(node);
        const send = (message         ) => Queue.offerUnsafe(queue, message);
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
        yield* Effect.addFinalizer(() => Effect.sync(withdrawMargin));
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            if (!sameDrawn(stated.margin, next.margin)) stateMargin(next.margin);
            stated = next;
          }),
        );
      }),
    ),
);

// A view issues `Contribute` with its message type, which checks the margin it declares;
// a Mount that runs it with `Mount.run` needs its definition too.
export const Contribute = ContributeMount


                                                                ;

/** Place in a widget's `view` for as long as the widget can't draw what it was given:
 *  Leaf shows the failure's `reason` in an error box after what the view draws, with
 *  `source`, the text it failed on, beneath it, marks the widget failed, and tells the
 *  agent once for as long as the failure stands. The view decides how long that is, so
 *  work that began on an earlier value than the view now draws has no failure to show. */
export const ShowFailure = Component.define({
  name: "ShowFailure",
  props: FailureBeside,
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    host: {
      provider: HostMarks,
      optional: true,
      report: (_, failure) => ({ failure }),
    },
  },
}).logic({
  init: () => null,
  update: {},
});

let nextBusy = 0;

/** Place in a widget's `view` while work the view started is still drawing. While any
 *  `Busy` stands, Leaf draws `aria-busy="true"` on `<tag>`, the page waits for the
 *  drawing before it presents, and bound data waits for it before its version is
 *  marked. Each mounted `Busy` is a rendering hold of its own, so a widget whose work
 *  different inputs can begin places one keyed `Busy` per piece of work. */
export const Busy = Component.define({
  name: "Busy",
  model: Schema.Number,
  message: Schema.Never,
  reads: {
    presentation: {
      provider: WidgetPresentation,
      optional: true,
      report: (model) => ({ busy: model }),
    },
  },
}).logic({
  init: () => ++nextBusy,
  update: {},
});












export function viewsOf(holder         )              {
  const views = getService(Views);
  return {
    get members() {
      return viewMembers(holder);
    },
    opening: () => Effect.sync(() => views.opening(holder)),
    show: (member                , from                 = null) =>
      views.show(holder, member, from),
    reveals: views.reveals(holder),
  };
}

let nextHoldReading = 0;



















/** Holds a changed reading back while drawing it would move what the reader sees
 *  (`growthMovesReading`) of the nodes `regions` gives, the Mount's own where it gives
 *  none: `shown` stays as drawn and `pending` says so, until the reading breaks, that
 *  growth would move nothing they see, or `release` moves. */
export function HoldReading                                         (
  args    ,
  options                                             ,
)




  {

  const {
    current,
    shown,
    release,
    regions,
    moves = (was, now) => was !== now,
  } = options;
  // The reading each widget last drew where its args don't say (`shown`), which a Mount
  // drawn anew for the widget starts from. A null one is a reading too.
  const drew = new WeakMap                                ();
  return Mount.makeStream(
    `HoldReading:${++nextHoldReading}`,
    { args },
    (node         , initial      , changes                     ) =>
      Stream.callback                                                       ((queue) =>
        Effect.gen(function* () {
          const owner = drawerOf(node) ?? node;
          let latest = initial;
          let told                                                       = null;
          let unwatch = () => {};
          yield* Effect.addFinalizer(() => Effect.sync(() => unwatch()));
          let last = drew.get(owner);
          const drawn = (next      ) => {
            if (!shown) return last;
            const value = shown(next);
            return value === null ? undefined : { value };
          };
          const evaluate = (next      , released         ) => {
            latest = next;
            unwatch();
            unwatch = () => {};
            const value = current(next);
            const was = drawn(next);
            // A page that holds no reading yet draws its first one whole.
            const ready = runtime.statePhase === "ready";
            let pending = false;
            if (ready && was && !released && moves(was.value, value, next)) {
              const nodes = regions ? regions(node, next) : [node];
              pending = growthMovesReading(nodes);
              // A widget off the page isn't out of the reader's view: put back, it goes on
              // showing what they left.
              if (pending)
                unwatch = whenChanges(
                  (clips) =>
                    !owner.isConnected ||
                    nodes.some((each) => growthIsSeen(each, clips)),
                  (seen) => {
                    if (!seen) evaluate(latest, true);
                  },
                  nodes,
                );
            }
            const draws = pending && was ? was.value : value;
            last = ready ? { value: draws } : undefined;
            if (last) drew.set(owner, last);
            if (
              told &&
              Object.is(draws, told.shown) &&
              Object.is(value, told.value) &&
              pending === told.pending
            )
              return;
            told = { shown: draws, value, pending };
            Queue.offerUnsafe(queue, { shown: draws, pending });
          };
          let lastRelease = release?.(initial);
          yield* Stream.runForEach(changes, (next) =>
            Effect.sync(() => {
              const nextRelease = release?.(next);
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
 *  the press of the `ThreadMark` it may draw (`PressMark`), the shared document
 *  `AtomRegistry`, any ancestor widget's `Component.SharedKey`, and what the parts Leaf
 *  offers a widget to draw ask: its field (`WidgetField`), its threads' cards
 *  (`ThreadCards`, threads.js) and the authored nodes it draws, the seats of the
 *  widgets among them included (`AuthoredRequirements`). The document's root provides
 *  those parts' services and the seats' and Leaf's icon's Features, and a widget sees
 *  them as a component sees whatever its ancestors provide: Effect UI makes what a
 *  component provides "available to the component and its descendants"
 *  (`Component.provide`), and a seat is a Feature the root's tree renders, so its
 *  implementation runs with the tree's services as well as those its Layer was built
 *  with (`effect/src/ui/internal/kernel.ts`, `Context.merge(ctx, found.context)`). */









// The options in which a widget's module names things for Leaf. One that throws says
// nothing, so the mistake costs the name and not the comment box, thread or list that
// asked for it, and the agent is told once the drawing that asks is done.
const saying = (tag        , options               )                => {
  const guarded                          = { ...options };
  for (const name of [
    "word",
    "says",
    "datumLabel",
    "standIn",
    "answerWords",
  ]         ) {
    const says = options[name]                                                  ;
    if (!says) continue;
    guarded[name] = (...given           ) => {
      try {
        return says(...given);
      } catch (error) {
        const failed = `leaf: <${tag}>'s ${name} failed: ${describeFailure(error)}`;
        queueMicrotask(() => reportError(new Error(failed, { cause: error })));
        return name === "answerWords" ? "" : undefined;
      }
    };
  }
  return guarded;
};

/** Define a Leaf widget component for `tag`: registers `options` (`answerWords`,
 *  `answered`, `kept`, `select`, `word`, `says`, `datumLabel`, `standIn`;
 *  state/widget-output.js,
 *  `WidgetMeta`) in Leaf's descriptor table, checks that `tag` is declared in the
 *  composed registry and that Leaf fills every prop `component` requires, and returns
 *  `component` (export the return value as `default`). */
export function defineWidget

 (tag        , component   , options                = {})    {
  registerWidgetMeta(tag, saying(tag, options));
  const declared = registry[tag];
  const filled = [
    ...Object.keys(widgetProps),
    ...(declared?.content === "data" ? ["value"] : []),
    ...Object.values                      (declared?.inputs ?? {}).map(
      ({ property }) => property,
    ),
  ];
  const { props } = component;
  const fields = "fields" in props ? (props.fields                        ) : {};
  const unfilled = Object.keys(fields).find(
    (name) => !fields[name] .ast.context?.isOptional && !filled.includes(name),
  );
  if (declared && unfilled !== undefined)
    throw new Error(
      `leaf: nothing fills <${tag}>'s prop "${unfilled}"; h.props.attrs holds the attributes, by the names the tag declares, and bound data arrives under its input's property`,
    );
  if (Object.keys(registry).length > 0 && !declared) {
    const error = new Error(
      `leaf: defineWidget("${tag}") called for a tag absent from registry.json`,
    );
    getService(ServerClient).reportPageError(error, `undeclared widget <${tag}>`);
  }
  return component;
}
