/* The floating panel's keys that stand outside its view's own, which the view reports with
   them (panel-view.js, `keys`), and where the panel gives way to the page. Each key is one
   entry, its row as it stands now and what its press runs, so a press runs what the row
   read as it was offered says.

   - Escape's steps: search clear and close, menu back and close, a work-list item's fold,
     and the view's close, standing `open` from anywhere on the page, and the panel's own
     from inside it.
   - The page's rows: `.` folds to the icon, `o` presses it, and the doors Go-to
     reaches the panel's views by (`g T`, `g Q`, `g A`, `g V`), and Versions' `l` and `v`
     as `g V` reaches them.
   - Cover give-way (`clearFor`, `giveWay`) when page travel or focus lands under the
     open view or row. */
import { PanelStore } from "./panel-state.js";
import { inPanel, panelNodes, underPanel } from "./panel-nodes.js";
import { focusIcon, PanelNav } from "./panel-nav.js";
import { Atom, AtomRegistry, Effect, Equal } from "/vendor/effect-ui.js";
import type { AtomRead } from "../base/state-atom.js";
import { type Arrival, landingNode } from "../dom/arrival-plan.js";
import { isLocationWithin, onLocationChange } from "../dom/focus.js";
import { blurToReading } from "../readings/focus-return.js";
import { focusElement, typesText } from "../dom/focus-targets.js";
import {
  clippedPlace,
  covered,
  hiddenByCovers,
  placeBox,
  placeHolder,
} from "../dom/geometry.js";
import {
  GO_TO_OPEN,
  type KeyRow,
  type KeyScope,
} from "../dom/keyboard/key-reading.js";
import {
  comparable,
  latestOffered,
  offeredVersion,
  versionsAtom,
  versionsOffered,
} from "../features/version-picker.js";
import { overlaps } from "../shared/rect.js";
import { under } from "../lib/composed-tree.js";
import { landedBox } from "../readings/landing-scroll.js";
import { focusInSight } from "../readings/user-place.js";
import { placedThread } from "../records/thread/placement.js";
import { runtimeAtoms } from "../state/context.js";
import { Notifications } from "../transport/notifications.js";
import type { createIcon } from "./icon-press.js";
import { movable, seatPreference, stepSeat } from "./panel-seat.js";
import type { createWorkLists } from "./work-lists.js";
import {
  FOLD,
  MOVE,
  LATEST_VERSION_COMMAND,
  ICON,
  type PanelDoor,
  TAB_LABELS,
  VERSIONS_COMPARE_COMMAND,
} from "./panel-routes.js";

type Key = readonly [row: KeyRow, run?: () => unknown];
const runs = (live: boolean) =>
  (live ? "runs" : "unavailable") as KeyRow["does"];

export const createPanelKeys = Effect.fnUntraced(function* (
  icon: Effect.Success<ReturnType<typeof createIcon>>,
  workLists: Effect.Success<typeof createWorkLists>,
) {
  const panel = yield* PanelStore;
  const nav = yield* PanelNav;
  const notifications = yield* Notifications;
  const registry = yield* AtomRegistry.AtomRegistry;
  const read: AtomRead = (atom) => registry.get(atom);
  const announce = (words: string) => notifications.announce(words);
  // What stands open above the row, the menu as any view, is a step of the page's Escape;
  // with nothing open, the page's own foot of the ladder takes the user from the panel
  // back onto the page. Each step is a command of its own, so a press names the step it
  // was read for. Putting a view away returns a user in it to the page, where the view's
  // thread or list took them from: let go before clearing the trail so `onLetGo` still
  // reads the open thread's page place. A user on the page stays on what they hold, which
  // the page's own Escape lets go of next (page-keys/page.ts).
  function escape(get: AtomRead): Key | null {
    const step = (
      command: string,
      title: string,
      run: () => unknown,
      keyOnly = false,
    ): Key => [
      { command, title, keys: ["Escape"], does: "runs", keyOnly },
      run,
    ];
    const leaving = (run: () => unknown) => () => {
      if (inPanel(read)) blurToReading();
      run();
    };
    const top = panel.top(get);
    if (!top)
      return panel.row(get).overFold
        ? step(
            "panel.popover.close",
            "close comment field",
            leaving(panel.collapseRow),
          )
        : null;
    // The field's search, the menu's or Threads', clears its words first; then, empty,
    // the menu's closes the menu and Threads' returns to Threads, as a find box returns
    // to its panel (dom/keyboard/AGENTS.md, "Escape").
    const search = panel.search(get);
    if ((search === "menu" || search === "threads") && get(panel.atom).query)
      return step("panel.search.clear", "clear search", nav.clearPanelQuery);
    if (search === "menu")
      return step("panel.menu.close", "close menu", () => {
        const inside = inPanel(read);
        nav.closePanel();
        if (inside) focusIcon();
      });
    if (search === "threads")
      return step("panel.search.close", "close search", nav.closeThreadSearch);
    const backToList = nav.listBehind(get) !== null;
    if (panel.trail(get).at(-2)?.view === "menu")
      return step(
        "panel.menu.back",
        "back to menu",
        () => nav.goBack(),
        backToList,
      );
    // A work-list item standing open folds back to its line before the view goes, where
    // the user is in the panel; from the page, where `q` took them, Escape puts the view
    // away as it always has.
    const item = get(workLists.open);
    const host = panelNodes()?.host;
    if (
      item &&
      panel.shows("work-list", get) &&
      host &&
      isLocationWithin(get, host)
    )
      return step("panel.item.collapse", "collapse card", () =>
        workLists.foldItem(item),
      );
    return step(
      "panel.view.close",
      `close ${nav.viewTitle(top, get)}`,
      leaving(nav.closePanel),
      backToList,
    );
  }

  // The doors to the panel's views and lists, as Go-to's named destinations reach them
  // (page-keys/go-to-sequence.js), each pressed as the icon presses Threads'
  // (`openDoor`), so the press that opened a view closes it, and names it by that. A door
  // has no key of its own on the page: `through` names Go-to's. Tasks' door takes `A`, for
  // the agent, not a letter of its name.
  const doorShows = (door: PanelDoor, get: AtomRead = read) =>
    door === "user" || door === "agent"
      ? panel.shows("work-list", get) && get(panel.atom).workListTab === door
      : panel.shows(door, get);
  function door(
    get: AtomRead,
    opens: PanelDoor,
    command: string,
    binding: string,
  ): Key {
    const shows = doorShows(opens, get);
    const name =
      opens === "user" || opens === "agent"
        ? TAB_LABELS[opens]
        : nav.viewTitle({ view: opens }, get);
    return [
      {
        command,
        title: shows ? `close ${name}` : name,
        keys: [],
        through: { command: GO_TO_OPEN, binding },
        does:
          opens !== "versions" ? "runs" : runs(shows || versionsOffered(get)),
      },
      () => nav.openDoor(opens),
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
      key(
        LATEST_VERSION_COMMAND,
        "open latest",
        "l",
        latestOffered(get(versionsAtom)),
      ),
      key(
        VERSIONS_COMPARE_COMMAND,
        "compare",
        "v",
        offered !== null && comparable(get, offered),
      ),
    ];
  }
  // `.` and `o`, and the doors. `o` presses the icon, as a click or Enter on it does:
  // it opens Threads, or puts away the tabbed view standing. The user asked for keys that
  // reach Questions and Tasks and move through them: ← and → turn the tabbed view's tabs
  // from there, and Go-to's `g Q` and `g A` open each list by name. Folding to the icon
  // is the page's command, so it has a key and a row in the menu. While `<lf-icon>`
  // seats the panel, closing a view already folds it, so the menu leaves the row out.
  // While a page mode or an older version holds the row up to name it (`panelRow`), the
  // fold waits. A listener hears the panel go, or come back, which nothing else says to
  // them.
  function page(get: AtomRead): Key[] {
    const { anchored, held, canClose, restsFolded, folded } = panel.row(get);
    return [
      door(get, "threads", "navigation.panel.threads", "Shift+t"),
      door(get, "user", "navigation.panel.user", "Shift+q"),
      door(get, "agent", "navigation.panel.agent", "Shift+a"),
      door(get, "versions", "version.open", "Shift+v"),
      ...versionKeys(get),
      [
        {
          command: ICON,
          title: icon.pressName(get),
          keys: ["o"],
          does: "runs",
        },
        icon.press,
      ],
      [
        {
          command: FOLD,
          title: folded ? "expand panel" : "collapse panel",
          keys: ["."],
          does: runs(folded || canClose || (!anchored && !held)),
          ...(!anchored && {
            touch: {
              // The menu puts itself away before the command runs, so its row names what
              // that does to the panel under it.
              words: restsFolded ? "Expand panel" : "Collapse panel",
            },
          }),
        },
        () => {
          nav.setPanelRest(folded ? "row" : "mark");
          announce(folded ? "Expanded" : "Collapsed");
        },
      ],
      // CANDIDATE `move`: the drag's way by keyboard, and its row in the menu.
      ...(movable() && !anchored
        ? [
            [
              {
                command: MOVE,
                title: "move panel",
                keys: [">"],
                does: "runs",
                touch: { words: "Move panel" },
              },
              () =>
                announce(
                  stepSeat((seat) => registry.set(seatPreference, seat)),
                ),
            ] satisfies Key,
          ]
        : []),
    ];
  }
  // The scopes as the view reports them; an exported page offers no page controls.
  const scopes = Atom.make((get): readonly KeyScope[] => {
    if (!get(runtimeAtoms.hostAvailable)) return [];
    const step = escape(get);
    return [
      {
        scope: "page",
        stands: "page",
        title: null,
        rows: page(get).map(([row]) => row),
      },
      ...(step
        ? [
            {
              scope: "panel",
              stands: "open",
              title: null,
              rows: [step[0]],
            } as const,
          ]
        : []),
    ];
  }).pipe(Atom.withEquality(Equal.equals));
  const press = (command: string) =>
    [escape(read), ...page(read)].find(
      (key) => key?.[0].command === command,
    )?.[1]?.();

  // Travel to a place on the page (features/anchor-travel.js, `arrive`) shows it, so the view
  // open above the row gives way where it would stand over any of that place once
  // landed (`landed`, readings/landing-scroll.js `landedBox`), as it gives way to a press on the
  // page: a long thread's view covers most of the window, and a place at the page's
  // foot can't be scrolled above even a short one. Back reopens a thread whose view the
  // landing put away, which the entry it returns to names (records/thread/address.js), and
  // Forward, to the entry naming none, puts it away again. A Tab onto a page stop the view
  // would stand over clears it the same way, since the ring the user follows would stand
  // under it. Whether the panel stands over the
  // place at all is its cover's answer, by the rule every reading of what the user sees
  // takes (dom/geometry.js, `covered`), so a place in the top layer or the panel's own is
  // never under it; the view gives way only where it is the part that does, and the row
  // stays either way. A route that opens a thread here and takes the page to its passage
  // leaves the user in the view (features/thread-routes.js, `taken`), so travel that
  // moves no one to the passage of the thread the view shows leaves the view standing
  // (`ownPassage`).
  const standsOver = (where: Element | Range, landed: DOMRect | null) => {
    const holder = placeHolder(where);
    const landing = landed ?? placeBox(where);
    const opened = panelNodes()?.opened;
    return Boolean(
      panel.top() &&
      opened &&
      holder &&
      covered(landing, holder) &&
      overlaps(landing, opened.getBoundingClientRect()),
    );
  };
  // Whether `where` stands in the place of the thread the view shows.
  const ownPassage = (where: Element | Range) => {
    const thread = panel.thread();
    const place = thread ? placedThread(read, thread.id)?.place : null;
    const holder = placeHolder(where);
    return Boolean(
      place && holder && (holder === place || under(holder, place)),
    );
  };
  function clearFor(
    { where: target, focus }: Pick<Arrival, "where" | "focus">,
    landed: DOMRect | null,
  ) {
    const where = landingNode(target);
    const focusNode = focus ? focusElement(focus) : null;
    if ((!focusNode || underPanel(focusNode)) && ownPassage(where)) return;
    if (standsOver(where, landed)) nav.closePanel();
  }

  // Focus that lands where the panel alone would hide it, once its landing has taken it
  // as far as its regions scroll, leaves the user unable to see where they are, and the
  // next key would let go of it (page-keys/controller.js, `letsGo`): a Tab onto an
  // action at the foot of a workspace that fills the window, an arrow onto a tab low in
  // a stuck side list, or a press on a label whose control stands there. The page keeps
  // no band at the window's foot for the row, as the user chose, so the panel gives way
  // there: an open view closes first, and only where the row would still hide all of the
  // place does the panel fold to the icon, on this page alone. A field the user types in
  // folds it where the row covers any of what the field's scrollers show of it, since the
  // line being typed can stand under the row while the rest shows, and typed words are
  // never under it; this folds over a field mostly in view rather than reading where its
  // caret stands. It stays folded until the user unfolds it, asks to write (`clearPanelRow`) or selects words
  // with a finger. "All of it" and "any of it" are cut by the rule every reading of what
  // the user sees takes (dom/geometry.js, `uncovered`, `covered`), which gives the row
  // every column of a place it reaches into, so a control mostly beside the row folds it
  // too, as the let-go would otherwise read it out of sight.
  // A place the user is held at elsewhere folds nothing. The readers hear only a script's last move (dom/focus.js,
  // `onLocationChange`), so a script that passes focus through a place on its way
  // elsewhere folds nothing. Rejected: a fold that comes back once focus leaves the
  // place, which would carry the row back over the page between two Tabs.
  const hides = (node: Element) => {
    const landed = landedBox(node);
    if (!typesText(node))
      return !focusInSight() && hiddenByCovers(node, landed);
    const holder = placeHolder(node);
    const shown = holder && clippedPlace(node, new Map(), landed);
    return Boolean(shown && covered(shown, holder));
  };
  function giveWay(node: Element) {
    if (panel.top() && hides(node)) nav.closePanel();
    if (panel.row().folded) return;
    if (!hides(node)) return;
    nav.setPanelRest("mark", { here: true });
    announce("Collapsed");
  }
  const giveWayAt = () =>
    onLocationChange((node, cause) => {
      if (!node || cause === "drop" || underPanel(node)) return;
      if (cause === "return" || (cause === "move" && typesText(node)))
        clearFor({ where: node, focus: node }, landedBox(node));
      else if (cause === "step" && standsOver(node, landedBox(node)))
        nav.closePanel();
      giveWay(node);
    });
  return { scopes, press, clearFor, giveWayAt, say: announce };
});
