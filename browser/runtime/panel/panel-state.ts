/* Pure UI state machine and document-scoped Effect Atom store for the floating panel, and
   the facts every part of the panel reads of it. Each fact is a function of the `get` of
   the atom reading it, or read now without one. A part changes the panel through
   the acts it names (`pushRoute` and the rest), `restPanel` and the acts of panel-nav.js.

   Owns the reactive panel UI state fields that both component gestures and external
   callers (Go-to doors, Escape rung, history traversal, thread reveal, the thread's
   head) read and decide: `trail`, `openingId`, `query` (with `queryEdit`, which
   counts its changes), `searching`, `workListTab`, `threadExpanded`, `fieldExpanded`,
   `unfolded` and `openItems`; and `unreadSeatAt`, the opening that offers Next unread.

   - Each act (`actsOn`) is one pure change of the state, published whole. It keeps the
     parent `PanelRoute`'s identity, for the place kept in each list a view opens over
     (panel-nav.js) and Questions' seating, advances `openingId` where the top route's
     key changes, and keeps what the user searched or opened in a list only while that
     list stands or a view stands over it.
   - `composed(acted, reading)` is the state the panel shows: what its acts left, with
     the thread the reading of where the open thread is drawn puts in its view over
     its lists, and the view's `opening`.
   - `createPanelStore(doc, ...)` holds what the panel's acts leave in one state atom
     (`createStateAtom`) inside `documentRuntimeFor(doc).registry` (so resetting the
     registry resets it cleanly), exposing the composed state as `atom` and
     `peek()`, the acts, and a thread's arrival as `arrive()`. */
import { drawnPanelIcon, panelNodes, activeView } from "./panel-nodes.js";
import { workListsAtom } from "../state/work-list-api.js";
import {
  Atom,
  AtomRegistry,
  Context,
  Effect,
  Layer,
  Option,
} from "/vendor/effect-ui.js";
import { documentRuntimeFor } from "../base/effect-runtime.js";
import { sameFields } from "../base/snapshot.js";
import { type AtomRead, readAtom, stateUntil } from "../base/state-atom.js";
import { box as commentBox, commentSeat } from "../annotations/composing/box.js";
import {
  offeredWords,
  offersToFinger,
  selectedBox,
} from "../annotations/composing/page-selection.js";
import { longPressTarget } from "../annotations/composing/long-press.js";
import { pageSearchOpen } from "../annotations/composing/page-search.js";
import { modeSays } from "../dom/keyboard/shown-keys.js";
import { hasActivePageModes } from "../dom/page-modes.js";
import { holdsDraft } from "../records/comment-field.js";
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
import { versionsAtom } from "../features/version-picker.js";
import { type ChromeRest, chromeRest } from "../state/storage.js";
import { panelAnchoredAtom } from "./icon.js";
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
  // The work list's items the user opened in place, the last opened last, or null while
  // it stands as it opened.
  readonly openItems: readonly string[] | null;
  // How the row stands on this page for now, over the rest the user keeps (`keptRest`),
  // which it leaves as it is. "row" from when they go to write on the page, or stand on
  // its draft as a `t` walk stop, until they are done (`doneWriting`) or a view opens.
  // "mark" once the row gave way to where the user went (keys.ts, `giveWay`), until
  // they unfold it or it stands for writing.
  readonly restHere: ChromeRest | null;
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
  openItems: null,
  restHere: null,
  entry: null,
});

// A list search's highlighted row holds only until the query next changes, even back to
// words it held before, so each change counts (panel-view.ts, `activeSearchKey`).
const withQuery = (state: PanelUiState, query: string): PanelUiState =>
  query === state.query ? state : { ...state, query, queryEdit: state.queryEdit + 1 };

type Turned = Pick<PanelUiState, "trail"> &
  Partial<
    Pick<
      PanelUiState,
      "searching" | "threadExpanded" | "fieldExpanded" | "unfolded" | "restHere"
    >
  >;
// How the row stands here once the user is done writing.
const written = ({ restHere }: PanelUiState) => (restHere === "row" ? null : restHere);
// `state` with other views standing, entered as the act says (`entry`), or the same
// `state` where nothing changes.
function withTrail(
  state: PanelUiState,
  { trail: views, ...turned }: Turned,
  entered?: PanelEntering,
): PanelUiState {
  const trail = views.length ? views : state.trail.length ? EMPTY_TRAIL : state.trail;
  const before = state.trail.at(-1);
  const after = trail.at(-1);
  const keyChanged =
    (before ? panelRouteKey(before) : null) !== (after ? panelRouteKey(after) : null);
  const openingId = keyChanged ? state.openingId + 1 : state.openingId;
  const next: PanelUiState = {
    ...state,
    // Threads' search lasts while Threads stands in the trail (including a thread opened
    // over it).
    searching: state.searching && trail.some((level) => level.view === "threads"),
    // As do the lines opened in a work list.
    openItems: trail.some((level) => level.view === "work-list")
      ? state.openItems
      : null,
    threadExpanded: state.threadExpanded && Boolean(after),
    restHere: written(state),
    ...turned,
    trail,
    openingId,
    // A change of view is entered as the act says, or not at all.
    ...(keyChanged && {
      entry: entered ? { ...entered, at: `${openingId}:${state.workListTab}` } : null,
    }),
  };
  return sameFields(state, next) ? state : next;
}

/** One act's change of the panel's state: the same state where it changes nothing. */
type Turn = (state: PanelUiState) => PanelUiState;
const AWAY = { trail: EMPTY_TRAIL, searching: false, threadExpanded: false } as const;

/** The acts that change the panel's state, each the change it makes, which panel-nav.js
 *  composes into what a view's opening, way back and close do. */
export const actsOn = <Result>(act: (turn: Turn) => Result) => ({
  /** Stands `route` over the view standing, or in its place (`replace`). */
  pushRoute: (
    route: PanelRoute,
    {
      replace = false,
      entry,
    }: { replace?: boolean; entry?: PanelEntering | undefined } = {},
  ) =>
    act((state) => {
      const before = state.trail.at(-1);
      const under = replace ? state.trail.slice(0, -1) : [];
      const trail = under.length
        ? [...under, route]
        : !replace &&
            before &&
            panelRouteOver(route)?.some((view) => view === before.view)
          ? [before, route]
          : pathToRoute(route);
      return withTrail(state, { trail }, entry);
    }),
  /** Takes the top view away, back to the one it stood over. */
  popRoute: (entry?: PanelEntering) =>
    act((state) =>
      state.trail.length
        ? withTrail(state, { trail: state.trail.slice(0, -1) }, entry)
        : state,
    ),
  /** Takes every view away. */
  closeRoutes: () =>
    act((state) =>
      withTrail(state, {
        ...AWAY,
        unfolded: state.unfolded.size ? EMPTY_UNFOLDED : state.unfolded,
      }),
    ),
  /** Takes every view away for the row, where the user writes on the page. */
  standRow: () => act((state) => withTrail(state, { ...AWAY, restHere: "row" })),
  /** The user is done writing on the page. */
  doneWriting: () => act((state) => withTrail(state, { trail: state.trail })),
  /** Takes every view away as the panel rests at `rest`, which `restHere` says where the
   *  user doesn't keep it so. */
  restRoutes: (rest: ChromeRest, restHere: ChromeRest | null) =>
    act((state) =>
      withTrail(state, {
        ...AWAY,
        restHere,
        fieldExpanded: rest !== "mark" && state.fieldExpanded,
      }),
    ),
  /** Errors' list without the error `id`, or without any where `id` is null. */
  dropErrors: (id: number | null) =>
    act((state) => {
      const top = state.trail.at(-1);
      if (top?.view !== "errors") return state;
      const errors = id === null ? [] : top.errors.filter((error) => error.id !== id);
      return withTrail(state, {
        trail: [...state.trail.slice(0, -1), { view: "errors", errors }],
      });
    }),
  setQuery: (query: string) => act((state) => withQuery(state, query)),
  openThreadsSearch: () =>
    act((state) =>
      state.searching ? state : { ...withQuery(state, ""), searching: true },
    ),
  closeThreadsSearch: () =>
    act((state) =>
      state.searching || state.query
        ? { ...withQuery(state, ""), searching: false }
        : state,
    ),
  selectWorkListTab: (tab: WorkListOwner, entry?: PanelEntering) =>
    act((state) =>
      tab === state.workListTab
        ? state
        : {
            ...state,
            workListTab: tab,
            openItems: null,
            entry: entry ? { ...entry, at: `${state.openingId}:${tab}` } : null,
          },
    ),
  toggleExpand: () =>
    act((state) =>
      state.trail.at(-1)?.view === "thread"
        ? { ...state, threadExpanded: !state.threadExpanded }
        : { ...state, fieldExpanded: !state.fieldExpanded },
    ),
  clearFieldExpanded: () =>
    act((state) => (state.fieldExpanded ? { ...state, fieldExpanded: false } : state)),
  toggleUnfolded: (key: string) =>
    act((state) => {
      const unfolded = new Set(state.unfolded);
      if (!unfolded.delete(key)) unfolded.add(key);
      return { ...state, unfolded };
    }),
  /** The opening of the thread standing offers Next unread. */
  offerUnread: () =>
    act((state) =>
      state.unreadSeat
        ? state
        : { ...state, unreadSeatAt: state.opening, unreadSeat: true },
    ),
  setOpenItems: (keys: readonly string[]) =>
    act((state) =>
      state.trail.at(-1)?.view === "work-list" ? { ...state, openItems: keys } : state,
    ),
});

export interface PanelStateStore extends ReturnType<typeof actsOn<boolean>> {
  readonly atom: Atom.Atom<PanelUiState>;
  /** The state, without following it. */
  peek(): PanelUiState;
  /** The thread `thread` arrives in the view (thread.js, `arrive`), a fresh
   *  opening of it unless the view already stands for it (`again`): the lists standing
   *  under it are the ones it stands over from now on, so its going takes them with it,
   *  and Expand stays as it stood where a view stood as it arrived. */
  arrive(thread: string, options: { open: boolean; again: boolean }): void;
}

// The reading of where the open thread is drawn, as the panel takes it
// (records/thread/destination.js): where it is drawn, the move away from the primary
// the page has taken on (`handedOn`), and whether the panel is the primary thread view.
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
 *  thread the reading puts in its view while the panel is the primary thread view: the one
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

function makePanelStore(
  registry: AtomRegistry.AtomRegistry,
  {
    reading,
    letGo,
  }: {
    reading: (get: AtomRead) => PanelReading;
    letGo: (key: string) => void;
  },
): PanelStateStore {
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
  // Makes an act's change, and says whether it changed anything.
  const act = (turn: Turn) => {
    const prev = peek();
    const next = turn(prev);
    if (next === prev) return false;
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
    return true;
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
      restHere: written(before),
    });
  };
  return { atom, peek, arrive, ...actsOn(act) };
}

/** Creates the floating panel's document-scoped Effect Atom store in `doc`'s shared
 *  `AtomRegistry`. Its state is what the panel's acts left, composed with the reading
 *  of where the open thread is drawn (`composed`). An act that takes the thread's view
 *  away lets go of it (`letGo`) and stands the lists it leaves, in one change. */
export function createPanelStore(
  doc: Document,
  options: {
    reading: (get: AtomRead) => PanelReading;
    letGo: (key: string) => void;
  },
): PanelStateStore {
  return makePanelStore(documentRuntimeFor(doc).registry, options);
}

export type SearchMode = "" | "menu" | "threads" | "page";

/** How the user keeps the panel: folded at its icon where the page seats it, else as
 *  their own fold or unfold left it on every page. The row stands while the page holds
 *  unsent words they haven't folded it over (`foldedOver`), else as this page last
 *  needed it (`restHere`), else as they keep it. */
export const keptRest = (get: AtomRead = readAtom): ChromeRest =>
  get(panelAnchoredAtom) ? "mark" : get(chromeRest);

// Room under or over the words for the handles a finger drags, and with it the row and
// its gap where it opens above or below a seated icon rather than on the icon's line.
const HANDLE_REACH = 32;
const SEATED_REACH = HANDLE_REACH + 62;

// Whether what the list `view` shows has arrived with the page's state. Until then it fits
// what it shows without holding that height (box-motion.js, `holdRoom`), so the rows
// that arrive, after a wait or a failed read and its retry, set the height it holds.
export const listArrived = (view: PanelRoute["view"], get: AtomRead = readAtom) =>
  view === "threads"
    ? get(threadStateAtom).collection.phase === "ready"
    : view !== "work-list" || get(workListsAtom).phase === "ready";

const makePanelStoreService = Effect.gen(function* () {
  const registry = yield* AtomRegistry.AtomRegistry;
  const read: AtomRead = (atom) => registry.get(atom);
  // What stands the row over a fold: the page's unsent words, else what a finger holds or
  // the words it has selected.
  const wordsHeld = Atom.make((get) =>
    holdsDraft(get, PAGE_DRAFT)
      ? PAGE_DRAFT
      : (get(longPressTarget) ?? (offersToFinger(get) && get(offeredWords))),
  );
  // Whether the user folded the row over those words, until they give way to others or
  // go.
  const foldedOver = stateUntil(wordsHeld, false, { registry });

  // The panel's view of a thread is the thread the reading of where the open thread is
  // drawn puts in the primary, while the panel is the primary, or one the reading has
  // moved to the page until the user has landed there (records/thread/destination.js,
  // `drawnAtom`, `handedOn`). Its trail holds the lists the view opened over. The panel's
  // own way back, Close and doors taking the view away from a thread let go of it: the
  // editing session of its reply ends, keeping the draft, since the field no longer draws
  // that reply, and the thread closes unless the reading has moved it to the page, where
  // it stays (`leave`).
  const store = makePanelStore(registry, {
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

  /** Folds the row to the icon or stands it: as the user keeps it, by their own fold or
   *  unfold while the panel floats, else on this page alone (`here`). */
  const restPanel = (rest: ChromeRest, here = false) => {
    foldedOver.set(rest === "mark");
    if (!here && !read(panelAnchoredAtom)) registry.set(chromeRest, rest);
    store.restRoutes(rest, rest === keptRest(read) ? null : rest);
  };
  /** Puts away the row standing over the fold the user keeps, with the words it holds. */
  const putRowAway = () => {
    foldedOver.set(true);
    store.doneWriting();
  };
  /** Takes the page's unsent words up again, as the user goes back to write in them. */
  const takeUpWords = () => foldedOver.set(false);

  const trail = (get: AtomRead = read) => get(store.atom).trail;
  const top = (get: AtomRead = read) => trail(get).at(-1);
  // Whether `view` stands over the row.
  const shows = (view: PanelRoute["view"], get: AtomRead = read) =>
    top(get)?.view === view;
  // The thread the view stands for.
  const thread = (get: AtomRead = read) => threadOf(top(get), get(threadStateAtom));
  // While the menu stands the field is its search, so the user narrows the menu by
  // typing; Threads' search opens on `/` or its press; and the page's is
  // page search's, which takes the field from either. The user chose the menu's search,
  // with the menu as the tabbed view's first tab.
  const search = (get: AtomRead = read): SearchMode =>
    pageSearchOpen(get)
      ? "page"
      : shows("menu", get)
        ? "menu"
        : get(store.atom).searching && shows("threads", get)
          ? "threads"
          : "";
  // Whether a folded panel has room to unfold and offer the words a finger selects: not
  // where the row would cover them, though it may cover part of what a finger holds. A
  // press on the icon offers those, in the field under Threads. Read as words are offered
  // rather than as they scroll, so the row doesn't come and go under a scroll.
  const roomToOffer = Atom.make((get) => {
    get(offeredWords);
    const icon = drawnPanelIcon()?.getBoundingClientRect();
    const words = selectedBox();
    if (!icon || !words || get(longPressTarget)) return true;
    const reach = get(panelAnchoredAtom) ? SEATED_REACH : HANDLE_REACH;
    return words.bottom <= icon.top - reach || words.top >= icon.bottom + reach;
  });
  const row = (get: AtomRead = read) => {
    const anchored = get(panelAnchoredAtom);
    const response = get(commentBox.atom).on !== null && get(commentSeat) === "panel";
    const inMode = modeSays(get) !== null;
    const bare = !top(get) && !search(get) && !response;
    // A page mode holds the row up while it stands, so its name and ✕ show (panel.ts,
    // "The row"), and the fold the user chose returns as the mode ends. Go-to, which
    // disturbs nothing, leaves a fold as it stands. A page opened at an older version holds
    // it up too, so it says so and offers the latest.
    const { shown, ready } = get(versionsAtom).latest;
    const older = shown !== null && ready === null;
    const held = hasActivePageModes(get) || older;
    const canClose = !search(get) && !inMode && !response && !older;
    const words = !get(foldedOver.atom) && get(wordsHeld);
    const stands = words === PAGE_DRAFT || (Boolean(words) && get(roomToOffer));
    const { restHere } = get(store.atom);
    const keepsFolded = keptRest(get) === "mark";
    const restsFolded = (restHere === "mark" || keepsFolded) && !held && !stands;
    const folded = restsFolded && bare && restHere !== "row";
    return {
      anchored,
      response,
      held,
      canClose,
      // Whether the panel returns to the icon once the view over it is put away.
      restsFolded,
      folded,
      // Whether the row stands over the fold the user keeps, until they put it away.
      overFold: keepsFolded && bare && !held && (restHere === "row" || stands),
    };
  };
  // Where the words in the field go: the page's draft, or the open thread's reply, none
  // where its thread is gone.
  const standingDraft = (get: AtomRead = read) => {
    const key = top(get)?.thread;
    return !key ? PAGE_DRAFT : thread(get) ? replyContext(key) : null;
  };
  const hasFieldDraft = (get: AtomRead = read) => {
    const draft = standingDraft(get);
    return draft !== null && holdsDraft(get, draft);
  };
  // Whether the panel stands widened: a thread view widens on its head's Expand press
  // (and stays wide across replies and thread switches until the panel closes), and a
  // long draft widens on the box's More room mark while it holds words.
  const expanded = (get: AtomRead = read) => {
    const { threadExpanded, fieldExpanded } = get(store.atom);
    const view = top(get)?.view;
    return (
      !search(get) &&
      (view ? view === "thread" && threadExpanded : fieldExpanded && hasFieldDraft(get))
    );
  };
  /** Whether the view of the panel's opening stands, which the view's own mount says
   *  (panel-nodes.js, `standView`). */
  const isViewOpen = (get: AtomRead = read) =>
    activeView(get)?.opening === get(store.atom).opening;

  return {
    ...store,
    restPanel,
    putRowAway,
    takeUpWords,
    trail,
    top,
    shows,
    thread,
    search,
    row,
    hasFieldDraft,
    expanded,
    isViewOpen,
  };
});

export type PanelStoreService = Effect.Success<typeof makePanelStoreService>;

/** The document's scoped floating-panel state store and derived readings. */
export class PanelStore extends Context.Service<PanelStore, PanelStoreService>()(
  "leaf/PanelStore",
) {
  static readonly layer = Layer.effect(PanelStore, makePanelStoreService);
}
