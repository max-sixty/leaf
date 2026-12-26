/* Pure UI state machine and document-scoped Effect Atom store for the floating panel, and
   the facts every part of the panel reads of it. Each fact is a function of the `get` of
   the atom reading it, or read now without one. A part changes the panel through
   the acts it names (`pushRoute` and the rest), `restPanel` and the acts of panel-nav.js.

   Owns the reactive panel UI state fields that both component gestures and external
   callers (Go-to doors, Escape rung, history traversal, thread reveal, the thread's
   head) read and decide: `trail`, `openingId`, `query` (with `queryEdit`, which
   counts its changes), `searching`, `workListTab`, `threadExpanded`, `fieldExpanded`,
   `unfolded`, and the opening-scoped field `openItem` (reset whenever `openingId`
   advances); and `unreadSeatAt`, the opening that offers Next unread.

   - `reducePanel(state, action)` is pure and publishes one coherent state per action:
     preserving parent `PanelRoute` object identity (for the place kept in each list a
     view opens over, panel-nav.js, and Questions seating), preserving the empty `trail`
     reference on no-op closes, allocating a new `unfolded` Set on change, advancing
     `openingId` iff the top route key changes, and resetting opening-scoped fields when
     `openingId` advances.
   - `composed(acted, reading)` is the state the panel shows: what its acts left, with
     the thread the reading of where the open thread is drawn puts in its view over
     its lists, and the view's `opening`.
   - `createPanelStore(doc, ...)` holds what the panel's acts leave in one state atom
     (`createStateAtom`) inside `documentRuntimeFor(doc).registry` (so resetting the
     registry resets it cleanly), exposing the composed state as `atom` and
     `peek()`, the acts as `dispatch()`, and a thread's arrival as `arrive()`. */
import { panelNodes, viewStanding } from "./panel-nodes.js";
import { workListsAtom } from "../state/work-list-api.js";
import { Atom, Option } from "/vendor/effect-ui.js";
import { documentRuntimeFor, documentRuntime } from "../base/effect-runtime.js";
import { type AtomRead, createStateAtom, readAtom } from "../base/state-atom.js";
import { box as commentBox, commentSeat } from "../annotations/composing/box.js";
import {
  offeredWords,
  offersToFinger,
  selectedBox,
} from "../annotations/composing/page-selection.js";
import { pageSearchOpen } from "../annotations/composing/page-search.js";
import { modeSays } from "../dom/keyboard/shown-keys.js";
import { pageModesStand } from "../dom/page-modes.js";
import { holdsDraft } from "../records/comment-field.js";
import { lineError } from "../transport/errors.js";
import { PAGE_DRAFT, replyContext } from "../records/drafts.js";
import {
  drawn,
  handedOn,
  leave,
  primaryOwner,
  type ThreadDrawn,
} from "../records/thread/destination.js";
import { dismissReply } from "../records/thread/replies.js";
import { threadStateAtom } from "../records/thread/state.js";
import { runtimeAtoms } from "../state/context.js";
import { type ChromeRest, chromeRest } from "../state/storage.js";
import { drawnPanelIcon, hasAuthoredIcon, panelAnchoredAtom } from "./icon.js";
import {
  panelRouteKey,
  panelRouteOver,
  pathToRoute,
  type PanelRoute,
  threadOf,
} from "./panel-routes.js";
import type { WorkListOwner } from "../state/work-lists.js";

export interface PanelUiState {
  readonly trail: readonly PanelRoute[];
  readonly openingId: number;
  readonly query: string;
  readonly queryEdit: number;
  readonly searching: boolean;
  readonly workListTab: WorkListOwner;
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
  // Temporarily unfolds a folded panel to show the page draft as a `t` walk stop without
  // mutating the user's resting fold state (`restAtom`), cleared on step-off, Escape, or
  // entering the page editor.
  readonly draftShown: boolean;
  // How the user entered the list standing now, published with the act that shows it
  // (`PanelEntry`), else null: the view lands them in it as it draws it.
  readonly entry: PanelEntry | null;
}

/** How the user entered a list the panel shows, which the view lands them in as it draws
 *  it (panel-view.ts, `Entered`): the opening and list tab it shows (`at`), whether a
 *  pointer's press led the act, whether the pointer is coarse, and the thread, by key,
 *  that the user stood in as they left it. A way back (`goBack`) returns them to the row
 *  they stood on in the list (`row`), else the one leading to the view they left
 *  (`left`, by its route's key), else to the list, or to the icon where they left a
 *  reply for nothing else (`icon`). */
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
      readonly _tag: "SelectWorkListTab";
      readonly tab: WorkListOwner;
      readonly entry?: PanelEntering;
    }
  | { readonly _tag: "ToggleExpand" }
  | { readonly _tag: "ClearFieldExpanded" }
  | { readonly _tag: "ToggleFoldGroup"; readonly key: string }
  | { readonly _tag: "OfferUnread"; readonly opening: string }
  | { readonly _tag: "ToggleOpenItem"; readonly key: string }
  | { readonly _tag: "SetOpenItem"; readonly key: string | null }
  | { readonly _tag: "ShowPageDraft"; readonly shown: boolean };

const EMPTY_TRAIL: readonly PanelRoute[] = Object.freeze([]);
const EMPTY_UNFOLDED: ReadonlySet<string> = new Set();

export const INITIAL_PANEL_STATE: PanelUiState = Object.freeze({
  trail: EMPTY_TRAIL,
  openingId: 1,
  query: "",
  queryEdit: 0,
  searching: false,
  workListTab: "user",
  threadExpanded: false,
  fieldExpanded: false,
  unfolded: EMPTY_UNFOLDED,
  opening: "1:",
  unreadSeatAt: null,
  unreadSeat: false,
  under: null,
  left: null,
  openItem: null,
  draftShown: false,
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
    Pick<
      PanelUiState,
      "searching" | "threadExpanded" | "fieldExpanded" | "unfolded" | "draftShown"
    >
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
  const draftShown = overrides.draftShown ?? false;
  // A change of view is entered as the act says, or not at all.
  const entry = keyChanged
    ? overrides.entry
      ? { ...overrides.entry, at: `${openingId}:${state.workListTab}` }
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
    draftShown === state.draftShown &&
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
    draftShown,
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
    case "SelectWorkListTab":
      return action.tab === state.workListTab
        ? state
        : {
            ...state,
            workListTab: action.tab,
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
    case "OfferUnread":
      return action.opening !== state.opening || state.unreadSeat
        ? state
        : { ...state, unreadSeatAt: state.opening, unreadSeat: true };
    case "ToggleOpenItem":
      if (state.trail.at(-1)?.view !== "work-list") return state;
      return {
        ...state,
        openItem: state.openItem === action.key ? null : action.key,
      };
    case "SetOpenItem":
      if (action.key !== null && state.trail.at(-1)?.view !== "work-list") return state;
      return action.key === state.openItem ? state : { ...state, openItem: action.key };
    case "ShowPageDraft":
      if (!action.shown)
        return state.draftShown ? { ...state, draftShown: false } : state;
      return withTrail(state, EMPTY_TRAIL, {
        searching: false,
        threadExpanded: false,
        draftShown: true,
      });
  }
}

export interface PanelDispatchResult {
  readonly next: PanelUiState;
  readonly changed: boolean;
}

export interface PanelStore {
  readonly atom: Atom.Atom<PanelUiState>;
  /** The state, without following it. */
  peek(): PanelUiState;
  dispatch(action: PanelAction): PanelDispatchResult;
  /** The thread `thread` arrives in the view (thread.js, `arrive`), a fresh
   *  opening of it unless the view already stands for it (`again`): the lists standing
   *  under it are the ones it stands over from now on, so its going takes them with it,
   *  and Expand stays as it stood where a view stood as it arrived. */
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
  // What the acts leave, which nothing outside the store writes. The composition reads it
  // directly: a write in an `Atom.batch` marks only an atom's own readers changed, so a
  // copy between them would leave an act later in the batch reading the state before it.
  const acted = Atom.keepAlive(Atom.make(INITIAL_PANEL_STATE));
  const readingAtom = Atom.make(reading).pipe(
    Atom.withEquality<PanelReading>(
      (a, b) =>
        a.drawn === b.drawn && a.handedOn === b.handedOn && a.primary === b.primary,
    ),
  );
  // A composed trail standing for the views the last did keeps its identity, and its
  // routes' with it, which readers of the trail compare and the panel keys each list's
  // place by (panel-nav.js).
  const atom = Atom.keepAlive(
    Atom.make((get): PanelUiState => {
      const next = composed(get(acted), get(readingAtom));
      const kept = Option.getOrUndefined(get.self<PanelUiState>())?.trail;
      return kept && kept !== next.trail && sameTrail(next.trail, kept)
        ? { ...next, trail: kept }
        : next;
    }),
  );
  const peek = () => registry.get(atom);
  const dispatch = (action: PanelAction): PanelDispatchResult => {
    const prev = peek();
    const next = reducePanel(prev, action);
    if (next === prev) return { next, changed: false };
    const thread = prev.trail.at(-1)?.thread ?? null;
    const dropped = thread !== null && next.trail.at(-1)?.thread !== thread;
    const before = registry.get(acted);
    const trail =
      next.trail === prev.trail
        ? before.trail
        : next.trail.at(-1)?.thread
          ? next.trail.slice(0, -1)
          : next.trail;
    // One change: a reader of the state never sees the thread gone before the lists the
    // act leaves stand.
    Atom.batch(() => {
      const left = dropped ? registry.get(readingAtom).drawn : prev.left;
      if (thread && dropped) letGo(thread);
      registry.set(acted, {
        ...next,
        trail,
        under: dropped ? null : prev.under,
        left,
      });
    });
    return { next: peek(), changed: true };
  };
  const arrive = (
    thread: string,
    { open, again }: { open: boolean; again: boolean },
  ) => {
    const reading = registry.get(readingAtom);
    const before = standing(registry.get(acted), reading);
    if (again && before.under?.thread === thread) return;
    const lists = trailOver(before.trail, thread).slice(0, -1);
    registry.set(acted, {
      ...before,
      // A fresh visit is a fresh opening; the view already standing keeps its own.
      openingId: again ? before.openingId : before.openingId + 1,
      under: { thread, lists, since: reading.handedOn },
      trail: EMPTY_TRAIL,
      left: null,
      searching: lists.some((route) => route.view === "threads") && before.searching,
      threadExpanded: open && before.threadExpanded,
      draftShown: false,
    });
  };
  return {
    atom,
    peek,
    dispatch,
    arrive,
  };
}

export type SearchMode = "" | "menu" | "threads" | "page";

// Page-local rest state when `<lf-icon>` seats the panel, keeping the shared
// `chromeRest` preference untouched while anchored. Pages without a seat never write
// `anchoredRest` so cross-tab `chromeRest` sync stays intact; on a page with a seat,
// an open row carries across fallback (and `onCurrentLocation` below carries an active
// editor back onto the seat and clears an empty blurred row).
const anchoredRest = createStateAtom<ChromeRest>("mark");
// The words the user folded the panel over, which don't unfold it again until they are
// let go and selected afresh.
const foldedOver = createStateAtom<Atom.Type<typeof offeredWords>>(null);
const restAtom: Atom.Writable<ChromeRest> = Atom.writable(
  (get) =>
    get(panelAnchoredAtom) || get(anchoredRest.atom) === "row"
      ? get(anchoredRest.atom)
      : get(chromeRest),
  (ctx, next) => {
    foldedOver.set(next === "mark" ? ctx.get(offeredWords) : null);
    if (hasAuthoredIcon()) anchoredRest.set(next);
    if (!ctx.get(panelAnchoredAtom)) ctx.set(chromeRest, next);
  },
);
/** Folds the row to the icon or stands it, where the panel is drawn now. */
export const restPanel = (rest: ChromeRest) =>
  documentRuntime.registry.set(restAtom, rest);
/** The same for a panel seated in the page, now or once its seat returns. */
export const restSeated = (rest: ChromeRest) => anchoredRest.set(rest);

// The panel's view of a thread is the thread the reading of where the open thread is
// drawn puts in the primary, while the panel is the primary, or one the reading has
// moved to the page until the user has landed there (records/thread/destination.js,
// `drawnAtom`, `handedOn`). Its trail holds the lists the
// view opened over. The panel's own way back, Close and doors taking the view away
// from a thread let go of it: the editing session of its reply ends, keeping the
// draft, since the field no longer draws that reply, and the thread closes unless the
// reading has moved it to the page, where it stays (`leave`).
const store = createPanelStore(document, {
  reading: (get) => {
    const owner = primaryOwner(get);
    return {
      drawn: drawn(get),
      handedOn: handedOn(get),
      primary: owner !== null && owner === panelNodes(get)?.host,
    };
  },
  letGo: (key) => {
    dismissReply(key);
    leave(key);
  },
});
/** The panel's state, as its views, keys and parts read it. */
export const panelAtom = store.atom;
export const panelNow = store.peek;
// The panel's state changes only by these acts, each a transition of `reducePanel`'s,
// which panel-nav.js composes into what a view's opening, way back and close do.
const act = store.dispatch;
/** Stands `route` over the view standing, or in its place (`replace`). */
export const pushRoute = (
  route: PanelRoute,
  { replace = false, entry }: { replace?: boolean; entry?: PanelEntering } = {},
) => act({ _tag: "Open", route, replace, ...(entry ? { entry } : {}) });
/** Takes the top view away, back to the one it stood over. */
export const popRoute = (entry: PanelEntering) => act({ _tag: "Back", entry });
/** Takes every view away. */
export const closeRoutes = () => act({ _tag: "Close" });
/** Takes every view away for the row, keeping the unfolded sections. */
export const clearRoutes = () => act({ _tag: "ClearRow" });
/** Takes every view away as the panel rests at `rest`. */
export const restRoutes = (rest: ChromeRest) => act({ _tag: "SetRest", rest });
/** Errors' list without the error `id`, or without any where `id` is null. */
export const dropErrors = (id: number | null) => act({ _tag: "ReplaceErrors", id });
export const setQuery = (query: string) => act({ _tag: "SetQuery", query });
export const openThreadsSearch = () => act({ _tag: "OpenThreadsSearch" });
export const closeThreadsSearch = () => act({ _tag: "CloseThreadsSearch" });
export const selectWorkListTab = (tab: WorkListOwner, entry?: PanelEntering) =>
  act({ _tag: "SelectWorkListTab", tab, ...(entry ? { entry } : {}) });
export const toggleExpand = () => act({ _tag: "ToggleExpand" });
export const clearFieldExpanded = () => act({ _tag: "ClearFieldExpanded" });
export const toggleUnfolded = (key: string) => act({ _tag: "ToggleFoldGroup", key });
/** The opening of the thread standing offers Next unread. */
export const offerUnread = () =>
  act({ _tag: "OfferUnread", opening: store.peek().opening });
export const toggleOpenItem = (key: string) => act({ _tag: "ToggleOpenItem", key });
export const setOpenItem = (key: string | null) => act({ _tag: "SetOpenItem", key });
export const showPageDraft = (shown: boolean) => act({ _tag: "ShowPageDraft", shown });
/** A thread the reading of where the open thread is drawn puts in the panel's view. */
export const threadArrived = store.arrive;
export const panelTrail = (get: AtomRead = readAtom) => get(panelAtom).trail;
export const panelTop = (get: AtomRead = readAtom) => panelTrail(get).at(-1);
// Whether `view` stands over the row.
export const panelShows = (view: PanelRoute["view"], get: AtomRead = readAtom) =>
  panelTop(get)?.view === view;
// The thread the view stands for.
export const panelThread = (get: AtomRead = readAtom) =>
  threadOf(panelTop(get), get(threadStateAtom));
// While the menu stands the field is its search, so the user narrows the menu by
// typing; Threads' search opens on `/` or its press; and the page's is
// page search's, which takes the field from either. The user chose the menu's search,
// with the menu as the tabbed view's first tab.
export const panelSearch = (get: AtomRead = readAtom): SearchMode =>
  pageSearchOpen(get)
    ? "page"
    : panelShows("menu", get)
      ? "menu"
      : get(panelAtom).searching && panelShows("threads", get)
        ? "threads"
        : "";
// Room under or over the words for the handles a finger drags, and with it the row and
// its gap where it opens above or below a seated icon rather than on the icon's line.
const HANDLE_REACH = 32;
const SEATED_REACH = HANDLE_REACH + 62;
// Whether words a finger selects may unfold a folded panel to offer them: not where the
// row would cover them, nor where the user folded it over them. A press on the icon
// offers those, in the field under Threads. Read as words are offered rather than as
// they scroll, so the row doesn't come and go under a scroll.
const unfoldsToOffer = Atom.make((get) => {
  if (!offersToFinger(get) || get(offeredWords) === get(foldedOver.atom)) return false;
  const icon = drawnPanelIcon()?.getBoundingClientRect();
  const words = selectedBox();
  if (!icon || !words) return true;
  const reach = get(panelAnchoredAtom) ? SEATED_REACH : HANDLE_REACH;
  return words.bottom <= icon.top - reach || words.top >= icon.bottom + reach;
});
export const panelRow = (get: AtomRead = readAtom) => {
  const anchored = get(panelAnchoredAtom);
  const response = get(commentBox.atom).on !== null && get(commentSeat) === "panel";
  const inMode = modeSays(get) !== null;
  const bare = !panelTop(get) && !panelSearch(get);
  // A page mode holds the row up while it stands, so its name and ✕ show (panel.ts,
  // "The row"), and the fold the user chose returns as the mode ends. Go-to, which
  // disturbs nothing, leaves a fold as it stands. A page opened at an older version holds
  // it up too, so it says so and offers the latest.
  const latest = get(runtimeAtoms.active)?.revision ?? get(runtimeAtoms.revision);
  const older = !get(runtimeAtoms.live) && latest !== get(runtimeAtoms.revision);
  const held = pageModesStand(get) || older;
  const canClose = !panelSearch(get) && !inMode && !response && !older;
  // Not with a draft in the field, whose lines can make the row tall enough to cover them.
  const offersWords = get(unfoldsToOffer) && !hasFieldDraft(get);
  const restsFolded = get(restAtom) === "mark" && !held && !offersWords;
  const folded = restsFolded && bare && !get(panelAtom).draftShown && !lineError(get);
  const bareAnchored =
    anchored && get(anchoredRest.atom) === "row" && !panelTop(get) && canClose;
  return {
    anchored,
    response,
    held,
    canClose,
    // Whether the panel returns to the icon once the view over it is put away.
    restsFolded,
    folded,
    bareAnchored,
  };
};
// Where the words in the field go: the page's draft, or the open thread's reply, none
// where its thread is gone.
export const standingDraft = (get: AtomRead = readAtom) => {
  const key = panelTop(get)?.thread;
  return !key ? PAGE_DRAFT : panelThread(get) ? replyContext(key) : null;
};
export const hasFieldDraft = (get: AtomRead = readAtom) => {
  const draft = standingDraft(get);
  return draft !== null && holdsDraft(get, draft);
};
// Whether the panel stands widened: a thread view widens on its head's Expand press
// (and stays wide across replies and thread switches until the panel closes), and a
// long draft widens on the box's More room mark while it holds words.
export const panelExpanded = (get: AtomRead = readAtom) => {
  const { threadExpanded, fieldExpanded } = get(panelAtom);
  const view = panelTop(get)?.view;
  return (
    !panelSearch(get) &&
    (view ? view === "thread" && threadExpanded : fieldExpanded && hasFieldDraft(get))
  );
};
// Whether what the list `view` shows has arrived with the page's state. Until then it fits
// what it shows without holding that height (box-motion.js, `holdRoom`), so the rows
// that arrive, after a wait or a failed read and its retry, set the height it holds.
export const listArrived = (view: PanelRoute["view"], get: AtomRead = readAtom) =>
  view === "threads"
    ? get(threadStateAtom).collection.phase === "ready"
    : view !== "work-list" || get(workListsAtom).phase === "ready";

/** Whether the view of the panel's opening stands, which the view's own mount says
 *  (panel-nodes.js, `standView`). */
export const viewStands = (get: AtomRead) =>
  viewStanding(get)?.opening === get(panelAtom).opening;
