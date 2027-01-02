/* The floating panel's navigation: the acts that turn, open and put away its views over
   the store's trail (panel-state.js), and what each does to the user standing there. It
   keeps the place the list under the view was left at (`place`), which only its own acts
   write, and the widget the user's keys were in as they left the page for Leaf's chrome
   (`interrupted`). The view's events, the page's keys and doors, history and the thread
   views all act through these, so a view opens, holds the user's place in the list it
   opened over and hands them back the same way whichever of them asked. What happened
   outside the view that lands the user in it goes to the view as a `PanelAct`
   (panel-events.js). The box moves as the state these acts leave changes (box-motion.js),
   so no act here moves it. */
import { Atom, AtomRegistry, Context, Effect, Layer } from "/vendor/effect-ui.js";
import { type AtomRead, createStateAtom, readAtom, until } from "../base/state-atom.js";
import { readPageControls } from "../base/page-controls.js";
import { coarsePointer } from "../base/pointer.js";
import { modeSays } from "../dom/keyboard/shown-keys.js";
import {
  isLocationWithin,
  focusDestination,
  focused,
  keysStartAt,
  lastPlace,
  onLocationChange,
  pressLed,
} from "../dom/focus.js";
import { drawn } from "../dom/focus-targets.js";
import { clippedPlace, outOfWindow, placeBox } from "../dom/geometry.js";
import { KEY_SCOPE } from "../dom/keyboard/key-location.js";
import { inChrome } from "../base/ui-marks.js";
import { blurToReading } from "../readings/focus-return.js";
import { registered } from "../lib/effect-helpers.js";
import { PageModes } from "../dom/page-modes.js";
import { closestAcross, renderedUnder } from "../shared/shadow-tree.js";
import { earlierEntries, type EntryRecord } from "../records/history.js";
import { urlThreadId } from "../records/thread/address.js";
import { drawnThreadId, THREAD } from "../records/thread/selectors.js";
import { threadNamed, threadStateAtom } from "../records/thread/state.js";
import type { ChromeRest } from "../state/storage.js";
import { contentTop } from "./box-motion.js";
import {
  panelRouteKey,
  type PanelRoute,
  type PanelView,
  type PanelViews,
  type RouteFor,
  TAB_LABELS,
  threadTitle,
  type PanelDoor,
  type PanelTabId,
} from "./panel-routes.js";
import { PanelStore, type PanelEntering } from "./panel-state.js";
import {
  drawnPanelIcon,
  inPanel,
  panelNodes,
  shownView,
  activeView,
} from "./panel-nodes.js";

export type ListPlace = { row: string | null; rowTop: number | null; scroll: number };

export const focusIcon = () => {
  const button = drawnPanelIcon();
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
// is one part of a keyed item, as a work-list line is, takes the item's.
const rowKey = (row: HTMLElement) =>
  row.dataset.lfKey ??
  row.dataset.lfRow ??
  row.closest(".lf-fp-view [data-lf-key]")?.getAttribute("data-lf-key") ??
  null;
// Where the user stands in the open list: the row focus is on, or on a
// control of, as a work-list line's Discuss is of its item, where that row stands in the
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
// header's "Opened" says; every other view fits what the user chose it to show and
// holds that (box-motion.js, `held`).
// - `title`: its name, over it, on the way back to it and in the Escape that closes it;
//   `quiet` where something in view already says it, so the heading names it to
//   assistive tech alone, as the tabbed view's tabs do.
// - `launcher`: the menu launches it, so opening it leaves no page mode to put away,
//   and asking for it again where it shows hands the user back to the icon, as
//   the menu's own close does.
// Route keys and nesting parents (`panelRouteKey`, `panelRouteOver`, `pathToRoute`)
// live in `panel-routes.ts` for `panel-state.ts`.
const makeViews = (
  panelAtom: Atom.Atom<{ workListTab: keyof typeof TAB_LABELS }>,
): PanelViews =>
  Object.freeze({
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
    "work-list": {
      title: (_route, get) => TAB_LABELS[get(panelAtom).workListTab],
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
  });

const makePanelNav = Effect.gen(function* () {
  const panel = yield* PanelStore;
  const modes = yield* PageModes;
  const registry = yield* AtomRegistry.AtomRegistry;
  const read: AtomRead = (atom) => registry.get(atom);
  const views = makeViews(panel.atom);
  const viewOf = <K extends PanelRoute["view"]>(
    route: RouteFor<K>,
  ): PanelView<RouteFor<K>> => views[route.view];
  const viewTitle = (route: PanelRoute, get: AtomRead = read) =>
    viewOf(route).title(route, get);
  const viewIsLaunched = (route: PanelRoute | undefined) =>
    Boolean(route && viewOf(route).launcher);
  const viewIsQuiet = (route: PanelRoute) => Boolean(viewOf(route).quiet?.(route));

  // ---------- navigation ----------
  // Where the user stood in the list a view opened over (`listPlace`), which its way back
  // returns them to (`goBack`). Only one list stands under a view (panel-routes.js,
  // `panelRouteOver`), and it is the route the trail keeps while it stands
  // (panel-state.js, `pushRoute`), so a list opened afresh is one the user has no place
  // in yet.
  const place = createStateAtom<{ list: PanelRoute; at: ListPlace } | null>(null, {
    registry,
  });
  const keepPlace = (list: PanelRoute, at: ListPlace) => place.set({ list, at });
  // The widget whose keys the user last used on the page: the control their keys started
  // from, then the widget, which stands where a redraw replaced the control. It follows
  // them on the page and stands while they are in Leaf's chrome, since a comment passes
  // through a box there before its thread opens in the panel.
  const interrupted = createStateAtom<readonly Element[]>([], { registry });
  const followKeys = () => {
    const at = read(keysStartAt);
    if (inChrome(at)) return;
    const widget = closestAcross(at, `[${KEY_SCOPE}]`);
    interrupted.set(at && widget ? [at, widget] : []);
  };
  // A press can move the keys with no focus move, as on a button in Safari. Focus that
  // leaves a node for nothing waits for its cause: a box that a send took down dropped the
  // user, who went nowhere.
  yield* registered(() =>
    registry.subscribe(keysStartAt, (at) => {
      if (at !== document.body || !lastPlace().node) followKeys();
    }),
  );
  yield* registered(() =>
    onLocationChange((_node, cause) => {
      if (cause !== "drop") followKeys();
    }),
  );
  /** Takes a user in the panel back to the widget they left for it, while the page still
   *  shows it, so its keys go on, else to where they read. */
  function leavePanel() {
    const back = read(interrupted.atom).find((at) => {
      const box = placeBox(at);
      return drawn(at) && !outOfWindow(box) && clippedPlace(at, new Map(), box);
    });
    if (!back || !focusDestination(back, "return")) blurToReading();
  }

  // A list the panel opens, resolving with whether it stands once its arrival
  // completes (`transition`); a thread's view opens as the reading puts the thread here
  // (`arrive`).
  function openPanel(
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
    const before = panel.top();
    if (before && panelRouteKey(before) === panelRouteKey(route) && !replace) {
      if (reopen) return viewArrival();
      // A view the menu launches, such as Versions, hands the user back to the icon,
      // as the menu's own close does.
      if (viewOf(route).launcher) putAwayThen(() => {});
      else putPanelAway();
      return Promise.resolve(false);
    }
    if (!viewOf(route).launcher) modes.leaveAll();
    const at = before && listPlace();
    panel.pushRoute(route, { replace, entry });
    if (at && panel.trail().at(-2) === before) keepPlace(before, at);
    else place.set(null);
    return transition(before);
  }
  /** The view gives way to the thread the reading put in it (panel-state.js,
   *  `arrive`), keeping the user's place in the list it arrives over; `stood` runs
   *  once the thread's view stands. */
  function giveWayToThread(stood: () => void) {
    const parent = panel.trail().at(-2);
    const standing = activeView();
    const at = parent && standing?.view === parent.view ? listPlace() : null;
    if (parent && at) keepPlace(parent, at);
    else if (standing?.view !== "thread") place.set(null);
    return transition(parent, stood);
  }
  // How the act under way enters a list (panel-state.js, `PanelEntry`): led by a
  // pointer's press or not, under a coarse pointer or not, from the thread the user
  // stands in, on the page or in the panel.
  function entering(back: PanelEntering["back"] = null): PanelEntering {
    const stood = drawnThreadId(closestAcross(focused(read), THREAD));
    return {
      press: pressLed(),
      coarse: coarsePointer.matches,
      stood: stood ? (threadNamed(stood, read(threadStateAtom))?.id ?? null) : null,
      back,
    };
  }
  // The row alone, for the user to write on the page. Where they rest the panel folded, it
  // stands until they are done, and folds again.
  function clearPanelRow() {
    Atom.batch(() => {
      place.set(null);
      panel.standRow();
    });
  }
  // The history entry of the list standing behind the open thread, when the thread opened
  // over that list in this visit (`place`). Walks past earlier thread entries (as after
  // Resolve or Next unread) to the list's entry, stopping at any other non-thread entry.
  function listBehind(get: AtomRead) {
    const trail = panel.trail(get);
    if (trail.at(-1)?.view !== "thread") return null;
    const parent = trail.at(-2);
    if (!parent || !get(place.atom)) return null;
    for (const entry of earlierEntries(get)) {
      if (!entry.sameDocument || !entry.url) return null;
      if (urlThreadId(new URL(entry.url)) !== null) continue;
      const record = entry.getState() as EntryRecord | null | undefined;
      return record?.list?.view === parent.view ? entry : null;
    }
    return null;
  }
  // The way back to `place`, the list's place history recorded for the entry a step
  // Back returns to (`putThreadAway`), as the user left it, drawn afresh, else to the place
  // the panel kept as the view opened over the list (`place`), which a reload forgets.
  function goBack(recorded: ListPlace | null = null) {
    const before = panel.top();
    const after = panel.trail().at(-2);
    const under = place.peek();
    const kept = recorded ?? (after && under?.list === after ? under.at : null);
    // The thread the way back leaves, whose row it returns to where the user stood on
    // none.
    const left = panel.thread();
    panel.popRoute({
      ...entering({
        row: kept?.row ?? null,
        left: before ? panelRouteKey(before) : null,
        rowTop: kept?.rowTop ?? null,
        scroll: kept?.scroll ?? null,
      }),
      stood: left?.id ?? null,
    });
    return transition(before);
  }
  // A press that puts the view away, its ✕'s, the icon's or a door's, takes a user standing in
  // it back to the page, as Escape does (the `floating panel` rung), rather than
  // leaving focus on nothing as the view goes. One standing anywhere else stays there.
  function putPanelAway() {
    const opened = panelNodes()?.opened;
    if (opened && isLocationWithin(read, opened)) leavePanel();
    closePanel();
  }
  function closePanel() {
    Atom.batch(() => {
      place.set(null);
      panel.closeRoutes();
    });
  }
  // A row's press puts away the view it stands in, the menu or a list it leads to, and
  // the command owns any navigation it causes. Hand back to the icon before its
  // command runs, so the pressed row going takes no one's focus to the body: folding
  // leaves the user on the icon it folds to, and a command that places the user elsewhere
  // still does. The hand-back comes before the state changes, since Effect UI commits
  // what is pending before a handler hears the icon's focus. After it, Effect UI commits
  // once per microtask and `box-motion.ts` reports the closed row rect while no view
  // stands, so the command runs against the cleared page immediately and the panel
  // commits once at the final state.
  function putAwayThen(run: () => unknown) {
    if (inPanel(read)) focusIcon();
    closePanel();
    run();
  }
  // ---------- reactive commit lifecycle ----------
  /** The user's fold or unfold, or a fold on this page alone (`here`). */
  function setPanelRest(rest: ChromeRest, { here = false } = {}) {
    // Folding takes away whatever the user was on in the panel but the icon, so it
    // keeps them on the icon it folds to; from the page they stay where they are.
    const inside = inPanel(read);
    Atom.batch(() => {
      place.set(null);
      panel.setRestingState(rest, here);
    });
    if (inside) focusIcon();
  }
  // ---------- arrival ----------
  /** Resolves once the view of the panel's opening stands, with true, or with false once
   *  a newer opening has replaced it first, which wins. Whatever waits on a view the
   *  panel shows waits on the one arrival that shows it. */
  function viewArrival() {
    const { opening } = panel.peek();
    return until((get) =>
      get(panel.atom).opening !== opening ? false : panel.isViewOpen(get) ? true : null,
    );
  }
  // The act that left `before` standing no more, resolving as the view it shows arrives
  // (`viewArrival`), false where none does. `stood` is what else the act shows in the view
  // that arrived.
  function transition(before: PanelRoute | undefined, stood = () => {}) {
    const after = panel.top();
    if (!after || (before && panelRouteKey(before)) === panelRouteKey(after))
      return Promise.resolve(false);
    return viewArrival().then((stands) => {
      if (stands) stood();
      return stands;
    });
  }
  // ---------- the head and the controls: the view's name, and its presses ----------
  // Threads' own search, which its search button and `/` in Threads open: a fresh
  // search the first time, and the one standing, words kept, after that. The view lands
  // the user in its field as it draws the search open (panel-view.js,
  // `shownAnew`).
  function closeThreadSearch() {
    panel.closeThreadsSearch();
    const view = shownView();
    if (!view) throw new Error("Closing thread search requires its mounted view");
    focusDestination(view, "return");
  }

  // A tab keeps the user on it, as turning between the lists always has, so the press
  // that stands Threads in the list's place leaves focus on the Threads tab. The menu and
  // Threads are views of their own, so turning to or from either stands the other view in
  // its place. The box then fits what the view shows (box-motion.js, `shape`).
  function turnPanelTab(tab: PanelTabId, { enters = false } = {}) {
    const entry = enters ? entering() : undefined;
    const listed = tab === "user" || tab === "agent";
    Atom.batch(() => {
      if (listed) panel.selectWorkListTab(tab, entry);
      else panel.setQuery("");
      if (!listed || !panel.shows("work-list"))
        openPanel(
          { view: listed ? "work-list" : tab },
          { replace: true, focus: false, entry },
        );
    });
  }
  // A door to one of the panel's views, as the icon opens Threads and Go-to's `g T`,
  // `g Q`, `g A` and `g V` press theirs: it opens the view with no search words standing,
  // turns to the list it names, or puts the view away where it already stands, so the
  // press that opened it closes it.
  function openDoor(door: PanelDoor) {
    Atom.batch(() => {
      panel.setQuery("");
      if (door !== "user" && door !== "agent") openPanel({ view: door });
      else if (!panel.selectWorkListTab(door, entering()) || !panel.shows("work-list"))
        openPanel({ view: "work-list" });
    });
  }
  // A list's search cleared, its field kept.
  function clearPanelQuery() {
    panel.setQuery("");
    const input = panelNodes()?.searchInput;
    if (input && focused(read) !== input) focusDestination(input, "return");
  }

  // The way out between the field and the icon: a search's, or a mode's while one
  // stands, on the page, in a thread and under the menu alike. An open view's Close stands
  // on the view's own line; the menu's search, which holds the field while the menu
  // stands, has no ✕ of its own, so a mode the menu opened over keeps its ✕ in view. It
  // asks the keyboard's reading whether a mode stands now (`modeSays`), so the draw a
  // search's close makes, which no longer names the search, draws no ✕ for it.
  function fieldExit(get: AtomRead) {
    const search = panel.search(get);
    if (search === "threads")
      return { label: "Close search", press: closeThreadSearch, disabled: false };
    if (modeSays(get) === null) return null;
    const exit = readPageControls(get, { exitOnly: true }).find((entry) => entry.exit);
    return exit
      ? {
          label: exit.label,
          press: () => exit.press?.(null),
          disabled: Boolean(exit.disabled),
        }
      : null;
  }

  return {
    viewTitle,
    viewIsLaunched,
    viewIsQuiet,
    openPanel,
    giveWayToThread,
    clearPanelRow,
    listBehind,
    goBack,
    putPanelAway,
    leavePanel,
    closePanel,
    putAwayThen,
    setPanelRest,
    viewArrival,
    closeThreadSearch,
    turnPanelTab,
    openDoor,
    clearPanelQuery,
    fieldExit,
  };
});

export type PanelNavService = Effect.Success<typeof makePanelNav>;

/** The document's scoped floating-panel navigation service. */
export class PanelNav extends Context.Service<PanelNav, PanelNavService>()(
  "leaf/PanelNav",
) {
  static readonly layer = Layer.effect(PanelNav, makePanelNav);
}
