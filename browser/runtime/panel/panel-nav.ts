/* The floating panel's navigation: the acts that turn, open and put away its views over
   the store's trail (panel-state.js), and what each does to the user standing there. It
   keeps the place each list was left at, which only its own acts write. The
   view's events, the page's keys and doors, history and the thread views all act through
   these, so a view opens, holds the user's place in the list it opened over and hands
   them back the same way whichever of them asked. What happened outside the view that
   lands the user in it goes to the view as a `PanelAct` (panel-events.js). */
import { Atom } from "/vendor/effect-ui.js";
import { type AtomRead, readAtom } from "../base/state-atom.js";
import { readPageControls } from "../base/page-controls.js";
import { coarsePointer } from "../base/pointer.js";
import { modeSays } from "../dom/keyboard/shown-keys.js";
import {
  currentLocationIn,
  focusDestination,
  focused,
  pressLed,
} from "../dom/focus.js";
import { letGo, openLayer } from "../dom/focus-layers.js";
import { leavePageModes } from "../dom/page-modes.js";
import { closestAcross, renderedUnder } from "../lib/shadow-tree.js";
import { drawnThreadId, THREAD } from "../records/thread/selectors.js";
import { threadNamed, threadStateAtom } from "../records/thread/state.js";
import { agentAtom } from "../state/semantic-state.js";
import type { ChromeRest } from "../state/storage.js";
import { boxMotion, contentTop } from "./box-motion.js";
import { drawnPanelLeaf, isPanelAnchored } from "./leaf-icon.js";
import {
  type Opening,
  panelRouteKey,
  type PanelRoute,
  type PanelView,
  type PanelViews,
  type RouteFor,
  tabLabel,
  threadTitle,
  type OnListTab,
  type PanelDoor,
  type PanelTabId,
} from "./panel-routes.js";
import {
  dispatchPanel,
  type PanelEntering,
  panelAtom,
  panelOpening,
  panelRow,
  panelSearch,
  panelShows,
  panelThread,
  panelTop,
  panelTrail,
  restPanel,
  restSeated,
} from "./panel-state.js";
import { inPanel, panelNodes, shownView } from "./panel-nodes.js";

export type ListPlace = { row: string | null; rowTop: number | null; scroll: number };

export const focusLeaf = () => {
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
// list (`rowTop`), and how far the list is scrolled. Its way back (`goBack`) and
// history's record of the entry (`listShown`) both keep it.
export const listPlace = (): ListPlace | null => {
  const view = shownView();
  if (!view) return null;
  const focusedNode = focused(readAtom);
  // In a list's search, the row its combobox names, read from the field as a thread
  // arriving over the list finds it (`arrive`).
  const searchInput = panelNodes()?.searchInput;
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
// - `launcher`: the menu launches it, so opening it leaves no page mode to put away,
//   and asking for it again where it shows hands the user back to the Leaf icon, as
//   the menu's own close does.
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
  },
  thread: {
    title: (route, get) => threadTitle(route.thread, get(threadStateAtom)),
  },
  "on-list": {
    title: (_route, get) => tabLabel(get(panelAtom).onListTab, get(agentAtom)),
    quiet: () => true,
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
export const viewTitle = (route: PanelRoute, get: AtomRead = readAtom) =>
  viewOf(route).title(route, get);
export const viewIsQuiet = (route: PanelRoute) => Boolean(viewOf(route).quiet?.(route));
// ---------- navigation ----------
// Where the user stood in each list a view opened over (`listPlace`), which its way back
// returns them to (`goBack`).
const places = new WeakMap<PanelRoute, ListPlace>();
const raisePanel = () => {
  const host = panelNodes()?.host;
  if (host) openLayer(host);
};
// A list the panel opens, resolving with whether it stands once its arrival
// completes (`transition`); a thread's view opens as the reading puts the thread here
// (`arrive`).
export function openPanel(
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
  const before = panelTop();
  if (before && panelRouteKey(before) === panelRouteKey(route) && !replace) {
    if (reopen) return viewArrival();
    // A view the menu launches, such as Versions, hands the user back to the Leaf icon,
    // the menu's door, as the menu's own close does.
    if (viewOf(route).launcher) putAwayThen(() => {});
    else putPanelAway();
    return Promise.resolve(false);
  }
  if (!viewOf(route).launcher) leavePageModes();
  const place = before && listPlace();
  const { next } = dispatchPanel({
    _tag: "Open",
    route,
    replace,
    ...(entry ? { entry } : {}),
  });
  if (place && next.trail.at(-2) === before) places.set(before, place);
  raisePanel();
  return transition(before);
}
/** The view gives way to the thread the reading put in it (panel-state.js,
 *  `threadArrived`), keeping the user's place in the list it arrives over; `stood` runs
 *  once the thread's view stands. */
export function giveWayToThread(stood: () => void) {
  const parent = panelTrail().at(-2);
  const place =
    parent && shownView()?.dataset.lfRoute === parent.view ? listPlace() : null;
  if (parent && place) places.set(parent, place);
  raisePanel();
  return transition(parent, stood);
}
// How the act under way enters a list (panel-state.js, `PanelEntry`): led by a
// pointer's press or not, under a coarse pointer or not, from the thread the user
// stands in, on the page or in the panel.
function entering(back: PanelEntering["back"] = null): PanelEntering {
  const stood = drawnThreadId(closestAcross(focused(readAtom), THREAD));
  return {
    press: pressLed(),
    coarse: coarsePointer.matches,
    stood: stood ? (threadNamed(stood, readAtom(threadStateAtom))?.key ?? null) : null,
    back,
  };
}
export function clearPanelRow() {
  const before = panelTop();
  Atom.batch(() => {
    restPanel("row");
    dispatchPanel({ _tag: "ClearRow" });
  });
  transition(before);
}
// The way back to `place`, the list's place history recorded for the entry a step
// Back returns to (`putThreadAway`), as the user left it, drawn afresh, else to the place the panel kept as the view
// opened over the list (`places`), which a reload forgets.
export function goBack(place: ListPlace | null = null) {
  const before = panelTop();
  const after = panelTrail().at(-2);
  const kept = place ?? (after && places.get(after)) ?? null;
  // The thread the way back leaves, whose row it returns to where the user stood on
  // none.
  const left = panelThread();
  dispatchPanel({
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
export function putPanelAway() {
  const opened = panelNodes()?.opened;
  if (opened && currentLocationIn(readAtom, opened)) letGo();
  closePanel();
}
export function closePanel() {
  const before = panelTop();
  Atom.batch(() => {
    dispatchPanel({ _tag: "Close" });
    if (isPanelAnchored() && !panelRow().response) restSeated("mark");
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
// After it, Effect UI commits once per microtask and `box-motion.ts` reports
// the closed row rect while no view stands, so the command runs against the cleared page
// immediately and the panel commits once at the final state.
export function putAwayThen(run: () => unknown) {
  if (inPanel()) focusLeaf();
  closePanel();
  run();
}
// ---------- reactive commit lifecycle ----------
export function setPanelRest(rest: ChromeRest) {
  const before = panelTop();
  // Folding takes away whatever the user was on in the panel but the Leaf icon, so it
  // keeps them on the Leaf icon it folds to; from the page they stay where they are.
  const inside = inPanel();
  Atom.batch(() => {
    restPanel(rest);
    dispatchPanel({ _tag: "SetRest", rest });
    transition(before);
  });
  if (inside) focusLeaf();
}
// ---------- motion: CSS container transitions and the Leaf icon's gestures ----------
// The box's motion stands with the box (`bind`, box-motion.js), and moves
// nothing while no box does.
// A thread's view arriving, or a view arriving in a thread's place, plays the box's
// height once it has arrived, a send's included where the send starts the thread, so
// the draws between play none.
let arriving = 0;
export const playHeight = () => {
  if (!arriving) boxMotion()?.playPendingHeight();
};
// A view's arrival completes once the view stands (`Opening.shown`), unless a newer
// opening has replaced it first, which wins. It resolves with whether the view stood.
// Whatever waits on a view the panel shows waits on the one arrival that shows it; a
// list takes its room as the draw that shows it commits (panel.js, `afterCommit`).
const arrival = (at: Readonly<Opening>) => at.shown.then(() => panelOpening() === at);
export const viewArrival = () => arrival(panelOpening());
// The act that left `before` standing no more: the view going away goes in the paint
// that draws the one arriving, whose words fade in as the card transitions to its new
// height. `stood` is what else the act shows in the view that arrived.
function transition(before: PanelRoute | undefined, stood = () => {}) {
  const after = panelTop();
  if ((before && panelRouteKey(before)) === (after && panelRouteKey(after)))
    return Promise.resolve(false);
  boxMotion()?.captureHeight();
  // Where no view arrives, nothing waits on the draw.
  if (!after) return Promise.resolve(false);
  const deferred = Boolean(before?.thread || after.thread);
  if (deferred) arriving += 1;
  return arrival(panelOpening()).then((stands) => {
    if (stands) stood();
    const view = stands ? shownView() : null;
    if (view) boxMotion()?.fadeIn(view);
    if (deferred) {
      arriving -= 1;
      if (stands && !arriving) boxMotion()?.playPendingHeight({ includeSend: true });
    }
    return stands;
  });
}
export function toggleFoldGroup(key: string) {
  boxMotion()?.refit();
  dispatchPanel({ _tag: "ToggleFoldGroup", key });
}
// ---------- the head and the controls: the view's name, and its presses ----------
// Threads' own search, which its search button and `/` in Threads open: a fresh
// search the first time, and the one standing, words kept, after that. The view lands
// the user in its field as it draws the search open (panel-view.js,
// `shownAnew`).
export function findThreads() {
  if (dispatchPanel({ _tag: "OpenThreadsSearch" }).changed) boxMotion()?.refit();
}
export function closeThreadSearch() {
  boxMotion()?.refit();
  dispatchPanel({ _tag: "CloseThreadsSearch" });
  const view = shownView();
  if (!view) throw new Error("Closing thread search requires its mounted view");
  focusDestination(view, "return");
}

// The On list named `tab` turned to where On stands on the other, saying whether it
// turned; its view is then drawn afresh, from its top (`viewKey`).
export function turnList(tab: OnListTab, entry?: PanelEntering) {
  const { changed } = dispatchPanel({
    _tag: "SelectOnListTab",
    tab,
    ...(entry ? { entry } : {}),
  });
  if (changed) boxMotion()?.refit();
  return changed;
}
// A tab keeps the user on it, as turning between the lists always has, so the press
// that stands Threads in the list's place leaves focus on the Threads tab. The menu and
// Threads are views of their own, so turning to or from either stands the other view in
// its place.
export function turnPanelTab(tab: PanelTabId, { enters = false } = {}) {
  const entry = enters ? entering() : undefined;
  const listed = tab === "user" || tab === "agent";
  Atom.batch(() => {
    if (listed) turnList(tab, entry);
    else dispatchPanel({ _tag: "SetQuery", query: "" });
    if (!listed || !panelShows("on-list"))
      openPanel(
        { view: listed ? "on-list" : tab },
        { replace: true, focus: false, entry },
      );
  });
}
// A door to one of the panel's views, as the Leaf icon opens the one its marks point at
// and Go-to's `g T`, `g M`, `g A` and `g V` press theirs: it opens the view with no
// search words standing, turns On to the list it names, or puts the view away where it
// already stands, so the press that opened it closes it.
export function openDoor(door: PanelDoor) {
  Atom.batch(() => {
    dispatchPanel({ _tag: "SetQuery", query: "" });
    if (door !== "user" && door !== "agent") {
      if (door === "threads") boxMotion()?.refit();
      openPanel({ view: door });
    } else if (!turnList(door, entering()) || !panelShows("on-list"))
      openPanel({ view: "on-list" });
  });
}
// A list's search cleared, its field kept.
export function clearPanelQuery() {
  boxMotion()?.refit();
  dispatchPanel({ _tag: "SetQuery", query: "" });
  const input = panelNodes()?.searchInput;
  if (input && focused(readAtom) !== input) focusDestination(input, "return");
}

// The way out between the field and the Leaf icon: a search's, or a mode's while one
// stands, on the page and in a thread alike. An open view's Close stands on the view's
// own line; the menu's search, which holds the field while the menu stands, has no ✕ of
// its own. It asks the keyboard's reading whether a mode stands now (`modeSays`), so
// the draw a search's close makes, which no longer names the search, draws no ✕ for it.
export function fieldExit(get: AtomRead) {
  const search = panelSearch(get);
  if (search === "threads")
    return { label: "Close search", press: closeThreadSearch, disabled: false };
  if (search === "menu" || (!search && modeSays(get) === null)) return null;
  const exit = readPageControls(get, { exitOnly: true }).find((entry) => entry.exit);
  return exit
    ? {
        label: exit.label,
        press: () => exit.press?.(null),
        disabled: Boolean(exit.disabled),
      }
    : null;
}
