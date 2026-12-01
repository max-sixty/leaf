/* Keyboard scopes, page commands, Escape rung, Go-to doors, and cover give-way for
   the floating panel (`floating-panel.ts`):

   - Escape rung (`pageRung("floating panel")`): search clear/close, menu back/close,
     On item fold, and view close.
   - Five element scopes (`keys` on `host`, `stage`, `threadSearchInput`, `opened`,
     `editorSeat`): row walk, On tab turning (`turnTab`), Versions column/digit/latest/
     compare keys, menu search keys, and comment-field Escape.
   - Page commands (`FOLD` `.` and `LEAF` `o`) and Go-to `doors`.
   - Cover give-way (`clearFor`, `giveWay`) when page travel or focus lands under the
     open view or row. */
import type { createAnchorPlacement } from "../annotations/anchor-placement.js";
import { afterScript } from "../base/rendering.js";
import type { Arrival } from "../dom/arrival-plan.js";
import {
  currentLocationIn,
  focusDestination,
  focusElement,
  focused,
  letGo,
  onCurrentLocation,
  pressLed,
} from "../dom/focus.js";
import { covered, hiddenByCovers, placeBox, placeHolder } from "../dom/geometry.js";
import { type Command, cycledRow, parsed } from "../dom/keyboard/bindings.js";
import { pageCommand, pageDoor, pageRung } from "../dom/keyboard/register.js";
import { keys } from "../dom/keyboard/scopes.js";
import { overlaps } from "../dom/rect.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { versionPicker } from "../features/version-picker.js";
import { comparable, offeredVersion, versionsReading } from "../features/version.js";
import { rowArrows } from "../lib/keys.js";
import { rove } from "../lib/roving.js";
import { renderedUnder, under } from "../lib/shadow-tree.js";
import { landedBox } from "../readings/landing-scroll.js";
import { focusPlace } from "../readings/user-place.js";
import { rowWalk } from "../records/walk-position.js";
import { agentName } from "../state/semantic-state.js";
import { announce } from "../transport/notifications.js";
import {
  FOLD,
  LATEST_VERSION_COMMAND,
  LEAF,
  LEAF_PRESSES,
  ON_TABS,
  ON_VIEW,
  type Opening,
  type PanelRoute,
  type PanelTabId,
  threadOf,
} from "./panel-routes.js";
import { tabLabel } from "./queue-controller.js";
import type { createQueueWalk } from "./queue-walk.js";

type QueueWalk = ReturnType<typeof createQueueWalk>;
type VersionActivation = Parameters<typeof versionPicker.activate>[0];

const prefs = () => window.lfChrome;

export function isLatestVersionOffered(): boolean {
  const { latest } = versionsReading();
  return latest.shown !== null && !latest.disabled;
}

export interface PanelKeyboardControllerOptions {
  host: HTMLElement;
  opened: HTMLElement;
  stage: HTMLElement;
  controls: HTMLElement;
  leaf: HTMLElement;
  editorSeat: HTMLElement;
  threadSearchInput: HTMLInputElement;
  placedAt: ReturnType<typeof createAnchorPlacement>["placedAt"];
  onMeLists: QueueWalk["onMe"]["lists"];
  getTrail: () => readonly PanelRoute[];
  getOpening: () => Opening;
  getQuery: () => string;
  clearQuery: () => void;
  titleOf: (route: PanelRoute) => string;
  shownView: () => HTMLElement | null;
  listRows: (top?: PanelRoute) => HTMLElement[];
  roveTargets: (top?: PanelRoute) => HTMLElement[];
  getQueueTab: () => "you" | "agent";
  open: (route: PanelRoute) => unknown;
  openOnList: (tab: "you" | "agent") => void;
  onTab: (tab: PanelTabId) => void;
  back: () => void;
  close: () => void;
  putAwayThen: (run: () => unknown) => void;
  setRest: (rest: Parameters<ReturnType<typeof prefs>["setRest"]>[0]) => void;
  foldItem: (key: string) => void;
  showVersion: (entry: VersionActivation) => void;
  findThreads: () => void;
  closeThreadSearch: () => void;
  leafOpensNow: () => keyof typeof LEAF_PRESSES;
  focusListView: (route: PanelRoute | undefined, byPress: boolean) => void;
  refit: () => void;
  paint: () => Promise<void>;
  whenCommitted: () => Promise<void>;
}

export function createPanelKeyboardController({
  host,
  opened,
  stage,
  controls,
  leaf,
  editorSeat,
  threadSearchInput,
  placedAt,
  onMeLists,
  getTrail,
  getOpening,
  getQuery,
  clearQuery,
  titleOf,
  shownView,
  listRows,
  roveTargets,
  getQueueTab,
  open,
  openOnList,
  onTab,
  back,
  close,
  putAwayThen,
  setRest,
  foldItem,
  showVersion,
  findThreads,
  closeThreadSearch,
  leafOpensNow,
  focusListView,
  refit,
  paint,
  whenCommitted,
}: PanelKeyboardControllerOptions) {
  const menuSearching = () => getTrail().at(-1)?.view === "menu";
  const versionsShown = () => getTrail().at(-1)?.view === "versions";
  const threadsShown = () => getTrail().at(-1)?.view === "threads";
  const onMeShown = () =>
    getTrail().at(-1)?.view === "queue" && getQueueTab() === "you";
  const agentShown = () =>
    getTrail().at(-1)?.view === "queue" && getQueueTab() === "agent";
  const leavesShown = () => getTrail().at(-1)?.view === "leaves";
  const onViewStands = () => getTrail().some((level) => ON_VIEW.has(level.view));

  // Versions' key for the live page, from an older version: what Open latest does, where
  // a version's digit opens that version pinned, so it stays as later versions land. It
  // puts Versions away as a digit does (`showVersion`); its row in the list is a
  // finger's route.
  const latestRow: Command = {
    id: LATEST_VERSION_COMMAND,
    keys: ["l"],
    title: "latest version",
    touch: false,
    when: isLatestVersionOffered,
    run: () => putAwayThen(() => versionPicker.latest()),
  };
  // The version the user stands on in Versions: the row holding focus, else the one
  // Versions opened at (`versionsList`).
  const standingVersion = () => {
    const view = shownView();
    const on = view && currentLocationIn(view) ? focused() : null;
    return (
      on?.closest(".lf-fp-version") ??
      view?.querySelector(".lf-fp-version[data-lf-at]") ??
      null
    );
  };
  const standingCompare = () =>
    standingVersion()?.querySelector(":scope > .lf-fp-compare") ?? null;
  // Versions' key that compares the version the user stands on, by pressing its
  // Compare, so `g V v` marks what changed since the version Versions offers, and on a
  // lit Compare takes the marks off. The Compare beside each row is a finger's route.
  // While Versions stands, the row holding focus decides through `control`; before it
  // opens, the version it opens at does (features/version.js, `offeredVersion`), so the keys of
  // Show changes can say `g V v` (dom/keyboard/control-keys.js, `pressNow`).
  const compareRow: Command = {
    id: "panel.floating.versions.compare",
    keys: ["v"],
    title: "compare",
    touch: false,
    control: standingCompare,
    when: () => {
      if (versionsShown()) return true;
      const offered = offeredVersion();
      return offered !== null && comparable(offered);
    },
  };
  const numbered = () =>
    versionsReading()
      .rows.flatMap((entry) =>
        entry.version !== null && entry.version <= 9
          ? [{ entry, version: entry.version }]
          : [],
      )
      .toSorted((a, b) => a.version - b.version);

  // Per-view keys and character claims: a key the page has acts on the view standing
  // open where the view has that act of its own, as d and u already page the view the
  // user is in (navigation.js): `/` in the menu or Threads searches it rather than the
  // page's words, and a number in Versions shows that version. Versions is a list for
  // choosing, so while it stands the page's character keys rest rather than move the
  // page under it; two doors stay open: `?`, and Go-to, whose `g V` puts Versions away
  // as it opened it.
  const VIEW_KEYS: Partial<Record<PanelRoute["view"], readonly Command[]>> = {
    menu: [
      {
        id: "panel.floating.menu.find",
        keys: ["/"],
        title: "search the menu",
        run: () => focusDestination(threadSearchInput, "move"),
      },
    ],
    threads: [
      {
        id: "panel.floating.threads.find",
        keys: ["/"],
        title: "find a thread",
        run: () => findThreads(),
      },
    ],
    versions: [
      {
        id: "panel.floating.versions.pick",
        keys: () => numbered().map(({ version }) => String(version)),
        label: () => {
          const top = numbered().at(-1)?.version;
          return top !== undefined && top > 1 ? `1–${top}` : "1";
        },
        title: "show version",
        when: () => numbered().length > 0,
        runKey: (binding) => {
          const chosen = numbered().find(({ version }) => String(version) === binding);
          if (!chosen)
            throw new Error(`Version ${binding} is unavailable in the panel`);
          showVersion(chosen.entry);
        },
      },
      latestRow,
      compareRow,
    ],
  };
  const VIEW_CLAIMS: Partial<Record<PanelRoute["view"], (binding: string) => boolean>> =
    {
      versions: (binding) => {
        const { key, mods } = parsed(binding);
        return (
          key.length === 1 &&
          key !== " " &&
          mods.every((mod) => mod === "Shift") &&
          !pageDoor(binding)
        );
      },
    };

  // What stands open above the row, the menu as any view, is a step of the page's Escape,
  // taken wherever focus has fallen once the field has been left
  // (`panel.floating.leave`); with nothing open, the page's own foot of the ladder takes
  // the user from the panel back onto the page.
  pageRung("floating panel", () => {
    // The field's search, the menu's or Threads', clears its words first; then, empty,
    // the menu's closes the menu and Threads' returns to Threads, as a find box returns
    // to its panel (dom/keyboard/AGENTS.md, "Escape").
    if (focused()?.matches(".lf-fp-search"))
      return getQuery()
        ? {
            root: host,
            title: "clear search",
            out: () => {
              clearQuery();
              refit();
              void paint();
            },
          }
        : menuSearching()
          ? {
              root: host,
              title: "close menu",
              out: () => {
                close();
                focusDestination(leaf, "return");
              },
            }
          : {
              root: host,
              title: "close search",
              out: closeThreadSearch,
            };
    const trail = getTrail();
    const top = trail.at(-1);
    if (!top) return null;
    if (trail.at(-2)?.view === "menu")
      return { root: host, title: "back to menu", out: back };
    if (top.view === "menu")
      return {
        root: host,
        title: "close menu",
        out: () => {
          close();
          focusDestination(leaf, "return");
        },
      };
    // An On item standing open folds back to its line before the view goes, where the
    // user is in the panel; from the page, where `m` took them, Escape puts the view
    // away as it always has.
    const openItem = getOpening().openItem;
    if (top.view === "queue" && currentLocationIn(host) && openItem)
      return { root: host, title: "fold item", out: () => foldItem(openItem) };
    return {
      root: host,
      title: `close ${titleOf(top).toLowerCase()}`,
      // Putting a view away returns the user to the page, where the view's thread or
      // list took them from. Let go before clearing the trail so `onLetGo` still reads
      // the open thread's page place.
      out: () => {
        letGo();
        close();
      },
    };
  });

  // A view's list, the menu, Threads, On, Versions or a group, is one list the arrows,
  // Home and End walk, from the view itself too, which a pointer opening it stands on: ↓
  // there enters its first row. Only from a row or the view, so the arrows on an On
  // card's own controls, or in a thread's messages, keep their meaning there. With
  // nothing open the panel declares no Escape of its own: the page's foot of the ladder
  // takes the user from the chrome back onto the page (page-keys/page.js), and a step
  // declared over the whole panel would claim Escape on its every control, where the
  // Go-to sequence refuses to arm.
  // Focus stands in the open list on the view itself or on any stop of its Tab stop,
  // a Versions row's Compare included (`roveTargets`).
  const inList = () => {
    const at = focused();
    const stops = roveTargets();
    return (
      stops.length > 0 && (at === shownView() || stops.some((stop) => stop === at))
    );
  };
  // The On view's tab it shows, or null where the view standing is no tab of it, as a
  // thread or Versions is.
  const shownTab = (): PanelTabId | null => {
    const top = getTrail().at(-1)?.view;
    return top === "queue"
      ? getQueueTab()
      : top === "menu" || top === "threads"
        ? top
        : null;
  };
  const tabOn = (): HTMLElement | null =>
    focused()?.closest<HTMLElement>(".lf-fp-tab") ?? null;
  // Whether the user stands where ← and → turn the On view's tabs: on a tab, or where
  // ↑ and ↓ walk its rows, a list that holds none included.
  const atTabs = () =>
    shownTab() !== null &&
    (Boolean(tabOn()) || inList() || (focused() !== null && focused() === shownView()));
  // ← and → turn the On view to the tab beside the one it shows, round from either
  // end as a tab strip's walk comes round (`cycledRow`), while ↑ and ↓ walk its rows,
  // so its lists stand on a grid the arrows cross. From the list the user lands on the
  // new tab's list as a key opening it lands (`focusView`); from the tab strip, on the
  // new tab, as a press on a tab keeps them (`onTab`), stepping from the tab they stand
  // on, which Tab may have moved off the one shown. The arrows on a card's own controls
  // keep their meaning there, as with the rows' walk.
  function turnTab(binding: string) {
    const strip = tabOn();
    const stripTabs = [...controls.querySelectorAll(".lf-fp-tab")];
    const from = strip ? ON_TABS[stripTabs.indexOf(strip)] : shownTab();
    if (!from) return;
    const goBack = binding === rowArrows(strip ?? host)[0];
    const to = cycledRow(ON_TABS, from, goBack ? -1 : 1);
    if (to === undefined) return;
    if (to === "menu" || to === "threads") clearQuery();
    onTab(to);
    const route = getTrail().at(-1);
    const targetOpening = getOpening();
    const byPress = pressLed();
    const intent = retainUserIntent();
    void whenCommitted().then(() => {
      if (getOpening() !== targetOpening || getTrail().at(-1) !== route || !intent())
        return;
      if (!strip) {
        focusListView(route, byPress);
        return;
      }
      const pressed = controls.querySelector('.lf-fp-tab[aria-pressed="true"]');
      if (pressed) focusDestination(pressed, "move");
    });
  }

  keys(host, "In the floating panel", [
    ...rowWalk({
      id: "panel.floating.rows",
      noun: "Row",
      plural: "rows of the open view",
      rows: listRows,
      // A list names its rows' places to a screen reader itself; the walk shows no
      // position over it.
      position: () => null,
      // From a Versions row's Compare, the walk steps from that row's version.
      from: () => {
        const at = focused();
        return at?.matches(".lf-fp-compare")
          ? (at.parentElement?.querySelector(":scope > .lf-fp-item") ?? at)
          : at;
      },
      landed: (row) => rove(roveTargets(), row),
    }).map((row) => ({ ...row, when: inList })),
    {
      id: "panel.floating.tabs",
      keys: ["ArrowLeft", "ArrowRight"],
      title: "move through the tabs",
      description: () => `Menu, On Me, On ${agentName()} and Threads`,
      travels: true,
      when: atTabs,
      runKey: turnTab,
    },
    {
      id: "panel.floating.versions.column",
      keys: ["ArrowLeft", "ArrowRight"],
      title: "switch between version and Compare",
      touch: false,
      travels: true,
      when: () =>
        versionsShown() &&
        Boolean(
          focused()?.matches(".lf-fp-version > :is(.lf-fp-item, .lf-fp-compare)") &&
          standingCompare(),
        ),
      runKey: (binding) => {
        const at = focused();
        const [goBack, forward] = rowArrows(shownView() ?? host);
        const row = standingVersion();
        if (!at || !row) return;
        const target =
          binding === forward && at.matches(".lf-fp-item")
            ? row.querySelector(":scope > .lf-fp-compare")
            : binding === goBack && at.matches(".lf-fp-compare")
              ? row.querySelector(":scope > .lf-fp-item")
              : null;
        if (target instanceof HTMLElement) {
          focusDestination(target, "move");
          rove(roveTargets(), target);
        }
      },
    },
  ]);

  keys(
    stage,
    "In the menu",
    [
      {
        id: "panel.floating.menu.search",
        keys: ["ArrowUp"],
        title: "back to the search",
        touch: false,
        travels: true,
        run: () => focusDestination(threadSearchInput, "move"),
      },
    ],
    () => menuSearching() && focused() === listRows()[0],
  );

  // The menu's search box, as the page's find box does, takes Enter to press what it
  // found first and ↓ to the rows, on the exact input, ahead of the text field's own
  // claim on those keys (dom/keyboard/dispatch.js).
  keys(
    threadSearchInput,
    "In the menu's search",
    [
      {
        id: "panel.floating.menu.first",
        keys: ["Enter"],
        title: "press the first row found",
        touch: false,
        when: () => getQuery().trim() !== "" && listRows().length > 0,
        run: () => listRows()[0]?.click(),
      },
      {
        id: "panel.floating.menu.rows",
        keys: ["ArrowDown"],
        title: "to the rows",
        touch: false,
        travels: true,
        when: () => listRows().length > 0,
        run: () => {
          const first = listRows()[0];
          if (first) focusDestination(first, "move");
        },
      },
    ],
    () => menuSearching(),
  );

  // Rooted at the view and its controls together, so the filters find too; the search
  // box's own `/` is a character. An element holds one declaration
  // (dom/keyboard/scopes.js), so every view's keys are this one, each standing while its
  // view does.
  const shownViewKeys = () => {
    const view = getTrail().at(-1)?.view;
    return view ? (VIEW_KEYS[view] ?? null) : null;
  };
  const shownViewClaims = () => {
    const view = getTrail().at(-1)?.view;
    return view ? (VIEW_CLAIMS[view] ?? null) : null;
  };
  keys(
    opened,
    "In the floating panel",
    Object.entries(VIEW_KEYS).flatMap(([view, rows]) =>
      (rows ?? []).map((row) => ({
        ...row,
        when: () => getTrail().at(-1)?.view === view && (row.when?.() ?? true),
      })),
    ),
    {
      when: () => Boolean(shownViewKeys()),
      claims: (binding) => shownViewClaims()?.(binding) ?? false,
    },
  );

  // The caret in the field is the innermost thing open, so while a view is open
  // Escape leaves the field first and leaves the rest standing, the draft included
  // (dom/keyboard/AGENTS.md, "Escape"), and the next Escape puts the view away. A reply
  // returns to its thread, the view, by the reply box's own way back (records/thread/landing.js,
  // `text.leave`); the page's field returns to the leaf beside it. The step is the
  // field's alone, so the leaf and the chips keep Escape for the page's ladder.
  keys(editorSeat, "In the comment field", [
    {
      id: "panel.floating.leave",
      keys: ["Escape"],
      description: "The view above stays open",
      title: "leave field",
      when: () => getTrail().length > 0,
      run: () => focusDestination(leaf, "return"),
    },
  ]);

  // Folding to the leaf is the page's command, so it has a key and a row in the menu. A
  // listener hears the panel go, or come back, which nothing else says to them.
  const foldPanel = () => {
    const folding = prefs().rest !== "mark";
    setRest(folding ? "mark" : "row");
    announce(folding ? "Folded to the leaf" : "Unfolded");
  };
  pageCommand({
    id: FOLD,
    keys: ["."],
    title: () => (prefs().rest === "mark" ? "unfold" : "fold"),
    touch: () => (prefs().rest === "mark" ? "Unfold the panel" : "Fold to the leaf"),
    menu: "page",
    run: foldPanel,
  });

  // The leaf's press by key, `o` for On. The leaf is its control, so the key presses
  // the leaf (`pressLeaf`), the leaf's preview names the key, and the leaf is the
  // finger's route. The user asked for keys that reach On Me and On <agent> and move
  // through them: this one opens the On view where the leaf points, ← and → turn its
  // tabs (`turnTab`), and Go-to's `g M` and `g A` open each list by name.
  pageCommand({
    id: LEAF,
    keys: ["o"],
    title: () => (onViewStands() ? "close" : LEAF_PRESSES[leafOpensNow()]),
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
    const inside = currentLocationIn(host);
    close();
    if (inside) focusDestination(leaf, "return");
  }
  const doorScope = (view: PanelRoute["view"], shows: () => boolean) =>
    Object.freeze({ rows: VIEW_KEYS[view] ?? [], at: shows });
  const doors = Object.freeze({
    threads: {
      shows: threadsShown,
      press: () => {
        clearQuery();
        refit();
        open({ view: "threads" });
      },
      scope: doorScope("threads", threadsShown),
    },
    queue: {
      shows: onMeShown,
      press: () => openOnList("you"),
      scope: doorScope("queue", onMeShown),
    },
    agent: {
      name: () => tabLabel("agent"),
      shows: agentShown,
      press: () => openOnList("agent"),
      scope: doorScope("queue", agentShown),
    },
    leaves: {
      shows: leavesShown,
      press: () => open({ view: "leaves" }),
      scope: doorScope("leaves", leavesShown),
    },
    versions: {
      shows: versionsShown,
      press: () => (versionsShown() ? putVersionsAway() : open({ view: "versions" })),
      scope: doorScope("versions", versionsShown),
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
      getTrail().length &&
      holder &&
      covered(box, holder) &&
      overlaps(box, opened.getBoundingClientRect()),
    );
  };
  // Whether `where` stands in the place of the thread the view shows.
  const ownPassage = (where: Element | Range) => {
    const thread = threadOf(getTrail().at(-1));
    const place = thread ? placedAt(thread.id)?.place : null;
    const holder = placeHolder(where);
    return Boolean(place && holder && (holder === place || under(holder, place)));
  };
  const onMeHolds = (node: Element | null) => doors.queue.shows() && onMeLists(node);
  function clearFor(
    { where, focus }: Pick<Arrival, "where" | "focus">,
    landed: DOMRect | null,
  ) {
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
    if (!node || node !== focused() || prefs().rest === "mark") return;
    if (onMeHolds(node) || focusPlace()) return;
    if (!hiddenByCovers(node, landedBox(node))) return;
    setRest("mark");
    announce("Folded to the leaf");
  }
  onCurrentLocation((node, cause) => {
    if (!node || cause === "drop" || renderedUnder(node, host)) return;
    if (cause === "return") clearFor({ where: node, focus: node }, landedBox(node));
    else if (cause === "step" && standsOver(node, landedBox(node))) close();
    reached = node;
    afterScript(giveWay);
  });

  return {
    inList,
    clearFor,
    doors,
  };
}
