/* Pure UI state machine and document-scoped Effect Atom store for the floating panel
   (`floating-panel.ts`, `panel-view.ts`, `queue-controller.ts`, `threads-controller.ts`,
   `menu-controller.ts`, `panel-keyboard-controller.ts`).

   Owns the reactive panel UI state fields that both component gestures and external
   callers (Go-to doors, Escape rung, history traversal, thread reveal, the thread's
   head) read and decide: `trail`, `openingId`, `query` (with `queryEdit`, which
   counts its changes), `searching`, `queueTab`, `threadExpanded`, `fieldExpanded`,
   `unfolded`, and the opening-scoped fields `unreadSeat` and `openItem` (reset
   automatically whenever `openingId` advances); and `copyRefused`, whether the clipboard
   refused a copy (`menu-controller.ts`).

   - `reducePanel(state, action)` is pure and publishes one coherent state per action:
     preserving parent `PanelRoute` object identity (for `places.get(parent)` and On Me
     seating), preserving the empty `trail` reference on no-op closes, allocating a new
     `unfolded` Set on change, advancing `openingId` iff the top route key changes, and
     resetting opening-scoped fields when `openingId` advances.
   - `createPanelStore(doc)` holds `PanelUiState` in one state atom (`createStateAtom`)
     inside `documentRuntimeFor(doc).registry` (so resetting the registry resets it
     cleanly), exposing `atom`, `trailAtom`, `peek()`, and `dispatch()`. */
import { Atom, Option } from "/vendor/effect-ui.js";
import { documentRuntimeFor } from "../base/effect-runtime.js";
import { type AtomRead, createStateAtom } from "../base/state-atom.js";
import type { ThreadDrawn } from "../records/thread/destination.js";
import {
  panelRouteKey,
  panelRouteOver,
  pathToRoute,
  type PanelRoute,
  type QueueTab,
} from "./panel-routes.js";

export interface PanelUiState {
  readonly trail: readonly PanelRoute[];
  readonly openingId: number;
  readonly query: string;
  readonly queryEdit: number;
  readonly searching: boolean;
  readonly queueTab: QueueTab;
  readonly threadExpanded: boolean;
  readonly fieldExpanded: boolean;
  readonly unfolded: ReadonlySet<string>;
  // Whether this opening of a thread offers Next unread (records/thread/card.js,
  // `OfferedUnread`).
  readonly unreadSeat: boolean;
  readonly openItem: string | null;
  readonly copyRefused: boolean;
  readonly threadsSettle: { readonly gen: number; readonly keys: readonly string[] };
}

export type PanelAction =
  | { readonly _tag: "Open"; readonly route: PanelRoute; readonly replace?: boolean }
  | { readonly _tag: "Back" }
  | { readonly _tag: "Close" }
  | { readonly _tag: "ClearRow" }
  | { readonly _tag: "SetRest"; readonly rest: string }
  | { readonly _tag: "ReplaceErrors"; readonly id: number | null }
  | { readonly _tag: "SetQuery"; readonly query: string }
  | { readonly _tag: "OpenThreadsSearch" }
  | { readonly _tag: "CloseThreadsSearch" }
  | { readonly _tag: "SelectQueueTab"; readonly tab: QueueTab }
  | { readonly _tag: "ToggleExpand" }
  | { readonly _tag: "ClearFieldExpanded" }
  | { readonly _tag: "ToggleFoldGroup"; readonly key: string }
  | {
      readonly _tag: "SettleThreads";
      readonly keys: readonly string[];
      readonly unfoldResolved?: boolean;
    }
  | { readonly _tag: "OfferUnread"; readonly openingId: number }
  | { readonly _tag: "ToggleOpenItem"; readonly key: string }
  | { readonly _tag: "SetOpenItem"; readonly key: string | null }
  | { readonly _tag: "RefuseCopy" };

const EMPTY_TRAIL: readonly PanelRoute[] = Object.freeze([]);
const EMPTY_UNFOLDED: ReadonlySet<string> = new Set();
const EMPTY_KEYS: readonly string[] = Object.freeze([]);

export const INITIAL_PANEL_STATE: PanelUiState = Object.freeze({
  trail: EMPTY_TRAIL,
  openingId: 1,
  query: "",
  queryEdit: 0,
  searching: false,
  queueTab: "you",
  threadExpanded: false,
  fieldExpanded: false,
  unfolded: EMPTY_UNFOLDED,
  unreadSeat: false,
  openItem: null,
  copyRefused: false,
  threadsSettle: Object.freeze({ gen: 0, keys: EMPTY_KEYS }),
});

// A list search's highlighted row holds only until the query next changes, even back to
// words it held before, so each change counts (panel-view.ts, `activeSearchKey`).
const withQuery = (state: PanelUiState, query: string): PanelUiState =>
  query === state.query ? state : { ...state, query, queryEdit: state.queryEdit + 1 };

function withTrail(
  state: PanelUiState,
  nextTrail: readonly PanelRoute[],
  overrides: Partial<
    Pick<PanelUiState, "searching" | "threadExpanded" | "fieldExpanded" | "unfolded">
  > = {},
): PanelUiState {
  const trail =
    nextTrail.length === 0
      ? state.trail.length === 0
        ? state.trail
        : EMPTY_TRAIL
      : nextTrail;
  const before = state.trail.at(-1);
  const after = trail.at(-1);
  const keyChanged =
    (before ? panelRouteKey(before) : null) !== (after ? panelRouteKey(after) : null);
  const openingId = keyChanged ? state.openingId + 1 : state.openingId;
  // Threads' search lasts while Threads stands in the trail (including a thread opened over it).
  const searching =
    overrides.searching !== undefined
      ? overrides.searching
      : trail.some((level) => level.view === "threads")
        ? state.searching
        : false;
  const threadExpanded =
    overrides.threadExpanded !== undefined
      ? overrides.threadExpanded
      : after
        ? state.threadExpanded
        : false;
  const fieldExpanded = overrides.fieldExpanded ?? state.fieldExpanded;
  const unfolded = overrides.unfolded ?? state.unfolded;
  const unreadSeat = keyChanged ? false : state.unreadSeat;
  const openItem = keyChanged ? null : state.openItem;
  const threadsSettle =
    keyChanged && state.threadsSettle.keys.length
      ? { gen: state.threadsSettle.gen, keys: EMPTY_KEYS }
      : state.threadsSettle;

  if (
    trail === state.trail &&
    openingId === state.openingId &&
    searching === state.searching &&
    threadExpanded === state.threadExpanded &&
    fieldExpanded === state.fieldExpanded &&
    unfolded === state.unfolded &&
    unreadSeat === state.unreadSeat &&
    openItem === state.openItem &&
    threadsSettle === state.threadsSettle
  ) {
    return state;
  }
  return {
    ...state,
    trail,
    openingId,
    searching,
    threadExpanded,
    fieldExpanded,
    unfolded,
    unreadSeat,
    openItem,
    threadsSettle,
  };
}

/** Pure transition function for floating-panel UI state. Returns the previous `state`
 *  reference unchanged on no-op actions. */
export function reducePanel(state: PanelUiState, action: PanelAction): PanelUiState {
  switch (action._tag) {
    case "Open": {
      const { route, replace = false } = action;
      const before = state.trail.at(-1);
      let nextTrail: readonly PanelRoute[] =
        replace && before
          ? [...state.trail.slice(0, -1), route]
          : before && panelRouteOver(route)?.some((view) => view === before.view)
            ? [before, route]
            : pathToRoute(route);
      if (replace && nextTrail.length === 1) nextTrail = pathToRoute(route);
      return withTrail(state, nextTrail);
    }
    case "Back":
      if (state.trail.length === 0) return state;
      return withTrail(
        state,
        state.trail.length === 1 ? EMPTY_TRAIL : state.trail.slice(0, -1),
      );
    case "Close":
      return withTrail(state, EMPTY_TRAIL, {
        searching: false,
        threadExpanded: false,
        unfolded: state.unfolded.size === 0 ? state.unfolded : EMPTY_UNFOLDED,
      });
    case "ClearRow":
      return withTrail(state, EMPTY_TRAIL, {
        searching: false,
        threadExpanded: false,
      });
    case "SetRest":
      return withTrail(state, EMPTY_TRAIL, {
        searching: false,
        threadExpanded: false,
        fieldExpanded: action.rest === "mark" ? false : state.fieldExpanded,
      });
    case "ReplaceErrors": {
      const top = state.trail.at(-1);
      if (top?.view !== "errors") return state;
      const nextErrors =
        action.id === null ? [] : top.errors.filter((error) => error.id !== action.id);
      const nextTrail = [
        ...state.trail.slice(0, -1),
        { view: "errors" as const, errors: nextErrors },
      ];
      return withTrail(state, nextTrail);
    }
    case "SetQuery":
      return withQuery(state, action.query);
    case "OpenThreadsSearch":
      return state.searching ? state : { ...withQuery(state, ""), searching: true };
    case "CloseThreadsSearch":
      return !state.searching && state.query === ""
        ? state
        : { ...withQuery(state, ""), searching: false };
    case "SelectQueueTab":
      return action.tab === state.queueTab
        ? state
        : { ...state, queueTab: action.tab, openItem: null };
    case "ToggleExpand": {
      const top = state.trail.at(-1);
      return top?.view === "thread"
        ? { ...state, threadExpanded: !state.threadExpanded }
        : { ...state, fieldExpanded: !state.fieldExpanded };
    }
    case "ClearFieldExpanded":
      return state.fieldExpanded ? { ...state, fieldExpanded: false } : state;
    case "ToggleFoldGroup": {
      const next = new Set(state.unfolded);
      if (!next.delete(action.key)) next.add(action.key);
      return { ...state, unfolded: next };
    }
    case "SettleThreads": {
      let unfolded = state.unfolded;
      if (action.unfoldResolved && !unfolded.has("resolved")) {
        const next = new Set(unfolded);
        next.add("resolved");
        unfolded = next;
      }
      return {
        ...state,
        unfolded,
        threadsSettle: { gen: state.threadsSettle.gen + 1, keys: action.keys },
      };
    }
    case "OfferUnread":
      return action.openingId !== state.openingId || state.unreadSeat
        ? state
        : { ...state, unreadSeat: true };
    case "ToggleOpenItem":
      if (state.trail.at(-1)?.view !== "queue") return state;
      return {
        ...state,
        openItem: state.openItem === action.key ? null : action.key,
      };
    case "SetOpenItem":
      if (action.key !== null && state.trail.at(-1)?.view !== "queue") return state;
      return action.key === state.openItem ? state : { ...state, openItem: action.key };
    case "RefuseCopy":
      return state.copyRefused ? state : { ...state, copyRefused: true };
  }
}

export interface PanelDispatchResult {
  readonly prev: PanelUiState;
  readonly next: PanelUiState;
  readonly changed: boolean;
}

export interface PanelStore {
  readonly atom: Atom.Atom<PanelUiState>;
  readonly trailAtom: Atom.Atom<readonly PanelRoute[]>;
  /** The state, without following it. */
  peek(): PanelUiState;
  dispatch(action: PanelAction): PanelDispatchResult;
}

// The reading of where the open thread is drawn, as the panel takes it
// (records/thread/destination.js): where it is drawn, the move away from the primary
// the page has taken on (`handedOn`), and whether the panel is the primary reader.
export type PanelReading = Readonly<{
  drawn: ThreadDrawn | null;
  handedOn: ThreadDrawn | null;
  primary: boolean;
}>;

// What the panel shows, composed from what its own acts left (`acted`) and the reading,
// with what it showed before.
type Shown = Readonly<{
  acted: PanelUiState;
  reading: PanelReading;
  state: PanelUiState;
}>;
const shownOver = (
  acted: PanelUiState,
  reading: PanelReading,
  before: Shown | null,
): Shown => {
  if (before?.acted === acted && before.reading === reading) return before;
  // An act that left the trail as it was keeps the thread standing over it.
  let state =
    before === null || before.acted === acted
      ? (before?.state ?? acted)
      : acted.trail === before.acted.trail
        ? { ...acted, trail: before.state.trail }
        : acted;
  const standing = state.trail.at(-1)?.thread ?? null;
  // The thread the panel's view shows while the panel is the primary reader: the one the
  // reading puts in the primary, or the one it shows that the reading has moved to the
  // page, until the user has landed on the page's drawing of it, so the view they are in
  // goes only once they have left it. A thread closed, or one the reading no longer
  // holds, as a refused send's or an undone comment's, leaves the view nothing to draw.
  const { drawn, handedOn, primary } = reading;
  const thread =
    primary &&
    drawn &&
    (drawn.at === "primary" || (drawn.key === standing && handedOn !== drawn))
      ? drawn.key
      : null;
  // The thread arriving opens over the list it is chosen from, and the one going takes
  // the lists it stood over with it, as closing the view does.
  if (thread !== standing)
    state = thread
      ? reducePanel(state, { _tag: "Open", route: { view: "thread", thread } })
      : standing
        ? reducePanel(state, { _tag: "Close" })
        : state;
  return { acted, reading, state };
};

/** Creates the floating panel's document-scoped Effect Atom store in `doc`'s shared
 *  `AtomRegistry`. Its trail holds the lists the panel's own acts open; the thread whose
 *  view stands over them is the one `reading` puts there (`shownOver`), which the store's
 *  state shows over the lists as an `Open` of it would, and whose going closes them as a
 *  `Close` would. An act that takes the thread's view away lets go of it (`letGo`)
 *  before it stands the lists it leaves. */
export function createPanelStore(
  doc: Document,
  {
    reading,
    letGo,
  }: {
    reading: (get: AtomRead) => PanelReading;
    letGo: (key: string) => void;
  },
): PanelStore {
  const { registry } = documentRuntimeFor(doc);
  const acted = createStateAtom(INITIAL_PANEL_STATE, { registry });
  const readingAtom = Atom.make(reading).pipe(
    Atom.withEquality<PanelReading>(
      (a, b) =>
        a.drawn === b.drawn && a.handedOn === b.handedOn && a.primary === b.primary,
    ),
  );
  const shownAtom = Atom.make((get) =>
    shownOver(get(acted.atom), get(readingAtom), Option.getOrNull(get.self<Shown>())),
  ).pipe(Atom.keepAlive);
  const atom = Atom.make((get) => get(shownAtom).state);
  // Composed again from what it showed last, since inside an `Atom.batch` a derived
  // atom keeps the value it held before the batch while its parents change.
  const peek = () => {
    const before = registry.get(shownAtom);
    return shownOver(acted.peek(), before.reading, before).state;
  };
  const dispatch = (action: PanelAction): PanelDispatchResult => {
    const prev = peek();
    const next = reducePanel(prev, action);
    if (next === prev) return { prev, next, changed: false };
    const standing = prev.trail.at(-1)?.thread;
    const lists = next.trail.at(-1)?.thread
      ? next.trail === prev.trail
        ? acted.peek().trail
        : next.trail.slice(0, -1)
      : next.trail;
    // One change: a reader of the state never sees the thread gone before the lists the
    // act leaves stand.
    Atom.batch(() => {
      if (standing && next.trail.at(-1)?.thread !== standing) letGo(standing);
      acted.set({ ...next, trail: lists });
    });
    return { prev, next: peek(), changed: true };
  };
  return {
    atom,
    trailAtom: Atom.make((get) => get(atom).trail),
    peek,
    dispatch,
  };
}
