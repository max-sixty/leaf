/* The floating panel's navigation: the acts that turn, open and put away its views over
   the store's trail (panel-state.js), and what each does to the user standing there. The
   view's events, the page's keys and doors, history and the thread views all act through
   these, so a view opens, holds the user's place in the list it opened over and hands
   them back the same way whichever of them asked. What happened outside the view that
   lands the user in it goes to the view as a `PanelAct` (panel-view.js, `PanelActs`). */
import { Atom } from "/vendor/effect-ui.js";
import { type AtomRead, readAtom } from "../base/state-atom.js";
import { coarsePointer } from "../base/pointer.js";
import {
  currentLocationIn,
  focusDestination,
  focused,
  pressLed,
} from "../dom/focus.js";
import { letGo, openLayer } from "../dom/focus-layers.js";
import { playMotion } from "../dom/motion.js";
import { leavePageModes } from "../dom/page-modes.js";
import type { UserIntent } from "../dom/user-intent.js";
import { listenEvents } from "../lib/effect-helpers.js";
import { closestAcross, renderedUnder } from "../lib/shadow-tree.js";
import type { readPlace } from "../records/history.js";
import { drawnThreadId, THREAD } from "../records/thread/selectors.js";
import { threadNamed, threadStateAtom } from "../records/thread/state.js";
import { onListsAtom } from "../state/on-list-api.js";
import { agentAtom } from "../state/semantic-state.js";
import type { ChromeRest } from "../state/storage.js";
import { contentTop, type createBoxMotionController } from "./box-motion-controller.js";
import { drawnPanelLeaf, isPanelAnchored } from "./leaf-icon.js";
import {   
  type Opening,
  panelRouteKey,
  type PanelRoute,
  type PanelView,
  type PanelViews,
  type RouteFor,
  tabLabel,
  threadTitle, type OnListTab, type PanelDoor, type PanelTabId } from "./panel-routes.js";
import type { PanelEntering, PanelState } from "./panel-state.js";
import { PanelAct } from "./panel-view.js";

type BoxMotion = ReturnType<typeof createBoxMotionController>;
export type ListPlace = { row: string | null; rowTop: number | null; scroll: number };
// Whether the page's threads have arrived with its state, so a count is of all of them.
const inventoried = (get: AtomRead) => get(threadStateAtom).collection.phase === "ready";

export function createPanelNav(state: PanelState) {
  const { registry, box, opening, top, trail, inPanel, shownView } = state;
  // The box's motion while the box stands (box-motion-controller.js).
  let moving: BoxMotion | null = null;
  const motion = () => moving;
  // What happened outside the panel's view that lands the user in it (panel-view.js,
  // `PanelAct`), told to each view hearing then (`acts`), and to none before it hears.
  const hearers = new Set<(act: PanelAct) => void>();
  const tell = (act: PanelAct) => {
    for (const hear of hearers) hear(act);
  };
  const acts = listenEvents<PanelAct>((hear) => {
    hearers.add(hear);
    return () => hearers.delete(hear);
  });
  const focusLeaf = () => {
    const button = drawnPanelLeaf();
    if (button) focusDestination(button, "return");
  };
  // The vertical list-walk rows drawn by the open view (`data-lf-walk-key` markers,
  // excluding Versions' horizontal Compare column).
  const listRows = (): HTMLElement[] => {
    const view = shownView();
    return view
      ? [
          ...view.querySelectorAll<HTMLElement>(
            "[data-lf-walk-key]:not([data-lf-walk-column])",
          ),
        ]
      : [];
  };
  // What names a list's row: its item's key, or the route a menu row opens. A row that
  // is one part of a keyed item, as an On line is, takes the item's.
  const rowKey = (row: HTMLElement) =>
    row.dataset.lfKey ??
    row.dataset.lfRow ??
    row.closest(".lf-fp-view [data-lf-key]")?.getAttribute("data-lf-key") ??
    null;
  // Where the user stands in the open list: the row focus is on, or on a
  // control of, as an On line's Discuss is of its item, where that row stands in the
  // list (`rowTop`), and how far the list is scrolled. Its way back (`back`) and
  // history's record of the entry (`listShown`) both keep it.
  const placeOf = (): ListPlace | null => {
    const view = shownView();
    if (!view) return null;
    const focusedNode = focused(readAtom);
    // In a list's search, the row its combobox names, read from the field as a thread
    // arriving over the list finds it (`arrive`).
    const searchInput = box.nodes?.searchInput;
    const at =
      searchInput && focusedNode === searchInput
        ? (searchInput.ariaActiveDescendantElement ?? focusedNode)
        : focusedNode;
    const row = at
      ? at instanceof HTMLElement && at.matches(".lf-fp-compare") && view.contains(at)
        ? at
        : listRows().find((node) =>
            renderedUnder(at, node.closest("[data-lf-key]") ?? node),
          )
      : null;
    return {
      row: row ? rowKey(row) : null,
      rowTop: row ? contentTop(row, view) : null,
      scroll: view.scrollTop,
    };
  };
  // ---------- the views ----------
  // What each route the panel shows is, by its `view`, so the panel asks this table
  // rather than a route's name, and a new view is one entry here. A route names its
  // view and what that view shows. One that names a `thread` is that thread's view,
  // which draws the thread's card and whose height follows its messages, as the
  // header's "Opened" says (`holdThread`); every other view fits what
  // the user chose it to show and holds that (`refit`, `holdRoom`).
  // - `title`: its name, over it, on the way back to it and in the Escape that closes it;
  //   `quiet` where something in view already says it, so the heading names it to
  //   assistive tech alone, as On's tabs do.
  // - `row`: the menu leads to it by a row of the page's controls, which the panel then
  //   opens itself, those rows leading the menu in this order.
  // - `listed`: whether what it lists has arrived with the page's state. Until then it
  //   fits what it shows without holding that height (`holdRoom`), so the rows that
  //   arrive, after a wait or a failed read and its retry, set the height it holds.
  // Route keys and nesting parents (`panelRouteKey`, `panelRouteOver`, `pathToRoute`)
  // live in `panel-routes.ts` for `reducePanel` (`panel-state.ts`).
  const VIEWS: PanelViews = Object.freeze({
    menu: {
      title: () => "Menu",
      quiet: () => true,
      launcher: true,
    },
    threads: {
      title: () => "Threads",
      quiet: () => true,
      listed: inventoried,
    },
    thread: {
      title: (route, get) => threadTitle(route.thread, get(threadStateAtom)),
    },
    "on-list": {
      title: (_route, get) => tabLabel(get(state.atom).onListTab, get(agentAtom)),
      quiet: () => true,
      listed: (get) => get(onListsAtom).phase === "ready",
    },
    versions: {
      title: () => "Versions",
      launcher: true,
    },
    errors: {
      title: () => "Errors",
      launcher: true,
    },
    group: {
      title: (route) => route.group.label,
      launcher: true,
    },
  });
  const viewOf = <K extends PanelRoute["view"]>(
    route: RouteFor<K>,
  ): PanelView<RouteFor<K>> => VIEWS[route.view];
  const titleOf = (route: PanelRoute, get: AtomRead = readAtom) =>
    viewOf(route).title(route, get);
  // ---------- navigation ----------
  // Where the user stood in each list a view opened over (`placeOf`), which its way back
  // returns them to (`back`).
  const places = new WeakMap<PanelRoute, ListPlace>();
  // A list the panel opens, resolving with whether it stands once its arrival
  // completes (`transition`); a thread's view opens as the reading puts the thread here
  // (`arrive`).
  function open(
    route: PanelRoute,
    {
      replace = false,
      reopen = false,
      focus = true,
      entry = focus && !route.thread ? entering() : undefined,
    }: {
      replace?: boolean;
      reopen?: boolean;
      focus?: boolean;
      entry?: PanelEntering | undefined;
    } = {},
  ): Promise<boolean> {
    const before = top();
    if (before && panelRouteKey(before) === panelRouteKey(route) && !replace) {
      if (reopen) return arrival(opening());
      // A view the menu launches, such as Versions, hands the user back to the Leaf icon,
      // the menu's door, as the menu's own close does.
      if (viewOf(route).launcher) putAwayThen(() => {});
      else putAway();
      return Promise.resolve(false);
    }
    if (!viewOf(route).launcher) leavePageModes();
    const place = before && placeOf();
    const { next } = state.dispatch({
      _tag: "Open",
      route,
      replace,
      ...(entry ? { entry } : {}),
    });
    if (place && next.trail.at(-2) === before) places.set(before, place);
    if (box.nodes) openLayer(box.nodes.host);
    return transition(before);
  }
  // Asking to write is asking for the field, so a folded panel unfolds, and the field
  // stands for the page again, with nothing open above it.
  // How the act under way enters a list (panel-state.js, `PanelEntry`): led by a
  // pointer's press or not, under a coarse pointer or not, from the thread the user
  // stands in, on the page or in the panel.
  function entering(back: PanelEntering["back"] = null): PanelEntering {
    const stood = drawnThreadId(closestAcross(focused(readAtom), THREAD));
    return {
      press: pressLed(),
      coarse: coarsePointer.matches,
      stood: stood
        ? (threadNamed(stood, readAtom(threadStateAtom))?.key ?? null)
        : null,
      back,
    };
  }
  function clearRow() {
    const before = top();
    Atom.batch(() => {
      registry.set(state.restAtom, "row");
      state.dispatch({ _tag: "ClearRow" });
    });
    transition(before);
  }
  // Where the reader stood before stepping into the panel, which a row's command that acts
  // on that place gets back (records/history.js, `readPlace`).
  const held: { place: ReturnType<typeof readPlace> | null } = { place: null };
  // The user leaving a thread's reply for no view, whom the draw that takes the field's
  // box away puts on the Leaf icon (panel.js, `after`).
  const leavingReply: { intent: UserIntent | null } = { intent: null };
  // The page's field is asked for; the view lands in it where the field stands for the
  // page (panel-view.js, `PageFieldAsked`).
  function focusPageField() {
    leavingReply.intent = null;
    tell(PanelAct.PageFieldAsked());
  }
  // The field standing for the page again, with the caret left to an arrival that
  // places it itself once the panel has committed (Resume writing, records/draft-resume.js,
  // `resumeDraft`). A caret this panel moved in its own commit would land after the
  // arrival's handoff, and read to it as the user going elsewhere.
  function openPageField() {
    leavePageModes();
    clearRow();
    leavingReply.intent = null;
  }
  function writeOnPage() {
    openPageField();
    focusPageField();
  }
  // The way back to `place`, the list's place history recorded for the entry a step
  // Back returns to (`putThreadAway`), as the user left it, drawn afresh, else to the place the panel kept as the view
  // opened over the list (`places`), which a reload forgets.
  function back(place: ListPlace | null = null) {
    const before = top();
    const after = trail().at(-2);
    const kept = place ?? (after && places.get(after)) ?? null;
    // The thread the way back leaves, whose row it returns to where the user stood on
    // none.
    const left = state.thread();
    state.dispatch({
      _tag: "Back",
      entry: {
        ...entering({
          row: kept?.row ?? null,
          left: before ? panelRouteKey(before) : null,
          rowTop: kept?.rowTop ?? null,
          scroll: kept?.scroll ?? null,
        }),
        stood: left?.key ?? null,
      },
    });
    return transition(before);
  }
  // A press that puts the view away, the Leaf icon's or a door's, takes a user standing in
  // it back to the page, as Escape does (the `floating panel` rung), rather than
  // leaving focus on nothing as the view goes. One standing anywhere else stays there.
  function putAway() {
    const inside = Boolean(box.nodes && currentLocationIn(readAtom, box.nodes.opened));
    if (inside) letGo();
    close();
  }
  function close() {
    const before = top();
    Atom.batch(() => {
      state.dispatch({ _tag: "Close" });
      if (isPanelAnchored() && !state.row().response) state.anchoredRest.set("mark");
    });
    transition(before);
  }
  // A row's press puts away the view it stands in, the menu or a list it leads to, and
  // the command owns any navigation it causes. Hand back to the Leaf icon, the menu's door,
  // before its command runs, so the pressed row going takes no one's focus to the body:
  // a layer the command opens records the Leaf icon as where its close returns (dom/focus-layers.js,
  // `openLayer`), folding leaves the user on the Leaf icon it folds to, and a command that
  // places the user elsewhere still does. The hand-back comes before the state changes,
  // since Effect UI commits what is pending before a handler hears the Leaf icon's focus.
  // After it, Effect UI commits once per microtask and `box-motion-controller.ts` reports
  // the closed row rect while `!getTop()`, so the command runs against the cleared page
  // immediately and the panel commits once at the final state.
  function putAwayThen(run: () => unknown) {
    if (inPanel()) focusLeaf();
    close();
    run();
  }
  // ---------- reactive commit lifecycle ----------
  function setRest(rest: ChromeRest) {
    const before = top();
    // Folding takes away whatever the user was on in the panel but the Leaf icon, so it
    // keeps them on the Leaf icon it folds to; from the page they stay where they are.
    const inside = inPanel();
    Atom.batch(() => {
      registry.set(state.restAtom, rest);
      state.dispatch({ _tag: "SetRest", rest });
      transition(before);
    });
    if (inside) focusLeaf();
  }
  // ---------- motion: CSS container transitions and the Leaf icon's gestures ----------
  // The box's motion stands with the box (`bind`, box-motion-controller.js), and moves
  // nothing while no box does.
  // A thread's view arriving, or a view arriving in a thread's place, plays the box's
  // height once it has arrived, a send's included where the send starts the thread, so
  // the draws between play none.
  let arriving = 0;
  const playHeight = () => {
    if (!arriving) moving?.playPendingHeight();
  };
  // A view's arrival completes once the view stands (`Opening.shown`), unless a newer
  // opening has replaced it first, which wins. It resolves with whether the view stood.
  // Whatever waits on a view the panel shows waits on the one arrival that shows it; a
  // list takes its room as the draw that shows it commits (panel.js, `afterCommit`).
  const arrival = (at: Opening) => at.shown.then(() => opening() === at);
  // The act that left `before` standing no more: the view going away goes in the paint
  // that draws the one arriving, whose words fade in as the card transitions to its new
  // height. `stood` is what else the act shows in the view that arrived.
  function transition(before: PanelRoute | undefined, stood = () => {}) {
    const after = top();
    if ((before && panelRouteKey(before)) === (after && panelRouteKey(after)))
      return Promise.resolve(false);
    moving?.extendViewMotion();
    // Where no view arrives, nothing waits on the draw.
    if (!after) return Promise.resolve(false);
    const deferred = Boolean(before?.thread || after.thread);
    if (deferred) arriving += 1;
    return arrival(opening()).then((stands) => {
      if (stands) stood();
      const view = stands ? shownView() : null;
      if (view && moving && !moving.isSending())
        playMotion(view, [{ opacity: 0 }, { opacity: 1 }], {
          duration: moving.fadeMs(),
          easing: "linear",
        });
      if (deferred) {
        arriving -= 1;
        if (stands && !arriving) moving?.playPendingHeight({ includeSend: true });
      }
      return stands;
    });
  }
  function toggleFoldGroup(key: string) {
    moving?.refit();
    state.dispatch({ _tag: "ToggleFoldGroup", key });
  }
  // ---------- the head and the controls: the view's name, and its presses ----------
  // Threads' own search, which its search button and `/` in Threads open: a fresh
  // search the first time, and the one standing, words kept, after that. The view lands
  // the user in its field as it draws the search open (panel-view.js,
  // `onPropsChange`).
  function findThreads() {
    if (state.dispatch({ _tag: "OpenThreadsSearch" }).changed) moving?.refit();
  }
  function closeThreadSearch() {
    moving?.refit();
    state.dispatch({ _tag: "CloseThreadsSearch" });
    const view = shownView();
    if (!view) throw new Error("Closing thread search requires its mounted view");
    focusDestination(view, "return");
  }

  // The On list named `tab` turned to where On stands on the other, saying whether it
  // turned; its view is then drawn afresh, from its top (`viewKey`).
  function turn(tab: OnListTab, entry?: PanelEntering) {
    const { changed } = state.dispatch({
      _tag: "SelectOnListTab",
      tab,
      ...(entry ? { entry } : {}),
    });
    if (changed) moving?.refit();
    return changed;
  }
  // A tab keeps the user on it, as turning between the lists always has, so the press
  // that stands Threads in the list's place leaves focus on the Threads tab. The menu and
  // Threads are views of their own, so turning to or from either stands the other view in
  // its place.
  function turnTo(tab: PanelTabId, entry?: PanelEntering) {
    const listed = tab === "user" || tab === "agent";
    Atom.batch(() => {
      if (listed) turn(tab, entry);
      else state.dispatch({ _tag: "SetQuery", query: "" });
      if (!listed || !state.showing("on-list"))
        open(
          { view: listed ? "on-list" : tab },
          { replace: true, focus: false, entry },
        );
    });
  }
  // A door to one of the panel's views, as the Leaf icon opens the one its marks point at
  // and Go-to's `g T`, `g M`, `g A` and `g V` press theirs: it opens the view with no
  // search words standing, turns On to the list it names, or puts the view away where it
  // already stands, so the press that opened it closes it.
  function openDoor(door: PanelDoor) {
    Atom.batch(() => {
      state.dispatch({ _tag: "SetQuery", query: "" });
      if (door !== "user" && door !== "agent") {
        if (door === "threads") moving?.refit();
        open({ view: door });
      } else if (!turn(door, entering()) || !state.showing("on-list"))
        open({ view: "on-list" });
    });
  }
  // A list's search cleared, its field kept.
  function clearQuery() {
    moving?.refit();
    state.dispatch({ _tag: "SetQuery", query: "" });
    const input = box.nodes?.searchInput;
    if (input && focused(readAtom) !== input) focusDestination(input, "return");
  }
  return {
    ...state,
    motion,
    stand: (motion: BoxMotion | null) => (moving = motion),
    acts,
    tell,
    held,
    leavingReply,
    focusLeaf,
    placeOf,
    viewOf,
    titleOf,
    places,
    open,
    entering,
    clearRow,
    focusPageField,
    writeOnPage,
    openPageField,
    back,
    putAway,
    close,
    putAwayThen,
    setRest,
    playHeight,
    arrival,
    transition,
    toggleFoldGroup,
    findThreads,
    closeThreadSearch,
    clearQuery,
    turn,
    turnTo,
    openDoor,
  };
}
/** The panel as each of its parts reads it and acts on it: where it stands
 *  (panel-state.js) and its navigation. */
export type Panel = ReturnType<typeof createPanelNav>;
