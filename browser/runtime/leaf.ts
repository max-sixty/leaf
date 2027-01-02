/* The public Leaf runtime API (`/runtime/leaf.js`) for page scripts and widgets.

   The runtime tree is not the set of importers: package widget modules reach this file
   over HTTP from the served page, as `/runtime/leaf.js`. What only the render check's
   probes read belongs in `check-api.js` instead.

   Every export is supported for independent and bundled packages alike, and
   `references/extending-leaf.md` sends their authors here: the comment beside an export,
   or its owner's, says what it does. Kernel widgets import private capabilities from
   their owners rather than lending them through this surface.

   Stateless web code that reaches none of Leaf's is no part of this surface: it is the
   public library's (`lib/`; `browser/runtime/AGENTS.md`, "The public library").

   Each export is a name every package author learns, so one joins this file only after
   the questions in `packages/AGENTS.md`, "A widget's need of Leaf".

   A reader of what Leaf knows takes `get` first (inside a `Component` query or atom
   reader) and reads through it what it reads of Leaf's state and `Source`, so the widget
   follows only what the reading read. Inside an Effect `Command` or `Mount`, a one-shot
   read uses `AtomRegistry.AtomRegistry` (`registry.get`); imperative code outside Effect
   passes `readAtom` in `get`'s place. Its owner's form without `get` is the runtime's
   own. */
import type { View } from "effect/ui";
import {
  AtomRegistry,
  Cause,
  Command as UiCommand,
  Component,
  Effect,
  Exit,
  Fiber,
  Html,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
} from "/vendor/effect-ui.js";
import type { ThreadCards } from "./annotations/thread-widgets.js";
import {
  captureDocumentBoundary,
  documentCapability,
} from "./base/document-context.js";
import { objectIds } from "./base/ids.js";
import type { SampleHost, SampleMountOptions } from "./base/sample-protocol.js";
import { widgetAt } from "./base/widget-roots.js";
import { focusDestination } from "./dom/focus.js";
import { growthIsSeen, whenChanges } from "./dom/geometry.js";
import { ariaKeys } from "./dom/keyboard/bindings.js";
import { KEY_SCOPE } from "./dom/keyboard/key-location.js";
import type { KeyRow } from "./dom/keyboard/key-reading.js";
import { KeyScopeRows } from "./dom/keyboard/key-scopes.js";
import { ScopeKeys, type ScopeKeysParts } from "./dom/keyboard/shown-keys.js";
import { retainUserIntent } from "./dom/user-intent.js";
import { revealThen } from "./dom/widget-elements.js";
import type { InputReading as Reading } from "./host/data.js";
import {
  RecordAction,
  type LeafServices,
  type PressMark,
} from "./host/leaf-services.js";
import { contents, objectRef, strictRef } from "./lib/effect-helpers.js";
import { inlineText, type Inline } from "./lib/inline.js";
import { PendingTaskEvent } from "./lib/pending-task.js";
import { layoutChanged } from "./lib/widget-events.js";
import type { AuthoredRequirements } from "./readings/authored-tree.js";
import { highlightCode as highlightCodeWith } from "./readings/code-highlighting.js";
import { deferredArrival } from "./readings/presentation.js";
import { holdPlace as holdReadingPlace } from "./readings/user-place.js";
import {
  FailureBeside,
  failWidget,
  Leaf,
  widgetProps,
} from "./readings/widget-primitives.js";
import type { WidgetField } from "./records/comment-field.js";
import { AnswerDigits } from "./records/questions/digits.js";
import { growthMovesReading } from "./records/thread/deferred-updates.js";
import { viewMembers } from "./records/views.js";
import { runtimeAtoms } from "./state/context.js";
import { questionScope } from "./state/work/source.js";
import { PresentCopy as presentCopy } from "./transport/copy-control.js";
import type { ActionOf, StateOf } from "../types/domain.js";

// ---------- Commands, Host Primitives, and Reactive Atoms ----------

export {
  Announce,
  AnswerQuestion,
  ComposeThread,
  FetchFromConnection,
  Generate,
  Invoke,
  Navigate,
  OpenThread,
  ReadFile,
  RecordAction,
  SaveFile,
  ThreadAction,
  UndoAction,
} from "./host/leaf-services.js";
export { renderHost, Leaf, srOnly, widgetProps } from "./readings/widget-primitives.js";
export type { WidgetMeta } from "./state/widget-output.js";
export { PageSearch } from "./annotations/composing/page-search.js";
export { Clock } from "./state/clock.js";
export { Kept } from "./state/storage.js";
export { Draft } from "./records/draft-delivery.js";
export { AgentName, PageHistory } from "./state/semantic-state.js";
export { LivePages } from "./host/live-pages.js";
export { renderSource, SourceNodes, sourceText } from "./readings/authored-tree.js";
export { markdownSource } from "./records/page-markdown.js";
export { SourceElementRef } from "./readings/widget-host-feature.js";
export type { DataOrigin, WidgetState } from "../types/domain.js";
export { itemMarks } from "./records/projection/data.js";

// ---------- Threads ----------

export {
  PrimaryThreadView,
  readThreads,
  ThreadCards,
  ThreadMark,
  ThreadPart,
  Threads,
  type PrimaryEvent,
} from "./annotations/thread-widgets.js";

// ---------- Page Readings and DOM Helpers ----------

export { frameFor } from "./dom/arrivals.js";
// What code outside a widget's `reads` passes in `get`'s place: it reads once and follows
// nothing (the header).
export { readAtom } from "./base/state-atom.js";
export { mountShadowRoot } from "./shadow-root.js";
export { heldSecret, onUserInput } from "./dom/user-inputs.js";
export { retainUserIntent };
export { langForPath } from "./state/registry.js";
// `replaceEntry(url)`: renames the entry the user is on to `url`, keeping where they were
// on it, as a widget that names what it shows in the address does (Fleet's `?page=`).
// It waits for a navigation under way, and writes nothing where nothing would change.
export const replaceEntry = (url?: string | URL | null | undefined, state?: unknown) =>
  documentCapability("replaceEntry")(url, state);

// `elementById(get, address, from)`: the element an address names on the page as it
// stands, including one only the page draws, which has no Source. A widget that follows
// what holds an id reads the Source with `sourceById(get, id, scope)` and
// `readPageSource(get)`.
export { elementNamed as elementById } from "./readings/anchor-resolution.js";
export { sourceNodeById as sourceById } from "./state/widget-output.js";
export {
  readPageSource,
  type SourceElement,
  type SourceNode,
} from "./state/page-source.js";
// `nameOf(get, thing)`: the name Leaf gives an element, the page, a thread or a
// question, preserving safe inline markup (`lib/inline.js`).
export { nameOf } from "./panel/names.js";
// `anchorLabel(get, anchor, about)`: the name Threads, the margin, and reactions give a
// comment's anchor, preserving safe inline markup (`lib/inline.js`).
export { anchorLabelWith as anchorLabel } from "./records/thread/messages.js";
export { shownWindow } from "./dom/geometry.js";
// `alreadyShown`: whether `element` is already in view within the visible band,
// accounting for sticky headers, enclosing scroll panes, and floating chrome.
export { alreadyShown, scrollIntoView } from "./readings/landing-scroll.js";
// Holding what the reader reads across one change the browser's scroll anchoring
// can't keep still, such as one hiding what it anchors.
export function holdPlace(
  column: Element,
  standIn?: (node: Element) => Element | null | undefined,
) {
  return holdReadingPlace(column, standIn, documentCapability("flushLayout"));
}
// Hearing each move of the user's current location with its cause
// (`onLocationChange`), following the primary pointer's press (`onPress`), and hearing
// a press that lands away from a surface (`onPressAway`).
export { onLocationChange } from "./dom/focus.js";
export { onPress, onPressAway } from "./dom/press.js";
// `Work` and `readWork(get, region?)`: the page's questions and tasks, or those a region
// of it holds by the rule every count and walk of them reads, with whether the region's
// markup asks the user something.
export { readWork, Work } from "./records/work/place.js";
export { authoredPage, comparisonChanges } from "./features/version.js";
// The comment box's field, on the draft Leaf keeps for a widget's verb (`Draft`): it
// saves typed words to the verb's draft automatically, emits `attempt` on send, and Leaf
// keeps the editing, the errors over the box and the keys that send it.
export { WidgetField } from "./records/comment-field.js";
export { rowWalk, WalkStop } from "./records/walk-position.js";
export { scopedMediaUrl } from "./records/media.js";
export {
  asReadingRegion,
  ReadingRegions,
  scrollerFor,
} from "./readings/reading-regions.js";
// `phrasing` reads only an element's tag and the layer's registry, so it takes no `get`.
export {
  contentLabel,
  phrasing,
  passageText,
  sourceInline,
} from "./readings/passages.js";
// `drawnFrom(element)`: the authored Source element Leaf drew `element` from, or null.
export { drawnFrom } from "./base/ui-marks.js";
export { boundFile } from "./host/file-api.js";
export { backgroundFlash, motion } from "./dom/motion.js";
// A package's route past presentation declares the arrival so a widget cannot defer
// without the page knowing: `afterPresentation` waits for presentation and runs its
// callback, which may return work the widget has already started (counted from its call).
// `whenNear(node, start)` starts work once the reader nears `node`, as painting a file far
// down a patch, and starts it all for a check that reads the whole page.
export { afterPresentation, whenNear } from "./readings/presentation.js";
// Attach clipboard feedback to the button a widget drew for its current value, named by
// `noun` in what Leaf says once pressed ("Code copied"). A function reads the value from
// the pressed button, for words a page's script writes.
export function PresentCopy({
  value,
  noun,
}: {
  value: string | ((button: HTMLButtonElement) => string);
  noun: string;
}) {
  return presentCopy({
    ...(typeof value === "string" ? { value } : { beforeCopy: value }),
    noun,
  });
}
export const highlightCode = (root: Document | DocumentFragment | Element) =>
  highlightCodeWith(root, (err, context) =>
    documentCapability("reportPageError")(err, context),
  );
export { aimedAt } from "./dom/widget-elements.js";
/** Open what holds `element` closed, such as a fold or a tab, as Leaf's own travel does,
 *  then run `go`: at once, or where a widget has yet to draw what it opened, once it has,
 *  unless the user has done something else by then. */
export function reveal(element: Element, go: () => void) {
  void revealThen(element, retainUserIntent(), go);
}
// The CodeMirror view class Leaf's own editors use, built over the CodeMirror module
// the caller imported, so CodeMirror stays off a page's opening; the runtime loads it once
// the page has presented.
export { leafEditorView } from "./annotations/editor-view.js";

const CLOSED = "Cannot mount sample on a closed document";

// Render a declared template or a generated document as an isolated live Leaf page.
// The returned host owns readiness, the frame's height, Reset and disposal
// (live-samples.md), until `options.signal` aborts. A block's frame the reader sees as
// it mounts announces drawing under way (lib/pending-task.js) in the caller's stack
// before the first wait so presentation or the gesture that revealed it owns its fit.
export async function mountSample(
  frame: HTMLIFrameElement,
  options: SampleMountOptions,
): Promise<SampleHost> {
  options.signal.throwIfAborted();
  const boundary = captureDocumentBoundary(frame.ownerDocument ?? document);
  if (!boundary) throw new Error(CLOSED);
  const exit = await Effect.runPromise(
    Effect.forkIn(
      Effect.suspend(() => {
        const landing =
          !options.window && growthIsSeen(frame) ? Promise.withResolvers<void>() : null;
        if (landing) frame.dispatchEvent(new PendingTaskEvent(landing.promise));
        return Effect.gen(function* () {
          // The page counts the sample's arrival from here; the host counts it once it starts.
          const run = Effect.runPromiseWith(yield* Effect.context<never>());
          const runtime = yield* Effect.promise(() =>
            deferredArrival(run(boundary.sampleRuntime)),
          );
          options.signal.throwIfAborted();
          return runtime.mountSample(frame, options, landing && landing.resolve);
        }).pipe(Effect.onError(() => Effect.sync(() => landing?.resolve())));
      }),
      boundary.scope,
      { startImmediately: true },
    ).pipe(Effect.flatMap(Fiber.await)),
  );
  options.signal.throwIfAborted();
  if (Exit.isFailure(exit))
    throw Cause.hasInterruptsOnly(exit.cause)
      ? new Error(CLOSED)
      : Cause.squash(exit.cause);
  return exit.value;
}

// The page node the user's current location stands for, through a margin entry or a
// thread card, as `lf-deck` asks whether the user is on its open card.
export { placeOf } from "./records/current-target.js";

// ---------- Public props schema & widget options ----------

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === "object";

/** The schema of a declared input's prop, `Schema.optional(InputReading<T>())`: the
 *  input's reading (host/data.js, `InputReading`), whose origin the widget draws on each
 *  item it shows from the value (`itemMarks`). */
export type InputReading<T = unknown> = Reading<T>;
export const InputReading = <T = unknown>() =>
  strictRef(
    (reading: unknown): reading is Reading<T> =>
      isRecord(reading) && "value" in reading && "origin" in reading,
  );

/** `widgetProps` and `RecordAction`, typed by a widget's verbs as `leaf package types`
 *  writes them from its declaration. */
export const widgetContract = <Verbs>() => ({
  props: {
    ...widgetProps,
    state: Schema.optional(objectRef<StateOf<Verbs>>()),
  },
  RecordAction: RecordAction as {
    readonly make: (args: ActionOf<Verbs>) => ReturnType<typeof RecordAction.make>;
    readonly withAdmission: (
      args: ActionOf<Verbs>,
    ) => ReturnType<typeof RecordAction.withAdmission>;
  },
});

// ---------- Focus Command ----------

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

// ---------- Declarations, HoldReading, viewsOf ----------

const DECLARED = ["lfFields", "lfParts"] as const;
type Declarations = Partial<Pick<HTMLElement, (typeof DECLARED)[number]>>;

// The widget whose view drew `at`: `at` itself where it is the widget's own `<tag>`.
const drawerOf = (at: Node | null): HTMLElement | undefined => {
  const owner = at && widgetAt(at);
  return owner instanceof HTMLElement ? owner : undefined;
};

/** State `declarations` on the widget whose view drew `node`, until cleanup or unmount. */
export function declare(node: Node, declarations: Declarations): () => void {
  const element = drawerOf(node);
  if (!element) throw new Error("declare: the node stands in no widget's drawing");
  for (const key of Reflect.ownKeys(declarations)) {
    if (!DECLARED.some((each) => each === key))
      throw new TypeError(`declare: Leaf reads no ${String(key)} off an element`);
  }
  Object.assign(element, declarations);
  layoutChanged(element);
  return () => {
    const stand = DECLARED.filter(
      (key) => declarations[key] && element[key] === declarations[key],
    );
    if (!stand.length) return;
    for (const key of stand) element[key] = undefined;
    layoutChanged(element);
  };
}

/** One command of a widget's keys, as the view knows it now (`withKeys`). */
export type RenderedRow<Msg> = {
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
  /** It answers the question the widget asks (`question`). Leaf gives it a digit
   *  (lib/keys.ts, `answerDigits`), which gives it wherever the
   *  user is in the question, the widget's thread and Questions' card included
   *  (state/work/source.ts, `questionScope`). Its own `keys` work where the view's `scope`
   *  stands. */
  readonly answer?: boolean | undefined;
};

/** A widget's keys: the heading `?` lists them under, and its commands. `at: "host"` puts
 *  them on the widget's own element, `<tag>`, so they work anywhere in the widget, its
 *  authored children included, wherever the view draws `withKeys`. */
export type RenderedKeys<Msg> = {
  readonly title: string | null;
  readonly rows: readonly RenderedRow<Msg>[];
  /** Which row of a list these keys are, as an element's own `key` says, where they
   *  stand around the row itself: a list that reorders keeps the row's nodes by it. */
  readonly key?: string | undefined;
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

/** Puts the name of a key scope on the widget's element, which Leaf draws with the rest
 *  of its attributes (`Leaf`). */
const HostKeyScope = Component.define({
  name: "HostKeyScope",
  props: Schema.Struct({ keyScope: Schema.String }),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    leaf: {
      provider: Leaf,
      optional: true,
      report: (_, { keyScope }) => ({ keyScope }),
    },
  },
}).logic({ init: () => null, update: {} });

const drawings = objectIds();
/** Names one drawing of a widget's keys. Each has a name of its own, whatever its title,
 *  so a key pressed in one row of a list never runs in a row drawn like it. */
const KeysName = Html.component({
  name: "KeysName",
  model: Schema.String,
  message: Schema.Never,
}).make({
  init: () => `widget:${drawings({})}`,
  update: {},
  parts: (_p, name) => ({ name }),
});

const keyRow = <Msg>(row: RenderedRow<Msg>): KeyRow => {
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
 *  Keys Leaf can't read, as two rows with one `id` or one key, cost those rows their keys
 *  and nothing of the drawing, and the agent hears of them (dom/keyboard/key-scopes.ts).
 *
 *  The keys report while the user is where the view's `scope` stands. A widget that asks
 *  a question (`question`, as `h.props.id` names it) gives its answers, the rows marked
 *  `answer`, their digits (records/questions/digits.ts), which report while the user is
 *  in the question's own scope, whose name Leaf puts on the widget's host and on each
 *  place that stands for the question (state/work/source.ts, `questionScope`). */
export function withKeys<
  Msg,
  V extends View.Input<Msg, any> | ReadonlyArray<View.Input<Msg, any>>,
>(
  h: Html.H<Msg>,
  { title, rows, at, key }: RenderedKeys<Msg>,
  view: (keys: WidgetKeys) => V,
) {
  const own = [title ?? "", ...(key === undefined ? [] : [key])].join(":");
  const pressed = {
    Pressed: ({ command }: { command: string }) =>
      rows.find(({ id }) => id === command)?.message as Msg,
  };
  // An answer with no message is one the browser gives itself.
  const answers = rows.filter(({ answer, message }) => answer && message !== undefined);
  const { id: asking, readonly } = (h.props ?? {}) as {
    readonly id?: string;
    readonly readonly?: boolean;
  };
  const question =
    answers.length && asking && !readonly ? questionScope(`widget:${asking}`) : null;
  return KeysName(h, {
    key: `keys:${own}`,
    // The keys stand around the widget's own drawing, so a failure there is the
    // widget's.
    fallback: failWidget,
    view: ({ name }) =>
      ScopeKeys(h, {
        fallback: failWidget,
        // The keys of the question's answers too, for a badge or a tooltip to show.
        props: {
          scope: name,
          ...(question && { answers: { scope: question, of: name } }),
        },
        view: (keys) =>
          contents(h, [
            KeyScopeRows(h, {
              key: "keys",
              fallback: failWidget,
              props: {
                scope: {
                  scope: name,
                  title,
                  stands: "around",
                  // An answer with no keys of its own stands in the question's scope alone.
                  rows: rows
                    .filter(({ answer, keys }) => !answer || keys?.length)
                    .map(keyRow),
                },
              },
              onEmit: pressed,
            }),
            at === "host" &&
              HostKeyScope(h, { key: "host", props: { keyScope: name } }),
            question &&
              AnswerDigits(h, {
                key: "digits",
                props: { question, of: name, title, answers: answers.map(keyRow) },
                onEmit: pressed,
              }),
            question &&
              HostKeyScope(h, { key: "question", props: { keyScope: question } }),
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
      }),
  });
}

/** Place in a widget's `view` to report view-derived status to its `Seat` through `Leaf`:
 *  - `busy`: while true, Leaf draws `aria-busy="true"` on `<tag>`, holds page
 *    presentation, and waits before marking bound data. Each keyed `Tell` with
 *    `busy: true` owns its own rendering hold (`id("busy")`), so concurrent work keeps
 *    separate preparation holds.
 *  - `failure`: shows the failure's `reason` in an error box after what the view draws
 *    (with optional `source` text), marks the widget failed, and tells the agent once
 *    for as long as the failure stands.
 *  - `outputs`: publishes declared widget outputs from `view` (including values derived
 *    from `h.reads`). */
export const Tell = Component.define({
  name: "leaf/Tell",
  props: Schema.Struct({
    busy: Schema.optional(Schema.Boolean),
    failure: Schema.optional(Schema.NullOr(FailureBeside)),
    outputs: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  }),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    leaf: {
      provider: Leaf,
      optional: true,
      report: (_model, { busy, failure, outputs }, id) => ({
        busy: busy ? id("busy") : undefined,
        failure,
        outputs,
      }),
    },
  },
}).logic({
  init: () => null,
  update: {},
});

type HolderViews = {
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
  const views = documentCapability("views");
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

type HeldReadingOptions<Args, T> = {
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

type HeldReadingState<T> = {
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

// ---------- `WidgetComponent` ----------

/** All requirements a widget component may declare: Leaf's provided services,
 *  the press of the `ThreadMark` it may draw (`PressMark`), the shared document
 *  `AtomRegistry`, any ancestor widget's `Component.SharedKey`, and what the parts Leaf
 *  offers a widget to draw ask: its field (`WidgetField`), its threads' cards
 *  (`ThreadCards`) and the authored nodes it draws, the seats of the widgets among them
 *  included (`AuthoredRequirements`). The document's root provides those parts' services
 *  and the seats' and Leaf's icon's Features, and a widget sees them as a component sees
 *  whatever its ancestors provide: Effect UI makes what a component provides "available
 *  to the component and its descendants" (`Component.provide`), and a seat is a Feature
 *  the root's tree renders, so its implementation runs with the tree's services as well
 *  as those its Layer was built with (`effect/src/ui/internal/kernel.ts`,
 *  `Context.merge(ctx, found.context)`). */
type WidgetRequirements =
  | LeafServices
  | PressMark
  | AtomRegistry.AtomRegistry
  | Component.Shared.Any
  | Component.Requirements<typeof WidgetField>
  | Component.Requirements<typeof ThreadCards>
  | AuthoredRequirements;

/** The default-export contract for a Leaf widget module:
 *  `export default MyWidget satisfies WidgetComponent`. */
export type WidgetComponent = Component.Mountable.Members<any, any, WidgetRequirements>;
