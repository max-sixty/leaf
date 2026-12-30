/* Public widget runtime API (`defineWidget`, `drawRoot`, `widgetProps`, `WidgetOutput`,
   `ShowFailure`, `InputReading`, `datumMarks`, `WidgetReveal`, `withKeys`, `Contribute`,
   `declare`, `HoldReading`, `Busy`, `viewsOf`, `drawSource`, `Kept`, `Draft`, `Focus`,
   `ScrollIntoView`, `Clock`, `PageSearch`, `AgentName`, `LivePages`, `PageHistory`,
   `ShownFocus`, `WalkStop`, and Leaf Command services). Leaf's `Seat`
   (`host/widget-seat.ts`) places each widget component on a Leaf page, and the widget
   draws its own `<tag>`. */
import type { View } from "effect/ui";
import {
  AtomRegistry,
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
import { Views } from "./base/views.js";
import { widgetAt } from "./base/widget-roots.js";
import type { EntryInput, ReadingOptions } from "./base/contribution-model.js";
import { registerContribution } from "./features/contributions.js";
import type { LeafServices, PressMark } from "./host/leaf-services.js";
import {
  FailureBeside,
  failWidget,
  HostMarks,
  WidgetPresentation,
  WidgetRootRef,
} from "./readings/widget-primitives.js";
import { contents, strictRef } from "./lib/effect-helpers.js";
import type { WidgetField } from "./records/comment-field.js";
import { focusDestination } from "./dom/focus.js";
import { scrollIntoView } from "./readings/landing-scroll.js";
import type { ThreadCards } from "./threads.js";
import { describeFailure } from "./lib/exception.js";
import { reportFailure } from "./lib/failure.js";
import { inlineText, type Inline } from "./lib/inline.js";
import { layoutChanged } from "./lib/widget-events.js";
import { growthMovesReading } from "./records/thread/held-news.js";
import { growthIsSeen, whenChanges } from "./dom/geometry.js";
import { runtimeAtoms } from "./state/context.js";
import { viewMembers } from "./records/views.js";
import { getService } from "./base/document-context.js";
import { ServerClient } from "./transport/server-client.js";
import {
  SourceNodes,
  sourceText,
  type AuthoredRequirements,
} from "./readings/authored-tree.js";
import { sourceInline } from "./readings/passages.js";
import { ariaKeys } from "./dom/keyboard/bindings.js";
import { KEY_SCOPE } from "./dom/keyboard/key-location.js";
import type { KeyRow, KeyScope } from "./dom/keyboard/key-reading.js";
import { KeyScopeRows } from "./dom/keyboard/key-scopes.js";
import { AnswerDigits } from "./records/questions/digits.js";
import { questionScope } from "./state/work/source.js";
import { ScopeKeys, type ScopeKeysParts } from "./dom/keyboard/shown-keys.js";
import { registry } from "./state/registry.js";
import { registerWidgetMeta, type WidgetMeta } from "./state/widget-output.js";
import type { DataOrigin, WidgetState } from "../types/domain.js";
import type { InputReading as Reading } from "./host/data.js";

export {
  Announce,
  AnswerQuestion,
  FetchFromConnection,
  Generate,
  Navigate,
  ReadFile,
  RecordAction,
  SaveFile,
  UndoAction,
  type LeafServices,
} from "./host/leaf-services.js";
export { drawRoot, quietWord, WidgetOutput } from "./readings/widget-primitives.js";
export { WidgetReveal } from "./readings/widget-reveals.js";
export { asReadingRegion, ReadingRegions } from "./readings/reading-regions.js";
export { WalkStop } from "./records/walk-position.js";
export type { ScopeKeysParts } from "./dom/keyboard/shown-keys.js";
export { PageSearch } from "./annotations/composing/page-search.js";
export type { PageSearchState } from "./state/page-search.js";
export { Clock } from "./state/clock.js";
export { Kept } from "./state/tab-store.js";
export { Draft } from "./records/draft-delivery.js";
export { AgentName, PageHistory } from "./state/semantic-state.js";
export { LivePages } from "./host/live-pages.js";
export { ShownFocus } from "./dom/focus.js";
export { drawSource, SourceNodes } from "./readings/authored-tree.js";
export { markdownSource } from "./records/page-markdown.js";
export { SourceElementRef, type DrawOverrides } from "./readings/seat.js";
export { type SourceElement, type SourceNode } from "./state/page-source.js";
export type { DataOrigin };

export { datumMarks } from "./records/projection/data.js";
export { sourceInline, sourceText };
export type { WidgetState };

// ---------- Public props schema & widget options ----------

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === "object";

const isStringRecord = (value: unknown): value is Readonly<Record<string, string>> =>
  value !== null && typeof value === "object";

const isWidgetState = (value: unknown): value is WidgetState =>
  value !== null && typeof value === "object";

/** Base props every `defineWidget` component receives from `Seat`: `root` is what Leaf
 *  computes for the widget's own `<tag>`, which its view draws with `drawRoot`. */
export const widgetProps = {
  id: Schema.optional(Schema.String),
  attrs: Schema.optional(strictRef<Readonly<Record<string, string>>>(isStringRecord)),
  children: Schema.optional(SourceNodes),
  state: Schema.optional(strictRef<WidgetState>(isWidgetState)),
  kept: Schema.optional(strictRef<Readonly<Record<string, unknown>>>(isRecord)),
  readonly: Schema.optional(Schema.Boolean),
  surface: Schema.optional(Schema.Literals(["page", "message"])),
  scope: Schema.optional(Schema.String),
  activeView: Schema.optional(Schema.NullOr(Schema.String)),
  root: Schema.optional(WidgetRootRef),
};

/** The schema of a declared input's prop, `Schema.optional(InputReading<T>())`: the
 *  input's reading (host/data.js, `InputReading`), whose origin the widget draws on each
 *  item it shows from the value (`datumMarks`). */
export type InputReading<T = unknown> = Reading<T>;
export const InputReading = <T = unknown>() =>
  strictRef(
    (reading: unknown): reading is Reading<T> =>
      isRecord(reading) && "value" in reading && "origin" in reading,
  );

export type WidgetOptions = WidgetMeta;

// ---------- Focus and ScrollIntoView Commands ----------

const FocusCommand = UiCommand.make(
  "leaf/Focus",
  {
    args: {
      ref: Renderer.Ref,
      cause: Schema.Literals(["move", "return", "press"]),
      selector: Schema.optional(Schema.String),
    },
  },
  ({ ref, cause, selector }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const root = Option.getOrNull(yield* refs.lookup(ref));
      const target = selector ? root?.querySelector(selector) : root;
      if (target) focusDestination(target, cause);
      return Component.noop;
    }),
);

/** Place focus on the element `ref` names (or the first descendant matching `selector`),
 *  naming `cause`: `"move"` for a navigation or step, `"return"` when focus goes back
 *  (such as to an opener or after a pressed control disappears), or `"press"` for a
 *  pointer press. Inside a `Mount` or DOM callback holding a live node directly, call
 *  `Focus.to(node, cause, options?)`. */
export const Focus = Object.assign(FocusCommand, {
  to: (
    destination: Parameters<typeof focusDestination>[0],
    cause: Parameters<typeof focusDestination>[1],
    options?: Parameters<typeof focusDestination>[2],
  ) => focusDestination(destination, cause, options),
});

const ScrollIntoViewCommand = UiCommand.make(
  "leaf/ScrollIntoView",
  {
    args: {
      ref: Renderer.Ref,
      selector: Schema.optional(Schema.String),
      block: Schema.optional(
        Schema.NullOr(Schema.Literals(["start", "center", "end", "nearest"])),
      ),
    },
  },
  ({ ref, selector, block }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const root = Option.getOrNull(yield* refs.lookup(ref));
      const target = selector ? root?.querySelector(selector) : root;
      if (!target?.checkVisibility()) return Component.noop;
      scrollIntoView(target, block !== undefined ? { block } : {});
      return Component.noop;
    }),
);

/** Reveal the element `ref` names (or the first descendant matching `selector`) inside
 *  this document with Leaf's inset-aware landing scroll, skipping hidden elements.
 *  Inside a `Mount` or DOM callback holding a live node directly, call
 *  `ScrollIntoView.to(node, options?)`. */
export const ScrollIntoView = Object.assign(ScrollIntoViewCommand, {
  to: scrollIntoView,
});

// ---------- Declarations, Contribute, Busy, HoldReading, viewsOf ----------

const DECLARED = ["lfParts"] as const;

export type Declarations = Partial<Pick<HTMLElement, (typeof DECLARED)[number]>>;

const declaredOn = new WeakMap<HTMLElement, Map<PropertyKey, symbol>>();

// The widget whose view drew `at`: `at` itself where it is the widget's own `<tag>`.
const drawerOf = (at: Node | null): HTMLElement | undefined => {
  const owner = at && widgetAt(at);
  return owner instanceof HTMLElement ? owner : undefined;
};

/** State `declarations` on the widget whose view drew `node`, until cleanup or unmount. */
export function declare(node: Node, declarations: Declarations): () => void {
  const element = drawerOf(node);
  if (!element) throw new Error("declare: the node stands in no widget's drawing");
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
  if (keys.length) layoutChanged(element);
  return () => {
    const current = declaredOn.get(element);
    if (!current) return;
    const own = element as unknown as Record<PropertyKey, unknown>;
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
export type DrawnRow<Msg> = {
  /** Its stable dotted id, which `?` and every press name it by. */
  readonly id: string;
  readonly title: Inline;
  /** A line under the title in `?`, for what the title and the section's heading leave
   *  out. */
  readonly description?: Inline | undefined;
  readonly keys?: readonly string[] | undefined;
  /** What `?` writes for the keys in their place (dom/keyboard/key-reading.ts, `label`). */
  readonly label?: string | undefined;
  /** What a press sends: the message the command's control sends on a click. A row
   *  with none names keys the browser or the focused control answers itself, which `?`
   *  lists for their keys alone. */
  readonly message?: Msg | undefined;
  /** False while the command can't run, read from the same Model that disables its
   *  control. Its keys stay the widget's, so they never reach a command around it. */
  readonly when?: boolean | undefined;
  /** A held key runs it again. */
  readonly repeat?: boolean | undefined;
  /** The browser answers the press too, as Tab moves on from a list the command leaves. */
  readonly native?: boolean | undefined;
  /** It takes the user somewhere, so its result may move what they pressed it on. */
  readonly travels?: boolean | undefined;
  /** Only where the user is on an element the view marks with the scope itself, not
   *  on something within it, as Enter copies a block but leaves a block inside it its
   *  own Enter. */
  readonly itself?: boolean | undefined;
  /** It answers the question the widget asks (`question`). Leaf gives it a digit, by its
   *  place among the answers (records/questions/digits.ts), which gives it wherever the
   *  user is in the question, the widget's thread and Questions' card included
   *  (state/work/source.ts, `questionScope`). Its own `keys` work where the view's `scope`
   *  stands. */
  readonly answer?: boolean | undefined;
};

/** A widget's keys: the heading `?` lists them under, and its commands. `at: "host"` puts
 *  them on the widget's own element, `<tag>`, so they work anywhere in the widget, its
 *  authored children included, wherever the view draws `withKeys`. */
export type DrawnKeys<Msg> = {
  readonly title: string | null;
  readonly rows: readonly DrawnRow<Msg>[];
  readonly at?: "host" | undefined;
};

/** The parts a view draws its keys with (`withKeys`): `scope` marks the element where
 *  they work, `control` puts the keys that run its commands on a control as
 *  `aria-keyshortcuts`, `keys` gives a command's keys, and `badge` draws the key that
 *  runs a command now in Leaf's key face, or nothing where none does or the page shows
 *  no keys, naming the command (`data-lf-key-for`). `field` is the attributes of an
 *  element the keys work in that the view doesn't draw, such as an editor or a library's
 *  tree its mount creates: the scope's name, so the keys stand on it, and the keys that
 *  run there now. */
export type WidgetKeys = ScopeKeysParts & {
  readonly field: Readonly<Record<string, string>>;
};

export type DrawnContribution<Msg> = Omit<ReadingOptions, "entries" | "readings"> & {
  entries?: readonly (Omit<
    EntryInput,
    "activation" | "command" | "keys" | "showsKeys"
  > & {
    message?: Msg;
  })[];
  readings?: readonly (Omit<
    NonNullable<ReadingOptions["readings"]>[number],
    "activate"
  > & {
    message?: Msg;
  })[];
};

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

const keyRow = <Msg>(row: DrawnRow<Msg>): KeyRow => {
  const description = inlineText(row.description);
  return {
    command: row.id,
    title: inlineText(row.title),
    ...(description && { description }),
    keys: row.keys ?? [],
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
const fieldMarks = (scope: string, bindings: readonly string[]) => {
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
 *  a question (`question`, as `h.props.id` names it) gives its answers, the rows marked
 *  `answer`, their digits (records/questions/digits.ts), which report while the user is
 *  in the question's own scope, whose name Leaf puts on the widget's host and on each
 *  place that stands for the question (state/work/source.ts, `questionScope`). */
export function withKeys<
  Msg,
  V extends View.Input<Msg, any> | ReadonlyArray<View.Input<Msg, any>>,
>(h: Html.H<Msg>, { title, rows, at }: DrawnKeys<Msg>, view: (keys: WidgetKeys) => V) {
  // A view that draws two scopes gives each its own title, which tells them apart.
  const name = `widget:${h.id("keys", title ?? "")}`;
  const pressed = {
    Pressed: ({ command }: { command: string }) =>
      rows.find(({ id }) => id === command)?.message as Msg,
  };
  // An answer with no keys of its own stands in the question's scope alone.
  const scope: KeyScope = {
    scope: name,
    title,
    stands: "around",
    rows: rows.filter(({ answer, keys }) => !answer || keys?.length).map(keyRow),
  };
  // An answer with no message is one the browser gives itself.
  const answers = rows.filter(({ answer, message }) => answer && message !== undefined);
  const { id: asking, readonly } = (h.props ?? {}) as {
    readonly id?: string;
    readonly readonly?: boolean;
  };
  const question =
    answers.length && asking && !readonly ? questionScope(`widget:${asking}`) : null;
  return ScopeKeys(h, {
    key: `keys:${title ?? ""}`,
    // The keys stand around the widget's own drawing, so a failure there is the
    // widget's.
    fallback: failWidget,
    // The keys of the question's answers too, for a badge or a tooltip to show.
    props: { scope: name, ...(question && { answers: { scope: question, of: name } }) },
    view: (keys) =>
      contents(h, [
        KeyScopeRows(h, { key: "keys", props: { scope }, onEmit: pressed }),
        at === "host" && HostKeyScope(h, { key: "host", props: { keyScope: name } }),
        question &&
          AnswerDigits(h, {
            key: "digits",
            props: { question, of: name, title, answers: answers.map(keyRow) },
            onEmit: pressed,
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
        ].flat(Infinity) as View.Children<Msg, View.Requirements<V>>),
      ]),
  });
}

let unnamed = 0;
const margined = new WeakSet<Element>();

/** Any Effect UI element `Renderer.Ref` (`Renderer.Ref` is invariant in its node type). */
type ElementRef = Renderer.Ref<any>;

/** Whether `value` is an Effect UI element `Renderer.Ref`. */
const isElementRef = Schema.is(Renderer.Ref) as (value: unknown) => value is ElementRef;

const isPlainObject = (value: object) => {
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

/** Works around Effect: `Html.ref(...).at(k)` makes a new, unequal ref on each call.
 *  Whether two drawn contribution values are equal: data by value, `Renderer.Ref`
 *  by `.key` (so `Row.at(id)` stays equal across renders, though each render's call
 *  returns a fresh object that `Equal.equals` finds unequal to the last), and functions
 *  or DOM nodes by identity. Removed by an `at` whose refs for one key are equal, as
 *  one on a shared prototype implementing `Equal` would be (Effect-TS/effect#11759). */
function sameDrawn(a: unknown, b: unknown): boolean {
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
  const x = a as Record<string, unknown>;
  const y = b as Record<string, unknown>;
  const keys = Object.keys(x);
  return (
    keys.length === Object.keys(y).length &&
    keys.every((key) => Object.hasOwn(y, key) && sameDrawn(x[key], y[key]))
  );
}

const ContributeArgsSchema = Schema.Struct({
  margin: Schema.optional(Schema.Any),
}).annotate({
  toEquivalence: () => (a: Contributed, b: Contributed) =>
    sameDrawn(a.margin, b.margin),
});
type Contributed = { margin?: DrawnContribution<unknown> | undefined };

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
        const element = drawerOf(node);
        const send = (message: unknown) => Queue.offerUnsafe(queue, message);
        const margins = !!element && !element.matches("[data-lf-readonly] *");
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
export const Contribute = ContributeMount as unknown as (<Msg>(args?: {
  readonly margin?: DrawnContribution<Msg> | undefined;
}) => Mount.Issued<Msg, never, Element>) &
  Mount.Definition<Contributed, unknown, Element, Renderer.Refs>;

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

export type HolderViews = {
  readonly members: readonly Element[];
  /** The member the holder opens on, else null, and the widget opens its first. */
  opening(): Effect.Effect<Element | null>;
  /** Tell Leaf the widget shows `member`, the one it opens on included, from a Command
   *  or Mount of the widget's own. */
  show(member: Element | null): Effect.Effect<void>;
  /** Each member of the holder that travel reveals. */
  readonly reveals: Stream.Stream<Element>;
};

export function viewsOf(holder: Element): HolderViews {
  const views = getService(Views);
  return {
    get members() {
      return viewMembers(holder);
    },
    opening: () => Effect.sync(() => views.opening(holder)),
    show: (member) => views.show(holder, member),
    reveals: views.reveals(holder),
  };
}

let nextHoldReading = 0;

export type HeldReadingOptions<Args, T> = {
  readonly current: (args: Args) => T;
  /** What the widget draws, where it keeps that itself, null for nothing yet; else Leaf
   *  keeps what it last let the widget draw. */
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

/** Holds a changed reading back while drawing it would move what the reader sees
 *  (`growthMovesReading`) of the nodes `regions` gives, the Mount's own where it gives
 *  none: `shown` stays as drawn and `pending` says so, until the reading breaks, that
 *  growth would move nothing they see, or `release` moves. */
export function HoldReading<const In extends UiCommand.ArgsInput, T>(
  args: In,
  options: HeldReadingOptions<UiCommand.ArgsOf<In>, T>,
): Mount.Factory<
  UiCommand.ArgsOf<In>,
  HeldReadingState<T>,
  Element,
  AtomRegistry.AtomRegistry
> {
  type Args = UiCommand.ArgsOf<In>;
  const {
    current,
    shown,
    release,
    regions,
    moves = (was, now) => was !== now,
  } = options;
  // The reading each widget last drew where its args don't say (`shown`), which a Mount
  // drawn anew for the widget starts from. A null one is a reading too.
  const drew = new WeakMap<Element, { readonly value: T }>();
  return Mount.makeStream(
    `HoldReading:${++nextHoldReading}`,
    { args },
    (node: Element, initial: Args, changes: Stream.Stream<Args>) =>
      Stream.callback<HeldReadingState<T>, never, AtomRegistry.AtomRegistry>((queue) =>
        Effect.gen(function* () {
          const registry = yield* AtomRegistry.AtomRegistry;
          const owner = drawerOf(node) ?? node;
          let latest = initial;
          let told: (HeldReadingState<T> & { readonly value: T }) | null = null;
          let unwatch = () => {};
          yield* Effect.addFinalizer(() => Effect.sync(() => unwatch()));
          let last = drew.get(owner);
          const drawn = (next: Args) => {
            if (!shown) return last;
            const value = shown(next);
            return value === null ? undefined : { value };
          };
          const evaluate = (next: Args, released: boolean) => {
            latest = next;
            unwatch();
            unwatch = () => {};
            const value = current(next);
            const was = drawn(next);
            // A page that holds no reading yet draws its first one whole.
            const ready = registry.get(runtimeAtoms.phase) === "ready";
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
type WidgetRequirements =
  | LeafServices
  | PressMark
  | AtomRegistry.AtomRegistry
  | Component.Shared.Any
  | Component.Requirements<typeof WidgetField>
  | Component.Requirements<typeof ThreadCards>
  | AuthoredRequirements;

// The options in which a widget's module names things for Leaf. One that throws says
// nothing, so the mistake costs the name and not the comment box, thread or list that
// asked for it, and the agent is told once the drawing that asks is done.
const saying = (tag: string, options: WidgetOptions): WidgetOptions => {
  const guarded: Record<string, unknown> = { ...options };
  for (const name of ["word", "says", "datumLabel", "standIn"] as const) {
    const says = options[name] as ((...given: unknown[]) => unknown) | undefined;
    if (!says) continue;
    guarded[name] = (...given: unknown[]) => {
      try {
        return says(...given);
      } catch (error) {
        const failed = `leaf: <${tag}>'s ${name} failed: ${describeFailure(error)}`;
        queueMicrotask(() => reportError(new Error(failed, { cause: error })));
        return undefined;
      }
    };
  }
  return guarded;
};

/** Define a Leaf widget component for `tag`: registers `options` (`kept`, `select`, `word`,
 *  `says`, `datumLabel`, `standIn`; state/widget-output.js, `WidgetMeta`) in Leaf's
 *  descriptor table, checks that `tag` is declared in the composed registry, that no
 *  declared input's `property` collides with `widgetProps`, and that Leaf fills every
 *  prop `component` names, and returns `component` (export the return value as
 *  `default`). */
export function defineWidget<
  C extends Component.Mountable.Members<any, any, WidgetRequirements>,
>(tag: string, component: C, options: WidgetOptions = {}): C {
  registerWidgetMeta(tag, saying(tag, options));
  const declared = registry[tag];
  const reserved = Object.keys(widgetProps);
  const collision = Object.entries<{ property?: string }>(declared?.inputs ?? {}).find(
    ([, { property }]) => property !== undefined && reserved.includes(property),
  );
  if (collision) {
    const [input, { property }] = collision;
    throw new Error(
      `leaf: <${tag}>'s input "${input}" uses reserved widgetProps key "${property}"; rename its property apart from ${reserved.join(", ")}`,
    );
  }
  const filled = [
    ...reserved,
    ...(declared?.content === "data" ? ["value"] : []),
    ...Object.values<{ property: string }>(declared?.inputs ?? {}).map(
      ({ property }) => property,
    ),
  ];
  const { props } = component;
  const unfilled = Object.keys("fields" in props ? (props.fields as object) : {}).find(
    (name) => !filled.includes(name),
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
