/* Pure UI state machine and document-scoped Effect Atom store for the floating panel
   (`floating-panel.ts`, `panel-view.ts`, `queue-controller.ts`, `threads-controller.ts`,
   `menu-controller.ts`, `panel-keyboard-controller.ts`).

   Owns the reactive panel UI state fields that both component gestures and external
   callers (Go-to doors, Escape rung, history traversal, thread reveal, the thread's
   head) read and decide: `trail`, `openingId`, `query` (with `queryEdit`, which
   counts its changes), `searching`, `queueTab`, `threadExpanded`, `fieldExpanded`,
   `unfolded`, and the opening-scoped field `openItem` (reset whenever `openingId`
   advances); `unreadSeatAt`, the opening that offers Next unread; and `copyRefused`,
   whether the clipboard refused a copy (`menu-controller.ts`).

   - `reducePanel(state, action)` is pure and publishes one coherent state per action:
     preserving parent `PanelRoute` object identity (for `places.get(parent)` and On Me
     seating), preserving the empty `trail` reference on no-op closes, allocating a new
     `unfolded` Set on change, advancing `openingId` iff the top route key changes, and
     resetting opening-scoped fields when `openingId` advances.
   - `composed(acted, reading)` is the state the panel shows: what its acts left, with
     the thread the reading of where the open thread is drawn puts in its view over
     its lists, and the view's `opening`.
   - `createPanelStore(doc, ...)` holds what the panel's acts leave in one state atom
     (`createStateAtom`) inside `documentRuntimeFor(doc).registry` (so resetting the
     registry resets it cleanly), exposing the composed state as `atom`, `trailAtom`
     and `peek()`, the acts as `dispatch()`, and a thread's arrival as `arrive()`. */
import { Atom } from "/vendor/effect-ui.js";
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
  // The opening of the view standing now (`openingId`, and the thread the view stands
  // for, `composed`), and the opening of a thread that offers Next unread
  // (`unreadSeatAt`; records/thread/card.js, `OfferedUnread`), so `unreadSeat` says
  // whether the one standing does.
  readonly opening: string;
  readonly unreadSeatAt: string | null;
  readonly unreadSeat: boolean;
  // The lists the view of the thread `under.thread` stands over, which its way back
  // returns to, from as it arrived (`createPanelStore`, `arrive`), with the move the
  // page had taken on as it arrived (`since`); and the reading of the thread the
  // panel's own act let go of last (`left`).
  readonly under: {
    readonly thread: string;
    readonly lists: readonly PanelRoute[];
    readonly since: ThreadDrawn | null;
  } | null;
  readonly left: ThreadDrawn | null;
  readonly openItem: string | null;
  readonly copyRefused: boolean;
  // The threads Threads' notice settled into the list (`keys`), counted by `gen`, and
  // whether the press carried the user into the list (`carried`, under a coarse pointer
  // or not), which lands them on the first row it named (panel-view.js, `Joined`).
  readonly threadsSettle: {
    readonly gen: number;
    readonly keys: readonly string[];
    readonly carried: boolean;
    readonly coarse: boolean;
  };
  // How the user entered the list standing now, published with the act that shows it
  // (`PanelEntry`), else null: the view lands them in it as it draws it.
  readonly entry: PanelEntry | null;
}

/** How the user entered a list the panel shows, which the view lands them in as it draws
 *  it (panel-view.ts, `Entered`): the opening and On tab it shows (`at`), whether a
 *  pointer's press led the act, whether the pointer is coarse, and the thread, by key,
 *  that the user stood in as they left it. A way back (`back`) returns them to the row
 *  they stood on in the list (`row`), else the one leading to the view they left
 *  (`left`, by its route's key), else to the list, or to the leaf where they left a
 *  reply for nothing else (`leaf`). */
export type PanelEntry = Readonly<{
  at: string;
  press: boolean;
  coarse: boolean;
  stood: string | null;
  back: Readonly<{
    row: string | null;
    left: string | null;
    leaf: boolean;
    rowTop: number | null;
    scroll: number | null;
  }> | null;
}>;
/** What the act entering a list knows of it (`PanelEntry`), which the store stamps with
 *  the list it shows. */
export type PanelEntering = Omit<PanelEntry, "at">;

export type PanelAction =
  | {
      readonly _tag: "Open";
      readonly route: PanelRoute;
      readonly replace?: boolean;
      readonly entry?: PanelEntering;
    }
  | { readonly _tag: "Back"; readonly entry?: PanelEntering }
  | { readonly _tag: "Close" }
  | { readonly _tag: "ClearRow" }
  | { readonly _tag: "SetRest"; readonly rest: string }
  | { readonly _tag: "ReplaceErrors"; readonly id: number | null }
  | { readonly _tag: "SetQuery"; readonly query: string }
  | { readonly _tag: "OpenThreadsSearch" }
  | { readonly _tag: "CloseThreadsSearch" }
  | {
      readonly _tag: "SelectQueueTab";
      readonly tab: QueueTab;
      readonly entry?: PanelEntering;
    }
  | { readonly _tag: "ToggleExpand" }
  | { readonly _tag: "ClearFieldExpanded" }
  | { readonly _tag: "ToggleFoldGroup"; readonly key: string }
  | {
      readonly _tag: "SettleThreads";
      readonly keys: readonly string[];
      readonly unfoldResolved?: boolean;
      readonly carried?: boolean;
      readonly coarse?: boolean;
    }
  | { readonly _tag: "OfferUnread"; readonly opening: string }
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
  opening: "1:",
  unreadSeatAt: null,
  unreadSeat: false,
  under: null,
  left: null,
  openItem: null,
  copyRefused: false,
  threadsSettle: Object.freeze({ gen: 0, keys: EMPTY_KEYS, carried: false, coarse: false }),
  entry: null,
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
  > & { entry?: PanelEntering } = {},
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
  const openItem = keyChanged ? null : state.openItem;
  const threadsSettle =
    keyChanged && state.threadsSettle.keys.length
      ? { ...state.threadsSettle, keys: EMPTY_KEYS }
      : state.threadsSettle;
  // A change of view is entered as the act says, or not at all.
  const entry = keyChanged
    ? overrides.entry
      ? { ...overrides.entry, at: `${openingId}:${state.queueTab}` }
      : null
    : state.entry;

  if (
    trail === state.trail &&
    openingId === state.openingId &&
    searching === state.searching &&
    threadExpanded === state.threadExpanded &&
    fieldExpanded === state.fieldExpanded &&
    unfolded === state.unfolded &&
    openItem === state.openItem &&
    threadsSettle === state.threadsSettle &&
    entry === state.entry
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
    openItem,
    threadsSettle,
    entry,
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
      return withTrail(
        state,
        nextTrail,
        action.entry ? { entry: action.entry } : {},
      );
    }
    case "Back":
      if (state.trail.length === 0) return state;
      return withTrail(
        state,
        state.trail.length === 1 ? EMPTY_TRAIL : state.trail.slice(0, -1),
        action.entry ? { entry: action.entry } : {},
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
        : {
            ...state,
            queueTab: action.tab,
            openItem: null,
            entry: action.entry
              ? { ...action.entry, at: `${state.openingId}:${action.tab}` }
              : null,
          };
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
        threadsSettle: {
          gen: state.threadsSettle.gen + 1,
          keys: action.keys,
          carried: Boolean(action.carried),
          coarse: Boolean(action.coarse),
        },
      };
    }
    case "OfferUnread":
      return action.opening !== state.opening || state.unreadSeat
        ? state
        : { ...state, unreadSeatAt: state.opening, unreadSeat: true };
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
  /** The thread `thread` arrives in the view (floating-panel.js, `arrive`), a fresh
   *  opening of it unless the view already stands for it (`again`): the lists standing
   *  under it are the ones it stands over from now on, so its going takes them with it,
   *  and Expand stays as it stood where a view (`open`) stood as it arrived. */
  arrive(thread: string, options: { open: boolean; again: boolean }): void;
}

// The reading of where the open thread is drawn, as the panel takes it
// (records/thread/destination.js): where it is drawn, the move away from the primary
// the page has taken on (`handedOn`), and whether the panel is the primary reader.
export type PanelReading = Readonly<{
  drawn: ThreadDrawn | null;
  handedOn: ThreadDrawn | null;
  primary: boolean;
}>;

// The trail a thread's view stands in over the lists `trail` leaves: over them where
// their top is a list a thread opens over, else as a route to it opens, over a fresh
// Threads (`pathToRoute`).
const trailOver = (trail: readonly PanelRoute[], thread: string) => {
  const route: PanelRoute = { view: "thread", thread };
  const top = trail.at(-1);
  return top && panelRouteOver(route)?.some((view) => view === top.view)
    ? [...trail, route]
    : pathToRoute(route);
};

// A state whose lists are gone keeps no search, Expand or unfolded section, as a
// `Close` leaves none.
const closed = (state: PanelUiState): PanelUiState =>
  state.trail.length
    ? state
    : {
        ...state,
        searching: false,
        threadExpanded: false,
        unfolded: state.unfolded.size ? EMPTY_UNFOLDED : state.unfolded,
      };

// What the panel's acts left, as the reading leaves it: the thread that arrived in the
// view (`under`) went, with the lists it stood over, once the page has taken on a move
// of it since it arrived (`handedOn`), as it does once the user lands on the page's
// drawing of it after Show on page, so whatever the view shows next is a fresh opening.
const standing = (acted: PanelUiState, reading: PanelReading): PanelUiState =>
  !acted.under || reading.handedOn === acted.under.since
    ? acted
    : closed({ ...acted, under: null, openingId: acted.openingId + 1 });

/** What the panel shows: what its own acts left (`acted`), and over its lists the
 *  thread the reading puts in its view while the panel is the primary reader: the one
 *  the reading puts in the primary, or the one that arrived in the view (`under`) that
 *  the reading has moved to the page, until the page has taken the move on, so the view
 *  the user is in goes only once they have left it; never the reading the panel's own
 *  act let go of (`left`). A thread closed, or one the reading no longer holds, as a
 *  refused send's or an undone comment's, leaves the view nothing to draw. The thread
 *  stands over the lists it arrived over, else as an `Open` of it would; once it goes
 *  the lists it took go with it, as a `Close` does, unless the panel's own way back
 *  returned to them. It depends only on what it reads, so a reading taken in the
 *  middle of a change, as one inside an `Atom.batch`, says nothing a later one
 *  doesn't. */
export function composed(acted: PanelUiState, reading: PanelReading): PanelUiState {
  const base = standing(acted, reading);
  const { drawn, primary } = reading;
  const thread =
    primary &&
    drawn &&
    drawn !== base.left &&
    (drawn.at === "primary" || drawn.key === base.under?.thread)
      ? drawn.key
      : null;
  const opening = `${base.openingId}:${thread ?? ""}`;
  const unreadSeat = base.unreadSeatAt === opening;
  if (!thread) return { ...(base.under ? closed(base) : base), opening, unreadSeat };
  const trail =
    base.under?.thread === thread
      ? [...base.under.lists, { view: "thread", thread } as const]
      : trailOver(base.trail, thread);
  return { ...base, trail, opening, unreadSeat };
}

// Two trails stand for the same views. The composition makes a thread's route, and the
// Threads under one arriving with no list, afresh as it runs, so those compare by what
// they name; every other route carries what its view shows, as Errors does its errors.
const sameRoute = (a: PanelRoute, b: PanelRoute) =>
  a === b ||
  ((a.view === "thread" || a.view === "threads") &&
    panelRouteKey(a) === panelRouteKey(b));
const sameTrail = (a: readonly PanelRoute[], b: readonly PanelRoute[]) =>
  a.length === b.length && a.every((route, at) => sameRoute(route, b[at]!));

/** Creates the floating panel's document-scoped Effect Atom store in `doc`'s shared
 *  `AtomRegistry`. Its state is what the panel's acts left, composed with the reading
 *  of where the open thread is drawn (`composed`). An act that takes the thread's view
 *  away lets go of it (`letGo`) and stands the lists it leaves, in one change. */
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
  // A composed trail standing for the views the last did keeps its identity, and its
  // routes' with it, which readers of the trail compare and the panel keys each list's
  // place by (`trailAtom`; floating-panel.js, `places`, `focusView`).
  let lastTrail: readonly PanelRoute[] = EMPTY_TRAIL;
  const stable = (state: PanelUiState): PanelUiState => {
    if (state.trail === lastTrail) return state;
    if (sameTrail(state.trail, lastTrail)) return { ...state, trail: lastTrail };
    lastTrail = state.trail;
    return state;
  };
  const atom = Atom.make((get) => stable(composed(get(acted.atom), get(readingAtom))));
  // Inside an `Atom.batch` a derived atom keeps the value it held before the batch
  // while its parents change, so what an act there reads is composed again.
  const readingNow = () => registry.get(readingAtom);
  const peek = () => stable(composed(acted.peek(), readingNow()));
  const dispatch = (action: PanelAction): PanelDispatchResult => {
    const prev = peek();
    const next = reducePanel(prev, action);
    if (next === prev) return { prev, next, changed: false };
    const thread = prev.trail.at(-1)?.thread ?? null;
    const dropped = thread !== null && next.trail.at(-1)?.thread !== thread;
    const before = acted.peek();
    const trail =
      next.trail === prev.trail
        ? before.trail
        : next.trail.at(-1)?.thread
          ? next.trail.slice(0, -1)
          : next.trail;
    // One change: a reader of the state never sees the thread gone before the lists the
    // act leaves stand.
    Atom.batch(() => {
      const left = dropped ? readingNow().drawn : prev.left;
      if (thread && dropped) letGo(thread);
      acted.set({ ...next, trail, under: dropped ? null : prev.under, left });
    });
    return { prev, next: peek(), changed: true };
  };
  const arrive = (
    thread: string,
    { open, again }: { open: boolean; again: boolean },
  ) => {
    const reading = readingNow();
    const before = standing(acted.peek(), reading);
    if (again && before.under?.thread === thread) return;
    const lists = trailOver(before.trail, thread).slice(0, -1);
    acted.set({
      ...before,
      // A fresh visit is a fresh opening; the view already standing keeps its own.
      openingId: again ? before.openingId : before.openingId + 1,
      under: { thread, lists, since: reading.handedOn },
      trail: EMPTY_TRAIL,
      left: null,
      searching: lists.some((route) => route.view === "threads") && before.searching,
      threadExpanded: open && before.threadExpanded,
    });
  };
  return {
    atom,
    trailAtom: Atom.make((get) => get(atom).trail),
    peek,
    dispatch,
    arrive,
  };
}
