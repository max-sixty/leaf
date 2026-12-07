/* A widget written as an Effect UI component, on the protocol any custom element has
   with its host (extending-leaf.md): properties in, events out.

   `defineWidget(tag, component, options)` defines `tag` as a custom element and gives
   its elements a seat in the Effect UI tree that draws them (readings/authored-tree.ts):
   the page's tree, which Leaf's root draws from the page's source (records/leaf-root.ts),
   or a tree of the element's own where no tree draws it, as on a page without Leaf, in
   an agent's message, or where a script makes one. The seat draws the element's
   children: a box the component draws in, then the children the author wrote.

   - The box is a `display: contents` `div` marked as words the source lacks
     (`data-lf-gen`, `data-lf-seat`), first among the element's children, so what the
     view draws comes first in reading and focus order, as a tab strip comes before its
     panels. It passes on the height the widget is told to fill (`--lf-full-height`).
   - The author's children follow it, drawn by the tree as the author wrote them, so a
     revision that edits inside them edits them there. A component that places them
     itself spreads `authoredProps` into its props, gets their source as the `authored`
     prop, and draws them where its view says: all of them with `authored(h, states)`,
     or those at some places among them in each of several elements with `outlet(h,
     element, places, states)`. Each place tells the seat which children it draws
     (`Placements`), the seat stops drawing those among the element's own children, and
     the place draws them in the same draw (`placing`), so a child stands in one place
     at a time. Until then, as the element first stands, the seat draws them all where
     the author wrote them, so the inputs read them there. A child no place draws stays
     where the author wrote it. Either way they stay the author's words for every
     reading though the box is generated, and `authoredChildren` gives them in the
     author's order wherever they stand.
   - A widget whose own code moves its author's children, as a board moves its cards
     between columns, says so (`arranges`): the seat puts them among the element's
     children as they were served, which the tree draws no part of, and puts them in
     afresh where a revision changes them. The seat then starts again, so the
     component arranges the new children from `init`, and a drag or press under way
     on the old ones ends.

   Trees of their own. A widget element no tree draws, as on a page without Leaf, in an
   agent's message, or one a script makes, connects with no seat among its children;
   as it connects it draws a tree of its own over them, and that
   tree closes a microtask after the element leaves the document, unless it has come
   back, or two for a widget with members, past the flush that reports a change made as
   it left. A move keeps it (`connectedMoveCallback`). An element the page's tree draws
   stays its seat's while a page's script holds it out of the document, and its inputs
   read only while it stands there (`SeatLink.stands`). A tree whose view places the
   author's children draws them from their source, and from the same source again
   where the element returns with none.

   Props. The component's Model holds only what the user is doing in the widget, such
   as a drag under way or the panel they opened, and belongs to its seat, which stands
   while the tree draws the element. A seat a tree stops drawing ends, as an element
   that leaves the page or is replaced by a revision does, and the next one starts from
   `init`, as a reload does. So a widget keeps how the user set it to look, such as an
   open panel, a step or a filter's words, in the tab, and the next seat starts from it
   (extending-leaf.md, "Where a widget keeps its state"): it marks the member that gives
   the choice `kept` (Members, below), and its `init` starts the Model from the `kept`
   prop. What Leaf knows arrives as props:

   - `state`, the reading Leaf sets on a widget whose tag declares `verbs`, as the
     `state` property every widget gets (`widgetProps`). A new reading reaches the
     component even when its fields have the same values as the previous reading. Leaf
     owns the element's `state` property, so `inputs`, `properties` and `members` name
     none.
   - `kept`, what the tab held for the widget's kept members as the seat started, by
     member (`widgetProps`), and nothing for a member the tab held nothing for.
   - `exhibit`, whether the widget stands inside `[data-lf-exhibit]`, followed across
     moves (`widgetProps`).
   - What `options.inputs(element, { get, reread, signal })` returns, read through one
     atom, so a reader it calls with `get` gives the component new props when what it
     read moves. It reads the element's attributes and children too: the seat reads it
     again as the source the tree draws the element from changes, as a revision changes
     it, as the author's children arrive where the view places them, as a widget
     inside the element connects, and as the element moves, so a reading of where it
     stands follows it. `reread()` asks for it to be read again, for a change
     no atom carries. It returns data and no DOM node but the element itself, which
     compares as itself.
   - `authored` and `placing`, for a component whose props spread `authoredProps`: the
     source of the author's children, which `authored` and `outlet` draw, and which of
     them the seat has left to the view. A view may add elements of its own among them,
     as a group adds the options a user wrote (`AuthoredStates`, `more`).
   - `options.properties`, names of properties the page's own code sets on the element,
     which keeps what is set. Each is a prop of that name.

   Members. `options.members` names the properties of the element that give a value of
   the widget's to what stands around it, each `{ set?, kept? }` under its name: an
   output another widget binds (extending-leaf.md, "Coordination and server commands"),
   a value a page's script reads or sets, and what the tab keeps. The component reports
   their values, as one record by name, to `Members`, an owner its seat stands over it:

     reads: {
       members: {
         owner: Members,
         optional: true,
         report: (model, props) => ({ text: model.held ?? props.saved }),
       },
     },

   `optional` lets the component stand with no owner, as in a Story test. The record
   holds a value for each name `options.members` lists; `defineWidget` throws for a
   widget with members whose component reads no `Members`. A component with a writable
   member lists `MemberSets()` in its `subscriptions`, the way a set reaches it.

   - Reading one gives what the latest report gave. A value equal to the one before is
     that one's object (`share`).
   - Effect UI runs the report in the flush that draws a change, a microtask after it,
     so code that reads a member in the task that changed it reads the value from before
     the change. An event the component emits reaches the element after that flush.
   - Setting one sends the component the message its `set` returns, through its
     `MemberSets`. A `set` throws a value the widget won't take. A member with no `set`
     is read-only. A set made while no seat stands, or before its `MemberSets` starts,
     waits for them. A property or member the page set before the tag was defined
     counts.
   - A member with neither `set` nor `kept` is an output: the element says `change` on
     itself, an event that doesn't bubble, once a report has given one of them another
     value, and a microtask after its seat first draws where one gives a value.
   - A `kept` member is what the tab keeps for the element's next seat: its value, as
     JSON, whenever a report gives another one, a record an entry to a key
     (state/tab-store.js). What a seat starts with, the report of its first draw, is not
     written. An element with no id keeps nothing.

   `options.methods` defines methods on the element's prototype that forward each call's
   returned message through `MemberSets()`, queuing while no seat stands just as a
   writable member does.

   `options.statics` are the class's static members Leaf reads off a widget's class,
   such as `answered` (extending-leaf.md).

   Calls to Leaf. What the component asks of Leaf, such as recording a gesture, it
   issues as a Command of Leaf's services (Services, below), which the seat provides for
   its element. A Command starts in the task that issued it. The component's events are
   for the page around it: each is a bubbling, composed `CustomEvent` named by its
   lowercased tag, with the event as `detail`.

   Services. This module also exports what a widget asks of or reads from Leaf, as
   Command services (`Command.Service`) and read-only shared Atoms (`UiAtom.Shared`). The
   seat provides the live implementations (`host/leaf-services.js`,
   `base/effect-runtime.js`). Leaf's own Mounts find the element they serve from the
   seat box they stand in (`drawerOf`), not from a service: a seat inside another
   widget's view reads the outer seat's service there, since Effect UI's provide below
   another hands a Mount the outer one. A test or a story provides fakes instead. The services load in any
   document (portable-api.js). Each makes one of the widget protocol's calls
   (extending-leaf.md) or does what a function of Leaf's does:

   - `RecordAction` is `lf-action`. Its success is the delivery Leaf gives the event:
     `admitted` once the server admits it, `refused` where the server refuses it and
     Leaf sets the server's state again, and `unrecorded` where nothing recorded it.
     Pass either `attempt` or `draft` (records/draft-delivery.js), never both.
   - `TakeBack` is `lf-undo`, and succeeds with the delivery as `RecordAction` does.
   - `Navigate` takes the user to `{obligation}`, `{nextOnMeIn}` or
     `{datum, reference, success, missing, focus?}`.
   - `Announce` is `lf-announce`: words a listener should hear now.
   - `ShowHeld` shows what the element's `HoldReading` mounts hold back.
   - `Generate`, `FetchFromConnection`, `ReadFile` and `SaveFile` ask the page's
     server for an answer and send once, never retrying; each fails with an `Error`
     whose message a widget can show.
   - `PageSearch` and `Clock` are shared read-only Atoms (state/page-search.js,
     state/presence.js).

   Held readings. `HoldReading(args, { current, shown?, regions?, moves? })` defines a
   Mount factory that holds a region's reading while growth would move what the reader
   sees (records/thread/held-news.js).

   Types. `defineWidget` takes the component's own types, so the type check holds a
   widget to the props and calls above. `inputs` returns every prop except `state`,
   `kept` and `authored`, and may leave out only optional ones. A member named as a
   property every element has would hide it from every reader, so `defineWidget`
   throws for one.

   Effects on its own nodes. The component focuses, scrolls, measures or selects a node
   its view drew with Effect UI's `HtmlCommand`, on an `Html.ref`; Leaf's `Html.Host`
   puts the user there as `focusDestination(node, "move")` does and reveals as Leaf's
   `scrollIntoView` does (readings/effect-root.ts).

   Declarations. A widget's keys, a scope, and its margin entries are what its view
   states with `Contribute` (below), from its Model, and its outputs are members. It
   sets each other member Leaf reads off its element with `declare(node,
   declarations)` from a Mount, where `node` is one its view drew. `DECLARED` lists
   those members. Each stands until the returned cleanup runs or the seat ends, and a
   cleanup withdraws only keys that call still owns. Each call says `lf-layout`, except
   for `lfPreview`.

   Thread seats. The view draws each outlet a widget seats threads in as an empty element
   with `ThreadSeat` (`runtime/threads.js`), which rescues any seated composer or reply
   editors as the outlet leaves.

   Drawing. A seat draws its widget once its element stands and the host has made its
   sets: once the element has said `lf-connect` and, where the host cancelled it, been
   set its `state`; an element that returns draws with the state it held until the host
   sets the next. A later set of `state` or a property, or a new reading of the inputs,
   that gives the props a field with a new value (`Object.is`) starts a draw, which the element announces with a `pending-task` as it is made, so the
   host's pass that made the set waits for the draw. The seat is given its props once
   the publication that made the set has made all it makes (base/batched.js), and Effect
   UI draws them in its flush, a microtask later and before the next frame.

   Focus. Around the draws it starts, the seat holds the user's place by the key of the
   drawn datum they are in (`data-lf-datum`): where they last stood, if that stands
   again; else on their own node where it survived the draw; else on the datum now
   carrying that key, else on the nearest one still drawn, and last on the widget's own
   element, with a stop lent (readings/effect-root.ts, `keepAcross`). A draw the
   component's own message starts has no hold, so where it removes or moves the user's
   row, the update that does it says where the user goes, with `HtmlCommand.focus`.
   A native disclosure's `open` is the browser's until a gesture makes the fold part of
   the page's state: the view writes `open` as an attribute that doesn't change.

   Failure. A component that fails, or inputs that throw, report the failure as the
   element's `error` and show Leaf's failure box after the element's children. A later
   successful reading of the inputs removes the box, and draws the widget where no
   reading had succeeded yet; a failed component stands failed until its seat starts
   again, as a reload or a revision that changes the element's source starts it. A
   failure the widget's own drawing reports, as a Mount does with `failSoft`,
   stands until the seat starts its next draw. */
import {
  Atom,
  type AtomRegistry,
  Cause,
  Command as UiCommand,
  Component,
  Effect,
  Equal,
  Exit,
  Html,
  Layer,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Scope,
  Stream,
  Subscription,
  UiSchema,
} from "/vendor/effect-ui.js";
import { placeFocusedEditorSelection } from "./annotations/editor-view.js";
import { move } from "./dom/dom-move.js";
import { AUTHORED } from "./base/ui-marks.js";
import { keepAcross, markInputNodes, mountRoot } from "./readings/effect-root.js";
import {
  Contents,
  drawNodes,
  heldForTree,
  registerSeat,
  Seats,
  sealed,
  SourceElementRef,
  SourceNodes,
  sourceElement,
  type SourceElement,
  type SourceNode,
} from "./readings/authored-tree.js";
import { afterCommit, listenEvents, strictRef } from "./lib/effect-helpers.js";
import { failSoft, placesFailure, reportFailure } from "./lib/failure.js";
import { PendingTaskEvent } from "./lib/pending-task.js";
import { COMMANDS, CONNECT, layoutChanged } from "./lib/widget-events.js";
import {
  bindDrawnScope,
  drawnControls,
  isElementRef,
  sameDrawn,
  sameDrawnKeys,
  type DrawnBadgeTarget,
  type DrawnControlTarget,
  type DrawnWhen,
} from "./base/command-declaration.js";
import { leafServices, type LeafServices } from "./host/leaf-services.js";
import { mounted } from "./host/mounted.js";
import { owe } from "./base/batched.js";
import {
  claimViewExit,
  finishViewExit,
  subscribeViewReveal,
} from "./base/view-reveals.js";
import { sameFields, share } from "./base/snapshot.js";
import { keepMember, keptMembers } from "./state/tab-store.js";
import { documentRuntime } from "./base/effect-runtime.js";
import type { AtomRead } from "./base/state-atom.js";
import {
  holdsAuthored,
  isLeafBox,
  putBox,
  placeChildren,
  placedChildren,
} from "./base/widget-roots.js";
import type { WidgetState } from "../types/domain.js";
import type { ScopeOptions, WidgetCommandFields } from "./base/command-declaration.js";
import type { EntryInput, ReadingOptions } from "./features/contribution-controls.js";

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
export { PageSearch, type PageSearchState } from "./state/page-search.js";
export { Clock } from "./state/presence.js";

export type { WidgetState };

const isWidgetState = (value: unknown): value is WidgetState =>
  value !== null && typeof value === "object";

// What the tab held for a widget's kept members as its seat started, by member.
type Kept = Readonly<Record<string, unknown>>;

const isKept = (value: unknown): value is Kept =>
  value !== null && typeof value === "object";

/** The props every widget component gets: Leaf's reading of it, undefined until Leaf
 *  sets one and off a Leaf page, and what the tab kept for its kept members (Members,
 *  above), undefined where it declares none. A component's own `props` Schema extends
 *  it. */
// What a seat asks of its element, by symbols rather than names, so no member or
// property an author names on the element meets them.
const drawable: unique symbol = Symbol("leaf.drawable");
const begin: unique symbol = Symbol("leaf.begin");
const seated: unique symbol = Symbol("leaf.seated");
const memberSets: unique symbol = Symbol("leaf.memberSets");
const fell: unique symbol = Symbol("leaf.fell");
const collected: unique symbol = Symbol("leaf.collected");
const said: unique symbol = Symbol("leaf.said");
const fallen: unique symbol = Symbol("leaf.fallen");

// Whether `element` stands strictly inside a quoted exhibit (`[data-lf-exhibit] *`),
// matching the CSS mark delivery paints and working off Leaf as well.
const exhibited = (element: Element) => element.matches("[data-lf-exhibit] *");

export const widgetProps = {
  state: Schema.optional(strictRef<WidgetState>(isWidgetState)),
  kept: Schema.optional(strictRef<Kept>(isKept)),
  exhibit: Schema.optional(Schema.Boolean),
};

const isSource = (value: unknown): value is readonly SourceNode[] =>
  Array.isArray(value);

/** The props of a component that draws the author's children itself, with `authored`
 *  or `outlet`: their source, as the tree draws it, and which of them its seat has left
 *  for the view to draw (Placing, below). Its props Schema spreads them. */
export const authoredProps = {
  authored: Schema.optional(strictRef<readonly SourceNode[]>(isSource)),
  placing: Schema.optional(Schema.Any),
};

// What a component's Commands, Mounts, and shared `UiAtom`s may ask for: Leaf's
// services, the `Html.Host`, and the document's `AtomRegistry` (readings/effect-root.ts).
type Provided = LeafServices | Html.Host | AtomRegistry.AtomRegistry;

// What `inputs` returns: every prop except `state`, `kept`, `exhibit`, `authored` and
// `placing`, which Leaf sets, for each member of a union of props.
type Inputs<Props> = Props extends unknown
  ? Omit<Props, "state" | "kept" | "exhibit" | "authored" | "placing"> & {
      state?: never;
      kept?: never;
      exhibit?: never;
      authored?: never;
      placing?: never;
    }
  : never;

// The options of a widget whose component takes `Props` and hears `Msg`.
type WidgetOptions<Props, Msg> = {
  // The widget's own code moves its author's children, as a board moves its cards
  // between its columns, so the seat puts them in the element as they were served, and
  // in afresh where a revision changes them.
  arranges?: boolean;
  statics?: Record<string, unknown>;
  inputs: (
    element: HTMLElement,
    reading: { get: AtomRead; reread: () => void; signal: AbortSignal },
  ) => NoInfer<Inputs<Props>>;
  properties?: readonly Exclude<
    keyof Props & string,
    "state" | "kept" | "exhibit" | "authored" | "placing"
  >[];
  members?: Record<string, { set?: (value: unknown) => Msg; kept?: boolean }> & {
    state?: never;
    exhibit?: never;
  };
  methods?: Record<string, (...args: never[]) => Msg>;
};

// A widget leaves its options out, or `inputs` out of them, only where every prop is
// optional, since nothing else gives a required one.
type Options<Props, Msg> = {} extends Props
  ? [options?: Partial<WidgetOptions<Props, Msg>>]
  : [options: WidgetOptions<Props, Msg>];

// Every member Leaf reads off a widget's element (runtime-globals.d.ts).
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

/** What a widget states on its element for Leaf to read. */
export type Declarations = Partial<Pick<HTMLElement, (typeof DECLARED)[number]>>;

// Each seat's box to the element it seats, which `declare` finds from a node the seat's
// view drew.
const elementOf = new WeakMap<Node, HTMLElement>();
// Each seated element's latest pending draw promise (`keepAcross.committed`), so
// `HoldReading` waits for an owner's commit before settling a `ShowHeld` wake.
const committedOf = new WeakMap<Element, () => Promise<void>>();
// Each declared member on an element to the token of the call that last installed it,
// so a Mount's cleanup withdraws only what it still owns and a seat's end clears the
// rest.
const declaredOn = new WeakMap<HTMLElement, Map<PropertyKey, symbol>>();

// The widget whose seat drew the nodes at `at` and below.
const drawerOf = (at: Node | null) => {
  while (at && !elementOf.has(at)) at = at.parentNode;
  return at ? elementOf.get(at) : undefined;
};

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

/** A row of the keys a view draws with `Contribute`: the widget command fields (never
 *  chrome-only fields), whose press the view names as data (`message`). `control` and
 *  `bindingBadge` accept an Effect UI `Html.Ref`, a CSS selector string matched at or
 *  under the node `Contribute` stands on, an `Element`, `null`, or a `Cell`; `when`
 *  accepts a boolean or a predicate reading atoms through `get`. A row names at most one
 *  of `message`, `run`, and `runKey`. */
export type DrawnRow<Msg> = Omit<
  WidgetCommandFields,
  "control" | "bindingBadge" | "when"
> & {
  control?: DrawnControlTarget;
  bindingBadge?: DrawnBadgeTarget;
  when?: DrawnWhen;
  routes?: readonly DrawnRoute<Msg>[];
} & (
    | { message: Msg; run?: never; runKey?: never }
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

/** A margin contribution a view draws with `Contribute`: what extending-leaf.md,
 *  "Threads, visual parts, and margin contributions", says a contribution reads, whose presses the view names as
 *  data. An entry's or a reading's `message` is a message of the component's own, which
 *  a press of it sends to the instance whose view drew it. */
export type DrawnContribution<Msg> = Omit<ReadingOptions, "entries" | "readings"> & {
  entries?: readonly (Omit<EntryInput, "scope" | "activation"> & { message?: Msg })[];
  readings?: readonly (Omit<
    NonNullable<ReadingOptions["readings"]>[number],
    "activate"
  > & {
    message?: Msg;
  })[];
};

// Names a contribution whose widget has no id, which no other names.
let unnamed = 0;
// The widgets whose margin contribution a `Contribute` states. Leaf names a widget's
// contribution, so it states one; a second would share the first's name.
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
        // The view's own node stands for the whole widget, its element included, so
        // the keys it draws there answer wherever the user is in the widget.
        const at = (node.parentNode && elementOf.get(node.parentNode)) ?? node;
        let installed: Element["lfCommands"] = null;
        const say = () =>
          at.dispatchEvent(
            new CustomEvent(COMMANDS, { bubbles: true, composed: true }),
          );
        // Watched once a row names a control by selector or Html.Ref, until the Mount closes.
        let watched: ReturnType<typeof drawnControls> | null = null;
        const controls = () => (watched ??= drawnControls(node, refs, say));
        const stopControls = () => {
          watched?.stop();
          watched = null;
        };
        // Withdraws the scope this Mount stated, and none another stated since.
        const withdrawKeys = () => {
          stopControls();
          if (!installed || at.lfCommands !== installed) return;
          at.lfCommands = installed = null;
          say();
        };
        const stateKeys = (scope: DrawnKeys<unknown> | undefined) => {
          if (!scope) return withdrawKeys();
          const prev = watched;
          watched = null;
          try {
            validateDrawnKeys(scope);
            installed = bindDrawnScope(
              scope,
              node,
              controls,
              send,
            ) as unknown as Element["lfCommands"];
          } catch (error) {
            // Refused, the scope standing stays, and the next draw is read again.
            stopControls();
            watched = prev;
            reportFailure(at, error);
            return;
          }
          prev?.stop();
          at.lfCommands = installed;
          say();
        };

        // Off Leaf no application stands, and nothing draws a margin; a widget
        // quoted in an exhibit offers nothing to act on.
        const element = drawerOf(node);
        const register = mounted()?.registerContribution;
        const margins = !!element && !!register && !exhibited(element);
        let drawn: DrawnContribution<unknown> = {};
        let registration: ReturnType<NonNullable<typeof register>> | null = null;
        // What Leaf reads of the contribution: the drawn one, with each press its
        // message.
        const read = (): ReadingOptions => {
          const { entries = [], readings = [], ...fields } = drawn;
          return {
            ...fields,
            entries: entries.map(({ message, ...entry }) => {
              // A press of an entry with no message would do nothing.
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
            // Refused, the contribution standing stays, and the next draw is read again.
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
        // The Mount starts once its first draw has committed, so that draw's keys and
        // entries stand at once; a later draw's wait for its commit.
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

/** States a widget's keys, its margin entries, or both, from a node its view draws:
 *  `h.div.onMount(Contribute({ keys, margin }))`, each built from the Model on each
 *  draw.
 *
 *  - `keys` is the scope of keys that apply in the node, its `lfCommands` as
 *    extending-leaf.md, "Commands and keyboard routes", gives it, with each row a
 *    `DrawnRow`. On the view's own node it stands for the widget, its element included;
 *    on any other node, for that node.
 *  - `margin` is the widget's margin entries, a `DrawnContribution`, which Leaf draws
 *    beside the widget's element, in its margin cluster and in Page Map, wherever the
 *    Mount stands. A widget states one margin contribution, named by its element's
 *    tag and id. A widget quoted in an exhibit states none.
 *
 *  `Contribute` states each once the draw has committed, and again on each draw
 *  where it differs (`sameDrawn`), so rows and entries written as data state nothing
 *  while they read the same, and a row holding a function made in the view states
 *  itself on every draw. A draw that leaves one out withdraws it, and both leave with
 *  the Mount. */
export const Contribute = ContributeMount as unknown as <Msg>(args: {
  readonly keys?: DrawnKeys<Msg> | undefined;
  readonly margin?: DrawnContribution<Msg> | undefined;
}) => Mount.Issued<Msg, never, Element>;

/** What a view states on the children `authored` or `outlet` draw, by each child's
 *  id: the attributes it writes, `undefined` taking one away, and the properties it
 *  sets, as a host sets `state`. A name a child isn't given is the author's, and stays
 *  as written. */
export type AuthoredStates = {
  readonly attrs?: Readonly<
    Record<string, Readonly<Record<string, string | undefined>>>
  >;
  readonly props?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  // Elements the view draws after the author's own among them, as it would an
  // author's child: an option the user added to a group (`Drawn`).
  readonly more?: readonly Drawn[];
};

/** An element a view draws among the author's children (`AuthoredStates`), as the
 *  tree draws an author's: its tag, attributes and children, or its markup, and the
 *  key that names it from one draw to the next. */
export type Drawn =
  | string
  | {
      readonly tag: string;
      readonly key: string;
      readonly attrs?: Readonly<Record<string, string>>;
      readonly children?: readonly Drawn[];
      readonly markup?: string;
    };

// A drawn element as the tree draws it. Each draw of the view makes new values, so one
// equal to the last draw's is that one, and the tree draws nothing for it.
const drawnSources = new Map<string, { drawn: Drawn; source: SourceNode }>();
const sourceOfDrawn = (drawn: Drawn): SourceNode => {
  if (typeof drawn === "string") return drawn;
  const held = drawnSources.get(drawn.key);
  if (held && share(held.drawn, drawn) === held.drawn) return held.source;
  const source = sealed({
    tag: drawn.tag,
    key: drawn.key,
    attrs: Object.freeze({ ...drawn.attrs }),
    children: sealed((drawn.children ?? []).map(sourceOfDrawn)),
    ...(drawn.markup !== undefined && { markup: drawn.markup }),
  });
  drawnSources.set(drawn.key, { drawn, source });
  return source;
};

// The author's child with what a view states on it, as the tree draws it.
const stated = (node: SourceNode, { attrs, props }: AuthoredStates): SourceNode => {
  if (typeof node === "string" || !node.attrs.id) return node;
  const id = node.attrs.id;
  const written = attrs?.[id];
  const set = props?.[id];
  if (!written && !set) return node;
  const merged: Record<string, string> = { ...node.attrs };
  for (const [name, value] of Object.entries(written ?? {}))
    if (value === undefined) delete merged[name];
    else merged[name] = value;
  return sealed({ ...node, attrs: Object.freeze(merged), ...(set && { props: set }) });
};

// A frame's trim asks each block's parent whether it frames it (base.css,
// `--lf-block-frame`). While the view places every authored child, the box the view
// draws in has the widget's edges, so it passes on the widget's answer, and the trim
// follows the edge down through the view to the children as it follows any wrapper.
const FRAME_CLAIMS = {
  "--lf-block-frame": "inherit",
  "--lf-frame-start": "inherit",
  "--lf-frame-end": "inherit",
  "--lf-holds-edge": "inherit",
};

// Records where the view placed the author's children it names, by their places, so
// `authoredChildren` reads them there (base/widget-roots.js, `placeChildren`), and has
// the widget's inputs read again as they arrive and as they change. The drawn children
// are the holder's own, in order, past any node Leaf put among them (`data-lf-gen`).
// Said from a widget's element as its seat stands, and as its view places the author's
// nodes, each of which may draw new nodes where the author's stood. A widget around it
// whose inputs read those nodes, as a playground reads the page's buttons, reads them
// again (`defineWidget`'s constructor), as it does when a widget inside it connects.
const SEATED = "lf-seated";
const sayDrawn = (element: Element) =>
  element.dispatchEvent(new Event(SEATED, { bubbles: true, composed: true }));

const HoldAuthored = Mount.make(
  "leaf/Authored",
  {
    args: {
      places: Schema.Array(Schema.Number),
      // Which of `places` hold elements, which the holder's elements stand for in turn.
      elements: Schema.Array(Schema.Number),
      all: Schema.Boolean,
      live: Schema.optional(strictRef<readonly Node[]>(Array.isArray)),
      states: Schema.optional(
        strictRef<AuthoredStates>(
          (value): value is AuthoredStates =>
            typeof value === "object" && value !== null,
        ),
      ),
    },
  },
  (holder: Element, { all }, changes) =>
    Effect.gen(function* () {
      const element = drawerOf(holder);
      if (!element)
        return yield* Stream.runDrain(changes).pipe(Effect.as(Component.noop));
      let mine: readonly number[] = [];
      // The author's nodes this place holds as they stand, in a tree of the element's
      // own, which go back among the element's children as the place lets them go.
      let held: readonly Node[] = [];
      yield* Effect.acquireRelease(
        Effect.sync(() => all && holdsAuthored(element, holder)),
        () =>
          Effect.sync(() => {
            if (all) holdsAuthored(element, null);
            placeChildren(element, mine, new Map());
            for (const node of held)
              if (node.parentNode === holder) move(element, node);
          }),
      );
      // A Mount runs once the draw has committed, so the holder holds what the view
      // placed, and the inputs read it again before anything else can.
      return yield* Stream.runForEach(changes, ({ places, elements, live, states }) =>
        Effect.sync(() => {
          if (live) {
            const nodes = places.flatMap((place) => (live[place] ? [live[place]] : []));
            for (const node of held)
              if (!nodes.includes(node) && node.parentNode === holder)
                move(element, node);
            // What Leaf put among them, as a quiet word, keeps its place before them.
            let at = holder.firstChild;
            for (const node of nodes) {
              while (at && isLeafBox(at)) at = at.nextSibling;
              if (node === at) at = at.nextSibling;
              else move(holder, node, at);
              if (node instanceof Element && states) stateLive(node, states);
            }
            held = nodes;
          }
          // Elements only, which stand one for each the view placed, where a text may
          // join the text beside it.
          const drawn = [...holder.children].filter(authoredNode);
          const nodes = new Map<number, Node>();
          elements.forEach((place, at) => {
            const node = drawn[at];
            if (node) nodes.set(place, node);
          });
          placeChildren(element, mine, nodes);
          mine = places;
          seatOf.get(element)?.reread();
          sayDrawn(element);
        }),
      ).pipe(Effect.as(Component.noop));
    }),
);

// What a view's states say of an author's node it places as it stands, set on it.
const stateLive = (node: Element, { attrs, props }: AuthoredStates) => {
  const id = node.id;
  if (!id) return;
  for (const [name, value] of Object.entries(attrs?.[id] ?? {}))
    if (value === undefined) node.removeAttribute(name);
    else if (node.getAttribute(name) !== value) node.setAttribute(name, value);
  Object.assign(node, props?.[id] ?? {});
};

// What one place in a view reports of the author's children it draws there: the keys
// of the elements, or that it draws them all (`authored`).
type Placing = {
  readonly keys: readonly string[];
  readonly all: boolean;
  // In a tree of the element's own, the author's nodes by their place, which the view
  // places as they stand (`HoldAuthored`).
  readonly live?: readonly Node[];
};
const PlacingRef = strictRef<Placing>(
  (value): value is Placing => typeof value === "object" && value !== null,
);
const Placed = UiSchema.TaggedEnum({
  Placed: { reports: Schema.Array(PlacingRef) },
});

// The owner a seat stands over the component of a widget whose view places its
// author's children, which each place reports to, so the seat stops drawing as the
// element's own children those the view places. Until the view has placed them, the
// seat draws them all where the author wrote them, so the widget's inputs read them
// there as they do any author's children.
const Placements = Html.component({
  name: "leaf/Placements",
  model: Schema.Null,
  message: Placed,
  events: Placed,
  shares: {
    value: () => null,
    schema: Schema.Null,
    collects: {
      schema: Schema.Any,
      onChange: (reports) => Placed.Placed({ reports }),
    },
  },
}).make({
  init: () => null,
  update: { Placed: ($, { reports }) => $.emit(Placed.Placed({ reports })) },
  parts: () => ({}),
});

// The author's children a view draws in one place, with what it states on each.
// It reports the children its place draws, `places`, and draws those its seat has left
// to it, `nodes`, so a child stands in one place at a time.
const AuthoredContent = Html.component({
  name: "leaf/AuthoredContent",
  props: Schema.Struct({ nodes: SourceNodes, places: PlacingRef }),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    placed: {
      owner: Placements,
      optional: true,
      report: (_model, props): Placing => props.places,
    },
    seats: Seats,
  },
}).make({
  init: () => null,
  update: {},
  view: (h) => Contents(h, { slots: { content: drawNodes(h, h.props.nodes) } }),
});

const authoredOf = (h: { props: unknown }) =>
  ((h.props as { authored?: readonly SourceNode[] }).authored ??
    []) as readonly SourceNode[];
// Which of the author's children the seat has left for the view to draw. Off a seat,
// as in a Story, the view draws them all.
const placingOf = (h: { props: unknown }): Placing =>
  ((h.props as { placing?: Placing }).placing ?? { keys: [], all: true }) as Placing;

/** Where a view places the children the author wrote in its widget, as a shadow root's
 *  `<slot>` showed them: `authored(h, states)` is an element the view places, and the
 *  author's children stand in it, in their order. It lays out nothing (`display:
 *  contents`), so they lay out as the widget's own children do, and it marks itself the
 *  author's (`data-lf-authored`), so its words read as the author's though the view's
 *  box is generated, and a widget's stylesheet stops its own rules there (`@scope (tag)
 *  to ([data-lf-authored])`). `states` names what the view states on each child
 *  (`AuthoredStates`). The component's props declare `authored` (`authoredProps`). A
 *  view places one such element. */
export const authored = <Msg>(h: Html.H<Msg>, states: AuthoredStates = {}) =>
  place(
    h,
    h.div.style({ display: "contents" }),
    authoredOf(h).map((_, at) => at),
    states,
    true,
  );

/** An element a view drew for some of the author's children: `outlet(h, element,
 *  places)`, where `places` are their places among the children the author wrote, in
 *  the order the `authored` prop gives them. The children stand in `element` as its
 *  only children, marked the author's (`data-lf-authored`), with what `states` states
 *  on each. The component's props declare `authored` (`authoredProps`). */
// What names an author's child in a placement: an element's key, or a text's place
// among the children, which has no key of its own.
const placeKey = (node: SourceNode, place: number) =>
  typeof node === "string" ? `#${place}` : node.key;

export const outlet = <Msg, E>(
  h: Html.H<Msg>,
  element: E,
  places: readonly number[],
  states: AuthoredStates = {},
): E => place(h, element, places, states, false);

function place<Msg, E>(
  h: Html.H<Msg>,
  element: E,
  places: readonly number[],
  states: AuthoredStates,
  all: boolean,
): E {
  const nodes = authoredOf(h);
  const kept = places.filter((place) => nodes[place] !== undefined);
  const placing = placingOf(h);
  const left = new Set(placing.keys);
  const released = kept.filter(
    (place) => placing.all || left.has(placeKey(nodes[place]!, place)),
  );
  const drawn = [
    ...released.map((place) => nodes[place]!),
    ...(states.more ?? []).map(sourceOfDrawn),
  ].map((node) => stated(node, states));
  const reported: Placing = {
    keys: kept.map((place) => placeKey(nodes[place]!, place)),
    all,
  };
  const holder = element as unknown as {
    attr: (name: string, value: string) => typeof holder;
    onMount: (issued: unknown) => typeof holder;
    children: (...children: unknown[]) => E;
  };
  if (placing.live)
    return holder
      .attr(AUTHORED, "")
      .onMount(
        HoldAuthored({
          places: kept,
          elements: kept.filter((place) => typeof nodes[place] !== "string"),
          all,
          live: placing.live,
          states,
        }),
      )
      .children(
        states.more?.length
          ? AuthoredContent(h as never, {
              key: "more",
              props: {
                nodes: states.more
                  .map(sourceOfDrawn)
                  .map((node) => stated(node, states)),
                places: { keys: [], all: false },
              },
            })
          : null,
      );
  return holder
    .attr(AUTHORED, "")
    .onMount(
      HoldAuthored({
        places: released,
        elements: released.filter((place) => typeof nodes[place] !== "string"),
        all,
      }),
    )
    .children(
      kept.length || drawn.length
        ? AuthoredContent(h as never, {
            key: `authored:${kept.length ? placeKey(nodes[kept[0]!]!, kept[0]!) : "more"}`,
            props: { nodes: drawn, places: reported },
          })
        : null,
    );
}

// Internal service a seat provides so `HoldPresentation` dispatches `pending-task` on
// the widget's element without taking `host` as a prop or adding a service requirement
// to components (Story and Scene tests provide none).
class PresentationHost extends UiCommand.Service<PresentationHost>()(
  "leaf/PresentationHost",
  { args: { complete: Schema.Any } },
) {}

/** The owner a seat stands over the component of a widget with members, which reports
 *  their values to it as a record by name: `reads: { members: { owner: Members,
 *  optional: true, report: (model, props) => ({ text: ... }) } }`. Each member's
 *  options (`kept`, `set`) stay in `defineWidget`'s `members`, and `optional` lets the
 *  component stand with no owner, as in a Story test (Members, above). */
const Collected = UiSchema.TaggedEnum({
  Collected: { reports: Schema.Array(Schema.Any) },
});
export const Members = Html.component({
  name: "leaf/Members",
  model: Schema.Null,
  message: Collected,
  events: Collected,
  shares: {
    value: () => null,
    schema: Schema.Null,
    collects: {
      schema: Schema.Record(Schema.String, Schema.Unknown),
      onChange: (reports) => Collected.Collected({ reports }),
    },
  },
}).make({
  init: () => null,
  update: { Collected: ($, { reports }) => $.emit(Collected.Collected({ reports })) },
  parts: () => ({}),
});

// Gives a seat the way to send the component of a widget with members a message.
class SetsHost extends UiCommand.Service<SetsHost>()("leaf/SetsHost", {
  args: { emit: Schema.Any },
}) {}

/** Takes the messages Leaf sends for a widget's writable members: a component whose
 *  widget has a member with a `set` lists it, `subscriptions: () => [MemberSets()]`.
 *  A set waits until it stands. */
export const MemberSets = (): Subscription.Subscription<never> =>
  Subscription.direct("MemberSets", undefined, undefined, (context, controls) => {
    const host = Effect.runSyncWith(context)(Effect.serviceOption(SetsHost));
    if (Option.isNone(host)) return () => {};
    const tell = (emit: unknown) =>
      Effect.runSync(host.value({ emit }) as Effect.Effect<void>);
    tell(controls.emit);
    return () => tell(undefined);
  });

/** Holds Leaf's presentation or arrival of the page for as long as the component's
 *  `subscriptions` returns it:
 *  `subscriptions: ({ queries }) => [queries.colored.waiting && HoldPresentation()]`.
 *  Pass `key` (one or more `Subscription.Dep` values) when a component holds several
 *  independent preparations at once, such as each file a diff is rendering.
 *  `until: "presented"` (the default) dispatches a `pending-task` on the widget's
 *  element synchronously as the subscription starts; `until: "arrived"` registers a
 *  deferred arrival with Leaf (`readings/presentation.js`, `deferredArrival`) without
 *  blocking presentation (and is a no-op when no Leaf application is mounted). Both
 *  modes have distinct subscription identities so they may coexist under the same key,
 *  settle once the subscription leaves `subscriptions` or the seat ends, and ask for
 *  no service off a seat (such as in a Story or Scene test). */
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

/** Holder-scoped view control for a widget declaring `views` (`extending-leaf.md`,
 *  "Where a widget keeps its state"):
 *
 *  - `members` is a live getter returning the current direct, registry-matched authored
 *    children without mutating DOM. Read it inside `inputs` (which the seat reads again
 *    as the element's source changes, such as on a revision) or on demand — it is not a
 *    cached snapshot.
 *  - `opening(fallback?)` returns prepaint's choice (fragment or tab's saved view), else
 *    `fallback` (the first member when omitted; pass `null` to leave none selected).
 *  - `show(member, leaving?)` commits synchronously (recording reading place, updating
 *    history for `data-lf-page-views`, and hiding inactive members with `hidden`).
 *    Pass `null` to show no member while keeping the saved one.
 *    Pass `leaving` to keep an outgoing member visible for an exit transition; the
 *    returned idempotent function finishes that exit only (a no-op if a reveal or
 *    another switch superseded it, and falling back to the opening choice if `member`
 *    left membership).
 *  - `reveals` is an Effect `Stream` emitting the owning direct member after Leaf's
 *    travel opens it (a fragment, a comment, a search match, Back/Forward), filtering
 *    out reveals superseded before the consumer handles them.
 *    Do not call `show()` from a `reveals` handler: Leaf has already switched the view.
 *
 *  Off Leaf (when neither `mounted()?.views` nor prepaint's `window.lfViews` stands),
 *  degrades to no-ops (`members` empty, `opening` returning `fallback ?? null`, `show` a
 *  no-op, `reveals` empty), matching other `mounted()`-backed features. */
export function viewsOf(holder: Element): HolderViews {
  const leafViews = () => mounted()?.views;
  const hasPrepaint = () =>
    typeof window.lfViews === "object" && window.lfViews !== null;
  const opening = (fallback?: Element | null): Element | null => {
    const host = leafViews();
    if (host) return host.opening(holder, fallback);
    if (!hasPrepaint()) return fallback ?? null;
    return window.lfViews.opening(holder, fallback) ?? null;
  };
  return {
    get members() {
      const host = leafViews();
      if (host) return host.members(holder);
      if (!hasPrepaint()) return [];
      return window.lfViews.members(holder);
    },
    opening,
    show(member: Element | null, leaving: Element | null = null) {
      const host = leafViews();
      if (host) return host.show(holder, member, leaving);
      if (!hasPrepaint()) return () => {};
      const finish = claimViewExit(holder, leaving, member, () => {
        finishViewExit(holder, member);
      });
      window.lfViews.keep(holder, member, leaving);
      return finish;
    },
    get reveals() {
      if (!leafViews() && !hasPrepaint()) return Stream.empty;
      return listenEvents<Element>((send) => {
        const host = leafViews();
        if (host) return host.onReveal(holder, send);
        return subscribeViewReveal(holder, send);
      }).pipe(Stream.filter((member) => opening(null) === member));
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
    const committed = committedOf.get(owner);
    return committed ? Effect.promise(committed) : Effect.void;
  });

/** Define a Mount factory that holds a region's reading while growth would move what
 *  the reader sees (records/thread/held-news.js), emitting `{ shown, pending }` as
 *  args, viewport visibility, or `ShowHeld` change.
 *
 *  Define once per widget at module scope and map its result with `Mount.map` at the
 *  call site. Omit `shown` to let the Mount remember its last accepted value (waiting
 *  until the page's first answer is applied before holding); supply `shown` when the
 *  component's Model already owns what is drawn, such as tab-restored rows (eligible
 *  once the page's state is ready, with `null` admitting `current` immediately).
 *  `regions` defaults to `[mount]`, resolved once Effect UI commits the draw, and
 *  `moves` defaults to `shown !== current`. Off Leaf, emits
 *  `{ shown: current(args), pending: false }`. */
export function HoldReading<const In extends UiCommand.ArgsInput, T>(
  args: In,
  options: HeldReadingOptions<UiCommand.ArgsOf<In>, T>,
): Mount.Factory<UiCommand.ArgsOf<In>, HeldReadingState<T>, Element> {
  type Args = UiCommand.ArgsOf<In>;
  const { current, shown: readShown, regions, moves } = options;
  const hasShown = readShown !== undefined;
  // Preserve each owner's last accepted implicit baseline across a seat's end and the
  // next one's start, so returning an element keeps its held reading until unseen or
  // released.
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

// The author's children of an element a seat draws, as served: parsed from their
// markup, in a document no page holds for what `authoredChildren` gives a widget's
// inputs before its view has placed them, or in `into` for a widget that arranges them.
const served = new WeakMap<readonly SourceNode[], Node[]>();
const servedNodes = (nodes: readonly SourceNode[], into?: Document) => {
  const built = into ? undefined : served.get(nodes);
  if (built) return built;
  const doc = into ?? document.implementation.createHTMLDocument("");
  const template = doc.createElement("template");
  template.innerHTML = nodes.map(markupOf).join("");
  const parsed = [...template.content.childNodes];
  if (!into) served.set(nodes, parsed);
  return parsed;
};
const escapeText = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const VOID = new Set(
  "area base br col embed hr img input link meta source track wbr".split(" "),
);
const RAW = new Set(["script", "style"]);
const markupOf = (node: SourceNode): string => {
  if (typeof node === "string") return escapeText(node);
  const attrs = Object.entries(node.attrs)
    .map(([name, value]) => ` ${name}="${escapeText(value).replace(/"/g, "&quot;")}"`)
    .join("");
  if (VOID.has(node.tag)) return `<${node.tag}${attrs}>`;
  const inner =
    node.markup ??
    node.children
      .map((child) =>
        RAW.has(node.tag) && typeof child === "string" ? child : markupOf(child),
      )
      .join("");
  return `<${node.tag}${attrs}>${inner}</${node.tag}>`;
};

/** The child nodes the author wrote in `element`, in the order they wrote them: where
 *  its view places them (`authored`, `outlet`), there, else its own children but the
 *  box its view draws in and Leaf's failure box. A child the view doesn't place, or
 *  hasn't yet, reads as it was served, in a document no page holds. A widget's `inputs`
 *  reads its children so, since its seat reads the inputs again as they arrive. */
// Whether a node among an element's children is one the author wrote, rather than a
// box Leaf drew there, such as a seat or a failure box (`boxes`), or a comment.
const authoredNode = (node: Node) =>
  node.nodeType !== Node.COMMENT_NODE && !isLeafBox(node);

export function authoredChildren(element: Element): Node[] {
  const own = [...element.childNodes].filter(authoredNode);
  const seat = seatOf.get(element);
  if (!seat?.places) return own;
  if (seat.live) return [...seat.live];
  // The children the seat draws where the author wrote them stand among the element's
  // own, in order; the rest stand where the view placed them.
  const children = seat.source.children;
  const placing = leftOf.get(element) ?? NONE_PLACED;
  const keys = new Set(placing.keys);
  const placed = placedChildren(element);
  const served = servedNodes(children);
  let next = 0;
  return children.map((node, at) => {
    const drawnHere = !placing.all && !keys.has(placeKey(node, at));
    // A text the view placed reads as served: the drawing may join it to the text
    // beside it, so no node of the drawing stands for it alone.
    if (drawnHere) return own[next++] ?? served[at]!;
    return (typeof node === "string" ? undefined : placed?.get(at)) ?? served[at]!;
  });
}

// Which of the author's children each element's seat last drew in its view's places
// rather than among the element's own children.
const leftOf = new WeakMap<Element, Placing>();
const NONE_PLACED: Placing = { keys: [], all: false };

/** State `declarations` on the widget whose seat drew `node`, until the returned
 *  cleanup runs or that seat ends, and say them, so Leaf reads them again. Each key
 *  the cleanup withdraws is cleared only if this call still owns it, so an older Mount
 *  closing after a replacement leaves the replacement intact. */
export function declare(node: Node, declarations: Declarations): () => void {
  const element = drawerOf(node.parentNode);
  if (!element) throw new Error("declare: the node stands in no widget's seat");
  // Every own key, symbols included, since `Object.assign` copies those too.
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

// What an element and the seat that draws its widget say to each other while the seat
// stands: the element's sets reach the seat, and the seat reads the inputs again.
type SeatLink = {
  // Whether the component draws the author's children itself.
  readonly places: boolean;
  // The source the tree draws the element from now.
  source: SourceElement;
  // In a tree of the element's own, the author's nodes by their place.
  readonly live?: readonly Node[] | undefined;
  // `state` or a property moved.
  readonly changed: () => void;
  // Read the inputs again.
  readonly reread: () => void;
  // The element stands outside the document, as where a page's script took it out, or
  // stands in it again: its inputs read only while it stands there.
  stands: (here: boolean) => void;
};
const seatOf = new WeakMap<Element, SeatLink>();

// What `inputs` read, or why it failed.
type InputResult =
  | { readonly ok: true; readonly value: Readonly<Record<string, unknown>> }
  | { readonly ok: false; readonly error: unknown };

// The element's sets, as a seat's Model holds them.
type Given = {
  readonly state: WidgetState | undefined;
  readonly properties: Readonly<Record<string, unknown>>;
  readonly inputs: InputResult | null;
  readonly exhibit: boolean;
};

let trees = 0;

// A child a seat draws, called as Effect UI calls a component in a view.
type SeatChild = (
  h: unknown,
  options: {
    key: string;
    props: Record<string, unknown>;
    onEmit?: Record<string, (event: never) => unknown>;
  },
) => never;

/** Define `tag` as a widget that draws `component`, an Effect UI HTML component whose
 *  props hold `state`, what `inputs` returns and the `properties`. */
export function defineWidget<Props extends object, Model, Msg>(
  tag: string,
  component: Component.Component<
    string,
    Props,
    Model,
    Msg,
    { readonly _tag: string },
    Provided,
    Html.Elements,
    unknown
  >,
  ...[
    {
      arranges = false,
      statics,
      inputs,
      properties = [],
      members = {},
      methods = {},
    } = {},
  ]: Options<Props, Msg>
) {
  const named = Object.entries(members);
  const methodEntries = Object.entries(methods);
  // A widget with members stands the `Members` owner over its component, which reports
  // them there (Members, above).
  const reported = named.length > 0;
  const definition = component.definition as {
    reads?: Record<string, { owner?: unknown }>;
    props?: { fields?: Record<string, unknown> };
  };
  if (
    reported &&
    !Object.values(definition.reads ?? {}).some((read) => read.owner === Members)
  )
    throw new TypeError(
      `defineWidget: ${tag} has members, so its component reads Members`,
    );
  const seen = new Set<string>(properties);
  for (const [name] of [...named, ...methodEntries]) {
    if (name in HTMLElement.prototype || (DECLARED as readonly string[]).includes(name))
      throw new TypeError(`defineWidget: every element has a property ${name}`);
    if (seen.has(name))
      throw new TypeError(`defineWidget: duplicate property ${name} on ${tag}`);
    seen.add(name);
  }
  // Whether the component draws the author's children itself (`authoredProps`).
  const places = definition.props?.fields?.authored === authoredProps.authored;
  const keptNames = named.flatMap(([name, { kept }]) => (kept ? [name] : []));
  const child = component as unknown as (
    h: unknown,
    options: {
      props: unknown;
      onEmit: (event: { readonly _tag: string }) => undefined;
      fallback: (result: {
        readonly _tag: string;
        readonly cause?: unknown;
      }) => unknown;
    },
  ) => never;

  type SeatedElement = InstanceType<typeof Widget>;
  const ElementRef = strictRef<SeatedElement>(
    (value): value is SeatedElement => value instanceof HTMLElement,
  );
  const BoxRef = strictRef<Element>(
    (value): value is Element => value instanceof Element,
  );
  const GivenRef = strictRef<Given>(
    (value): value is Given => typeof value === "object" && value !== null,
  );
  const KeptRef = Schema.optional(strictRef<Kept>(isKept));
  const SeatMessage = UiSchema.TaggedEnum({
    Hosted: { element: ElementRef, box: BoxRef },
    Gave: { given: GivenRef },
    Placed: { keys: Schema.Array(Schema.String), all: Schema.Boolean },
    Restarted: {},
  });
  const SeatEvent = UiSchema.TaggedEnum({
    Placed: { keys: Schema.Array(Schema.String), all: Schema.Boolean },
  });
  // The widget drawn from what its element was given, under Leaf's services for that
  // element (`SeatedWidget`). It tells the seat which of the author's children the view
  // places.
  const Seated = Html.component({
    name: `${tag}:seated`,
    props: Schema.Struct({
      element: ElementRef,
      box: BoxRef,
      source: SourceElementRef,
      placed: PlacingRef,
      given: GivenRef,
      kept: KeptRef,
    }),
    model: Schema.Null,
    message: SeatMessage,
    events: SeatEvent,
  }).make({
    init: () => null,
    update: {
      Hosted: ($) => $.model,
      Gave: ($) => $.model,
      Placed: ($, placing) => $.emit(SeatEvent.Placed(placing)),
      Restarted: ($) => $.model,
    },
    view: (h) => {
      const { given, element } = h.props;
      if (!given.inputs?.ok || !element[drawable](given))
        return h.span.attr("hidden", "");
      const props = {
        ...given.inputs.value,
        ...given.properties,
        state: given.state,
        exhibit: given.exhibit,
        ...(keptNames.length > 0 && { kept: h.props.kept }),
        ...(places && {
          authored: h.props.source.children,
          placing: h.props.placed,
        }),
      };
      const options = {
        props,
        onEmit: (event: { readonly _tag: string }) => void element[said](event),
        // Effect UI stands the fallback in the task the component fails in, where
        // its `onFailure` comes a microtask later, so a set made after the failure
        // in that task finds the seat failed.
        fallback: (result: { readonly _tag: string; readonly cause?: unknown }) => {
          if (result._tag === "Failure") element[fell](result.cause);
          return h.span;
        },
      };
      const drawn = () =>
        reported
          ? Members(h, {
              onEmit: ({ reports }) => void element[collected](reports),
              view: () => child(h, options),
            })
          : child(h, options);
      if (!places) return drawn();
      return Placements(h, {
        onEmit: ({ reports }) =>
          SeatMessage.Placed({
            keys: reports.flatMap(({ keys }) => keys),
            all: reports.some(({ all }) => all),
          }),
        view: drawn,
      });
    },
  });

  // The seat once its element stands: the element's sets and what its inputs read,
  // which it follows above Leaf's services for the element, so they begin once and run
  // for the seat's life, and the widget drawn from them.
  const SeatSets = Html.component({
    name: `${tag}:sets`,
    props: Schema.Struct({
      element: ElementRef,
      box: BoxRef,
      source: SourceElementRef,
      placed: PlacingRef,
    }),
    model: Schema.Struct({ given: GivenRef, kept: KeptRef }),
    message: SeatMessage,
    events: SeatEvent,
  }).make({
    // The seat begins as it is made, so the widget draws in the draw that makes it.
    init: ($) => ({
      given: $.props.element[begin]($.props.box, $.props.source, $.props.placed),
      kept: keptNames.length ? keptMembers($.props.element, keptNames) : undefined,
    }),
    update: {
      Hosted: ($) => $.model,
      Gave: ($, { given }) => $.evolve({ given: () => given }),
      Placed: ($, placing) => $.emit(SeatEvent.Placed(placing)),
      Restarted: ($) => $.model,
    },
    subscriptions: ($) => [
      // Keyed by name alone: a seat's element stands for the seat's life, and a key
      // made of the element would be its string, which some DOMs make of its markup.
      Subscription.direct<undefined, typeof SeatMessage.Type>(
        `${tag}:sets`,
        undefined,
        undefined,
        (_context, controls) =>
          $.props.element[seated](
            $.props.box,
            $.props.source,
            $.props.placed,
            (given) => controls.emit(SeatMessage.Gave({ given })),
          ),
      ),
    ],
    view: (h, model) =>
      drawSeated(h, {
        element: h.props.element,
        box: h.props.box,
        source: h.props.source,
        placed: h.props.placed,
        given: model.given,
        kept: model.kept,
      }),
  });
  // The widget under Leaf's services for its element (`SeatedWidget`), as a seat's
  // sets draw it.
  const drawSeated = (h: unknown, props: Record<string, unknown>) =>
    (SeatedWidget as unknown as SeatChild)(h, {
      key: "seated",
      props,
      onEmit: { Placed: (placing: Placing) => SeatMessage.Placed(placing) },
    });

  // Leaf's services for the element a seat seats.
  const SeatedWidget = Component.provide(
    Seated as never,
    ((props: { element: SeatedElement; box: Element }) =>
      Layer.mergeAll(
        Layer.effectContext(
          leafServices(props.element)(Effect.context<LeafServices>()),
        ),
        Layer.succeed(SetsHost, ({ emit }: { emit: unknown }) =>
          Effect.sync(() => props.element[memberSets](emit as never)),
        ),
        Layer.succeed(PresentationHost, ({ complete }: { complete: unknown }) =>
          Effect.sync(() => {
            props.element.dispatchEvent(
              new PendingTaskEvent(complete as Promise<void>),
            );
          }),
        ),
      )) as never,
  ) as unknown as typeof Seated;

  // Registers the box with the element the tree drew around it, and tells the seat
  // that element stands. As each draw commits, it notes which of the author's children
  // the seat left to the view (`authoredChildren`), and has the inputs read again,
  // since they may read the children it moved.
  const SeatBox = Mount.makeStream(
    "leaf/SeatBox",
    { args: { placed: PlacingRef, source: SourceElementRef } },
    (box: HTMLElement, _args, changes) =>
      Stream.callback<typeof SeatMessage.Type>((queue) =>
        Effect.gen(function* () {
          const element = box.parentElement;
          if (!element) return;
          elementOf.set(box, element);
          putBox(box);
          Queue.offerUnsafe(
            queue,
            SeatMessage.Hosted({ element: element as SeatedElement, box }),
          );
          sayDrawn(element);
          // The author's children of a widget that arranges them, as served, which
          // its code then moves where it will.
          let arranged: readonly Node[] = [];
          let from: unknown = null;
          let left: unknown = null;
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              for (const node of arranged) node.parentNode?.removeChild(node);
            }),
          );
          // A revision that changes what the tree draws the element from, or which of
          // the author's children the view places, has the inputs read again. One that
          // changes the source of a widget whose component failed, or whose children
          // it puts in afresh, starts the seat again, since that component draws
          // nothing more, or drew nodes that are gone.
          yield* Stream.runForEach(changes, ({ placed, source }) =>
            Effect.sync(() => {
              const link = seatOf.get(element);
              let moved = false;
              if (source !== from) {
                if (from !== null && (arranges || (element as SeatedElement)[fallen]()))
                  Queue.offerUnsafe(queue, SeatMessage.Restarted());
                from = source;
                if (arranges) {
                  for (const node of arranged) node.parentNode?.removeChild(node);
                  arranged = servedNodes(source.children, document);
                  element.append(...arranged);
                  moved = true;
                }
                if (link && link.source !== source) {
                  link.source = source;
                  moved = true;
                }
              }
              if (left !== placed) {
                left = placed;
                moved = true;
              }
              if (moved) link?.reread();
            }),
          );
        }),
      ),
  );

  // The seat: the box the component draws in, then the author's children the view
  // doesn't place, each where the author wrote it.
  const Seat = Html.component({
    name: `${tag}:seat`,
    props: Schema.Struct({ source: SourceElementRef }),
    model: Schema.Struct({
      element: Schema.NullOr(ElementRef),
      box: Schema.NullOr(BoxRef),
      placed: PlacingRef,
      // How many times the seat started again (`SeatBox`), which keys its sets.
      starts: Schema.Number,
    }),
    message: SeatMessage,
    reads: { seats: Seats },
  }).make({
    init: () => ({
      element: null,
      box: null,
      placed: NONE_PLACED,
      starts: 0,
    }),
    update: {
      Hosted: ($, { element, box }) =>
        $.evolve({ element: () => element, box: () => box }),
      Gave: ($) => $.model,
      Placed: ($, placing) => $.evolve({ placed: () => placing }),
      Restarted: ($) => $.evolve({ starts: (starts) => starts + 1 }),
    },
    view: (h, model) => {
      const { source } = h.props;
      const { placed } = model;
      // Noted as the draw that leaves them to the view is made, so a reading after it,
      // however soon, finds the author's children where they stand (`authoredChildren`).
      if (model.element) leftOf.set(model.element, placed);
      const keys = new Set(placed.keys);
      const own = placed.all
        ? []
        : source.children.filter((node, place) => !keys.has(placeKey(node, place)));
      return Contents(h, {
        slots: {
          content: [
            h.div
              .attr("data-lf-gen", "1")
              .attr("data-lf-seat", "")
              .style({
                display: "contents",
                "--lf-full-height": "inherit",
                ...(placed.all && FRAME_CLAIMS),
              })
              .onMount(SeatBox({ placed, source }))
              .children(
                model.element && model.box
                  ? drawSets(h, model.starts, {
                      element: model.element,
                      box: model.box,
                      source,
                      placed,
                    })
                  : null,
              ),
            ...(arranges ? [] : drawNodes(h, own)),
          ],
        },
      });
    },
  });

  // The seat's sets, as the seat draws them once its element stands, keyed anew each
  // time the seat starts again.
  const drawSets = (h: unknown, starts: number, props: Record<string, unknown>) =>
    (SeatSets as unknown as SeatChild)(h, {
      key: `seated-${starts}`,
      props,
      onEmit: { Placed: (placing: Placing) => SeatMessage.Placed(placing) },
    });

  registerSeat(tag, (h, source) =>
    Seat(h as never, { key: source.key, props: { source } }),
  );

  const Widget = class extends HTMLElement {
    static {
      for (const name of properties)
        Object.defineProperty(this.prototype, name, {
          get(this: InstanceType<typeof Widget>) {
            return this.#properties[name];
          },
          set(this: InstanceType<typeof Widget>, value: unknown) {
            // An assigned object can itself be a request, even when its fields match.
            if (value !== null && typeof value === "object")
              Equal.byReferenceUnsafe(value);
            this.#properties = { ...this.#properties, [name]: value };
            seatOf.get(this)?.changed();
          },
        });
      for (const [name, { set }] of named)
        Object.defineProperty(this.prototype, name, {
          configurable: true,
          get(this: InstanceType<typeof Widget>) {
            return this.#values.get(name);
          },
          ...(set && {
            set(this: InstanceType<typeof Widget>, value: unknown) {
              this.#send(set(value));
            },
          }),
        });
      for (const [name, method] of methodEntries)
        Object.defineProperty(this.prototype, name, {
          value(this: InstanceType<typeof Widget>, ...args: never[]) {
            this.#send(method(...args));
          },
        });
    }

    #state: WidgetState | undefined = undefined;
    #properties: Record<string, unknown> = {};
    // What each member gave at the latest report, which is what `change` was last
    // said of, and the object an equal value is given as.
    #values = new Map<string, unknown>();
    // Whether an output has moved since the element last said `change`.
    #moved = false;
    // What the tab holds for each kept member as Leaf last read or wrote it.
    #tab = new Map<string, unknown>();
    // Whether the seat standing has reported its first draw's members.
    #reported = false;
    // The messages `members` set while no seat or `MemberSets` stood, which the next
    // to stand takes.
    #held: Msg[] = [];
    #emit: ((message: Msg) => void) | undefined = undefined;
    // The failure box standing after the element's children.
    #failure: HTMLElement | undefined = undefined;
    // Whether the component failed, until its seat starts again.
    #failed = false;
    // Whether the host cancelled this connection's `lf-connect`, so it sets `state`.
    #hosted = false;
    // Whether the element left the document since it last connected.
    #away = false;
    // What keeps the user's place across each draw the seat starts, while one stands.
    #keeper: ReturnType<typeof keepAcross> | null = null;
    // Whether a draw the seat starts this task has been announced.
    #announced = false;
    // The tree of the element's own, where no tree draws it.
    #tree: { close: () => void } | null = null;

    constructor() {
      super();
      // Props that hold the element compare it as itself (`inputs`), never field by
      // field, which would walk what its own properties reach.
      Equal.byReferenceUnsafe(this);
      // A page may set a property before this module defines the tag, which leaves an
      // own property hiding the accessor. Each such value goes through its accessor
      // instead.
      const own = this as unknown as Record<string, unknown>;
      const settable = named.flatMap(([name, { set }]) => (set ? [name] : []));
      for (const name of ["state", ...properties, ...settable])
        if (Object.hasOwn(this, name)) {
          const value = own[name];
          delete own[name];
          own[name] = value;
        }
      // The box goes after the element's children, which stay as they are.
      placesFailure(this, (box) => {
        this.#failure?.remove();
        this.#failure = box;
        box.setAttribute("data-lf-gen", "1");
        putBox(box);
        this.append(box);
        return true;
      });
      // A listener on a shadow host sees itself as the target of an event from inside
      // its root, so the element that connected is read off the path. A widget
      // connecting or drawing inside this one may be what its inputs read (`SEATED`),
      // read once the draw that connected it has committed, since a tree connects
      // what it draws before it takes away what that replaces.
      // Each that arrives before that reading joins it.
      let rereading = false;
      const within = (event: Event) => {
        if (!inputs || rereading || event.composedPath()[0] === this) return;
        rereading = true;
        queueMicrotask(() => {
          rereading = false;
          seatOf.get(this)?.reread();
        });
      };
      this.addEventListener(CONNECT, within);
      this.addEventListener(SEATED, within);
    }

    get state() {
      return this.#state;
    }
    set state(value: WidgetState | undefined) {
      if (value !== null && typeof value === "object") Equal.byReferenceUnsafe(value);
      this.#state = value;
      seatOf.get(this)?.changed();
    }

    connectedCallback() {
      // An element whose seat still stands as it comes back, moved within a task, is
      // the one the host already drives, so it says nothing.
      const moved = this.#away && this.#seat !== null;
      this.#away = false;
      if (moved) {
        seatOf.get(this)?.stands(true);
        seatOf.get(this)?.changed();
        return seatOf.get(this)?.reread();
      }
      // The host drives the element from this event, and cancels it where it will set
      // `state` (host/element-integration.js).
      this.#hosted = !this.dispatchEvent(
        new Event(CONNECT, { bubbles: true, composed: true, cancelable: true }),
      );
      // A tree draws an element's seat among its children before it puts the element
      // in, and seats one it holds once the tag is defined, so an element that
      // connects with neither is one no tree draws.
      if (this.#tree || this.#drawn() || heldForTree(this) || !this.isConnected) return;
      this.#tree = mountOwnTree(this);
    }

    // With `moveBefore()`, a move calls only this, so the seat stays, and reads the
    // inputs again where the element now stands.
    connectedMoveCallback() {
      placeFocusedEditorSelection(this);
      seatOf.get(this)?.changed();
      seatOf.get(this)?.reread();
    }

    // A tree of the element's own closes once it stays out past the task's
    // microtasks; a widget with members waits one more, past the flush that reports a
    // change made as it left (Members, above).
    disconnectedCallback() {
      this.#away = true;
      const tree = this.#tree;
      // An element a tree draws stays its seat's while it is out, as where a page's
      // script took it out, and only its inputs stop reading.
      if (!tree)
        return queueMicrotask(
          () => this.isConnected || seatOf.get(this)?.stands(false),
        );
      const close = () => {
        if (this.isConnected || this.#tree !== tree) return;
        this.#tree = null;
        tree.close();
      };
      queueMicrotask(reported ? () => queueMicrotask(close) : close);
    }

    // Whether a tree drew this element's seat.
    #drawn() {
      for (const node of this.children)
        if (node.hasAttribute("data-lf-seat")) return true;
      return false;
    }

    // Whether the component may draw from what the element was given: where the host
    // cancelled `lf-connect`, once it has set `state`.
    [drawable](given: Given) {
      return !this.#hosted || given.state !== undefined;
    }

    // Whether the component failed (`fell`), which only its seat starting again ends.
    [fallen]() {
      return this.#failed;
    }

    // What a seat beginning and the seat standing follow of the element, until it ends:
    // what it was last given, where it gives the next, and whether a seat's
    // subscription has claimed it.
    #seat: {
      given: Given;
      give: ((given: Given) => void) | null;
      claimed: boolean;
      start: (give: (given: Given) => void) => void;
      end: () => void;
    } | null = null;

    // What a seat beginning is given: the sets as they stand and the first reading of
    // the inputs, so the widget draws in the draw that makes the seat. The seat's
    // subscription claims what this begins (`seated`).
    [begin](box: Element, source: SourceElement, placed: unknown): Given {
      const seat = this.#seat;
      if (seat && !seat.claimed) return seat.given;
      return this.#begin(box, source, placed).given;
    }

    // The sets the seat's subscription gives as they move, from the seat `begin`
    // began, or a new one where a subscription that started over ended it, and the
    // seat's end.
    [seated](
      box: Element,
      source: SourceElement,
      placed: unknown,
      give: (given: Given) => void,
    ) {
      const seat =
        this.#seat && !this.#seat.claimed
          ? this.#seat
          : this.#begin(box, source, placed);
      seat.claimed = true;
      return { start: () => seat.start(give), close: () => seat.end() };
    }

    // Links the element to a new seat and reads its inputs.
    #begin(box: Element, source: SourceElement, placed: unknown) {
      this.#seat?.end();
      this.#failed = false;
      this.#reported = false;
      const keeper = keepAcross(this, {
        key: "data-lf-datum",
        alike: false,
        owns: (item) => drawerOf(item.parentNode) === this,
        standIns: [this],
      });
      this.#keeper = keeper;
      committedOf.set(this, () => keeper.committed());
      this.#tab = new Map(Object.entries(keptMembers(this, keptNames)));
      let inputsRead: InputResult | null = inputs ? null : { ok: true, value: {} };
      const current = (): Given => ({
        state: this.#state,
        properties: this.#properties,
        inputs: inputsRead,
        exhibit: exhibited(this),
      });
      // A set that moves the sets announces the draw it starts as it is made, inside
      // the host's pass that made it, and the seat is given them once the publication
      // that made them has made all it makes (base/batched.js).
      let owed: PromiseWithResolvers<void> | null = null;
      const waiting: PromiseWithResolvers<void>[] = [];
      const offer = () => {
        const seat = this.#seat;
        if (owed || !seat || sameFields(current(), seat.given)) return;
        const announced = (owed = Promise.withResolvers<void>());
        this.dispatchEvent(new PendingTaskEvent(announced.promise));
        owe(this, "props", () => {
          owed = null;
          // The announced draw settles whatever the pass meets, and where the seat's
          // subscription has yet to start, with the draw its start gives.
          let drawn: Promise<void> | undefined;
          let waits = false;
          try {
            const now = this.#seat;
            if (now !== seat) return;
            const next = current();
            if (sameFields(next, seat.given)) return;
            seat.given = next;
            // A draw the seat starts is the widget's next attempt, so a failure its
            // drawing reported goes, and one this draw meets stands again (Failure,
            // above).
            if (!this.#failed && next.inputs?.ok) this.#mended();
            if (!seat.give) {
              waiting.push(announced);
              waits = true;
              return;
            }
            seat.give(next);
            drawn = keeper.drawn();
          } finally {
            if (!waits) announced.resolve(drawn);
          }
        });
      };

      // The inputs, read through one atom, which reads what they read through `get`:
      // its first build is the reading the seat draws from, and each later one is
      // something it read moving, or `reread`. A build's signal aborts as the next one
      // replaces it, or as the seat ends. A reading that throws is the widget's failure,
      // and the seat keeps the last that didn't.
      let unwatch = () => {};
      let reread = () => {};
      // Linked before the first reading, which reads the author's children through it
      // (`authoredChildren`).
      const link: SeatLink = {
        places,
        source,
        live: (placed as Placing).live,
        changed: offer,
        reread: () => reread(),
        stands: () => {},
      };
      seatOf.set(this, link);
      if (inputs) {
        const registry = documentRuntime.registry;
        let reading: AbortController | null = null;
        let ended = false;
        const inputsAtom = Atom.make((get): InputResult => {
          const built = (reading = new AbortController());
          get.addFinalizer(() => built.abort());
          try {
            return {
              ok: true,
              value: inputs(this, { get, reread, signal: built.signal }) as Record<
                string,
                unknown
              >,
            };
          } catch (error) {
            return { ok: false, error };
          }
        });
        reread = () => {
          if (!ended) registry.refresh(inputsAtom);
        };
        // A reading the element makes once the tree took it out, before its seat ends,
        // reads an element that stands nowhere, so its failure is no one's.
        // A reading whose fields hold the very values of the last (`sameFields`) moves
        // nothing, though a good one ends the failure a reading before it showed. A
        // deeper comparison would walk whatever an input holds, at every reading.
        const read = (result: InputResult) => {
          if (ended) return;
          if (!result.ok) return this.isConnected && failSoft(this, result.error);
          if (!this.#failed) this.#mended();
          if (inputsRead?.ok && sameFields(result.value, inputsRead.value)) return;
          // The nodes it read compare as themselves in the widget's props, as a chrome
          // view's do (`markInputNodes`).
          if (result.ok) markInputNodes(result.value);
          inputsRead = result;
          offer();
        };
        // A subscription builds the atom before it listens, so its listener hears only
        // the readings after the first, and one that starts again as the element comes
        // back reads the reading standing then.
        let unsubscribe: (() => void) | null = registry.subscribe(inputsAtom, read);
        const stop = () => {
          unsubscribe?.();
          unsubscribe = null;
          reading?.abort();
        };
        link.stands = (here) => {
          if (!here) return stop();
          if (ended || unsubscribe) return;
          unsubscribe = registry.subscribe(inputsAtom, read);
          read(registry.get(inputsAtom));
        };
        unwatch = () => {
          ended = true;
          stop();
        };
        const first = registry.get(inputsAtom);
        if (!first.ok) failSoft(this, first.error);
        else {
          markInputNodes(first.value);
          inputsRead = first;
          this.#mended();
        }
      }
      const seat = {
        given: current(),
        give: null as ((given: Given) => void) | null,
        claimed: false,
        over: false,
        start: (give: (given: Given) => void) => {
          seat.give = give;
          give(seat.given);
          if (!waiting.length) return;
          const drawn = keeper.drawn();
          for (const announced of waiting.splice(0)) announced.resolve(drawn);
        },
        // A seat ends once: as the next one begins (`#begin`), and again as the
        // subscription that claimed it closes, which must leave the next one alone.
        end: () => {
          if (seat.over) return;
          seat.over = true;
          if (this.#seat === seat) this.#seat = null;
          if (seatOf.get(this) === link) seatOf.delete(this);
          // A draw announced for a start that won't come is no draw to wait for.
          for (const announced of waiting.splice(0)) announced.resolve();
          unwatch();
          keeper.cancel();
          if (this.#keeper === keeper) this.#keeper = null;
          committedOf.delete(this);
          // Rescue any seated comment composer or live reply editors before the box
          // leaves so focus, caret and unsent words survive synchronously.
          mounted()?.releaseThreadSeats?.(box);
          const own = this as unknown as Record<PropertyKey, unknown>;
          for (const key of declaredOn.get(this)?.keys() ?? []) own[key] = undefined;
          declaredOn.delete(this);
          this.#emit = undefined;
        },
      };
      this.#seat = seat;
      // The seat's first draw is announced once the draw that makes the seat has run,
      // so the host's pass and the page's presentation wait for it.
      const first = keeper.drawn();
      queueMicrotask(() => {
        if (this.#seat === seat) this.dispatchEvent(new PendingTaskEvent(first));
      });
      return seat;
    }

    // Sends a message from a writable member or method through `MemberSets`, or holds
    // it until `MemberSets` stands.
    #send(message: Msg) {
      if (this.#failed) return;
      if (!this.#emit) this.#held.push(message);
      else {
        this.#emit(message);
        // A message can redraw the view though its update keeps the Model, as
        // a Command it starts does for a view that asks `isRunning`, or fail it.
        this.#redraws();
      }
    }

    // `MemberSets` standing, or gone.
    [memberSets](emit: ((message: Msg) => void) | undefined) {
      this.#emit = emit;
      if (!emit) return;
      const held = this.#failed ? [] : this.#held;
      this.#held = [];
      for (const message of held) emit(message);
      if (held.length) this.#redraws();
    }

    // The draw a set starts, announced as it is made, so the host's pass that made the
    // set waits for it, with the user's place kept across it (Focus, above).
    #redraws() {
      const keeper = this.#keeper;
      if (!keeper) return;
      const drawn = keeper.drawn();
      if (this.#announced) return;
      this.#announced = true;
      queueMicrotask(() => (this.#announced = false));
      this.dispatchEvent(new PendingTaskEvent(drawn));
    }

    // The component's failure.
    // Effect UI calls it each time it draws the failed component's fallback, as where a
    // revision gives it new props, so the failure is reported once.
    [fell](cause: unknown) {
      if (this.#failed) return;
      this.#failed = true;
      queueMicrotask(() => {
        if (this.#failed) failSoft(this, Cause.squash(cause as Cause.Cause<unknown>));
      });
    }

    // What the `Members` owner collected. It notes where an output, a member with
    // neither `set` nor `kept`, gives another value than the report before, for
    // `#sayMoved`. A kept member that gives another value is kept, an entry at a time
    // where it gives a record (state/tab-store.js), except in the report of the seat's
    // first draw (Members, above). A value JSON can't hold is the widget's failure.
    [collected](reports: ReadonlyArray<Record<string, unknown>>) {
      if (reports.length === 0) return;
      const keeps = this.#reported;
      this.#reported = true;
      try {
        const record = Object.assign({}, ...reports) as Record<string, unknown>;
        for (const [name, { set, kept }] of named) {
          const was = this.#values.get(name);
          const now = share(was, record[name]);
          if (now === was) continue;
          this.#values.set(name, now);
          this.#moved ||= !set && !kept;
          if (!kept || !keeps || now === undefined) continue;
          // An entry equal to the one the tab holds is that one, and is not written.
          const held = this.#tab.get(name);
          const next = share(held, now);
          if (next !== held) keepMember(this, name, held, next);
          this.#tab.set(name, now);
        }
      } catch (error) {
        failSoft(this, error);
      }
      // What the first draw reported is said once the seat stands.
      if (keeps) this.#sayMoved();
      else queueMicrotask(() => this.#sayMoved());
    }

    // Says `change` once for the outputs that moved since the element last said it.
    #sayMoved() {
      if (!this.#moved) return;
      this.#moved = false;
      this.dispatchEvent(new Event("change"));
    }

    #mended() {
      this.#failure?.remove();
      this.#failure = undefined;
    }

    // An event the component emitted, said on the element past the flush that reports
    // the members (Members, above).
    [said](event: { _tag: string }) {
      const say = () =>
        this.dispatchEvent(
          new CustomEvent(event._tag.toLowerCase(), {
            detail: event,
            bubbles: true,
            composed: true,
          }),
        );
      if (reported) queueMicrotask(say);
      else say();
    }
  };
  Object.assign(Widget, statics);

  // A tree of the element's own, drawn in a box put before the author's children, which
  // stay the element's: whoever drew them, as another widget's view draws the members of
  // a tab strip it holds, keeps them. A view that places them places the nodes as they
  // stand (`Placing.live`), and they come back to the element, in their order, as the
  // tree closes.
  const mountOwnTree = (element: InstanceType<typeof Widget>) => {
    const scope = Scope.makeUnsafe();
    const live = places ? [...element.childNodes].filter(authoredNode) : undefined;
    // The view's props hold them, which compare each node as itself (`markInputNodes`).
    if (live) markInputNodes(live);
    const source = sourceElement(element);
    const own = document.createElement("div");
    own.setAttribute("data-lf-gen", "1");
    own.setAttribute("data-lf-seat", "");
    own.style.display = "contents";
    own.style.setProperty("--lf-full-height", "inherit");
    element.prepend(own);
    elementOf.set(own, element);
    putBox(own);
    const placed: Placing = live ? { keys: [], all: false, live } : NONE_PLACED;
    Effect.runSync(
      mountRoot(SeatSets as never, { element, box: own, source, placed }, own, {
        key: `${tag}:${++trees}`,
      }).pipe(Scope.provide(scope)) as Effect.Effect<unknown>,
    );
    return {
      close: () => {
        void Effect.runFork(
          Scope.close(scope, Exit.void).pipe(
            Effect.andThen(
              Effect.sync(() => {
                own.remove();
                if (live) element.append(...live);
              }),
            ),
          ),
        );
      },
    };
  };
  // Defined last: an element already in the document draws as the tag is defined.
  customElements.define(tag, Widget);
}
