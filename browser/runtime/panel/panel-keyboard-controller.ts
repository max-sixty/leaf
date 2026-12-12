/* Page commands, view keys, Escape rung, Go-to doors, and cover give-way for the
   floating panel (`floating-panel.ts`):

   - Escape rung (`pageRung("floating panel")`): search clear/close, menu back/close,
     On item fold, and view close.
   - View-owned command scope (`keys` on `opened`): `/` in Menu/Threads and Versions'
     digit/latest/compare keys and character claims (shared with `doors`).
   - Page commands (`FOLD` `.` and `LEAF` `o`) and Go-to `doors`.
   - Cover give-way (`clearFor`, `giveWay`) when page travel or focus lands under the
     open view or row.

   Row walking, On tab turning, Versions column switching, list-search keys, and
   comment-field Escape live declaratively in `FloatingPanelView` (`panel-view.ts`). */
import { afterScript } from "../base/rendering.js";
import { landingNode, type Arrival } from "../dom/arrival-plan.js";
import {
  currentLocationIn,
  focusDestination,
  focused,
  onCurrentLocation,
} from "../dom/focus.js";
import { createStateAtom, readAtom, type AtomRead } from "../base/state-atom.js";
import { focusElement } from "../dom/focus-targets.js";
import { letGo } from "../dom/focus-layers.js";
import { covered, hiddenByCovers, placeBox, placeHolder } from "../dom/geometry.js";
import { type Command, isCharacterBinding } from "../dom/keyboard/bindings.js";
import { pageCommand, pageDoor, pageRung } from "../dom/keyboard/register.js";
import { keys } from "../dom/keyboard/scopes.js";
import type { KeyScope } from "../dom/keyboard/key-reading.js";
import { sayRan } from "../dom/keyboard/key-scopes.js";
import { declareKeys } from "../dom/keyboard/outside-keys.js";
import { Atom, Equal } from "/vendor/effect-ui.js";
import { overlaps } from "../lib/rect.js";
import {
  comparable,
  offeredVersion,
  versionPicker,
  versionsAtom,
  type VersionsReading,
} from "../features/version-picker.js";
import { renderedUnder, under } from "../lib/shadow-tree.js";
import { landedBox } from "../readings/landing-scroll.js";
import { focusPlace } from "../readings/user-place.js";
import { placedThread } from "../records/thread/placement.js";
import { agentName } from "../state/semantic-state.js";
import { Notifications } from "../transport/notifications.js";
import { getService } from "../base/document-context.js";
import {
  FOLD,
  LATEST_VERSION_COMMAND,
  LEAF,
  LEAF_PRESSES,
  ON_VIEW,
  type PanelRoute,
  type PanelViews,
  threadOf,
  type ViewLookup,
} from "./panel-routes.js";
import { tabLabel } from "./queue-controller.js";
import type { createQueueWalk } from "./queue-walk.js";
import { chromeRest } from "../state/storage.js";
import { threadStateAtom } from "../records/thread/state.js";

type QueueWalk = ReturnType<typeof createQueueWalk>;
type VersionActivation = Parameters<typeof versionPicker.activate>[0];

export function isLatestVersionOffered(reading: VersionsReading): boolean {
  const { latest } = reading;
  return latest.shown !== null && !latest.disabled;
}

// A version row's Compare, where it has one (versions-list.js, `versionsListView`).
const compareOf = (version: Element | null | undefined) =>
  version?.querySelector(":scope > .lf-fp-compare") ?? null;

const numberedVersions = (get: AtomRead) =>
  get(versionsAtom)
    .rows.flatMap((entry) =>
      entry.version !== null && entry.version <= 9
        ? [{ entry, version: entry.version }]
        : [],
    )
    .toSorted((a, b) => a.version - b.version);

export interface VersionsCommandsOptions {
  shownView: () => HTMLElement | null;
  versionsShown: (get: AtomRead) => boolean;
  putAwayThen: (run: () => unknown) => void;
  showVersion: (entry: VersionActivation) => void;
}

// Versions' own keys and character claims for its `VIEWS` entry: digits 1–9 show that
// version pinned, `l` opens the live latest version, and `v` compares with the standing
// version. Versions is a list for choosing, so while it stands the page's character keys
// rest rather than move the page under it; two doors stay open: `?`, and Go-to, whose
// `g V` puts Versions away as it opened it. The panel calls `noteDrawn` once each draw
// has committed.
export function createVersionsCommands({
  shownView,
  versionsShown,
  putAwayThen,
  showVersion,
}: VersionsCommandsOptions): {
  keys: readonly Command[];
  claims: (binding: string) => boolean;
  noteDrawn: () => void;
} {
  // The Compare of the version Versions opened at, as the panel's last draw committed
  // it, so `v`'s control follows the rows Versions draws.
  const offeredCompare = createStateAtom<Element | null>(null);
  const noteDrawn = () =>
    void offeredCompare.set(
      compareOf(shownView()?.querySelector(".lf-fp-version[data-lf-at]")),
    );
  // Versions' key for the live page, from an older version: what Open latest does, where
  // a version's digit opens that version pinned, so it stays as later versions land. It
  // puts Versions away as a digit does (`showVersion`); its row in the list is a
  // finger's route.
  const latestRow: Command = {
    id: LATEST_VERSION_COMMAND,
    keys: ["l"],
    title: "latest version",
    touch: false,
    when: (get) => isLatestVersionOffered(get(versionsAtom)),
    run: () => putAwayThen(() => versionPicker.latest()),
  };
  // Versions' key that compares the version the user stands on, by pressing its
  // Compare, so `g V v` marks what changed since the version Versions offers, and on a
  // lit Compare takes the marks off. The Compare beside each row is a finger's route.
  // While Versions stands, the row holding focus decides through `control`, else the row
  // Versions opened at; before it opens, the version it opens at does
  // (features/version-picker.js, `offeredVersion`), so the keys of Show changes can say
  // `g V v` (dom/keyboard/control-keys.js, `pressNow`).
  const compareRow: Command = {
    id: "panel.floating.versions.compare",
    keys: ["v"],
    title: "compare",
    touch: false,
    control: (get) => {
      const view = shownView();
      const on =
        view && currentLocationIn(get, view)
          ? focused(get)?.closest(".lf-fp-version")
          : null;
      return on ? compareOf(on) : get(offeredCompare.atom);
    },
    when: (get) => {
      if (versionsShown(get)) return true;
      const offered = offeredVersion(get);
      return offered !== null && comparable(get, offered);
    },
  };
  const pickRow: Command = {
    id: "panel.floating.versions.pick",
    keys: (get) => numberedVersions(get).map(({ version }) => String(version)),
    label: (get) => {
      const top = numberedVersions(get).at(-1)?.version;
      return top !== undefined && top > 1 ? `1–${top}` : "1";
    },
    title: "show version",
    when: (get) => numberedVersions(get).length > 0,
    runKey: (binding) => {
      const chosen = numberedVersions(readAtom).find(
        ({ version }) => String(version) === binding,
      );
      if (!chosen) throw new Error(`Version ${binding} is unavailable in the panel`);
      showVersion(chosen.entry);
    },
  };
  const claims = (binding: string) => isCharacterBinding(binding) && !pageDoor(binding);
  return { keys: [pickRow, latestRow, compareRow], claims, noteDrawn };
}

export interface PanelKeyboardControllerOptions {
  host: HTMLElement;
  opened: HTMLElement;
  leaf: HTMLElement;
  onMeLists: QueueWalk["onMe"]["lists"];
  views: PanelViews;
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
  refit: () => void;
}

export function createPanelKeyboardController({
  host,
  opened,
  leaf,
  onMeLists,
  views,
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
              focusDestination(leaf, "return");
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
      // Putting a view away returns the user to the page, where the view's thread or
      // list took them from. Let go before clearing the trail so `onLetGo` still reads
      // the open thread's page place.
      out: () => {
        letGo();
        close();
      },
    };
  };
  pageRung("floating panel", closes);
  // The same step, as the panel reports it where the new keyboard answers: open from
  // anywhere on the page, and the panel's own from inside it.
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

  // A key the page has acts on the view standing open where the view has that act of
  // its own (`VIEWS`, `keys` and `claims`), as d and u already page the view the user is
  // in (navigation.js): `/` in the menu or Threads searches it rather than the page's
  // words, and a number in Versions shows that version. Rooted at the view and its
  // controls together, so the filters find too; the search box's own `/` is a
  // character. An element holds one declaration (dom/keyboard/scopes.js), so every view's
  // keys are this one, each standing while its view does.
  const shownViewDef = (get: AtomRead) => {
    const top = getTrail(get).at(-1);
    return top ? viewOf(top) : null;
  };
  keys(
    opened,
    "In the floating panel",
    Object.values(views).flatMap((view) =>
      (view.keys ?? []).map((row) => ({
        ...row,
        when: (get) => shownViewDef(get) === view && (row.when?.(get) ?? true),
      })),
    ),
    {
      when: (get) => Boolean(shownViewDef(get)?.keys),
      claims: (binding) => shownViewDef(readAtom)?.claims?.(binding) ?? false,
    },
  );

  // Folding to the leaf is the page's command, so it has a key and a row in the menu. A
  // listener hears the panel go, or come back, which nothing else says to them.
  const foldPanel = () => {
    const folding = chromeRest.read(readAtom) !== "mark";
    setRest(folding ? "mark" : "row");
    getService(Notifications).announce(folding ? "Folded to the leaf" : "Unfolded");
  };
  pageCommand({
    id: FOLD,
    keys: ["."],
    title: (get) => (chromeRest.read(get) === "mark" ? "unfold" : "fold"),
    touch: (get) =>
      chromeRest.read(get) === "mark" ? "Unfold the panel" : "Fold to the leaf",
    menu: "page",
    run: foldPanel,
  });

  // The leaf's press by key, `o` for On. The leaf is its control, so the key presses
  // the leaf (`pressLeaf`), the leaf's tooltip names the key, and the leaf is the
  // finger's route. The user asked for keys that reach On Me and On <agent> and move
  // through them: this one opens the On view where the leaf points, ← and → turn its
  // tabs, and Go-to's `g M` and `g A` open each list by name.
  pageCommand({
    id: LEAF,
    keys: ["o"],
    title: (get) => (onViewStands(get) ? "close" : LEAF_PRESSES[leafOpensNow(get)]),
    description: "Press the leaf: the list its marks point at, or the menu",
    control: leaf,
    touch: false,
  });

  // The doors to the panel's views and to Versions, as Go-to's named destinations
  // (page-keys/go-to-sequence.js) and version travel (`g V`, features/version.js) press them:
  // each opens what it names, or puts it away where it already stands, so the press
  // that opened it closes it. The On Me and On <agent> doors turn the On view to their
  // list where it shows another tab (`openOnList`), and the Threads door to Threads.
  // `shows` says whether the press would put its view away, and `name` what a door
  // with no fixed name opens. `scope` is what the press enters, for the command that
  // presses it to name (`opens`, dom/keyboard/bindings.js): the view's own keys, standing
  // while `shows` says so.
  function putVersionsAway() {
    const inside = currentLocationIn(readAtom, host);
    close();
    if (inside) focusDestination(leaf, "return");
  }
  const doorScope = (
    view: { keys?: readonly Command[] },
    shows: (get: AtomRead) => boolean,
  ) => Object.freeze({ rows: view.keys ?? [], at: shows });
  const doors = Object.freeze({
    threads: {
      shows: threadsShown,
      press: () => {
        clearQuery();
        refit();
        open({ view: "threads" });
      },
      scope: doorScope(views.threads, threadsShown),
    },
    queue: {
      shows: onMeShown,
      press: () => openOnList("you"),
      scope: doorScope(views.queue, onMeShown),
    },
    agent: {
      name: (get: AtomRead) => tabLabel("agent", agentName(get)),
      shows: agentShown,
      press: () => openOnList("agent"),
      scope: doorScope(views.queue, agentShown),
    },
    leaves: {
      shows: leavesShown,
      press: () => open({ view: "leaves" }),
      scope: doorScope(views.leaves, leavesShown),
    },
    versions: {
      shows: versionsShown,
      press: () =>
        versionsShown(readAtom) ? putVersionsAway() : open({ view: "versions" }),
      scope: doorScope(views.versions, versionsShown),
    },
  });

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
