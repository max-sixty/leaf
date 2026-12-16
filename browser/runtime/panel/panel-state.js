/* Compiled from panel-state.ts by build/typescript.mjs; edit that file. */ /* Pure UI state machine and document-scoped Effect Atom store for the floating panel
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
import {                createStateAtom } from "../base/state-atom.js";

import {
  panelRouteKey,
  panelRouteOver,
  pathToRoute,


} from "./panel-routes.js";























































const EMPTY_TRAIL                        = Object.freeze([]);
const EMPTY_UNFOLDED                      = new Set();
const EMPTY_KEYS                    = Object.freeze([]);

export const INITIAL_PANEL_STATE               = Object.freeze({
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
  threadsSettle: Object.freeze({ gen: 0, keys: EMPTY_KEYS }),
});

// A list search's highlighted row holds only until the query next changes, even back to
// words it held before, so each change counts (panel-view.ts, `activeSearchKey`).
const withQuery = (state              , query        )               =>
  query === state.query ? state : { ...state, query, queryEdit: state.queryEdit + 1 };

function withTrail(
  state              ,
  nextTrail                       ,
  overrides

    = {},
)               {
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
      ? { gen: state.threadsSettle.gen, keys: EMPTY_KEYS }
      : state.threadsSettle;

  if (
    trail === state.trail &&
    openingId === state.openingId &&
    searching === state.searching &&
    threadExpanded === state.threadExpanded &&
    fieldExpanded === state.fieldExpanded &&
    unfolded === state.unfolded &&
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
    openItem,
    threadsSettle,
  };
}

/** Pure transition function for floating-panel UI state. Returns the previous `state`
 *  reference unchanged on no-op actions. */
export function reducePanel(state              , action             )               {
  switch (action._tag) {
    case "Open": {
      const { route, replace = false } = action;
      const before = state.trail.at(-1);
      let nextTrail                        =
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
        { view: "errors"         , errors: nextErrors },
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



















// The reading of where the open thread is drawn, as the panel takes it
// (records/thread/destination.js): where it is drawn, the move away from the primary
// the page has taken on (`handedOn`), and whether the panel is the primary reader.






// The lists a thread's view stands over where it arrives without its own: those
// standing, where their top is a list a thread opens over, else Threads, as an `Open`
// of the thread does (`panelRouteOver`).
const THREAD_OVER = panelRouteOver({ view: "thread", thread: "" }) ?? [];
const THREADS             = Object.freeze({ view: "threads" });
const listsUnder = (trail                       )                        => {
  const top = trail.at(-1);
  return top && THREAD_OVER.some((view) => view === top.view) ? trail : [THREADS];
};
// One route for each thread, so a view's route is the same while it stands.
const threadRoutes = new Map                    ();
const threadRoute = (thread        ) => {
  let route = threadRoutes.get(thread);
  if (!route)
    threadRoutes.set(thread, (route = Object.freeze({ view: "thread", thread })));
  return route;
};

/** What the panel shows: what its own acts left (`acted`), and over its lists the
 *  thread the reading puts in its view while the panel is the primary reader: the one
 *  the reading puts in the primary, or the one that arrived in the view
 *  (`under.thread`) that the reading has moved to the page, until the user has landed
 *  on the page's drawing of it, so the view they are in goes only once they have left
 *  it; never the reading the panel's own act let go of (`left`). A thread closed, or
 *  one the reading no longer holds, as a refused send's or an undone comment's,
 *  leaves the view nothing to draw. The thread stands over the lists it arrived over,
 *  else as an `Open` of it would; once it goes the lists it took go with it, as a
 *  `Close` does, unless the panel's own way back returned to them. It depends only on
 *  what it reads, so a reading taken in the middle of a change, as one inside an
 *  `Atom.batch`, says nothing a later one doesn't. */
export function composed(acted              , reading              )               {
  const { drawn, handedOn, primary } = reading;
  const thread =
    primary &&
    drawn &&
    drawn !== acted.left &&
    (drawn.at === "primary" ||
      (drawn.key === acted.under?.thread && handedOn !== drawn))
      ? drawn.key
      : null;
  const opening = `${acted.openingId}:${thread ?? ""}`;
  const unreadSeat = acted.unreadSeatAt === opening;
  if (thread)
    return {
      ...acted,
      trail: [
        ...(acted.under?.thread === thread
          ? acted.under.lists
          : listsUnder(acted.trail)),
        threadRoute(thread),
      ],
      opening,
      unreadSeat,
    };
  // The view a thread stood over its lists in went with them.
  return acted.under && !acted.trail.length
    ? {
        ...acted,
        opening,
        unreadSeat,
        searching: false,
        threadExpanded: false,
        unfolded: acted.unfolded.size ? EMPTY_UNFOLDED : acted.unfolded,
      }
    : { ...acted, opening, unreadSeat };
}

// Two states draw the same view: the same trail, opening and the rest.
const sameTrail = (a                       , b                       ) =>
  a.length === b.length && a.every((route, at) => route === b[at]);

/** Creates the floating panel's document-scoped Effect Atom store in `doc`'s shared
 *  `AtomRegistry`. Its state is what the panel's acts left, composed with the reading
 *  of where the open thread is drawn (`composed`). An act that takes the thread's view
 *  away lets go of it (`letGo`) and stands the lists it leaves, in one change. */
export function createPanelStore(
  doc          ,
  {
    reading,
    letGo,
  }


   ,
)             {
  const { registry } = documentRuntimeFor(doc);
  const acted = createStateAtom(INITIAL_PANEL_STATE, { registry });
  const readingAtom = Atom.make(reading).pipe(
    Atom.withEquality              (
      (a, b) =>
        a.drawn === b.drawn && a.handedOn === b.handedOn && a.primary === b.primary,
    ),
  );
  // A composed trail equal to the last keeps its identity, which readers of the trail
  // compare (`trailAtom`).
  let lastTrail                        = EMPTY_TRAIL;
  const stable = (state              )               => {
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
  const dispatch = (action             )                      => {
    const prev = peek();
    const next = reducePanel(prev, action);
    if (next === prev) return { prev, next, changed: false };
    const standing = prev.trail.at(-1)?.thread ?? null;
    const dropped = standing !== null && next.trail.at(-1)?.thread !== standing;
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
      const left = dropped ? readingNow().drawn : before.left;
      if (standing && dropped) letGo(standing);
      acted.set({
        ...next,
        trail,
        under: dropped ? null : before.under,
        left,
      });
    });
    return { prev, next: peek(), changed: true };
  };
  const arrive = (thread        , { open }                   ) => {
    const before = acted.peek();
    if (before.under?.thread === thread && before.left === null) return;
    const shown = peek();
    const lists =
      shown.trail.at(-1)?.thread === thread
        ? shown.trail.slice(0, -1)
        : listsUnder(before.trail);
    acted.set({
      ...before,
      under: { thread, lists },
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
