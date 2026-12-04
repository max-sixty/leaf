/* lf-tabs: several views of one page, one panel on screen at a time, drawn by an Effect
 * UI component (runtime/effect-widget.js).
 *
 * What it draws. The component draws the strip of tabs in defineWidget's box before the
 * authored panels, which stay where the author put them, so the strip comes first in
 * reading and focus order and nothing is drawn around the panels. The keys on a tab
 * (`Contribute`) are the strip's own scope, so they apply where focus is on a tab and never in
 * a panel, which keys drawn on the view's own node would, since that node stands for
 * the whole set. So the view's own node is a box of its own, of no layout (`display:
 * contents`), and the strip is laid out among the panels, as a grid item of a side list
 * or of a page of parts. `inputs` reads the panels (`viewsOf(host).members`) and what each tab
 * shows of its panel, and the Model holds which panel is open, as view state for this
 * user. Each act on the set is a message, and what it does beyond the view is a
 * Command its update returns (`OpenPanel`, `ShowTab`, `PageStrip`), which acts on the
 * strip and tabs the view drew, reached by their refs once the act's draw has
 * committed (`Renderer.Refs`), and on the set the strip stands in and its authored
 * panels (`viewsOf(host).members`), which it finds from the strip; the props name
 * panels by id. One Mount on the view's node (`TrackStrip`) listens: it subscribes to
 * `viewsOf(host).reveals` and measures the strip, whose measure the view draws
 * (`ResizedStrip`). It writes one thing, the set's mark as the page's navigation where
 * that changes after the set arrived, which no message carries.
 *
 * The open panel. Which tab a set opens on is the runtime's (`viewsOf(host).opening()`), which
 * selects the member before its first paint (`views`); it seeds the Model. Switching is
 * reading, not editing, so it never sends an action and no version carries it, and Leaf
 * keeps the member shown for this browser tab (`viewsOf(host).show`). The upgrade hides inactive
 * panels with hidden="until-found", so browser find-in-page and fragment navigation
 * still reach them, and so does Leaf's travel to a comment anchor, which reveals as they
 * do: `viewsOf(host).reveals` emits the owning panel (`RevealedPanel`). A page can make a panel
 * itself scroll with CSS, so each panel is declared a scroll surface; its CSS still
 * decides whether that panel scrolls. The first tab set placed directly in main is the
 * page's navigation over sections of that page, whatever else main holds, and says so
 * on itself (`data-lf-page-views`). Leaf then names the open panel in the address by
 * its id, adds a history entry for each switch the user makes, and shows an entry's
 * panel again on Back and Forward (the runtime's records/views.js). A link inside a
 * panel is still fragment travel (records/history.js).
 *
 * The authored `flow="page"` puts the set in the document's flow (`flow`), and the
 * package styles its unframed face, separately from the address above. In document flow
 * ("page"), the strip sticks at the window's top as a sticky header over the document
 * it indexes (`data-lf-root-header`), and its panels are sections of the page, taking
 * the page's width. Each is then a view with a place of its own, which Leaf keeps: a
 * switch by press or key is not fragment travel, because a view is not a destination,
 * so the strip stays where it is on screen and the view opens where this user last read
 * it, or at its start when they never read past it. A view too short to reach the
 * window's foot from under the stuck strip shows the page's end instead, since a
 * document ends at its last line (layouts.css). Back and Forward return to where the
 * user was on the entry. Every other set is a box ("box"): framed, its horizontal strip
 * sticky within the set, each panel a bounded box that what it holds measures itself
 * against. A switch leaves the page where it stands until the strip is pinned; then it
 * opens the new panel at its start. `list="side"` stands the list beside the panels, a
 * queue beside the item it opens, walked up and down as well as across (tabs.css says
 * where it switches to a thin-width queue bar with an overlay drawer below `44rem`,
 * keeping the panel full-width); a side list is a box even as the root set, which keeps
 * the root's address. Its column sticks in the window beside the item the page scrolls,
 * and scrolls on its own past the window's height, so its list (or thin-width bar) is
 * pinned as a box's strip is, and a switch made while it is opens the new item at its
 * start. Where a side list fills a height it is given, as a full-height workspace's body
 * (base.css), its list and its open item each scroll on their own. Its panels are
 * reading regions, and so is its list while it scrolls on its own (`--lf-holds-height`),
 * so reading keys and the user's place follow the list or the item rather than the set.
 *
 * A page's parts (`lf-parts`, lf-parts.js) are this component under their own tag, with
 * `lf-part` members. They stand directly in a `main` that carries no Layout (`page
 * check` refuses one that carries one), and each part's child carries a Layout of its
 * own (layouts.css, "A page of parts"). They are the page's own flow: each part has a
 * place of its own, and its id is the URL fragment, as a page tab's is. Their list runs
 * down the window's left edge, under the page's title, walked up and down as well as
 * across, each row drawn as a side list's is (below), with its part's `summary` and its
 * obligations' state under the name; the parts beside it start at the window's top, so
 * the list is no header over them. Where the window is too narrow for the column, as on
 * a phone, the list is a row of names sticking over the open part, a header as the page
 * tabs' row is. Parts placed anywhere else, as when the corpus embeds a page, are no
 * page's navigation, and list their names in a row.
 *
 * Keys. Arrows step to the next or previous tab and open it, coming round at the ends,
 * and Home and End reach the ends, as in the ARIA tabs pattern; a list that runs down
 * beside its panels is walked down too. A step goes from the tab focus is on, which the
 * Model hears as focus arrives (`FocusedTab`), and lands the user on the tab it opens
 * (`OpenPanel`), whose place Leaf's panel says (`lf-walk`). Enter and Space open a
 * focused tab that isn't open, as after travel put focus on a tab's name. A pointer's
 * press opens its tab too (`PressedTab`).
 *
 * Motion. Travel into a hidden panel, as Back or Forward to one, briefly highlights its
 * selected name, without moving focus from the destination or delaying it. Reduced
 * motion keeps the selected state without the highlight, and switching again ends an
 * unfinished one. Adjacent pointer choices along a strip move only the selection
 * underline, in a mark's time (`--lf-motion-mark`), and a column draws no underline.
 * Content and accessible selection change at once; keyboard steps stay immediate. A
 * reversed choice continues from the line's painted place, and scrolling or resizing
 * the strip ends the underline's travel at its selected tab.
 *
 * Names. A tab's accessible name is the words it shows, in the order it shows them, so
 * a user who speaks what they see reaches it (WCAG 2.5.3, Label in Name): its label, a
 * side list's summary and answer line, and its change count. A tab that shows its
 * panel's face (`face`) is named by its `label`, since the face is markup the agent
 * writes for the eye and Leaf derives no name from it (the maintainer's choice). What a
 * tab shows only as a mark, its group, and the state its name leaves out describe it
 * (`rowFacts`), so a row whose answer line reads "Alpha" is described "Answered", and
 * one whose line reads the turn says no turn again. The tab's name is its own span,
 * declared the page speaking, so the anchor pass reads it over the chrome around it: a
 * user points at a tab's name the way they point at a heading. A tab is a span with the
 * tab's role rather than a button, which is what makes a drag across the name possible
 * (controls.js, `selectableAttributes`).
 *
 * A side list stands each run of neighbouring panels that share a `group` under a label
 * of that group, which each of their tabs' descriptions names. A side list's row adds
 * the panel's `summary` under the name, then its obligations' state on a reserved line.
 * Counted as an `lf-tally` counts them (`tally`), by the server's next actor: while one
 * waits on the user, the row ends its name's line with On Me's symbol (`on-me`), the
 * panel's mark for what waits on them, and the reserved line stays empty (its
 * description says "To answer"). The symbol's room is kept in every state, as the
 * line's is, so a long name wraps the same whatever its answer. A lone open mark on that
 * line read as an empty list bullet; Leaf's dot already means an unread reply, and a
 * mark before the name read as a bullet too. While one is open and none waits on the
 * user, the line shows an open mark and whose turn it is: "On Claude" (`agentName`)
 * while one is the agent's, as after the user comments on it, else "Open", as in a
 * resolved thread. Once every one is answered it shows a check, with the answer's own
 * words where the panel holds one obligation. So a queue shows each obligation's state
 * and how far the user has worked through it, and an undo that reopens an obligation
 * puts On Me's symbol back. Which obligations a panel holds is
 * `readObligations(get, panel)`: `all` holds its live widget obligations (keeping its
 * answer line and counts stable), while `user` holds every actionable On Me queue row
 * in the panel (live widgets plus open anchored threads and resends), so a tally of
 * the queue counts the same waiting work. A row whose panel's markup asks the user
 * something keeps the line's room either way (`asks`), so an answer moves no row; a row
 * with no asking widget still shows On Me's symbol (`on-me`) while an anchored On Me
 * row waits in its panel. While the
 * version diff is on, each tab counts the marked passages its panel holds, including
 * inactive panels. While page search is open (mutually exclusive with the version diff),
 * `TabSearch` derives per-panel match counts and the active match's panel from
 * `PageSearch.atom` (`/runtime/effect-widget.js`), showing each matching tab's count
 * in the same chip slot via attributes on an always-mounted `aria-hidden` chip (amber
 * for matches, green for the panel holding the active match) and describing it in
 * `aria-description`.
 *
 * Unupgraded, panels stack as labeled sections; authored content is never replaced. */
import {
  Command,
  Component,
  Effect,
  Equal,
  Html,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  agentName,
  answerWords,
  backgroundFlash,
  comparisonChanges,
  focusDestination,
  nameOf,
  readObligations,
  scrollIntoView,
  type readAtom,
} from "/runtime/widget-api.js";
import { Contribute, defineWidget, viewsOf } from "/runtime/effect-widget.js";
import type { DrawnKeys } from "/runtime/effect-widget.js";
import {
  actionPress,
  offerAttributes,
  pressAttributes,
  selectableAttributes,
} from "/runtime/lib/controls.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { actionSvg, iconSvg } from "/runtime/lib/icon-paths.js";
import { PRESS, rowArrows } from "/runtime/lib/keys.js";
import { keeps } from "/runtime/lib/keeps.js";
import { rove } from "/runtime/lib/roving.js";
import { hostIn, isElement } from "/runtime/lib/shadow-tree.js";
import { strictRef } from "/runtime/lib/effect-helpers.js";
import { WALK, layoutChanged } from "/runtime/lib/widget-events.js";
import { counted } from "/runtime/lib/words.js";
import { tally } from "/runtime/lib/obligation-tally.js";
import {
  createSearchCountsFamily,
  EMPTY_SEARCH_COUNTS,
  makeSearchIndex,
  rangeStartNode,
  type SearchCountsState,
} from "./search-counts.js";

// The tags this component draws under: a tab set, and a page's parts (lf-parts.js).
const SETS = "lf-tabs, lf-parts";

type TabPanels = {
  readonly host: Element;
  readonly panels: readonly Element[];
  // Which set of panels this is of those the page has read (`stablePanels`).
  readonly serial: number;
};

// A panel's obligations, where the list runs down beside the panels and the panel's
// markup asks the user something: counted as `tally` counts them, with the answer's
// words where it holds one.
const TabsAsked = Schema.Struct({
  onUser: Schema.Number,
  onAgent: Schema.Number,
  open: Schema.Number,
  total: Schema.Number,
  words: Schema.String,
});
// What a tab shows of its panel. `face` is the markup of the <template> the panel opens
// with, which the tab shows in place of its label and summary where text can't say it,
// such as a file's name in code type over a coloured diffstat; `label` stays the
// panel's name, the tab's accessible name, and every place that takes only text.
const TabsPanel = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  summary: Schema.NullOr(Schema.String),
  group: Schema.NullOr(Schema.String),
  face: Schema.NullOr(Schema.String),
  changes: Schema.Number,
  asked: Schema.NullOr(TabsAsked),
  onMe: Schema.Boolean,
});
type TabsPanel = typeof TabsPanel.Type;

const TabsProps = Schema.Struct({
  panels: Schema.Array(TabsPanel),
  // The set's element and its panels' serial, from which `reads` finds the panels
  // whose search counts the tabs show (`tabPanelsCache`). The serial moves where a
  // revision replaces a panel with one of the same words, which leaves every other
  // prop as it was.
  element: strictRef(isElement),
  panelScope: Schema.Number,
  side: Schema.Boolean,
  parts: Schema.Boolean,
  // Whether the set is the page's navigation (`data-lf-page-views`), and whether its
  // panels stand in the page's flow.
  root: Schema.Boolean,
  flow: Schema.Boolean,
  // The arrows that step back and ahead along the strip's row (`rowArrows`).
  back: Schema.String,
  ahead: Schema.String,
  // The strip's name (`nameOf`).
  label: Schema.String,
  agent: Schema.String,
  initialOpen: Schema.NullOr(Schema.String),
});

const TabsModel = Schema.Struct({
  // The open panel, and the tab focus was last on, by their panels' ids.
  open: Schema.NullOr(Schema.String),
  focused: Schema.NullOr(Schema.String),
  // Whether the selection underline travels to the open tab.
  travel: Schema.Boolean,
  // What the strip's last measure found: whether its names run down a column, whether
  // a side list's list scrolls on its own (`--lf-holds-height`), and whether a page's
  // list of parts stands over the open part rather than beside it.
  vertical: Schema.Boolean,
  holds: Schema.Boolean,
  over: Schema.Boolean,
  // Whether a thin side list's vertical overlay popover drawer is open.
  drawerOpen: Schema.Boolean,
});
type TabsModel = typeof TabsModel.Type;

export const TabsMessage = UiSchema.TaggedEnum({
  PressedTab: { id: Schema.String, pointer: Schema.Boolean },
  FocusedTab: { id: Schema.String },
  SteppedToTab: { id: Schema.String },
  SteppedBar: { by: Schema.Literals([-1, 1]) },
  DrawerChanged: { open: Schema.Boolean },
  LeftDrawer: {},
  RevealedPanel: { id: Schema.String },
  PressedStripEdge: { to: Schema.Literals(["start", "end"]) },
  ScrolledStrip: {},
  ResizedStrip: {
    vertical: Schema.Boolean,
    holds: Schema.Boolean,
    over: Schema.Boolean,
    thin: Schema.Boolean,
    show: Schema.Boolean,
  },
});
type TabsMessage = typeof TabsMessage.Type;

// The id of the tab that shows the panel `id`, which the panel's `aria-labelledby`
// names. Its `lf-` keeps it out of the ids a comment anchors to.
const tabId = (id: string) => `lf-tab-${id}`;

// The nodes the view draws that the Commands act on: the strip, the thin-width bar and
// its toggle button, and each tab, by its panel's id.
const StripRef = Html.ref("TabSet.strip", "div");
const BarRef = Html.ref("TabSet.bar", "div");
const ToggleRef = Html.ref("TabSet.toggle", "button");
const TabRef = Html.ref("TabSet.tab", "span");
const TabNameRef = Html.ref("TabSet.tab-name", "span");

// ---------------------------------------------------------------------------
// What an act does: the Commands, on the author's panels and the drawn strip
// ---------------------------------------------------------------------------

const childOf = (panel: Element) => {
  const children = [...panel.childNodes].filter(
    (child) =>
      (child instanceof Element && !child.matches("script, style, template")) ||
      (child instanceof Text && child.data.trim()),
  );
  const [only] = children;
  return children.length === 1 && only instanceof Element ? only : null;
};

// Dressing every panel as a tab panel, as the set arrives.
function dress(host: HTMLElement, panels: readonly Element[], side: boolean) {
  // The set rings its open panel (surfaces.css, `.lf-ring-frame`).
  host.classList.toggle("lf-ring-frame", true);
  for (const panel of panels) {
    // Every panel is a scroll surface, and a side list's is a reading region too
    // (`TrackStrip`).
    keeps(panel, "data-lf-scroll", side ? "panel" : "");
    keeps(panel, "role", "tabpanel");
    keeps(panel, "aria-label", panel.getAttribute("label"));
    // Its tab names it, as in the ARIA tabs pattern, unless its author named it
    // otherwise. An assistive technology reads the tab's name over the label above.
    const named = panel.getAttribute("aria-labelledby");
    if (!named || named.startsWith("lf-tab-"))
      keeps(panel, "aria-labelledby", tabId(panel.id));
  }
}

// A tab the row runs past is scrolled into the strip, and only the strip: a page strip
// sticks, and scrolling the page to it would move the view being read. It stops clear
// of the edge's press, which the strip states as its inline `scroll-padding` (the
// package theme). A row runs past where it holds more names than it shows. A side
// list's column runs past where it scrolls on its own, as it does wherever it is a
// column (the package theme), and the tab comes into it the same way, down the column.
// Until the column sticks it stands where the page put it, and can reach past the
// window's foot, so a step, which puts focus on the tab, shows it in the window too
// (`within` null). A stuck strip's tab already shows there.
// Where the strip has room for it, the tab comes in with its run's label, so the name
// of the group the user opened stays beside it. Down a column that room is the
// landing's own (`including`) and the run from heading to tab lands together.
function showTab(tab: HTMLElement, within: Element | null) {
  const run = tab.parentElement;
  if (!run) return;
  const label = run.querySelector(":scope > .lf-tab-group");
  const range = label && document.createRange();
  if (range) {
    range.setStartBefore(label);
    range.setEndAfter(tab);
  }
  scrollIntoView(tab, { including: range, block: "nearest", within });
}

const Opening = Schema.Literals(["arrival", "press", "step", "reveal"]);

/** What opening the panel `opens` does, by how it opened: the set's arrival, a press,
 *  a step by key or a reveal. `left` is the panel open before, which is `opens` again
 *  where the user pressed or stepped to the open tab: that opens nothing new and still
 *  brings the tab back into the strip, the user's way back to it after scrolling the
 *  row away. Each names its panel by id, and the Command finds the set from its strip
 *  and the panels among the set's members. */
export const OpenPanel = Command.make(
  "OpenPanel",
  {
    args: {
      opens: Schema.NullOr(Schema.String),
      left: Schema.NullOr(Schema.String),
      how: Opening,
      side: Schema.Boolean,
      root: Schema.Boolean,
      flow: Schema.Boolean,
    },
  },
  ({ opens, left: leftId, how, side, root, flow }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const strip = Option.getOrNull(yield* refs.lookup(StripRef));
      const bar = Option.getOrNull(yield* refs.lookup(BarRef));
      const host = strip?.closest<HTMLElement>(SETS);
      if (!strip || !host) return Component.noop;
      const panels = viewsOf(host).members;
      const panelOf = (id: string | null) =>
        (id !== null && panels.find((panel) => panel.id === id)) || null;
      const open = panelOf(opens);
      const previous = panelOf(leftId);
      const tab = open && Option.getOrNull(yield* refs.lookup(TabRef.at(open.id)));
      const switched = open !== null && open !== previous;
      const left =
        switched && previous
          ? Option.getOrNull(yield* refs.lookup(TabRef.at(previous.id)))
          : null;
      if (how === "arrival") dress(host, panels, side);
      // The page's navigation says so before Leaf shows its panel, which names it in
      // the address.
      keeps(host, "data-lf-page-views", root ? "" : null);
      // A box's own switch made while its strip (or thin-width bar) is pinned opens the
      // panel at its start.
      const head = bar && bar.checkVisibility() ? bar : strip;
      const pinned =
        switched &&
        (how === "press" || how === "step") &&
        !flow &&
        host.getBoundingClientRect().top < head.getBoundingClientRect().top - 1;
      if (switched) {
        // Leaf shows the panel, names it in the address where the set is the page's
        // navigation, and keeps the user's place in each view of a page-flow set. A
        // tabpanel of prose has no focusable content, so Tab reaches the open panel
        // itself. hidden="until-found" skips only what a panel holds, not the panel,
        // and a scrolling panel takes a native stop without tabindex, so closed panels
        // are taken out of the tab order.
        if (how !== "reveal") viewsOf(host).show(open);
        rove(panels, open);
        // Switching again ends the highlight a reveal started.
        for (const motion of left?.firstElementChild?.getAnimations() ?? [])
          motion.cancel();
      }
      if (tab) {
        if (how === "step" && open) {
          // A step lands the user on the tab it opened, without the browser's scroll,
          // which would carry a stuck tab back to its place in flow. Its place is said
          // before the landing scrolls, so a list running past the window's edge says
          // it even where the landing brings the rest in.
          focusDestination(tab, "move");
          const first = panels[0]
            ? Option.getOrNull(yield* refs.lookup(TabRef.at(panels[0].id)))
            : null;
          const last = panels.at(-1)
            ? Option.getOrNull(yield* refs.lookup(TabRef.at(panels.at(-1)!.id)))
            : null;
          tab.dispatchEvent(
            new CustomEvent(WALK, {
              bubbles: true,
              composed: true,
              detail: {
                noun: "Tab",
                position: panels.indexOf(open) + 1,
                total: panels.length,
                list: [first, last],
              },
            }),
          );
        }
        // A step's tab comes into the window here, once the focus paint has marked
        // its ring; every other opening brings it into the strip alone (while visible).
        if (strip.checkVisibility()) showTab(tab, how === "step" ? null : strip);
        // Travel into a hidden panel changed tabs without touching the strip: one
        // quiet highlight on its selected name, while focus stays on the destination.
        // Motion's shared gate answers reduced motion and initial presentation.
        const name =
          open && Option.getOrNull(yield* refs.lookup(TabNameRef.at(open.id)));
        if (how === "reveal" && switched && previous && name) backgroundFlash(name);
      }
      if (pinned) scrollIntoView(host, { block: "start", behavior: "instant" });
      // A set that shows another panel says so on each panel that changed and on
      // itself, so what the panels hold, such as a widget that fills its panel, and
      // what Leaf measured of the set, read their layout again.
      if (switched)
        for (const owner of [previous && childOf(previous), childOf(open), host])
          if (owner) layoutChanged(owner);
      return Component.noop;
    }),
);

/** Bring the open tab into the strip, as the strip's width changes: a narrowed window
 *  or a panel opening beside the page would otherwise leave the open tab past the edge. */
export const ShowTab = Command.make(
  "ShowTab",
  { args: { id: Schema.String } },
  ({ id }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const strip = Option.getOrNull(yield* refs.lookup(StripRef));
      const tab = Option.getOrNull(yield* refs.lookup(TabRef.at(id)));
      if (strip && tab && strip.checkVisibility()) showTab(tab, strip);
      return Component.noop;
    }),
);

/** Move focus into a thin side list's open overlay drawer to the active tab and bring
 *  it into view inside the drawer. */
export const FocusDrawer = Command.make(
  "FocusDrawer",
  { args: { id: Schema.NullOr(Schema.String) } },
  ({ id }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const strip = Option.getOrNull(yield* refs.lookup(StripRef));
      const bar = Option.getOrNull(yield* refs.lookup(BarRef));
      if (strip?.matches(":popover-open") && (!bar || !bar.checkVisibility())) {
        strip.hidePopover();
        return Component.noop;
      }
      const tab =
        id !== null ? Option.getOrNull(yield* refs.lookup(TabRef.at(id))) : null;
      if (strip && tab && strip.checkVisibility()) {
        focusDestination(tab, "move");
        showTab(tab, strip);
      }
      return Component.noop;
    }),
);

/** Close a thin side list's open popover drawer, optionally returning focus to the
 *  queue bar's toggle button. */
export const HideDrawer = Command.make(
  "HideDrawer",
  { args: { restoreFocus: Schema.Boolean } },
  ({ restoreFocus }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const strip = Option.getOrNull(yield* refs.lookup(StripRef));
      if (strip?.matches(":popover-open")) strip.hidePopover();
      if (restoreFocus) {
        const toggle = Option.getOrNull(yield* refs.lookup(ToggleRef));
        if (toggle && toggle.checkVisibility()) focusDestination(toggle, "return");
      }
      return Component.noop;
    }),
);

/** A press at the strip's edge pages the names that run past it, four fifths of the
 *  strip's width at a time. */
export const PageStrip = Command.make(
  "PageStrip",
  { args: { to: Schema.Literals(["start", "end"]) } },
  ({ to }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const strip = Option.getOrNull(yield* refs.lookup(StripRef));
      if (strip) {
        const ahead = getComputedStyle(strip).direction === "rtl" ? -1 : 1;
        strip.scrollBy({
          left: ahead * (to === "start" ? -0.8 : 0.8) * strip.clientWidth,
          behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
            ? "instant"
            : "smooth",
        });
      }
      return Component.noop;
    }),
);

// The opening of the panel at `to` from the one at `from`, by `how`.
const opening = (
  props: typeof TabsProps.Type,
  to: number,
  from: number,
  how: typeof Opening.Type,
) =>
  OpenPanel.make({
    opens: props.panels[to]?.id ?? null,
    left: props.panels[from]?.id ?? null,
    how,
    side: props.side,
    root: props.root,
    flow: props.flow,
  });

// The Model and the Command once the panel `id` opens by `how`, or null where no panel
// has that id. Only a pointer's choice of the tab beside the open one moves the
// underline: a step repeats, so motion would trail every step after the first
// (browser/AGENTS.md, "Motion is brief and keeps the user oriented").
function opened(
  props: typeof TabsProps.Type,
  model: TabsModel,
  id: string,
  how: typeof Opening.Type,
  pointer: boolean,
) {
  const ids = props.panels.map((panel) => panel.id);
  const to = ids.indexOf(id);
  if (to < 0) return null;
  const from = model.open === null ? -1 : ids.indexOf(model.open);
  const travel =
    to === from ? model.travel : pointer && from >= 0 && Math.abs(to - from) === 1;
  const command = opening(props, to, from, how);
  return { model: { ...model, open: id, travel }, command };
}

// The counts of a panel whose markup asks the user nothing.
const unasked = { onUser: 0, onAgent: 0, open: 0, total: 0, words: "" };

/** What a tab says of its panel beyond its name: the words its answer line shows, and
 *  its description, which says what the tab shows only as a mark, its summary where
 *  the tab doesn't show it, the version diff's marked passages, and its obligations'
 *  state where the answer line leaves it out. */
export function rowFacts(
  panel: TabsPanel,
  {
    side,
    down,
    agent,
    matches = 0,
  }: { side: boolean; down: boolean; agent: string; matches?: number },
) {
  const { onUser, onAgent, open, total, words } = panel.asked ?? unasked;
  // Withdrawn items are already left out, so every item that isn't open is answered.
  const answered = total > 0 && open === 0;
  const only = total === 1;
  const turn = onUser ? "To answer" : onAgent ? `On ${agent}` : "Open";
  const answer = answered ? (only ? words : "") : total && !onUser ? turn : "";
  const group = side ? panel.group : null;
  const summarized = down && panel.face === null && panel.summary !== null;
  // The answer line's words are in the name unless a face's label names the tab, so the
  // description then adds only the state they leave out.
  const said = panel.face === null && Boolean(answer);
  const answeredProgress = `${total - open} of ${total} answered`;
  const { changes } = panel;
  const description = [
    group && `${group} group`,
    summarized ? "" : panel.summary,
    changes ? counted(changes, "change") : "",
    matches && !changes ? counted(matches, "match", "matches") : "",
    panel.onMe && !onUser ? "To answer" : "",
    !total
      ? ""
      : !answered
        ? only
          ? said
            ? ""
            : turn
          : said
            ? answeredProgress
            : `${turn}, ${answeredProgress}`
        : panel.onMe
          ? only
            ? answer && !said
              ? `Answered: ${answer}`
              : ""
            : `${counted(total, "question")} answered`
          : only
            ? answer && !said
              ? `Answered: ${answer}`
              : "Answered"
            : `All ${total} answered`,
  ]
    .filter(Boolean)
    .join(". ");
  return {
    answer,
    answered,
    summarized,
    waiting: onUser > 0 || panel.onMe,
    description,
  };
}

// A run of neighbouring panels sharing a group, which a side list stands under its
// group's label.
function runsOf(panels: readonly TabsPanel[]) {
  const runs: {
    group: string | null;
    panels: { panel: TabsPanel; index: number }[];
  }[] = [];
  for (let index = 0; index < panels.length; index++) {
    const panel = panels[index]!;
    const run = runs.at(-1);
    if (run && run.group === panel.group) run.panels.push({ panel, index });
    else runs.push({ group: panel.group, panels: [{ panel, index }] });
  }
  return runs;
}

/** The keys on a tab, which step from the tab focus is on, as in the ARIA tabs
 *  pattern. The keys apply only while focus is on a tab, which says so as it arrives
 *  (`FocusedTab`). The open tab already shows its panel, so the press that opens the
 *  focused tab names itself only on a closed one; the steps beside it are what move. */
function tabKeys(
  props: typeof TabsProps.Type,
  model: TabsModel,
): DrawnKeys<TabsMessage> {
  const ids = props.panels.map((panel) => panel.id);
  const { focused, open } = model;
  const from = focused ?? open;
  const at = from === null ? -1 : ids.indexOf(from);
  // A step past either end comes round to the other; from no open tab, it takes the
  // end it faces.
  const step = (by: 1 | -1) =>
    ids[at < 0 ? (by > 0 ? 0 : ids.length - 1) : (at + by + ids.length) % ids.length];
  const to = (id: string | undefined) =>
    id === undefined ? {} : { message: TabsMessage.SteppedToTab({ id }) };
  // Across the row, back is the way the names run from; a list standing beside its
  // panels is read down, so it walks down too.
  const { back, ahead } = props;
  const down = props.side || (props.parts && props.root);
  return {
    title: "On a tab",
    rows: [
      {
        id: "tab.activate",
        keys: PRESS,
        title: model.drawerOpen ? "open the tab and close the list" : "open the tab",
        ...(focused !== null && (focused !== open || model.drawerOpen)
          ? { message: TabsMessage.PressedTab({ id: focused, pointer: false }) }
          : { when: false }),
      },
      ...(model.drawerOpen
        ? [
            {
              id: "tab.leave-forward",
              keys: ["Tab"],
              title: "leave forward",
              native: true,
              message: TabsMessage.LeftDrawer(),
            },
            {
              id: "tab.leave-backward",
              keys: ["Shift+Tab"],
              title: "leave backward",
              native: true,
              message: TabsMessage.LeftDrawer(),
            },
          ]
        : []),
      {
        id: "tab.previous",
        keys: down ? [back, "ArrowUp"] : [back],
        title: "Previous tab",
        repeat: true,
        travels: true,
        ...to(step(-1)),
      },
      {
        id: "tab.next",
        keys: down ? [ahead, "ArrowDown"] : [ahead],
        title: "Next tab",
        repeat: true,
        travels: true,
        ...to(step(1)),
      },
      {
        id: "tab.first",
        keys: ["Home"],
        title: "First tab",
        travels: true,
        ...to(ids[0]),
      },
      {
        id: "tab.last",
        keys: ["End"],
        title: "Last tab",
        travels: true,
        ...to(ids.at(-1)),
      },
    ],
  };
}

// A symbol the strip shows, which is no press of its own.
const Icon = (h: Html.H<TabsMessage>, action: string, className: string) =>
  actionSvg(h, action, className);

// A press at one edge of the strip, which pages the names that run past it (the
// package theme shows it only while there is more that way; `PageStrip`). It takes no
// tab stop: the tabs are the keyboard's route, and a focused tab brings itself into
// view.
const Edge = (h: Html.H<TabsMessage>, to: "start" | "end") =>
  h.span
    .key(`edge:${to}`)
    .class("lf-tabstrip-scroll")
    .attr("data-lf-to", to)
    .attr("aria-hidden", "true")
    .children(
      h.span
        .on("click", () => TabsMessage.PressedStripEdge({ to }))
        .children(
          Icon(h, to === "start" ? "previous" : "next", "lf-tabstrip-scroll-icon"),
        ),
    );

const Tab = (
  h: Html.H<TabsMessage>,
  panel: TabsPanel,
  open: boolean,
  facts: {
    side: boolean;
    down: boolean;
    agent: string;
    matches: number;
    activeMatch: boolean;
  },
) => {
  const { answer, answered, summarized, waiting, description } = rowFacts(panel, facts);
  const { down, matches, activeMatch } = facts;
  const mark = h.span.class("lf-tab-mark").attr("aria-hidden", "true");
  return h.span
    .key(`tab:${panel.id}`)
    .ref(TabRef.at(panel.id))
    .attrs(selectableAttributes("tab", "lf-tab-btn"))
    .attr("id", tabId(panel.id))
    .attr("aria-controls", panel.id)
    .attr("aria-label", panel.face === null ? undefined : panel.label)
    .attr("aria-selected", open ? "true" : "false")
    .attr("aria-description", description || undefined)
    .attr("tabindex", open ? "0" : "-1")
    .on("click", ({ pointerType }) =>
      TabsMessage.PressedTab({ id: panel.id, pointer: pointerType !== "" }),
    )
    .on("focus", () => TabsMessage.FocusedTab({ id: panel.id }))
    .children(
      h.span
        .ref(TabNameRef.at(panel.id))
        .class("lf-tab-name")
        .attr("data-lf-gen", "1")
        .attr("data-lf-said", "")
        .children(
          panel.face === null
            ? panel.label
            : h.span.class("lf-tab-face").prop("innerHTML", panel.face),
          down ? null : mark,
        ),
      summarized
        ? h.span
            .class("lf-tab-summary")
            .attr("data-lf-gen", "1")
            .attr("data-lf-said", "")
            .children(panel.summary ?? "")
        : null,
      panel.asked
        ? h.span
            .class("lf-tab-answer")
            .attr(
              "data-lf-obligations",
              answered
                ? "answered"
                : answer
                  ? panel.asked.onAgent
                    ? "agent"
                    : "open"
                  : undefined,
            )
            .children(h.span.class("lf-tab-answer-words").children(answer))
        : null,
      h.span
        .class("lf-tabdiff lf-chip")
        .children(panel.changes ? `Δ${panel.changes}` : ""),
      h.span
        .class("lf-tab-matches lf-chip")
        .attr("aria-hidden", "true")
        .attr(
          "data-lf-tab-matches",
          matches && !panel.changes ? String(matches) : undefined,
        )
        .attr(
          "data-lf-tone",
          matches && !panel.changes ? (activeMatch ? "ok" : "warn") : undefined,
        )
        .attr(
          "data-lf-tab-match",
          matches && !panel.changes ? (activeMatch ? "active" : "match") : undefined,
        ),
      panel.asked || panel.onMe
        ? h.span
            .class("lf-tab-on-me")
            .attr("aria-hidden", "true")
            .attr("data-lf-waiting", waiting ? "" : undefined)
            .children(Icon(h, "on-me", "lf-tab-on-me-icon"))
        : null,
      down ? mark : null,
    );
};

// ---------------------------------------------------------------------------
// What the set hears: the browser's reveals and the strip's size
// ---------------------------------------------------------------------------

// The browser found something inside a panel (find-in-page, an anchor jump), or Leaf
// is about to scroll a comment anchor into view: the event comes from the hidden panel
// or one inside it, and bubbles to the set (`RevealedPanel`). The strip's size, which
// follows the window, is measured as it is delivered, before the resized strip paints
// (`ResizedStrip`):
//
// - The tablist says which way its names run, the way the theme lays them
//   (`--lf-tabstrip-flow`): down a column for a side list (both beside its panel and in
//   its thin-width overlay drawer) and for a wide page of parts, and across the row a
//   narrow window stacks a page's parts into, as every other strip runs (the tablist
//   default).
// - A side list's panels are reading regions whatever their posture, as panes are
//   (`dress`), so the user's place in an item survives the workspace flowing and
//   filling the window again. Its list is one only while it scrolls on its own, which
//   the theme declares on it (`--lf-holds-height`): a column sticking beside the item,
//   filling the height a full-height workspace gives it, or open as a thin-width drawer.
// - A page-flow strip sticks at the window's top over the whole document, so it is a
//   sticky header of the root: its border-box height joins the root landing inset
//   through its `data-lf-root-header` mark, and every landing arrives below it. What
//   the strip stands over inside its panels stacks through `--lf-top` (the package
//   theme). A page's list of parts is that header only while it is a row over the open
//   part, as on a phone; beside the part it covers none of it.
export const TrackStrip = Mount.makeStream(
  "TrackStrip",
  { args: { root: Schema.Boolean } },
  (view: HTMLElement, _args, changes) =>
    Stream.callback<TabsMessage, never, Renderer.Refs>((queue) =>
      Effect.gen(function* () {
        const refs = yield* Renderer.Refs;
        const strip = Option.getOrNull(yield* refs.lookup(StripRef));
        const bar = Option.getOrNull(yield* refs.lookup(BarRef));
        const host = view.closest<HTMLElement>(SETS)!;
        const views = viewsOf(host);
        // Whether the set is the page's navigation, as the latest draw gives it. A set
        // that becomes it after it arrived, as when a revision takes away the tab set
        // before it in `main`, says so at once, which a prop change dispatches nothing
        // for; each opening says it too (`OpenPanel`).
        yield* Stream.runForEach(changes, (args) =>
          Effect.sync(() => {
            keeps(host, "data-lf-page-views", args.root ? "" : null);
          }),
        ).pipe(Effect.forkScoped);
        yield* Stream.runForEach(views.reveals, (panel) =>
          Effect.sync(() => {
            Queue.offerUnsafe(queue, TabsMessage.RevealedPanel({ id: panel.id }));
          }),
        ).pipe(Effect.forkScoped);
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            let lastThin: boolean | null = null;
            const sizes = sizeObserver((entries) => {
              if (!strip) return;
              const stripResized = entries.some((entry) => entry.target === strip);
              const thin = Boolean(bar && getComputedStyle(bar).display !== "none");
              const thinChanged = lastThin !== null && thin !== lastThin;
              lastThin = thin;
              // Panel height changes resize `host` without resizing `strip` or crossing
              // the thin cutoff; ignore them so typing or expanding inside a panel never
              // reads layout or scrolls the side rail.
              if (!stripResized && !thinChanged) return;
              const style = getComputedStyle(strip);
              const open = views.members.find((panel) => !panel.hasAttribute("hidden"));
              Queue.offerUnsafe(
                queue,
                TabsMessage.ResizedStrip({
                  vertical: style.flexDirection === "column",
                  holds: style.getPropertyValue("--lf-holds-height").trim() === "1",
                  over: Boolean(
                    open &&
                    strip.getBoundingClientRect().right >
                      open.getBoundingClientRect().left + 1,
                  ),
                  thin,
                  show: stripResized,
                }),
              );
            });
            if (strip) sizes.observe(strip);
            if (bar) sizes.observe(host);
            return () => {
              sizes.disconnect();
            };
          }),
          (close) => Effect.sync(close),
        );
      }),
    ),
);

// ---------------------------------------------------------------------------
// Derived page search state per tab set (`TabSearch`)
// ---------------------------------------------------------------------------

export type TabSearchState = SearchCountsState;
export const EMPTY_TAB_SEARCH: TabSearchState = EMPTY_SEARCH_COUNTS;

// Each set's panels, which stay the same object while the set holds the same nodes, so
// their search counts aren't built again for each reading. The object compares as
// itself (`TabSearch` compares its argument), since comparing its nodes would walk what
// their properties reach.
const tabPanelsCache = new WeakMap<Element, TabPanels>();
let panelSets = 0;

// Stable DOM id per host for the popover drawer target, so live revisions that add or
// remove panels do not churn the popovertarget / id pair.
const stripIds = new WeakMap<Element, string>();
let nextStripId = 0;
function stripIdOf(host: Element): string {
  let id = stripIds.get(host);
  if (!id) {
    id = `lf-tabstrip-${++nextStripId}`;
    stripIds.set(host, id);
  }
  return id;
}

function stablePanels(host: Element, panels: readonly Element[]): TabPanels {
  const held = tabPanelsCache.get(host);
  if (
    held &&
    held.panels.length === panels.length &&
    held.panels.every((node, i) => node === panels[i])
  )
    return held;
  const next: TabPanels = Equal.byReferenceUnsafe({
    host,
    panels,
    serial: ++panelSets,
  });
  tabPanelsCache.set(host, next);
  return next;
}

function createPanelSearchIndex(host: Element, panels: readonly Element[]) {
  const root = host.getRootNode();
  const indexByPanel = new Map<Element, number>();
  for (let i = 0; i < panels.length; i++) indexByPanel.set(panels[i]!, i);
  return makeSearchIndex(panels.length, (match: StaticRange): number => {
    const inRoot = hostIn(rangeStartNode(match), root);
    let at: Element | null =
      inRoot instanceof Element ? inRoot : (inRoot?.parentElement ?? null);
    while (at && at !== host) {
      const idx = indexByPanel.get(at);
      if (idx !== undefined) return idx;
      at = at.parentElement;
    }
    return -1;
  });
}

/** Per-tab-set derived page search state: match count per panel and which panel
 *  holds the active match, kept outside `view` so `TabSet` stays pure and `Tab` only
 *  re-renders the set when a panel's count or the active match's panel changes. */
export const TabSearch = createSearchCountsFamily({
  name: "TabSearch",
  ready: (scope: TabPanels) => scope.panels.length > 0,
  build: (scope: TabPanels) => createPanelSearchIndex(scope.host, scope.panels),
});

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

export const TabSet = Html.component({
  name: "TabSet",
  props: TabsProps,
  model: TabsModel,
  message: TabsMessage,
  reads: {
    search: {
      owner: TabSearch,
      select: (_model, props) => tabPanelsCache.get(props.element)!,
    },
  },
}).make({
  init: ($) => {
    const { props } = $;
    const open = props.panels.findIndex((panel) => panel.id === props.initialOpen);
    const model = { open: props.initialOpen, focused: null, travel: false };
    return $.set({
      ...model,
      vertical: false,
      holds: false,
      over: false,
      drawerOpen: false,
    }).run(opening(props, open, -1, "arrival"));
  },
  update: {
    PressedTab: ($, { id, pointer }) => {
      const next = opened($.props, $.model, id, "press", pointer);
      if (!next) return $.model;
      return $.model.drawerOpen
        ? $.set(next.model).run(
            next.command,
            HideDrawer.make({ restoreFocus: true }),
          )
        : $.set(next.model).run(next.command);
    },
    SteppedToTab: ($, { id }) => {
      const next = opened($.props, $.model, id, "step", false);
      return next ? $.set(next.model).run(next.command) : $.model;
    },
    SteppedBar: ($, { by }) => {
      const ids = $.props.panels.map((panel) => panel.id);
      if (ids.length === 0) return $.model;
      const at = $.model.open === null ? -1 : ids.indexOf($.model.open);
      const id =
        ids[at < 0 ? (by > 0 ? 0 : ids.length - 1) : (at + by + ids.length) % ids.length];
      if (id === undefined) return $.model;
      const next = opened($.props, $.model, id, "press", false);
      if (!next) return $.model;
      return $.model.drawerOpen
        ? $.set(next.model).run(
            next.command,
            HideDrawer.make({ restoreFocus: false }),
          )
        : $.set(next.model).run(next.command);
    },
    DrawerChanged: ($, { open }) => {
      const next = $.evolve({ drawerOpen: open });
      return open ? next.run(FocusDrawer.make({ id: $.model.open })) : next;
    },
    LeftDrawer: ($) =>
      $.model.drawerOpen ? $.run(HideDrawer.make({ restoreFocus: false })) : $.model,
    RevealedPanel: ($, { id }) => {
      const next = opened($.props, $.model, id, "reveal", false);
      if (!next) return $.model;
      return $.model.drawerOpen
        ? $.set(next.model).run(
            next.command,
            HideDrawer.make({ restoreFocus: false }),
          )
        : $.set(next.model).run(next.command);
    },
    FocusedTab: ($, { id }) =>
      $.model.focused === id ? $.model : $.evolve({ focused: id }),
    PressedStripEdge: ($, { to }) => $.run(PageStrip.make({ to })),
    ScrolledStrip: ($) => ($.model.travel ? $.evolve({ travel: false }) : $.model),
    // Scrolling or resizing the strip ends the underline's travel at its open tab,
    // and the open tab stays in the strip as its width changes. Widening a thin side
    // list back to a side rail closes the overlay popover drawer.
    ResizedStrip: ($, { vertical, holds, over, thin, show }) => {
      const closeDrawer = !thin && $.props.side;
      const measured = $.evolve({ travel: false, vertical, holds, over });
      const { open: id } = $.model;
      const showCmd = show && id !== null ? ShowTab.make({ id }) : null;
      const hideCmd = closeDrawer ? HideDrawer.make({ restoreFocus: false }) : null;
      if (showCmd && hideCmd) return measured.run(hideCmd, showCmd);
      if (hideCmd) return measured.run(hideCmd);
      if (showCmd) return measured.run(showCmd);
      return measured;
    },
  },
  view: (h, model) => {
    const props = h.props;
    const { side, agent } = props;
    const { search } = h.reads;
    const down = side || (props.parts && props.root);
    const tab = (panel: TabsPanel, index: number) => {
      const matches = search.open ? (search.counts[index] ?? 0) : 0;
      const activeMatch = search.open && search.active === index;
      return Tab(h, panel, panel.id === model.open, {
        side,
        down,
        agent,
        matches,
        activeMatch,
      });
    };
    // Group runs are fixed by the authored panels.
    const tabs = side
      ? runsOf(props.panels).map((run) =>
          h.div
            .key(`run:${run.panels[0]!.panel.id}`)
            .class("lf-tab-run")
            .attr("role", "none")
            .children(
              run.group
                ? h.span
                    .key("group")
                    .class("lf-tab-group lf-rows-head")
                    .attr("aria-hidden", "true")
                    .attr("data-lf-gen", "1")
                    .attr("data-lf-said", "")
                    .children(run.group)
                : null,
              run.panels.map(({ panel, index }) => tab(panel, index)),
            ),
        )
      : props.panels.map(tab);
    const activeIndex =
      model.open === null
        ? -1
        : props.panels.findIndex((panel) => panel.id === model.open);
    const activePanel = activeIndex >= 0 ? props.panels[activeIndex] : props.panels[0];
    const activeFacts = activePanel
      ? rowFacts(activePanel, { side, down, agent })
      : null;
    const stripId = side ? stripIdOf(props.element) : undefined;
    const bar = side
      ? h.div
          .key("bar")
          .ref(BarRef)
          .attrs(offerAttributes("div", "lf-tabbar"))
          .children(
            h.button
              .ref(ToggleRef)
              .attrs(pressAttributes("word", "lf-tabbar-toggle"))
              .attr("popovertarget", stripId)
              // Leaf's native layer stack updates aria-expanded with the popover.
              .attr("aria-expanded", "false")
              .attr("aria-description", activeFacts?.description || undefined)
              .children(
                iconSvg(h, "sidebar", "lf-tabbar-icon"),
                activePanel?.group
                  ? h.span
                      .key("group")
                      .class("lf-tabbar-group")
                      .children(activePanel.group)
                  : null,
                activePanel?.group
                  ? h.span
                      .key("sep")
                      .class("lf-tabbar-sep")
                      .attr("aria-hidden", "true")
                      .children("·")
                  : null,
                h.span
                  .key("label")
                  .class("lf-tabbar-label")
                  .children(activePanel?.label ?? ""),
                activeFacts?.waiting
                  ? h.span
                      .key("on-me")
                      .class("lf-tabbar-on-me")
                      .attr("aria-hidden", "true")
                      .children(Icon(h, "on-me", "lf-tab-on-me-icon"))
                  : null,
                props.panels.length > 0 && activeIndex >= 0
                  ? h.span
                      .key("count")
                      .class("lf-tabbar-count")
                      .children(`${activeIndex + 1} / ${props.panels.length}`)
                  : null,
                iconSvg(h, "down", "lf-tabbar-chevron"),
              ),
            props.panels.length > 1
              ? h.span.class("lf-tabbar-steps").children(
                  actionPress(h, "symbol", "lf-tabbar-step", "Previous tab", {
                    action: "previous",
                  }).on("click", () => TabsMessage.SteppedBar({ by: -1 })),
                  actionPress(h, "symbol", "lf-tabbar-step", "Next tab", {
                    action: "next",
                  }).on("click", () => TabsMessage.SteppedBar({ by: 1 })),
                )
              : null,
          )
      : null;
    const baseStrip = h.div
      .ref(StripRef)
      .attrs(offerAttributes("div", side ? "lf-tabstrip lf-popover" : "lf-tabstrip"))
      .attr("id", stripId)
      .attr("popover", side ? "auto" : undefined)
      .attr("role", "tablist")
      .attr("aria-label", props.label || undefined)
      .attr("aria-orientation", model.vertical ? "vertical" : undefined)
      .attr("data-lf-scroll", side && model.holds ? "list" : "")
      .attr(
        "data-lf-root-header",
        props.flow && (!props.parts || model.over) ? "" : undefined,
      )
      .attr("data-lf-down", down ? "" : undefined)
      .attr("data-lf-selection-travel", model.travel ? "" : undefined)
      .onMount(Contribute({ keys: tabKeys(props, model) }))
      .children(
        Edge(h, "start"),
        tabs,
        Edge(h, "end"),
        h.span.key("selection").class("lf-tab-selection").attr("aria-hidden", "true"),
      );
    const stripWithToggle = side
      ? baseStrip.on("toggle", ({ open }) => TabsMessage.DrawerChanged({ open }))
      : baseStrip;
    return h.div
      .style({ display: "contents" })
      .onMount(TrackStrip({ root: props.root }))
      .children(
        bar,
        model.travel
          ? stripWithToggle.on("scroll", () => TabsMessage.ScrolledStrip())
          : stripWithToggle,
      );
  },
});

/** What a tab set, or a page's parts (`parts`), draws from: its panels and where it
 *  stands. The first tab set directly in the page is its navigation, whatever else the
 *  page holds beside it; a later one is a tabbed section like any nested set. A page's
 *  parts are its navigation where the page lays them out, in a `main` that is no
 *  Layout's box (layouts.css, `--lf-layout-box`), as the theme and content-layout read
 *  it; in any other `main` they stand as if placed anywhere else. The strip is named
 *  as the chrome names the set (`nameOf`): its author's `aria-label`, else the nearest
 *  element holding it that has a name, such as its section. The page's navigation
 *  stands in no section, and the page's `<title>` names it: `main` has no name of its
 *  own, so its label would be its words run together. */
export const tabSetInputs =
  (parts: boolean) =>
  (
    host: HTMLElement,
    {
      get,
      reread,
      signal,
    }: { get: typeof readAtom; reread: () => void; signal: AbortSignal },
  ) => {
    const side = host.getAttribute("list") === "side";
    const [back, ahead] = rowArrows(host);
    const main = host.parentElement;
    // A tab set arriving in or leaving the page's `main` can change which set is the
    // page's navigation.
    const sets = new MutationObserver((records) => {
      const set = (node: Node) =>
        node instanceof Element && node.localName === host.localName;
      if (
        records.some(({ addedNodes, removedNodes }) =>
          [...addedNodes, ...removedNodes].some(set),
        )
      )
        reread();
    });
    if (main?.matches("body > main")) sets.observe(main, { childList: true });
    signal.addEventListener("abort", () => sets.disconnect());
    const root =
      !!main &&
      main.matches("body > main") &&
      (parts
        ? getComputedStyle(main).getPropertyValue("--lf-layout-box").trim() !== "1"
        : main.querySelector(":scope > lf-tabs") === host);
    const down = side || (parts && root);
    const views = viewsOf(host);
    const panelNodes = views.members;
    const panels = panelNodes.map((node) => {
      const template = node.firstElementChild;
      // A row whose panel's markup asks the user something keeps the answer line's room.
      const held = down ? readObligations(get, node) : null;
      const items = held?.asks ? held.all : null;
      return {
        id: node.id,
        label: node.getAttribute("label") ?? "",
        summary: node.getAttribute("summary"),
        group: node.getAttribute("group"),
        face: template instanceof HTMLTemplateElement ? template.innerHTML : null,
        changes: comparisonChanges(get, node).length,
        asked: items && {
          ...tally(items),
          words: items.length === 1 ? answerWords(get, items[0]!) : "",
        },
        onMe: Boolean(held?.user.length),
      };
    });
    return {
      panels,
      element: host,
      panelScope: stablePanels(host, panelNodes).serial,
      side,
      parts,
      root,
      flow: parts ? root : host.getAttribute("flow") === "page",
      back,
      ahead,
      label: nameOf(get, host) || (root ? nameOf(get, document) : ""),
      agent: agentName(get),
      initialOpen: views.opening()?.id ?? null,
    };
  };

defineWidget("lf-tabs", TabSet, {
  inputs: tabSetInputs(false),
  statics: { lfPatch: "members" },
});
