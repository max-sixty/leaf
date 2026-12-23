/* The floating panel's keys that stand outside its view's own, which the view reports with
   them (panel-view.js, `keys`), and where the panel gives way to the page. Each key is one
   entry, its row as it stands now and what its press runs, so a press runs what the row
   read as it was offered says.

   - Escape's steps: search clear and close, menu back and close, an On item's fold, and
     the view's close, standing `open` from anywhere on the page, and the panel's own
     from inside it.
   - The page's rows: `.` folds to the Leaf icon, `o` presses it, and the doors Go-to
     reaches the panel's views by (`g T`, `g M`, `g A`, `g V`), and Versions' `l` and `v`
     as `g V` reaches them.
   - Cover give-way (`clearFor`, `giveWay`) when page travel or focus lands under the
     open view or row. */
import {
  panelAtom,
  panelRow,
  panelSearch,
  panelShows,
  panelThread,
  panelTop,
  panelTrail,
} from "./panel-state.js";
import { inPanel, panelNodes, underPanel } from "./panel-nodes.js";
import {
  clearPanelQuery,
  closePanel,
  closeThreadSearch,
  focusLeaf,
  goBack,
  openDoor,
  setPanelRest,
  viewTitle,
} from "./panel-nav.js";
import { Atom, Equal } from "/vendor/effect-ui.js";
import { getService } from "../base/document-context.js";
import { type AtomRead, readAtom } from "../base/state-atom.js";
import { type Arrival, landingNode } from "../dom/arrival-plan.js";
import { currentLocationIn, onCurrentLocation } from "../dom/focus.js";
import { letGo } from "../dom/focus-layers.js";
import { focusElement, typesText } from "../dom/focus-targets.js";
import { covered, hiddenByCovers, placeBox, placeHolder } from "../dom/geometry.js";
import { savedReadingSettled } from "../dom/keyboard/bindings.js";
import { GO_TO_OPEN, type KeyRow, type KeyScope } from "../dom/keyboard/key-reading.js";
import {
  comparable,
  latestOffered,
  offeredVersion,
  versionsAtom,
  versionsOffered,
} from "../features/version-picker.js";
import { overlaps } from "../lib/rect.js";
import { under } from "../lib/shadow-tree.js";
import { landedBox } from "../readings/landing-scroll.js";
import { focusPlace } from "../readings/user-place.js";
import { placedThread } from "../records/thread/placement.js";
import { offlineInteractive } from "../state/context.js";
import { agentName } from "../state/semantic-state.js";
import { Notifications } from "../transport/notifications.js";
import type { createLeaf } from "./leaf-press.js";
import type { createOnLists } from "./on-lists.js";
import type { createOnListWalk } from "./on-list-walk.js";
import {
  FOLD,
  LATEST_VERSION_COMMAND,
  LEAF,
  type PanelDoor,
  tabLabel,
  VERSIONS_COMPARE_COMMAND,
} from "./panel-routes.js";

type Key = readonly [row: KeyRow, run?: () => unknown];
const runs = (live: boolean) => (live ? "runs" : "unavailable") as KeyRow["does"];
const FOLDED = "Folded to the Leaf icon";
const announce = (words: string) => getService(Notifications).announce(words);

export function createPanelKeys(
  leaf: ReturnType<typeof createLeaf>,
  onLists: ReturnType<typeof createOnLists>,
  onMe: ReturnType<typeof createOnListWalk>["onMe"],
) {
  // What stands open above the row, the menu as any view, is a step of the page's Escape;
  // with nothing open, the page's own foot of the ladder takes the user from the panel
  // back onto the page. Each step is a command of its own, so a press names the step it
  // was read for. Putting a view away returns a user in it to the page, where the view's
  // thread or list took them from: let go before clearing the trail so `onLetGo` still
  // reads the open thread's page place. A user on the page stays on what they hold, which
  // the page's own Escape lets go of next (page-keys/page.ts).
  function escape(get: AtomRead): Key | null {
    const step = (command: string, title: string, run: () => unknown): Key => [
      { command, title, keys: ["Escape"], does: "runs" },
      run,
    ];
    const leaving = (run: () => unknown) => () => {
      if (inPanel()) letGo();
      run();
    };
    const top = panelTop(get);
    const { anchored, folded, canClose } = panelRow(get);
    if (!top)
      return anchored && !folded && canClose
        ? step(
            "panel.popover.close",
            "close comment field",
            leaving(() => setPanelRest("mark")),
          )
        : null;
    // The field's search, the menu's or Threads', clears its words first; then, empty,
    // the menu's closes the menu and Threads' returns to Threads, as a find box returns
    // to its panel (dom/keyboard/AGENTS.md, "Escape").
    const search = panelSearch(get);
    if ((search === "menu" || search === "threads") && get(panelAtom).query)
      return step("panel.search.clear", "clear search", clearPanelQuery);
    if (search === "menu")
      return step("panel.menu.close", "close menu", () => {
        const inside = inPanel();
        closePanel();
        if (inside) focusLeaf();
      });
    if (search === "threads")
      return step("panel.search.close", "close search", closeThreadSearch);
    if (panelTrail(get).at(-2)?.view === "menu")
      return step("panel.menu.back", "back to menu", () => goBack());
    // An On item standing open folds back to its line before the view goes, where the
    // user is in the panel; from the page, where `m` took them, Escape puts the view
    // away as it always has.
    const item = get(onLists.open);
    const host = panelNodes()?.host;
    if (item && panelShows("on-list", get) && host && currentLocationIn(get, host))
      return step("panel.item.collapse", "collapse card", () => onLists.foldItem(item));
    return step(
      "panel.view.close",
      `close ${viewTitle(top, get)}`,
      leaving(closePanel),
    );
  }

  // The doors to the panel's views and lists, as Go-to's named destinations reach them
  // (page-keys/go-to-sequence.js), each the door the Leaf icon opens where its marks point
  // (`openDoor`), so the press that opened a view closes it, and names it by that. A door
  // has no key of its own on the page: `through` names Go-to's. On Me's door is turned the
  // other way for On <agent>: A for the agent, whatever its name. Versions' door waits for
  // the saved reading, before which the menu's Escape wouldn't stand over it; the walk
  // being empty is the menu's business, not this key's.
  const doorShows = (door: PanelDoor, get: AtomRead = readAtom) =>
    door === "user" || door === "agent"
      ? panelShows("on-list", get) && get(panelAtom).onListTab === door
      : panelShows(door, get);
  function door(
    get: AtomRead,
    opens: PanelDoor,
    command: string,
    binding: string,
  ): Key {
    const shows = doorShows(opens, get);
    const name =
      opens === "user" || opens === "agent"
        ? tabLabel(opens, agentName(get))
        : viewTitle({ view: opens }, get);
    return [
      {
        command,
        title: shows ? `close ${name}` : name,
        keys: [],
        through: { command: GO_TO_OPEN, binding },
        does:
          opens !== "versions"
            ? "runs"
            : savedReadingSettled(get)
              ? runs(shows || versionsOffered(get))
              : "pending",
      },
      () => openDoor(opens),
    ];
  }
  // Versions' own `l` and `v` (panel-view.ts), which `g V` reaches from the page: the
  // latest revision, and the comparison with the version Versions opens at
  // (`offeredVersion`). A notice's press and `?` say them as `g V l` and `g V v`, so they
  // are listed for their keys alone, and they stand down while Versions shows, where its
  // own rows answer.
  function versionKeys(get: AtomRead): Key[] {
    if (doorShows("versions", get)) return [];
    const offered = offeredVersion(get);
    const key = (
      command: string,
      title: string,
      binding: string,
      live: boolean,
    ): Key => [
      {
        command,
        title,
        keys: [],
        through: { command: "version.open", binding },
        does: runs(live),
        listed: "keys",
      },
    ];
    return [
      key(LATEST_VERSION_COMMAND, "open latest", "l", latestOffered(get(versionsAtom))),
      key(
        VERSIONS_COMPARE_COMMAND,
        "compare",
        "v",
        offered !== null && comparable(get, offered),
      ),
    ];
  }
  // `.` and `o`, and the doors. `o` presses the Leaf icon, as a click or Enter on it does:
  // the list its marks point at, or the menu, or puts away the On view standing. The user
  // asked for keys that reach On Me and On <agent> and move through them: `o` opens the
  // On view where the Leaf icon points, ← and → turn its tabs, and Go-to's `g M` and `g A`
  // open each list by name. Folding to the Leaf icon is the page's command, so it has a
  // key and a row in the menu. While `<lf-leaf-icon>` seats the panel, closing a view
  // already folds it, so the menu leaves the row out. While a page mode holds the row up
  // to name it (`panelRow`), the fold waits for the mode to end. A listener hears
  // the panel go, or come back, which nothing else says to them.
  function page(get: AtomRead): Key[] {
    const { anchored, held, canClose, restsFolded, folded } = panelRow(get);
    return [
      door(get, "threads", "navigation.panel.threads", "Shift+t"),
      door(get, "user", "navigation.panel.user", "Shift+m"),
      door(get, "agent", "navigation.panel.agent", "Shift+a"),
      door(get, "versions", "version.open", "Shift+v"),
      ...versionKeys(get),
      [
        {
          command: LEAF,
          title: leaf.pressName(get),
          description: "Press the Leaf icon",
          keys: ["o"],
          does: "runs",
        },
        leaf.press,
      ],
      [
        {
          command: FOLD,
          title: folded ? "unfold the panel" : "fold the panel",
          keys: ["."],
          does: runs(folded || canClose || (!anchored && !held)),
          ...(!anchored && {
            touch: {
              // The menu puts itself away before the command runs, so its row names what
              // that does to the panel under it.
              words: restsFolded ? "Unfold the panel" : "Fold to the Leaf icon",
              group: "page",
            },
          }),
        },
        () => {
          setPanelRest(folded ? "row" : "mark");
          announce(folded ? "Unfolded" : FOLDED);
        },
      ],
    ];
  }
  // The scopes as the view reports them; an exported page offers no page controls.
  const scopes = Atom.make((get): readonly KeyScope[] => {
    if (offlineInteractive) return [];
    const step = escape(get);
    return [
      {
        scope: "page",
        stands: "page",
        title: null,
        rows: page(get).map(([row]) => row),
      },
      ...(step
        ? [{ scope: "panel", stands: "open", title: null, rows: [step[0]] } as const]
        : []),
    ];
  }).pipe(Atom.withEquality(Equal.equals));
  const press = (command: string) =>
    [escape(readAtom), ...page(readAtom)].find(
      (key) => key?.[0].command === command,
    )?.[1]?.();

  // Travel to a place on the page (features/anchor-travel.js, `arrive`) shows it, so the view
  // open above the row gives way where it would stand over any of that place once
  // landed (`landed`, readings/landing-scroll.js `landedBox`), as it gives way to a press on the
  // page: a long thread's view covers most of the window, and a place at the page's
  // foot can't be scrolled above even a short one. Back reopens a thread whose view the
  // landing put away, which the entry it returns to names (records/thread/address.js), and
  // Forward, to the entry naming none, puts it away again. On Me stays where it lists the item travel lands on (`onMe.lists`), since its
  // card shows that item, ringed where the `m` walk reached it (`walkedStop`); a thread
  // On Me doesn't list, as `t` reaches, has no card there, and a text field in the item
  // shows its words only on the page. A Tab onto a page stop the
  // view would stand over clears it the same way, since the ring the user follows would
  // stand under it. Whether the panel stands over the place at all is its cover's
  // answer, by the rule every reading of what the user sees takes (dom/geometry.js,
  // `covered`), so a place in the top layer or the panel's own is never under it; the
  // view gives way only where it is the part that does, and the row stays either way.
  // A route that opens a thread here and takes the page to its passage leaves the user
  // in the view (features/thread-routes.js, `taken`), so travel that moves no one to the
  // passage of the thread the view shows leaves the view standing (`ownPassage`).
  const standsOver = (where: Element | Range, landed: DOMRect | null) => {
    const holder = placeHolder(where);
    const landing = landed ?? placeBox(where);
    const opened = panelNodes()?.opened;
    return Boolean(
      panelTop() &&
      opened &&
      holder &&
      covered(landing, holder) &&
      overlaps(landing, opened.getBoundingClientRect()),
    );
  };
  // Whether `where` stands in the place of the thread the view shows.
  const ownPassage = (where: Element | Range) => {
    const thread = panelThread();
    const place = thread ? placedThread(readAtom, thread.id)?.place : null;
    const holder = placeHolder(where);
    return Boolean(place && holder && (holder === place || under(holder, place)));
  };
  const onMeHolds = (node: Element | null) =>
    !typesText(node) && doorShows("user") && onMe.lists(node);
  function clearFor(
    { where: target, focus }: Pick<Arrival, "where" | "focus">,
    landed: DOMRect | null,
  ) {
    const where = landingNode(target);
    if (!focus && ownPassage(where)) return;
    if (focus !== false && onMeHolds(focus ? focusElement(focus) : placeHolder(where)))
      return;
    if (standsOver(where, landed)) closePanel();
  }

  // Focus that lands where the panel alone would hide it, once its landing has taken it
  // as far as its regions scroll, leaves the user unable to see where they are, and the
  // next key would let go of it (page-keys/controller.js, `letsGo`): a Tab onto an
  // action at the foot of a workspace that fills the window, an arrow onto a tab low in
  // a stuck side list, or a press on a label whose control stands there. The page keeps
  // no band at the window's foot for the row, as the user chose, so the panel gives way
  // there: an open view closes first, and only where the row would still hide all of the
  // place does the panel fold to the Leaf icon as `.` folds it. It stays folded until the
  // user unfolds it, asks to write (`clearPanelRow`) or selects words with a finger. "All
  // of it" is cut by the rule every reading of what the user sees takes (dom/geometry.js,
  // `uncovered`), which gives the row every column of a place it reaches into, so a
  // control mostly beside the row folds it too, as the let-go would otherwise read it out
  // of sight.
  // On Me stays open over an item it lists, as travel leaves it, since its card rings
  // the stop the walk reached (`standsAt`), and a place the user is held at elsewhere
  // folds nothing. The readers hear only a script's last move (dom/focus.js,
  // `onCurrentLocation`), so a script that passes focus through a place on its way
  // elsewhere folds nothing. Rejected: a fold that comes back once focus leaves the
  // place, which would need a second way of resting beside the one `.` keeps, and would
  // carry the row back over the page between two Tabs.
  function giveWay(node: Element) {
    if (onMeHolds(node) || focusPlace()) return;
    if (panelTop() && hiddenByCovers(node, landedBox(node))) closePanel();
    if (panelRow().folded) return;
    if (!hiddenByCovers(node, landedBox(node))) return;
    setPanelRest("mark");
    announce(FOLDED);
  }
  const giveWayAt = () =>
    onCurrentLocation((node, cause) => {
      if (!node || cause === "drop" || underPanel(node)) return;
      if (cause === "return" || (cause === "move" && typesText(node)))
        clearFor({ where: node, focus: node }, landedBox(node));
      else if (cause === "step" && standsOver(node, landedBox(node))) closePanel();
      giveWay(node);
    });
  return { scopes, press, clearFor, giveWayAt };
}
