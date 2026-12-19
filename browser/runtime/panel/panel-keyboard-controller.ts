/* The floating panel's keys that stand outside its view (`floating-panel.ts`), and where
   it gives way to the page:

   - Escape's steps: search clear and close, menu back and close, an On item's fold, and
     the view's close, standing `open` at the `panel` place.
   - The page's rows: `.` folds to the Leaf icon, `o` presses it, and the doors Go-to reaches
     the panel's views by (`g T`, `g M`, `g A`, `g V`), each a row of its own
     whose press opens its door as the Leaf icon opens one (`DOORS`, the panel's `openDoor`),
     and Versions' `l` and `v` as `g V` reaches them (`versionRows`).
   - Cover give-way (`clearFor`, `giveWay`) when page travel or focus lands under the
     open view or row.

   Row walking, On tab turning, Versions' keys and column switching, list-search keys,
   the views' own `/` and comment-field Escape are the view's (`panel-view.ts`). */
import { landingNode, type Arrival } from "../dom/arrival-plan.js";
import { currentLocationIn, onCurrentLocation } from "../dom/focus.js";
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
import { under } from "../lib/shadow-tree.js";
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
  VERSIONS_COMPARE_COMMAND,
  type PanelDoor,
  type PanelRoute,
  threadOf,
  type ViewLookup,
} from "./panel-routes.js";
import { tabLabel } from "./on-list-controller.js";
import type { createOnListWalk } from "./on-list-walk.js";
import type { ChromeRest } from "../state/storage.js";
import { threadStateAtom } from "../records/thread/state.js";

type OnListWalk = ReturnType<typeof createOnListWalk>;

export function isLatestVersionOffered(reading: VersionsReading): boolean {
  const { latest } = reading;
  return latest.shown !== null && !latest.disabled;
}

export interface PanelKeyboardControllerOptions {
  // The panel's box while it stands (floating-panel.js, `bind`), else null.
  box: () => Readonly<{ host: HTMLElement; opened: HTMLElement }> | null;
  focusLeaf: () => void;
  inPanel: (get: AtomRead) => boolean;
  underPanel: (node: Node | null) => boolean;
  onMeLists: OnListWalk["onMe"]["lists"];
  viewOf: ViewLookup;
  getTrail: (get: AtomRead) => readonly PanelRoute[];
  getOpenItem: (get: AtomRead) => string | null;
  getQuery: (get: AtomRead) => string;
  clearQuery: () => void;
  threadsSearching: (get: AtomRead) => boolean;
  getOnListTab: (get: AtomRead) => "user" | "agent";
  openDoor: (door: PanelDoor) => void;
  back: () => void;
  close: () => void;
  setRest: (rest: ChromeRest) => void;
  restAtom: Atom.Atom<ChromeRest>;
  isAnchored: (get: AtomRead) => boolean;
  isFolded: (get: AtomRead) => boolean;
  canCloseRow: (get: AtomRead) => boolean;
  leafCloses: (get: AtomRead) => boolean;
  foldItem: (key: string) => void;
  closeThreadSearch: () => void;
  leafOpensNow: (get: AtomRead) => keyof typeof LEAF_PRESSES;
  pressLeaf: () => void;
}

export function createPanelKeyboardController({
  box,
  focusLeaf,
  inPanel,
  underPanel,
  onMeLists,
  viewOf,
  getTrail,
  getOpenItem,
  getQuery,
  clearQuery,
  threadsSearching,
  getOnListTab,
  openDoor,
  back,
  close,
  setRest,
  restAtom,
  isAnchored,
  isFolded,
  canCloseRow,
  leafCloses,
  foldItem,
  closeThreadSearch,
  leafOpensNow,
  pressLeaf,
}: PanelKeyboardControllerOptions) {
  const shownView = (get: AtomRead) => getTrail(get).at(-1)?.view;
  // Whether the view or list a door opens stands open now.
  const doorShows = (get: AtomRead, door: PanelDoor) =>
    door === "user" || door === "agent"
      ? shownView(get) === "on-list" && getOnListTab(get) === door
      : shownView(get) === door;
  const versionsShown = (get: AtomRead) => doorShows(get, "versions");
  const onMeShown = (get: AtomRead) => doorShows(get, "user");
  const titleOf = (route: PanelRoute, get: AtomRead) => viewOf(route).title(route, get);

  // What stands open above the row, the menu as any view, is a step of the page's Escape;
  // with nothing open, the page's own foot of the ladder takes the user from the panel
  // back onto the page. Each step is a command of its own, so a press names the step it
  // was read for.
  const closes = (get: AtomRead) => {
    const host = box()?.host;
    if (!host) return null;
    const trail = getTrail(get);
    // Whether the user is in the panel, whom closing what they are in hands back.
    const inside = inPanel(get);
    const top = trail.at(-1);
    if (!top) {
      if (isAnchored(get) && !isFolded(get) && canCloseRow(get))
        return {
          id: "panel.popover.close",
          root: host,
          title: "close comment field",
          out: () => {
            if (inside) letGo();
            setRest("mark");
          },
        };
      return null;
    }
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
              if (inside) focusLeaf();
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
    if (top.view === "on-list" && currentLocationIn(get, host) && openItem)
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
  const escapeStep = () =>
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

  const isRestFolded = (get: AtomRead) =>
    isAnchored(get) ? isFolded(get) : get(restAtom) === "mark";
  // Folding to the Leaf icon is the page's command, so it has a key and a row in the menu.
  // While `<lf-leaf-icon>` seats the panel, closing a view already folds it, so the
  // menu leaves the row out. A listener hears the panel go, or come back, which nothing
  // else says to them.
  const foldPanel = () => {
    const folding = !isRestFolded(readAtom);
    setRest(folding ? "mark" : "row");
    getService(Notifications).announce(
      folding ? "Folded to the Leaf icon" : "Unfolded",
    );
  };

  // The doors to the panel's views and lists, as Go-to's named destinations reach them
  // (page-keys/go-to-sequence.js), each the door the Leaf icon opens where its marks point
  // (the panel's `openDoor`), so the press that opened a view closes it. A door has no
  // key of its own on the page: `through` names Go-to's. Versions' door waits for the
  // saved reading, before which the menu's Escape wouldn't stand over it; the walk being
  // empty is the menu's business, not this key's.
  const DOORS: readonly {
    command: string;
    binding: string;
    opens: PanelDoor;
    offered?: (get: AtomRead) => boolean;
    ready?: (get: AtomRead) => boolean;
  }[] = [
    { command: "navigation.panel.threads", binding: "Shift+t", opens: "threads" },
    { command: "navigation.panel.user", binding: "Shift+m", opens: "user" },
    // On Me's door turned the other way: A for the agent, whatever its name.
    { command: "navigation.panel.agent", binding: "Shift+a", opens: "agent" },
    {
      command: "version.open",
      binding: "Shift+v",
      opens: "versions",
      offered: versionsOffered,
      ready: savedReadingSettled,
    },
  ];
  // A door's row as it stands: its view's name, or closing it where it stands open.
  const doorRow = (get: AtomRead, door: (typeof DOORS)[number]): KeyRow => {
    const { command, binding, opens, offered, ready } = door;
    const shows = doorShows(get, opens);
    const name =
      opens === "user" || opens === "agent"
        ? tabLabel(opens, agentName(get))
        : titleOf({ view: opens }, get);
    return {
      command,
      title: shows ? `close ${name}` : name,
      keys: [],
      through: { command: GO_TO_OPEN, binding },
      does:
        ready && !ready(get)
          ? "pending"
          : shows || !offered || offered(get)
            ? "runs"
            : "unavailable",
    };
  };

  // Versions' own `l` and `v` (panel-view.ts), which `g V` reaches from the page: the
  // latest revision, and the comparison with the version Versions opens at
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

  // `.` and `o`, and the doors. `o` presses the Leaf icon, as a click or Enter on it does: the
  // list its marks point at, or the menu, or puts away the On view standing. The user
  // asked for keys that reach On Me and On <agent> and move through them: `o` opens the
  // On view where the Leaf icon points, ← and → turn its tabs, and Go-to's `g M` and `g A`
  // open each list by name.
  const pageRows = () =>
    declareKeys(
      Atom.make((get): readonly KeyScope[] => {
        const folded = isRestFolded(get);
        const anchored = isAnchored(get);
        const closesLeaf = leafCloses(get);
        return [
          {
            scope: "page",
            stands: "page",
            title: null,
            rows: [
              ...DOORS.map((door) => doorRow(get, door)),
              ...get(versionRows),
              {
                command: LEAF,
                title: closesLeaf ? "close" : LEAF_PRESSES[leafOpensNow(get)],
                description:
                  "Press the Leaf icon: the list its marks point at, or the menu",
                keys: ["o"],
                does: "runs",
              },
              {
                command: FOLD,
                title: folded ? "unfold" : "fold",
                keys: ["."],
                does: folded || !anchored || canCloseRow(get) ? "runs" : "unavailable",
                ...(anchored
                  ? {}
                  : {
                      touch: {
                        words: folded ? "Unfold the panel" : "Fold to the Leaf icon",
                        group: "page",
                      },
                    }),
              },
            ],
          },
        ];
      }).pipe(Atom.withEquality(Equal.equals)),
      // A press runs what the row's control does: the Leaf icon's press, the corner mark's fold,
      // or the door the Leaf icon opens. Versions' keys are listed here for their keys alone, and
      // run in Versions.
      (row, _scope, binding) => {
        if (row.listed === "keys") return;
        sayRan(row, binding);
        if (row.command === FOLD) foldPanel();
        else if (row.command === LEAF) pressLeaf();
        else {
          const door = DOORS.find(({ command }) => command === row.command);
          if (door) openDoor(door.opens);
        }
      },
    );
  const doors = {
    user: { shows: onMeShown },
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
    const landing = landed ?? placeBox(where);
    const opened = box()?.opened;
    return Boolean(
      getTrail(readAtom).length &&
      opened &&
      holder &&
      covered(landing, holder) &&
      overlaps(landing, opened.getBoundingClientRect()),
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
    doors.user.shows(readAtom) && onMeLists(node);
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
  // would still hide all of it, the panel folds to the Leaf icon as `.` folds it. It stays
  // folded until the user unfolds it or asks to write (`clearRow`). "All of it" is cut
  // by the rule every reading of what the user sees takes (dom/geometry.js, `uncovered`),
  // which gives the row every column of a place it reaches into, so a control mostly
  // beside the row folds it too, as the let-go would otherwise read it out of sight.
  // On Me stays open over an item it lists, as travel leaves it, since its card rings
  // the stop the walk reached (`standsAt`), and a place the user is held at elsewhere
  // folds nothing. The readers hear only a script's last move (dom/focus.js,
  // `onCurrentLocation`), so a script that passes focus through a place on its way
  // elsewhere folds nothing. Rejected: a fold that comes back once focus leaves the
  // place, which would need a second way of resting beside the one `.` keeps, and would
  // carry the row back over the page between two Tabs.
  function giveWay(node: Element) {
    if (readAtom(restAtom) === "mark") return;
    if (onMeHolds(node) || focusPlace()) return;
    if (!hiddenByCovers(node, landedBox(node))) return;
    setRest("mark");
    getService(Notifications).announce("Folded to the Leaf icon");
  }
  const giveWayAt = () =>
    onCurrentLocation((node, cause) => {
      if (!node || cause === "drop" || underPanel(node)) return;
      if (cause === "return") clearFor({ where: node, focus: node }, landedBox(node));
      else if (cause === "step" && standsOver(node, landedBox(node))) close();
      giveWay(node);
    });

  // The panel's keys and its giving way, while its box stands (floating-panel.js,
  // `bind`), which go with the box.
  function bind() {
    const stops = [escapeStep(), pageRows(), giveWayAt()];
    return () => {
      for (const stop of stops) stop();
    };
  }

  return {
    clearFor,
    doors,
    bind,
  };
}
