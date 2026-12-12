/* The floating panel's keys that stand outside its view (`floating-panel.ts`), and where
   it gives way to the page:

   - Escape's steps: search clear and close, menu back and close, an On item's fold, and
     the view's close, standing `open` at the `panel` place.
   - The page's rows: `.` folds to the leaf, `o` presses it, and the doors Go-to reaches
     the panel's views by (`g T`, `g M`, `g A`, `g L`, `g V`), each a row of its own the
     panel runs (`doorRows`), and Versions' `l` and `v` as `g V` reaches them
     (`versionRows`).
   - Cover give-way (`clearFor`, `giveWay`) when page travel or focus lands under the
     open view or row.

   Row walking, On tab turning, Versions' keys and column switching, list-search keys,
   the views' own `/` and comment-field Escape are the view's (`panel-view.ts`). */
import { afterScript } from "../base/rendering.js";
import { landingNode, type Arrival } from "../dom/arrival-plan.js";
import {
  currentLocationIn,
  focusDestination,
  focused,
  onCurrentLocation,
} from "../dom/focus.js";
import { readAtom, type AtomRead } from "../base/state-atom.js";
import { focusElement } from "../dom/focus-targets.js";
import { letGo } from "../dom/focus-layers.js";
import { covered, hiddenByCovers, placeBox, placeHolder } from "../dom/geometry.js";
import { savedReadingSettled } from "../dom/keyboard/bindings.js";
import { GO_TO_OPEN, type KeyRow, type KeyScope } from "../dom/keyboard/key-reading.js";
import { sayRan } from "../dom/keyboard/key-scopes.js";
import { declareKeys } from "../dom/keyboard/outside-keys.js";
import { Atom, Equal } from "/vendor/effect-ui.js";
import { overlaps } from "../lib/rect.js";
import {
  comparable,
  offeredVersion,
  versionsAtom,
  versionsOffered,
  type VersionsReading,
} from "../features/version-picker.js";
import { leavesOffered } from "../host/live-leaves.js";
import { renderedUnder, under } from "../lib/shadow-tree.js";
import { landedBox } from "../readings/landing-scroll.js";
import { focusPlace } from "../readings/user-place.js";
import { placedThread } from "../records/thread/placement.js";
import { agentName } from "../state/semantic-state.js";
import { Notifications } from "../transport/notifications.js";
import { getService } from "../base/document-context.js";
import {
  FOLD,
  LEAF,
  LATEST_VERSION_COMMAND,
  LEAF_PRESSES,
  ON_VIEW,
  VERSIONS_COMPARE_COMMAND,
  type PanelRoute,
  threadOf,
  type ViewLookup,
} from "./panel-routes.js";
import { tabLabel } from "./queue-controller.js";
import type { createQueueWalk } from "./queue-walk.js";
import { chromeRest } from "../state/storage.js";
import { threadStateAtom } from "../records/thread/state.js";

type QueueWalk = ReturnType<typeof createQueueWalk>;

export function isLatestVersionOffered(reading: VersionsReading): boolean {
  const { latest } = reading;
  return latest.shown !== null && !latest.disabled;
}

export interface PanelKeyboardControllerOptions {
  host: HTMLElement;
  opened: HTMLElement;
  leaf: HTMLElement;
  onMeLists: QueueWalk["onMe"]["lists"];
  viewOf: ViewLookup;
  getTrail: (get: AtomRead) => readonly PanelRoute[];
  getOpenItem: (get: AtomRead) => string | null;
  getQuery: (get: AtomRead) => string;
  clearQuery: () => void;
  threadsSearching: (get: AtomRead) => boolean;
  getQueueTab: (get: AtomRead) => "you" | "agent";
  open: (route: PanelRoute) => unknown;
  openOnList: (tab: "you" | "agent") => void;
  back: () => void;
  close: () => void;
  setRest: (rest: Parameters<typeof chromeRest.setRest>[0]) => void;
  foldItem: (key: string) => void;
  closeThreadSearch: () => void;
  leafOpensNow: (get: AtomRead) => keyof typeof LEAF_PRESSES;
  pressLeaf: () => void;
  refit: () => void;
}

export function createPanelKeyboardController({
  host,
  opened,
  leaf,
  onMeLists,
  viewOf,
  getTrail,
  getOpenItem,
  getQuery,
  clearQuery,
  threadsSearching,
  getQueueTab,
  open,
  openOnList,
  back,
  close,
  setRest,
  foldItem,
  closeThreadSearch,
  leafOpensNow,
  pressLeaf,
  refit,
}: PanelKeyboardControllerOptions) {
  const shownView = (get: AtomRead) => getTrail(get).at(-1)?.view;
  const versionsShown = (get: AtomRead) => shownView(get) === "versions";
  const threadsShown = (get: AtomRead) => shownView(get) === "threads";
  const onMeShown = (get: AtomRead) =>
    shownView(get) === "queue" && getQueueTab(get) === "you";
  const agentShown = (get: AtomRead) =>
    shownView(get) === "queue" && getQueueTab(get) === "agent";
  const leavesShown = (get: AtomRead) => shownView(get) === "leaves";
  const onViewStands = (get: AtomRead) =>
    getTrail(get).some((level) => ON_VIEW.has(level.view));
  const titleOf = (route: PanelRoute, get: AtomRead) => viewOf(route).title(route, get);

  // What stands open above the row, the menu as any view, is a step of the page's Escape,
  // taken wherever focus has fallen once the field has been left
  // (`panel.floating.leave`); with nothing open, the page's own foot of the ladder takes
  // the user from the panel back onto the page. Each step is a command of its own, so a
  // press names the step it was read for.
  const closes = (get: AtomRead) => {
    const trail = getTrail(get);
    // Whether the user is in the panel, whom closing what they are in hands back.
    const inside = currentLocationIn(get, host);
    const top = trail.at(-1);
    if (!top) return null;
    // The field's search, the menu's or Threads', clears its words first; then, empty,
    // the menu's closes the menu and Threads' returns to Threads, as a find box returns
    // to its panel (dom/keyboard/AGENTS.md, "Escape").
    if (top.view === "menu" || (top.view === "threads" && threadsSearching(get))) {
      if (getQuery(get))
        return {
          id: "panel.search.clear",
          root: host,
          title: "clear search",
          out: clearQuery,
        };
      return top.view === "menu"
        ? {
            id: "panel.menu.close",
            root: host,
            title: "close menu",
            out: () => {
              close();
              if (inside) focusDestination(leaf, "return");
            },
          }
        : {
            id: "panel.search.close",
            root: host,
            title: "close search",
            out: closeThreadSearch,
          };
    }
    if (trail.at(-2)?.view === "menu")
      return { id: "panel.menu.back", root: host, title: "back to menu", out: back };
    // An On item standing open folds back to its line before the view goes, where the
    // user is in the panel; from the page, where `m` took them, Escape puts the view
    // away as it always has.
    const openItem = getOpenItem(get);
    if (top.view === "queue" && currentLocationIn(get, host) && openItem)
      return {
        id: "panel.item.collapse",
        root: host,
        title: "collapse card",
        out: () => foldItem(openItem),
      };
    return {
      id: "panel.view.close",
      root: host,
      title: `close ${titleOf(top, get)}`,
      // Putting a view away returns a user in it to the page, where the view's thread
      // or list took them from: let go before clearing the trail so `onLetGo` still reads
      // the open thread's page place. A user on the page stays on what they hold, which
      // the page's own Escape lets go of next (page-keys/page.ts).
      out: () => {
        if (inside) letGo();
        close();
      },
    };
  };
  // The step stands open from anywhere on the page, and is the panel's own from inside it.
  declareKeys(
    Atom.make((get): readonly KeyScope[] => {
      const step = closes(get);
      return step
        ? [
            {
              scope: "panel",
              title: null,
              stands: "open",
              rows: [
                {
                  command: step.id,
                  title: step.title,
                  keys: ["Escape"],
                  does: "runs",
                },
              ],
            },
          ]
        : [];
    }).pipe(Atom.withEquality(Equal.equals)),
    // The step the press was read for, while the panel still offers it.
    (row, _scope, binding) => {
      const step = closes(readAtom);
      if (step?.id !== row.command) return;
      step.out();
      sayRan(row, binding);
    },
  );

  // Folding to the leaf is the page's command, so it has a key and a row in the menu. A
  // listener hears the panel go, or come back, which nothing else says to them.
  const foldPanel = () => {
    const folding = chromeRest.read(readAtom) !== "mark";
    setRest(folding ? "mark" : "row");
    getService(Notifications).announce(folding ? "Folded to the leaf" : "Unfolded");
  };

  // The doors to the panel's views and to Versions, as Go-to's named destinations reach
  // them (page-keys/go-to-sequence.js), and as the leaf, tabs and menu rows open them:
  // each opens what it names, or puts it away where it already stands, so the press that
  // opened it closes it. The On Me and On <agent> doors turn the On view to their list
  // where it shows another tab (`openOnList`), and the Threads door to Threads. A door
  // has no key of its own on the page: `through` names Go-to's.
  function putVersionsAway() {
    const inside = currentLocationIn(readAtom, host);
    close();
    if (inside) focusDestination(leaf, "return");
  }
  const DOORS = [
    {
      command: "navigation.panel.threads",
      binding: "Shift+t",
      name: () => "Threads",
      shows: threadsShown,
      press: () => {
        clearQuery();
        refit();
        open({ view: "threads" });
      },
    },
    {
      command: "navigation.panel.queue",
      binding: "Shift+m",
      name: () => "On Me",
      shows: onMeShown,
      press: () => openOnList("you"),
    },
    {
      // On Me's door turned the other way: A for the agent, whatever its name.
      command: "navigation.panel.agent",
      binding: "Shift+a",
      name: (get: AtomRead) => tabLabel("agent", agentName(get)),
      shows: agentShown,
      press: () => openOnList("agent"),
    },
    {
      command: "navigation.panel.leaves",
      binding: "Shift+l",
      name: () => "All pages",
      shows: leavesShown,
      offered: leavesOffered,
      press: () => open({ view: "leaves" }),
    },
    {
      // g V names the versions, and what each one changed. Its key can't open Versions
      // where the menu's Escape wouldn't stand over it; the walk being empty is the
      // menu's business, not this key's.
      command: "version.open",
      binding: "Shift+v",
      name: () => "Versions",
      shows: versionsShown,
      offered: versionsOffered,
      ready: savedReadingSettled,
      press: () =>
        versionsShown(readAtom) ? putVersionsAway() : open({ view: "versions" }),
    },
  ];
  const doorRows = Atom.make((get): readonly KeyRow[] =>
    DOORS.map((door) => {
      const shows = door.shows(get);
      return {
        command: door.command,
        title: shows ? `close ${door.name(get)}` : door.name(get),
        keys: [],
        through: { command: GO_TO_OPEN, binding: door.binding },
        does:
          door.ready && !door.ready(get)
            ? "pending"
            : shows || !door.offered || door.offered(get)
              ? "runs"
              : "unavailable",
      };
    }),
  ).pipe(Atom.withEquality(Equal.equals));

  // Versions' own `l` and `v` (panel-view.ts), which `g V` reaches from the page: the
  // latest version, and the comparison with the version Versions opens at
  // (`offeredVersion`). A notice's press and `?` say them as `g V l` and `g V v`, so they
  // are listed for their keys alone, and they stand down while Versions shows, where its
  // own rows answer.
  const versionRows = Atom.make((get): readonly KeyRow[] => {
    if (versionsShown(get)) return [];
    const offered = offeredVersion(get);
    const reached = (command: string, title: string, binding: string, runs: boolean) =>
      ({
        command,
        title,
        keys: [],
        through: { command: "version.open", binding },
        does: runs ? "runs" : "unavailable",
        listed: "keys",
      }) as const;
    return [
      reached(
        LATEST_VERSION_COMMAND,
        "latest version",
        "l",
        isLatestVersionOffered(get(versionsAtom)),
      ),
      reached(
        VERSIONS_COMPARE_COMMAND,
        "compare",
        "v",
        offered !== null && comparable(get, offered),
      ),
    ];
  }).pipe(Atom.withEquality(Equal.equals));

  // `.` and `o`, and the doors. `o` presses the leaf, as a click or Enter on it does: the
  // list its marks point at, or the menu, or puts away the On view standing. The user
  // asked for keys that reach On Me and On <agent> and move through them: `o` opens the
  // On view where the leaf points, ← and → turn its tabs, and Go-to's `g M` and `g A`
  // open each list by name.
  declareKeys(
    Atom.make((get): readonly KeyScope[] => {
      const folded = chromeRest.read(get) === "mark";
      return [
        {
          scope: "page",
          stands: "page",
          title: null,
          rows: [
            ...get(doorRows),
            ...get(versionRows),
            {
              command: LEAF,
              title: onViewStands(get) ? "close" : LEAF_PRESSES[leafOpensNow(get)],
              description: "Press the leaf: the list its marks point at, or the menu",
              keys: ["o"],
              does: "runs",
            },
            {
              command: FOLD,
              title: folded ? "unfold" : "fold",
              keys: ["."],
              does: "runs",
              touch: {
                words: folded ? "Unfold the panel" : "Fold to the leaf",
                group: "page",
              },
            },
          ],
        },
      ];
    }).pipe(Atom.withEquality(Equal.equals)),
    (row, _scope, binding) => {
      const run =
        row.command === FOLD
          ? foldPanel
          : row.command === LEAF
            ? pressLeaf
            : DOORS.find(({ command }) => command === row.command)?.press;
      // Versions' keys are listed here for their keys alone, and run in Versions.
      if (!run) return;
      sayRan(row, binding);
      run();
    },
  );
  const doors = {
    queue: { shows: onMeShown },
    versions: { shows: versionsShown },
  };

  // Travel to a place on the page (features/anchor-travel.js, `arrive`) shows it, so the view
  // open above the row gives way where it would stand over any of that place once
  // landed (`landed`, readings/landing-scroll.js `landedBox`), as it gives way to a press on the
  // page: a long thread's view covers most of the window, and a place at the page's
  // foot can't be scrolled above even a short one. Back reopens a thread whose view the
  // landing put away, which the entry it returns to names (records/thread/address.js), and
  // Forward, to the entry naming none, puts it away again. On Me stays where it lists the item travel lands on (`onMe.lists`), since its
  // card shows that item, ringed where the `m` walk reached it (`walkedStop`); a thread
  // On Me doesn't list, as `t` reaches, has no card there. A Tab onto a page stop the
  // view would stand over clears it the same way, since the ring the user follows would
  // stand under it. Whether the panel stands over the place at all is its cover's
  // answer, by the rule every reading of what the user sees takes (dom/geometry.js,
  // `covered`), so a place in the top layer or the panel's own is never under it; the
  // view gives way only where it is the part that does, and the row stays either way.
  // A route that opens a thread here and takes the page to its passage leaves the user
  // in the view (records/thread/destination.js, `taken`), so travel that moves no one to the
  // passage of the thread the view shows leaves the view standing (`ownPassage`).
  const standsOver = (where: Element | Range, landed: DOMRect | null) => {
    const holder = placeHolder(where);
    const box = landed ?? placeBox(where);
    return Boolean(
      getTrail(readAtom).length &&
      holder &&
      covered(box, holder) &&
      overlaps(box, opened.getBoundingClientRect()),
    );
  };
  // Whether `where` stands in the place of the thread the view shows.
  const ownPassage = (where: Element | Range) => {
    const thread = threadOf(getTrail(readAtom).at(-1), readAtom(threadStateAtom));
    const place = thread ? placedThread(readAtom, thread.id)?.place : null;
    const holder = placeHolder(where);
    return Boolean(place && holder && (holder === place || under(holder, place)));
  };
  const onMeHolds = (node: Element | null) =>
    doors.queue.shows(readAtom) && onMeLists(node);
  function clearFor(
    { where: target, focus }: Pick<Arrival, "where" | "focus">,
    landed: DOMRect | null,
  ) {
    const where = landingNode(target);
    if (!focus && ownPassage(where)) return;
    if (focus !== false && onMeHolds(focus ? focusElement(focus) : placeHolder(where)))
      return;
    if (standsOver(where, landed)) close();
  }

  // Focus that lands where the panel alone would hide it, once its landing has taken it
  // as far as its regions scroll, leaves the user unable to see where they are, and the
  // next key would let go of it (page-keys/controller.js, `letsGo`): a Tab onto an
  // action at the foot of a workspace that fills the window, an arrow onto a tab low in
  // a stuck side list, or a press on a label whose control stands there. The page keeps
  // no band at the window's foot for the row, as the user chose, so the panel gives way
  // there: the view closes where it stands over the place (above), and where the row
  // would still hide all of it, the panel folds to the leaf as `.` folds it. It stays
  // folded until the user unfolds it or asks to write (`clearRow`). "All of it" is cut
  // by the rule every reading of what the user sees takes (dom/geometry.js, `uncovered`),
  // which gives the row every column of a place it reaches into, so a control mostly
  // beside the row folds it too, as the let-go would otherwise read it out of sight.
  // On Me stays open over an item it lists, as travel leaves it, since its card rings
  // the stop the walk reached (`standsAt`), and a place the user is held at elsewhere
  // folds nothing. The panel asks once the script that moved focus has run, of the node
  // focus then holds, so a script that passes focus through a place on its way
  // elsewhere folds nothing. Rejected: a fold that comes back once focus leaves the
  // place, which would need a second way of resting beside the one `.` keeps, and would
  // carry the row back over the page between two Tabs.
  let reached: Element | null = null;
  function giveWay() {
    const node = reached;
    reached = null;
    if (!node || node !== focused(readAtom) || chromeRest.read(readAtom) === "mark")
      return;
    if (onMeHolds(node) || focusPlace()) return;
    if (!hiddenByCovers(node, landedBox(node))) return;
    setRest("mark");
    getService(Notifications).announce("Folded to the leaf");
  }
  onCurrentLocation((node, cause) => {
    if (!node || cause === "drop" || renderedUnder(node, host)) return;
    if (cause === "return") clearFor({ where: node, focus: node }, landedBox(node));
    else if (cause === "step" && standsOver(node, landedBox(node))) close();
    reached = node;
    afterScript(giveWay);
  });

  return {
    clearFor,
    doors,
  };
}
