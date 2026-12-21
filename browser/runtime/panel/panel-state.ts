/* Pure UI state machine and document-scoped Effect Atom store for the floating panel, and
   the readings every part of the panel takes of it (`createPanelState`).

   Owns the reactive panel UI state fields that both component gestures and external
   callers (Go-to doors, Escape rung, history traversal, thread reveal, the thread's
   head) read and decide: `trail`, `openingId`, `query` (with `queryEdit`, which
   counts its changes), `searching`, `onListTab`, `threadExpanded`, `fieldExpanded`,
   `unfolded`, and the opening-scoped field `openItem` (reset whenever `openingId`
   advances); `unreadSeatAt`, the opening that offers Next unread; and `copyRefused`,
   whether the clipboard refused a copy (`menu.ts`).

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
     registry resets it cleanly), exposing the composed state as `atom` and
     `peek()`, the acts as `dispatch()`, and a thread's arrival as `arrive()`. */
import { onListsAtom } from "../state/on-list-api.js";
import { Atom } from "/vendor/effect-ui.js";
import { documentRuntimeFor } from "../base/effect-runtime.js";
import { type AtomRead, createStateAtom, readAtom } from "../base/state-atom.js";
import {
  anchoredCommentBoxOpen,
  commentSeat,
} from "../annotations/composing/anchored-comment-box.js";
import { pageSearchOpen } from "../annotations/composing/select-mode.js";
import { TEXT_FIELD } from "../dom/control-selectors.js";
import { currentLocationIn } from "../dom/focus.js";
import { modeSays } from "../dom/keyboard/shown-keys.js";
import { renderedUnder } from "../lib/shadow-tree.js";
import { holdsDraft } from "../records/comment-field.js";
import { PAGE_DRAFT, replyContext } from "../records/drafts.js";
import type {
  createThreadDestinations,
  ThreadDrawn,
} from "../records/thread/destination.js";
import { dismissReply } from "../records/thread/replies.js";
import { threadStateAtom } from "../records/thread/state.js";
import { type ChromeRest, chromeRest } from "../state/storage.js";
import { drawnPanelLeaf, hasAuthoredLeafIcon, panelAnchoredAtom } from "./leaf-icon.js";
import {
  createOpening,
  ON_VIEW,
  panelRouteKey,
  panelRouteOver,
  pathToRoute,
  type PanelRoute,
  type OnListTab,
  threadOf,
} from "./panel-routes.js";

export interface PanelUiState {
  readonly trail: readonly PanelRoute[];
  readonly openingId: number;
  readonly query: string;
  readonly queryEdit: number;
  readonly searching: boolean;
  readonly onListTab: OnListTab;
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
  // How many times the user has asked for a list from its top, by turning On to its other
  // list or choosing another arrangement of it. The view's node is keyed by it, so only
  // such an act draws the list afresh, never an arrangement news brings, as the agent's
  // first plan does.
  readonly fromTop: number;
  readonly copyRefused: boolean;
  // How the user entered the list standing now, published with the act that shows it
  // (`PanelEntry`), else null: the view lands them in it as it draws it.
  readonly entry: PanelEntry | null;
}

/** How the user entered a list the panel shows, which the view lands them in as it draws
 *  it (panel-view.ts, `Entered`): the opening and On tab it shows (`at`), whether a
 *  pointer's press led the act, whether the pointer is coarse, and the thread, by key,
 *  that the user stood in as they left it. A way back (`back`) returns them to the row
 *  they stood on in the list (`row`), else the one leading to the view they left
 *  (`left`, by its route's key), else to the list, or to the Leaf icon where they left a
 *  reply for nothing else (`leaf`). */
export type PanelEntry = Readonly<{
  at: string;
  press: boolean;
  coarse: boolean;
  stood: string | null;
  back: Readonly<{
    row: string | null;
    left: string | null;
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
      readonly _tag: "SelectOnListTab";
      readonly tab: OnListTab;
      readonly entry?: PanelEntering;
    }
  | { readonly _tag: "ShowFromTop" }
  | { readonly _tag: "ToggleExpand" }
  | { readonly _tag: "ClearFieldExpanded" }
  | { readonly _tag: "ToggleFoldGroup"; readonly key: string }
  | { readonly _tag: "OfferUnread"; readonly opening: string }
  | { readonly _tag: "ToggleOpenItem"; readonly key: string }
  | { readonly _tag: "SetOpenItem"; readonly key: string | null }
  | { readonly _tag: "RefuseCopy" };

const EMPTY_TRAIL: readonly PanelRoute[] = Object.freeze([]);
const EMPTY_UNFOLDED: ReadonlySet<string> = new Set();

export const INITIAL_PANEL_STATE: PanelUiState = Object.freeze({
  trail: EMPTY_TRAIL,
  openingId: 1,
  query: "",
  queryEdit: 0,
  searching: false,
  onListTab: "user",
  threadExpanded: false,
  fieldExpanded: false,
  unfolded: EMPTY_UNFOLDED,
  opening: "1:",
  unreadSeatAt: null,
  unreadSeat: false,
  under: null,
  left: null,
  openItem: null,
  fromTop: 0,
  copyRefused: false,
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
  // A change of view is entered as the act says, or not at all.
  const entry = keyChanged
    ? overrides.entry
      ? { ...overrides.entry, at: `${openingId}:${state.onListTab}` }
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
      return withTrail(state, nextTrail, action.entry ? { entry: action.entry } : {});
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
    case "SelectOnListTab":
      return action.tab === state.onListTab
        ? state
        : {
            ...state,
            onListTab: action.tab,
            fromTop: state.fromTop + 1,
            openItem: null,
            entry: action.entry
              ? { ...action.entry, at: `${state.openingId}:${action.tab}` }
              : null,
          };
    case "ShowFromTop":
      return { ...state, fromTop: state.fromTop + 1 };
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
    case "OfferUnread":
      return action.opening !== state.opening || state.unreadSeat
        ? state
        : { ...state, unreadSeatAt: state.opening, unreadSeat: true };
    case "ToggleOpenItem":
      if (state.trail.at(-1)?.view !== "on-list") return state;
      return {
        ...state,
        openItem: state.openItem === action.key ? null : action.key,
      };
    case "SetOpenItem":
      if (action.key !== null && state.trail.at(-1)?.view !== "on-list") return state;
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
  /** The state, without following it. */
  peek(): PanelUiState;
  dispatch(action: PanelAction): PanelDispatchResult;
  /** The thread `thread` arrives in the view (panel.js, `arrive`), a fresh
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
 *  refused send's or a withdrawn comment's, leaves the view nothing to draw. The thread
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
  // place by (panel-nav.js, `places`).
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
    peek,
    dispatch,
    arrive,
  };
}

/** The shell the panel's view draws in its box (panel-view.js), which the panel works on
 *  while the box stands. */
export type PanelNodes = Readonly<{
  host: HTMLElement;
  card: HTMLElement;
  opened: HTMLElement;
  stage: HTMLElement;
  head: HTMLElement;
  field: HTMLElement;
  editorSeat: HTMLElement;
  restBox: HTMLElement;
  searchInput: HTMLInputElement;
}>;
export type SearchMode = "" | "menu" | "threads" | "page";
type Destinations = ReturnType<typeof createThreadDestinations>;

/** Where the panel stands, as every part of it reads it: its store, its rest, its search,
 *  the row, the view's opening and the nodes its box draws. Each reading takes the `get`
 *  of the atom reading it, or reads now. */
export function createPanelState(
  threadOpening: Pick<Destinations, "drawn" | "handedOn" | "primaryOwner" | "leave">,
) {
  const { registry } = documentRuntimeFor(document);
  // The nodes of the panel's box while it stands, null for a box not yet drawn, where
  // nothing stands to read, press or land in.
  const box: { nodes: PanelNodes | null } = { nodes: null };
  // Page-local rest state when `<lf-leaf-icon>` seats the panel, keeping the shared
  // `chromeRest` preference untouched while anchored. Pages without a seat never write
  // `anchoredRest` so cross-tab `chromeRest` sync stays intact; on a page with a seat,
  // an open row carries across fallback (and `onCurrentLocation` below carries an active
  // editor back onto the seat and clears an empty blurred row).
  const anchoredRest = createStateAtom<ChromeRest>("mark", { registry });
  const restAtom: Atom.Writable<ChromeRest> = Atom.writable(
    (get) =>
      get(panelAnchoredAtom) || get(anchoredRest.atom) === "row"
        ? get(anchoredRest.atom)
        : get(chromeRest),
    (ctx, next) => {
      if (hasAuthoredLeafIcon()) anchoredRest.set(next);
      if (!ctx.get(panelAnchoredAtom)) ctx.set(chromeRest, next);
    },
  );
  // Whether CSS Anchor Positioning flipped an open anchored panel below its seat, where
  // the pointer is over the box, and whether the draft in the field runs past three
  // lines: what the box reads of its nodes (box-motion.js).
  const flipped = createStateAtom(false, { registry });
  const pointer = createStateAtom<"out" | "in" | "corner">("out", { registry });
  const longDraft = createStateAtom(false, { registry });
  // The panel's view of a thread is the thread the reading of where the open thread is
  // drawn puts in the primary, while the panel is the primary, or one the reading has
  // moved to the page until the user has landed there (records/thread/destination.js,
  // `drawnAtom`, `handedOn`; panel-state.js, `shownOver`). Its trail holds the lists the
  // view opened over. The panel's own way back, Close and doors taking the view away
  // from a thread let go of it: the editing session of its reply ends, keeping the
  // draft, since the field no longer draws that reply, and the thread closes unless the
  // reading has moved it to the page, where it stays (`leave`).
  const store = createPanelStore(document, {
    reading: (get) => {
      const owner = threadOpening.primaryOwner(get);
      return {
        drawn: threadOpening.drawn(get),
        handedOn: threadOpening.handedOn(get),
        primary: owner !== null && owner === box.nodes?.host,
      };
    },
    letGo: (key) => {
      dismissReply(key);
      threadOpening.leave(key);
    },
  });
  // What a reading reads by where no atom reads it: now, the panel's own state from its
  // store, which an `Atom.batch` under way has already changed where the derived atom
  // stands as it did before it (`peek`).
  const now: AtomRead = <A>(atom: Atom.Atom<A>): A =>
    atom === (store.atom as Atom.Atom<unknown>) ? (store.peek() as A) : readAtom(atom);
  const trail = (get: AtomRead = now) => get(store.atom).trail;
  const top = (get: AtomRead = now) => trail(get).at(-1);
  // Whether `view` stands over the row.
  const showing = (view: PanelRoute["view"], get: AtomRead = now) =>
    top(get)?.view === view;
  // Whether the On view stands on any of its tabs, itself or under a view it leads to,
  // such as a thread opened from Threads or a list from the menu, so the Leaf icon that
  // opened it closes it.
  const onViewStands = (get: AtomRead = now) =>
    trail(get).some(({ view }) => ON_VIEW.has(view));
  // The thread the view stands for.
  const thread = (get: AtomRead = now) => threadOf(top(get), get(threadStateAtom));
  // While the menu stands the field is its search, so the Leaf icon opens a list the user
  // narrows by typing; Threads' search opens on `/` or its press; and the page's is
  // select mode's, which takes the field from either. The user chose the menu's search,
  // with the menu as the On view's first tab.
  const search = (get: AtomRead = now): SearchMode =>
    pageSearchOpen(get)
      ? "page"
      : showing("menu", get)
        ? "menu"
        : get(store.atom).searching && showing("threads", get)
          ? "threads"
          : "";
  const row = (get: AtomRead = now) => {
    const anchored = get(panelAnchoredAtom);
    const response = get(anchoredCommentBoxOpen.atom) && get(commentSeat) === "panel";
    const inMode = modeSays(get) !== null;
    const bare = !top(get) && !search(get);
    const canClose = !search(get) && !inMode && !response;
    const folded = get(restAtom) === "mark" && bare && !(anchored && inMode);
    const bareAnchored =
      anchored && get(anchoredRest.atom) === "row" && !top(get) && canClose;
    const leafCloses = anchored
      ? !folded && (Boolean(top(get)) || bareAnchored || response)
      : onViewStands(get);
    return { anchored, response, canClose, folded, bareAnchored, leafCloses };
  };
  // Where the words in the field go: the page's draft, or the open thread's reply, none
  // where its thread is gone.
  const standingDraft = (get: AtomRead = now) => {
    const key = top(get)?.thread;
    return !key ? PAGE_DRAFT : thread(get) ? replyContext(key) : null;
  };
  const hasFieldDraft = (get: AtomRead = now) => {
    const draft = standingDraft(get);
    return draft !== null && holdsDraft(get, draft);
  };
  // Whether the panel stands widened: a thread view widens on its head's Expand press
  // (and stays wide across replies and thread switches until the panel closes), and a
  // long draft widens on the box's More room mark while it holds words.
  const expanded = (get: AtomRead = now) => {
    const { threadExpanded, fieldExpanded } = get(store.atom);
    const view = top(get)?.view;
    return (
      !search(get) &&
      (view ? view === "thread" && threadExpanded : fieldExpanded && hasFieldDraft(get))
    );
  };
  // The record of the view's opening (panel-routes.js, `Opening`), a fresh one each time
  // the store opens another.
  let standing = createOpening(store.peek().opening);
  const opening = () => {
    const id = store.peek().opening;
    if (standing.id === id) return standing;
    standing.markShown();
    return (standing = createOpening(id));
  };
  // The height the open view holds, a list's or a thread's, which it draws; null where it
  // fits what it holds, as each opening does at first.
  const held = createStateAtom<{ opening: string; height: number } | null>(null, {
    registry,
  });
  const room = (get: AtomRead = now) => {
    const at = get(held.atom);
    return at?.opening === get(store.atom).opening ? at.height : null;
  };
  const holdHeight = (height: number | null) =>
    held.set(height === null ? null : { opening: store.peek().opening, height });
  // The view standing open, and the thread's where it is one.
  const shownView = () =>
    box.nodes?.stage.querySelector<HTMLElement>(".lf-fp-view") ?? null;
  const openView = () =>
    box.nodes?.stage.querySelector<HTMLElement>(".lf-fp-view[data-lf-thread-view]") ??
    null;
  // The editor the field stands, or the one in its part `seat`.
  const input = (seat = "") =>
    box.nodes?.editorSeat.querySelector<HTMLElementTagNameMap["leaf-text"]>(
      `${seat} ${TEXT_FIELD}`,
    ) ?? null;
  // Whether `node`, or the user, stands in the panel's box or on its Leaf icon, which may
  // stand in a page's `<lf-leaf-icon>`.
  const parts = () =>
    [box.nodes?.host, drawnPanelLeaf()].filter((part) => part != null);
  const underPanel = (node: Node | null) =>
    node !== null && parts().some((part) => renderedUnder(node, part));
  const inPanel = (get: AtomRead = now) =>
    parts().some((part) => currentLocationIn(get, part));
  // Whether what the list `view` shows has arrived with the page's state. Until then it fits
  // what it shows without holding that height (box-motion.js, `holdRoom`), so the rows
  // that arrive, after a wait or a failed read and its retry, set the height it holds.
  const listed = (view: PanelRoute["view"], get: AtomRead = now) =>
    view === "threads"
      ? get(threadStateAtom).collection.phase === "ready"
      : view !== "on-list" || get(onListsAtom).phase === "ready";
  return {
    listed,
    room,
    holdHeight,
    atom: store.atom,
    peek: store.peek,
    dispatch: store.dispatch,
    arriveThread: store.arrive,
    registry,
    box,
    anchoredRest,
    restAtom,
    flipped,
    pointer,
    longDraft,
    trail,
    top,
    showing,
    onViewStands,
    thread,
    search,
    row,
    standingDraft,
    hasFieldDraft,
    expanded,
    opening,
    shownView,
    openView,
    input,
    underPanel,
    inPanel,
  };
}
export type PanelState = ReturnType<typeof createPanelState>;
