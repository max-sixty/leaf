/* lf-tabs: several views of one page, one panel on screen at a time, drawn by an Effect
 * UI component (runtime/effect-widget.js).
 *
 * What it draws. The component draws the strip of tabs in defineWidget's box before the
 * authored panels, which stay where the author put them, so the strip comes first in
 * reading and focus order and nothing is drawn around the panels. The keys on a tab
 * (`Keys`) are the strip's own scope, so they apply where focus is on a tab and never in
 * a panel, which keys drawn on the view's own node would, since that node stands for
 * the whole set. So the view's own node is a box of its own, of no layout (`display:
 * contents`), and the strip is laid out among the panels, as a grid item of a side list
 * or of a page of parts. `inputs` reads the panels (`viewMembers`) and what each tab
 * shows of its panel, and the Model holds which panel is open, as view state for this
 * user. One Mount on the view's node (`SwitchPanels`) does what the view can't draw:
 * it dresses the panels, shows the open one, hears the browser reveal a panel, and
 * measures the strip, whose measure the view draws (`ResizedStrip`).
 *
 * The open panel. Which tab a set opens on is the runtime's (`openingView`), which
 * selects the member before its first paint (`views`); it seeds the Model. Switching is
 * reading, not editing, so it never sends an action and no version carries it, and Leaf
 * keeps the member shown for this browser tab (`keepView`). The upgrade hides inactive
 * panels with hidden="until-found", so browser find-in-page and fragment navigation
 * still reach them, and so does Leaf's travel to a comment anchor, which reveals as they
 * do: `beforematch` opens the owning tab (`RevealedPanel`). A page can make a panel
 * itself scroll with CSS, so each panel is declared a scroll surface; its CSS still
 * decides whether that panel scrolls. The first tab set placed directly in main is the
 * page's navigation over sections of that page, whatever else main holds, and says so
 * on itself (`data-lf-page-views`). Leaf then names the open panel in the address by
 * its id, adds a history entry for each switch the user makes, and shows an entry's
 * panel again on Back and Forward (the runtime's records/views.js). A link inside a
 * panel is still fragment travel (records/history.js).
 *
 * Each act on the strip is a cue the Model counts (`cue`, `cues`): an opening (the
 * set's arrival, a press, a step by key, a reveal), or a press at the strip's edge,
 * which pages the names that run past it. What an act does to the strip is the
 * Mount's, since a reveal kept within the strip, a page of its names, a highlight and a
 * walk's place act on nodes the view drew that no Command reaches (effect-widget.js,
 * "Effect UI's limits"), so the Mount reads the count to tell a new act from a draw
 * that changes nothing it acts on. A press on the open tab, which opens nothing new,
 * still brings the tab back into the strip, the user's way back to it after scrolling
 * the row away.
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
 * queue beside the item it opens, walked up and down as well as across (base.css says
 * where it stacks); a side list is a box even as the root set, which keeps the root's
 * address. Its column sticks in the window beside the item the page scrolls, and
 * scrolls on its own past the window's height, so its list is pinned as a box's strip
 * is, and a switch made while it is opens the new item at its start. Where a side list
 * fills a height it is given, as a full-height workspace's body (base.css), its list and
 * its open item each scroll on their own. Its panels are reading regions, and so is its
 * list while it scrolls on its own (`--lf-holds-height`), so reading keys and the user's
 * place follow the list or the item rather than the set.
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
 * (`lands`), whose place Leaf's panel says (`lf-walk`). Enter and Space open a focused tab
 * that isn't open, as after travel put focus on a tab's name. A pointer's press opens
 * its tab too (`PressedTab`).
 *
 * Motion. Travel into a hidden panel, as Back or Forward to one, briefly highlights its
 * selected name, without moving focus from the destination or delaying it. Reduced
 * motion keeps the selected state without the highlight; switching again or
 * disconnecting cancels an unfinished cue. Adjacent pointer choices along a strip move
 * only the selection underline, in a mark's time (`--lf-motion-mark`), and a column
 * draws no underline. Content and accessible selection change at once; keyboard steps
 * stay immediate. A reversed choice continues from the line's painted place, and
 * scrolling or resizing the strip ends the cue at its selected tab.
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
 * puts On Me's symbol back. Which obligations a panel holds is `readObligations(panel)`,
 * read from the admitted obligation inventory, so a tally of the queue counts the same
 * obligations. A row whose panel's markup asks the user something keeps the line's
 * room either way (`asks`), so an answer moves no row. While the version diff is on,
 * each tab counts the marked passages its panel holds, including inactive panels.
 *
 * Unupgraded, panels stack as labeled sections; authored content is never replaced. */
import {
  Effect,
  Equal,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  agentName,
  answerWords,
  backgroundFlash,
  comparisonChanges,
  keepView,
  landingInsets,
  nameOf,
  openingView,
  readObligations,
  scrollIntoView,
  viewMembers,
  whileConnected,
} from "/runtime/widget-api.js";
import { Keys, defineWidget, widgetProps } from "/runtime/effect-widget.js";
import type { DrawnKeys } from "/runtime/effect-widget.js";
import { offerAttributes, selectableAttributes } from "/runtime/lib/controls.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { actionIcon, iconAttributes, iconMarkup } from "/runtime/lib/icon-paths.js";
import { PRESS, rowArrows } from "/runtime/lib/keys.js";
import { keeps, layoutPx } from "/runtime/lib/keeps.js";
import { rove } from "/runtime/lib/roving.js";
import { WALK, layoutChanged } from "/runtime/lib/widget-events.js";
import { tally } from "/runtime/lib/obligation-tally.js";

const ElementNode = Schema.instanceOf(Element);
const HostNode = Schema.instanceOf(HTMLElement);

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
  node: ElementNode,
  id: Schema.String,
  label: Schema.String,
  summary: Schema.NullOr(Schema.String),
  group: Schema.NullOr(Schema.String),
  face: Schema.NullOr(Schema.String),
  changes: Schema.Number,
  asked: Schema.NullOr(TabsAsked),
});
type TabsPanel = typeof TabsPanel.Type;

export const TabsProps = Schema.Struct({
  ...widgetProps,
  host: HostNode,
  panels: Schema.Array(TabsPanel),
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

// What the user last did to the strip: an opening (the set's arrival, a press, a step
// by key, a reveal), or a press at its start or end edge.
const TabsCue = Schema.Literals(["arrival", "press", "step", "reveal", "start", "end"]);
export const TabsModel = Schema.Struct({
  // The open panel, and the tab focus was last on, by their panels' ids.
  open: Schema.NullOr(Schema.String),
  focused: Schema.NullOr(Schema.String),
  // Whether the selection underline travels to the open tab.
  travel: Schema.Boolean,
  // The user's last act on the strip, and how many there have been.
  cue: TabsCue,
  cues: Schema.Number,
  // What the strip's last measure found: whether its names run down a column, whether
  // a side list's list scrolls on its own (`--lf-holds-height`), and whether a page's
  // list of parts stands over the open part rather than beside it.
  vertical: Schema.Boolean,
  holds: Schema.Boolean,
  over: Schema.Boolean,
});
type TabsModel = typeof TabsModel.Type;

export const TabsMessage = UiSchema.TaggedEnum({
  PressedTab: { id: Schema.String, pointer: Schema.Boolean },
  FocusedTab: { id: Schema.String },
  SteppedToTab: { id: Schema.String },
  RevealedPanel: { id: Schema.String },
  PressedStripEdge: { to: Schema.Literals(["start", "end"]) },
  ScrolledStrip: {},
  ResizedStrip: {
    vertical: Schema.Boolean,
    holds: Schema.Boolean,
    over: Schema.Boolean,
  },
});
type TabsMessage = typeof TabsMessage.Type;

// The id of the tab that shows the panel `id`, which the panel's `aria-labelledby`
// names. Its `lf-` keeps it out of the ids a comment anchors to.
const tabId = (id: string) => `lf-tab-${id}`;

// The Model once the panel `id` opens by `cue`, or null where no panel has that id.
// Only a pointer's choice of the tab beside the open one moves the underline: a step
// repeats, so motion would trail every step after the first (browser/AGENTS.md,
// "Motion is brief and keeps the user oriented").
function opened(
  panels: readonly TabsPanel[],
  model: TabsModel,
  id: string,
  cue: TabsModel["cue"],
  pointer: boolean,
): TabsModel | null {
  const ids = panels.map((panel) => panel.id);
  const to = ids.indexOf(id);
  if (to < 0) return null;
  const from = model.open === null ? -1 : ids.indexOf(model.open);
  return {
    ...model,
    open: id,
    travel:
      to === from ? model.travel : pointer && from >= 0 && Math.abs(to - from) === 1,
    cue,
    cues: model.cues + 1,
  };
}

/** What a tab says of its panel beyond its name: the words its answer line shows, and
 *  its description, which says what the tab shows only as a mark, its summary where
 *  the tab doesn't show it, the version diff's marked passages, and its obligations'
 *  state where the answer line leaves it out. */
export function rowFacts(
  panel: TabsPanel,
  { side, down, agent }: { side: boolean; down: boolean; agent: string },
) {
  const { onUser, onAgent, open, total, words } = panel.asked ?? {
    onUser: 0,
    onAgent: 0,
    open: 0,
    total: 0,
    words: "",
  };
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
  const counted = `${total - open} of ${total} answered`;
  const { changes } = panel;
  const description = [
    group && `${group} group`,
    summarized ? "" : panel.summary,
    changes === 1 ? "1 change" : changes ? `${changes} changes` : "",
    !total
      ? ""
      : !answered
        ? only
          ? said
            ? ""
            : turn
          : said
            ? counted
            : `${turn}, ${counted}`
        : only
          ? answer && !said
            ? `Answered: ${answer}`
            : "Answered"
          : `All ${total} answered`,
  ]
    .filter(Boolean)
    .join(". ");
  return { answer, answered, summarized, waiting: onUser > 0, description };
}

// A run of neighbouring panels sharing a group, which a side list stands under its
// group's label.
function runsOf(panels: readonly TabsPanel[]) {
  const runs: { group: string | null; panels: TabsPanel[] }[] = [];
  for (const panel of panels) {
    const run = runs.at(-1);
    if (run && run.group === panel.group) run.panels.push(panel);
    else runs.push({ group: panel.group, panels: [panel] });
  }
  return runs;
}

// The tab a step lands the user on: the one showing the panel `id`, in the strip the
// step was pressed in. One reader per id, so a row drawn again reads the same and its
// scope states nothing new (effect-widget.js, `Keys`).
const landers = new Map<string, (from: Element | null) => HTMLElement | null>();
function landsOn(id: string) {
  let lands = landers.get(id);
  if (!lands) {
    const selector = `[id="${CSS.escape(tabId(id))}"]`;
    lands = (from) =>
      from?.closest('[role="tablist"]')?.querySelector<HTMLElement>(selector) ?? null;
    landers.set(id, lands);
  }
  return lands;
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
    id === undefined
      ? {}
      : { message: TabsMessage.SteppedToTab({ id }), lands: landsOn(id) };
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
        title: "open the tab",
        ...(focused !== null && focused !== open
          ? { message: TabsMessage.PressedTab({ id: focused, pointer: false }) }
          : { when: false }),
      },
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
const Icon = (h: Html.H<TabsMessage>, action: string, className: string) => {
  const icon = actionIcon(action);
  return h.svg
    .attrs(iconAttributes(icon, className))
    .prop("innerHTML", iconMarkup(icon));
};

// A press at one edge of the strip, which pages the names that run past it (the
// package theme shows it only while there is more that way; `SwitchPanels` pages
// them). It takes no tab stop: the tabs are the keyboard's route, and a focused tab
// brings itself into view.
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
  { side, down, agent }: { side: boolean; down: boolean; agent: string },
) => {
  const { answer, answered, summarized, waiting, description } = rowFacts(panel, {
    side,
    down,
    agent,
  });
  const mark = h.span.class("lf-tab-mark").attr("aria-hidden", "true");
  return h.span
    .key(`tab:${panel.id}`)
    .attrs(selectableAttributes("tab", "lf-tab-btn"))
    .attr("id", tabId(panel.id))
    .attr("aria-controls", panel.id)
    .attr("aria-label", panel.face === null ? undefined : panel.label)
    .attr("aria-selected", String(open))
    .attr("aria-description", description || undefined)
    .attr("tabindex", open ? "0" : "-1")
    .on("click", ({ pointerType }) =>
      TabsMessage.PressedTab({ id: panel.id, pointer: pointerType !== "" }),
    )
    .on("focus", () => TabsMessage.FocusedTab({ id: panel.id }))
    .children(
      h.span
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
              answered ? "answered" : answer ? "open" : undefined,
            )
            .children(h.span.class("lf-tab-answer-words").children(answer))
        : null,
      h.span
        .class("lf-tabdiff lf-chip lf-change-count")
        .children(panel.changes ? `Δ${panel.changes}` : ""),
      panel.asked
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
// The strip and the panels, as the Mount keeps them
// ---------------------------------------------------------------------------

const SwitchArgs = Schema.Struct({
  host: HostNode,
  panels: Schema.Array(ElementNode),
  open: Schema.NullOr(ElementNode),
  cue: TabsCue,
  cues: Schema.Number,
  side: Schema.Boolean,
  parts: Schema.Boolean,
  root: Schema.Boolean,
  flow: Schema.Boolean,
});
type Switch = typeof SwitchArgs.Type;

const childOf = (panel: Element) => {
  const children = [...panel.childNodes].filter(
    (child) =>
      (child instanceof Element && !child.matches("script, style, template")) ||
      (child instanceof Text && child.data.trim()),
  );
  const [only] = children;
  return children.length === 1 && only instanceof Element ? only : null;
};
// A set that shows another panel, or draws its open one at another width, says so on
// each panel that changed and on itself, so what the panels hold, such as a widget that
// fills its panel, and what Leaf measured of the set, read their layout again.
const sayLayout = (...owners: (Element | null | undefined)[]) => {
  for (const owner of owners) if (owner) layoutChanged(owner);
};

/** The strip's and the panels' side of the set: what the view leaves to the nodes it
 *  doesn't draw and to what it measures, kept from the args the view last gave. */
class Strip {
  #strip: HTMLElement;
  #send: (message: TabsMessage) => void;
  #now: Switch | null = null;
  #sizes = sizeObserver(() => this.#position());
  #listening = new AbortController();
  #flash: ReturnType<typeof backgroundFlash> = null;

  constructor(strip: HTMLElement, send: (message: TabsMessage) => void) {
    this.#strip = strip;
    this.#send = send;
    this.#sizes.observe(strip);
  }

  close() {
    this.#listening.abort();
    this.#sizes.disconnect();
    this.#flash?.cancel();
    this.#flash = null;
  }

  follow(before: Switch | null, now: Switch) {
    this.#now = now;
    const { host, panels, open } = now;
    if (!before) this.#arrive(now);
    // The page's navigation says so before Leaf shows its panel, which names it in the
    // address.
    keeps(host, "data-lf-page-views", now.root ? "" : null);
    const switched = open !== null && before?.open !== open;
    const act = before && before.cues !== now.cues ? now.cue : null;
    const paged = act === "start" || act === "end" ? act : null;
    const cue = paged ? null : act;
    // A box's own switch made while its strip is pinned opens the panel at its start.
    const pinned =
      before &&
      switched &&
      (cue === "press" || cue === "step") &&
      !now.flow &&
      host.getBoundingClientRect().top < this.#strip.getBoundingClientRect().top - 1;
    if (switched) {
      // Leaf shows the panel, names it in the address where the set is the page's
      // navigation, and keeps the user's place in each view of a page-flow set. A
      // tabpanel of prose has no focusable content, so Tab reaches the open panel
      // itself. hidden="until-found" skips only what a panel holds, not the panel, and
      // a scrolling panel takes a native stop without tabindex, so closed panels are
      // taken out of the tab order.
      keepView(host, open);
      rove(panels, open);
      this.#flash?.cancel();
      this.#flash = null;
    }
    const tab = this.#openTab();
    if (cue === "step" && tab) {
      // Said at the step, before its landing scrolls, so a list running past the
      // window's edge says the place even where the landing brings the rest in.
      const all = [...this.#strip.querySelectorAll<HTMLElement>('[role="tab"]')];
      tab.dispatchEvent(
        new CustomEvent(WALK, {
          bubbles: true,
          composed: true,
          detail: {
            noun: "Tab",
            position: all.indexOf(tab) + 1,
            total: all.length,
            list: [all[0], all.at(-1)],
          },
        }),
      );
    }
    // A step put focus on the tab without the browser's scroll, which would carry a
    // stuck tab back to its place in flow, so the tab comes into the window here, once
    // the focus paint has marked its ring; every other opening brings it into the strip
    // alone (`showTab`).
    if (switched || cue) this.#showTab(tab, cue === "step" ? null : this.#strip);
    // Travel into a hidden panel changed tabs without touching the strip: one quiet
    // highlight on its selected name, while focus stays on the destination. Motion's
    // shared gate answers reduced motion and initial presentation.
    if (before && switched && cue === "reveal") {
      const name = tab?.querySelector(":scope > .lf-tab-name");
      if (name) this.#flash = backgroundFlash(name);
    }
    if (pinned) scrollIntoView(host, { block: "start", behavior: "instant" });
    if (paged) this.#page(paged);
    if (switched)
      sayLayout(before?.open && childOf(before.open), open && childOf(open), host);
    else if (before && before.flow !== now.flow && open) sayLayout(childOf(open), host);
  }

  // Dressing every panel as a tab panel, and hearing the browser or Leaf reveal one.
  #arrive({ host, panels, side }: Switch) {
    // The set rings its open panel (surfaces.css, `.lf-ring-frame`).
    host.classList.toggle("lf-ring-frame", true);
    for (const panel of panels) {
      // Every panel is a scroll surface, and a side list's is a reading region too
      // (`#position`).
      keeps(panel, "data-lf-scroll", side ? "panel" : "");
      keeps(panel, "role", "tabpanel");
      keeps(panel, "aria-label", panel.getAttribute("label"));
      // Its tab names it, as in the ARIA tabs pattern, unless its author named it
      // otherwise. An assistive technology reads the tab's name over the label above,
      // and Leaf stands the marker of a thread the panel hides by the tab, where the
      // user opens the panel (margin-layout.js, `closedFaceOver`).
      const named = panel.getAttribute("aria-labelledby");
      if (!named || named.startsWith("lf-tab-"))
        keeps(panel, "aria-labelledby", tabId(panel.id));
    }
    // The browser found something inside a panel (find-in-page, an anchor jump), or
    // Leaf is about to scroll a comment anchor into view: open up. The event comes from
    // the hidden panel or one inside it, and bubbles here.
    host.addEventListener(
      "beforematch",
      (event) => {
        const found = event.target;
        if (!(found instanceof Node)) return;
        const panel = this.#now?.panels.find((each) => each.contains(found));
        if (panel) this.#send(TabsMessage.RevealedPanel({ id: panel.id }));
      },
      { signal: this.#listening.signal },
    );
  }

  #openTab() {
    const open = this.#now?.open;
    return open
      ? this.#strip.querySelector<HTMLElement>(`[id="${CSS.escape(tabId(open.id))}"]`)
      : null;
  }

  // A press at the strip's edge pages the names that run past it, four fifths of the
  // strip's width at a time.
  #page(to: "start" | "end") {
    const strip = this.#strip;
    const ahead = getComputedStyle(strip).direction === "rtl" ? -1 : 1;
    strip.scrollBy({
      left: ahead * (to === "start" ? -0.8 : 0.8) * strip.clientWidth,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "instant"
        : "smooth",
    });
  }

  // The strip's measure, which the view draws (`ResizedStrip`), and the open tab kept
  // in the row as the strip's width changes, and not only when a tab opens: a narrowed
  // window, a panel opening beside the page, or a side list's column turning into a row
  // would otherwise leave the open tab past the edge. It follows the size delivery
  // before the resized strip paints, and each of these follows the window.
  //
  // - The tablist says which way its names run, the way the theme lays them
  //   (`--lf-tabstrip-flow`): down a column, and across the row a narrow window stacks a
  //   side list or a page's parts into, as every other strip runs (the tablist default).
  // - A side list's panels are reading regions whatever their posture, as panes are
  //   (`#arrive` marks them), so the user's place in an item survives the workspace
  //   flowing and filling the window again. Its list is one only while it scrolls on
  //   its own, which the theme declares on it (`--lf-holds-height`): a column, sticking
  //   beside the item or filling the height a full-height workspace gives it, or that
  //   workspace's stacked row. A row over the item elsewhere keeps its open tab in view
  //   itself (`#showTab`), and observed as a region there, its own scrolling as it
  //   turned into a row ended the size observers' pass with notifications undelivered.
  // - A page-flow strip sticks at the window's top over the whole document, so it is a
  //   sticky header of the root: its border-box height joins the root landing inset
  //   through its `data-lf-root-header` mark, and every landing arrives below it. What
  //   the strip stands over inside its panels stacks through `--lf-top` (the package
  //   theme). A page's list of parts is that header only while it is a row over the
  //   open part, as on a phone; beside the part it covers none of it.
  #position() {
    const strip = this.#strip;
    const style = getComputedStyle(strip);
    const open = this.#now?.open;
    this.#send(
      TabsMessage.ResizedStrip({
        vertical: style.flexDirection === "column",
        holds: style.getPropertyValue("--lf-holds-height").trim() === "1",
        over: Boolean(
          open &&
          strip.getBoundingClientRect().right > open.getBoundingClientRect().left + 1,
        ),
      }),
    );
    this.#showTab(this.#openTab());
  }

  // A tab the row runs past is scrolled into the strip, and only the strip: a page
  // strip sticks, and scrolling the page to it would move the view being read. It stops
  // clear of the edge's press, which the strip states as its inline `scroll-padding`
  // (the package theme). A row runs past where it holds more names than it shows. A
  // side list's column runs past where it scrolls on its own, as it does wherever it is
  // a column (the package theme), and the tab comes into it the same way, down the
  // column. Until the column sticks it stands where the page put it, and can reach past
  // the window's foot, so a step, which puts focus on the tab, shows it in the window
  // too (`within` null). A stuck strip's tab already shows there.
  // Where the strip has room for it, the tab comes in with its run's label, so the name
  // of the group the user opened stays beside it. Down a column that room is the
  // landing's own (`including`) and the run from heading to tab lands together. Along a
  // row the label sticks at the row's start as the run scrolls under it (the package
  // theme), so a range over the two measures where the label stands rather than the
  // run's length; the row's room is asked whether the label and the tab can share it
  // side by side, and the tab lands clear of the label's room through the theme's
  // `scroll-margin`, which this measures for it (`--lf-tab-group-size`): the run's first
  // tab brings the label in with it, standing in its own place, and a later tab comes in
  // beside the stuck label. Where they cannot share the row, the tab lands whole and the
  // label gives way (`data-lf-group-apart`).
  #showTab(tab: HTMLElement | null, within: Element | null = this.#strip) {
    const strip = this.#strip;
    const run = tab?.parentElement;
    if (!tab || !run) return;
    const label = run.querySelector(":scope > .lf-tab-group");
    if (label && getComputedStyle(strip).flexDirection === "row") {
      const inset = landingInsets(strip);
      const room = strip.clientWidth - inset.left - inset.right;
      const gap = Number.parseFloat(getComputedStyle(run).columnGap) || 0;
      const size = label.getBoundingClientRect().width;
      const apart = size + gap + tab.getBoundingClientRect().width > room;
      run.toggleAttribute("data-lf-group-apart", apart);
      (run as HTMLElement).style.setProperty("--lf-tab-group-size", layoutPx(size));
      scrollIntoView(tab, { block: "nearest", within });
      return;
    }
    const range = label && document.createRange();
    if (range) {
      range.setStartBefore(label);
      range.setEndAfter(tab);
    }
    scrollIntoView(tab, { including: range, block: "nearest", within });
  }
}

const SwitchPanels = Mount.makeStream(
  "SwitchPanels",
  { args: SwitchArgs },
  (view: HTMLElement, _args, changes) =>
    Stream.callback<TabsMessage>((queue) =>
      Effect.gen(function* () {
        const strip = yield* Effect.acquireRelease(
          Effect.sync(
            () =>
              new Strip(view.firstElementChild as HTMLElement, (message) =>
                Queue.offerUnsafe(queue, message),
              ),
          ),
          (strip) => Effect.sync(() => strip.close()),
        );
        // `changes` starts with the args the view first drew. Effect UI hands the view's
        // own node a later draw's args once it has patched the nodes inside it, before
        // that draw commits, so the strip stands drawn and the Mount follows at once,
        // and a reveal's highlight starts with the selection it marks.
        yield* Stream.runForEach(Stream.zipWithPrevious(changes), ([before, now]) =>
          Effect.sync(() =>
            strip.follow(before._tag === "Some" ? before.value : null, now),
          ),
        ).pipe(Effect.forkScoped);
      }),
    ),
);

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

export const TabSet = Html.component({
  name: "TabSet",
  props: TabsProps,
  model: TabsModel,
  message: TabsMessage,
}).make({
  init: ($) => ({
    open: $.props.initialOpen,
    focused: null,
    travel: false,
    cue: "arrival",
    cues: 0,
    vertical: false,
    holds: false,
    over: false,
  }),
  update: {
    PressedTab: ($, { id, pointer }) => {
      const next = opened($.props.panels, $.model, id, "press", pointer);
      return next ? $.set(next) : $.model;
    },
    SteppedToTab: ($, { id }) => {
      const next = opened($.props.panels, $.model, id, "step", false);
      return next ? $.set(next) : $.model;
    },
    RevealedPanel: ($, { id }) => {
      const next = opened($.props.panels, $.model, id, "reveal", false);
      return next ? $.set(next) : $.model;
    },
    FocusedTab: ($, { id }) =>
      $.model.focused === id ? $.model : $.evolve({ focused: id }),
    PressedStripEdge: ($, { to }) => $.evolve({ cue: to, cues: (cues) => cues + 1 }),
    ScrolledStrip: ($) => ($.model.travel ? $.evolve({ travel: false }) : $.model),
    ResizedStrip: ($, { vertical, holds, over }) => {
      const { model } = $;
      return model.travel ||
        model.vertical !== vertical ||
        model.holds !== holds ||
        model.over !== over
        ? $.evolve({ travel: false, vertical, holds, over })
        : model;
    },
  },
  view: (h, model) => {
    const props = h.props;
    const { side, agent } = props;
    const down = side || (props.parts && props.root);
    const facts = { side, down, agent };
    const tab = (panel: TabsPanel) => Tab(h, panel, panel.id === model.open, facts);
    // Group runs are fixed by the authored panels.
    const tabs = side
      ? runsOf(props.panels).map((run) =>
          h.div
            .key(`run:${run.panels[0]!.id}`)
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
              ...run.panels.map(tab),
            ),
        )
      : props.panels.map(tab);
    const open = props.panels.find((panel) => panel.id === model.open)?.node ?? null;
    const strip = h.div
      .attrs(offerAttributes("div", "lf-tabstrip"))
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
      .onMount(Keys({ scope: tabKeys(props, model) }))
      .children(
        Edge(h, "start"),
        ...tabs,
        Edge(h, "end"),
        h.span.key("selection").class("lf-tab-selection").attr("aria-hidden", "true"),
      );
    return h.div
      .style({ display: "contents" })
      .onMount(
        SwitchPanels({
          host: props.host,
          panels: props.panels.map((panel) => panel.node),
          open,
          cue: model.cue,
          cues: model.cues,
          side,
          parts: props.parts,
          root: props.root,
          flow: props.flow,
        }),
      )
      .children(
        model.travel ? strip.on("scroll", () => TabsMessage.ScrolledStrip()) : strip,
      );
  },
});

// What `inputs` keeps for each element: the observer that hears a tab set arrive in or
// leave its `main`, which can change which set is the page's navigation.
const places = new WeakMap<HTMLElement, MutationObserver>();
function watchPlace(host: HTMLElement, reread: () => void) {
  if (places.has(host)) return;
  const observer = new MutationObserver((records) => {
    const set = (node: Node) =>
      node instanceof Element && node.localName === host.localName;
    if (
      records.some(({ addedNodes, removedNodes }) =>
        [...addedNodes, ...removedNodes].some(set),
      )
    )
      reread();
  });
  places.set(host, observer);
  whileConnected(host, () => {
    const main = host.parentElement;
    if (main?.matches("body > main")) observer.observe(main, { childList: true });
    return () => observer.disconnect();
  });
}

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
  (parts: boolean) => (host: HTMLElement, reread: () => void) => {
    watchPlace(host, reread);
    const side = host.getAttribute("list") === "side";
    const [back = "ArrowLeft", ahead = "ArrowRight"] = rowArrows(host);
    const main = host.parentElement;
    const root =
      !!main &&
      main.matches("body > main") &&
      (parts
        ? getComputedStyle(main).getPropertyValue("--lf-layout-box").trim() !== "1"
        : main.querySelector(":scope > lf-tabs") === host);
    const down = side || (parts && root);
    const panels = viewMembers(host).map((node) => {
      // A node is the same input only as itself (effect-widget.js).
      Equal.byReferenceUnsafe(node);
      const template = node.firstElementChild;
      // A row whose panel's markup asks the user something keeps the answer line's room.
      const held = down ? readObligations(node) : null;
      const items = held?.asks ? held.all : null;
      return {
        node,
        id: node.id,
        label: node.getAttribute("label") ?? "",
        summary: node.getAttribute("summary"),
        group: node.getAttribute("group"),
        face: template instanceof HTMLTemplateElement ? template.innerHTML : null,
        changes: comparisonChanges(node).length,
        asked: items && {
          ...tally(items),
          words: items.length === 1 ? answerWords(items[0]!) : "",
        },
      };
    });
    return {
      host,
      panels,
      side,
      parts,
      root,
      flow: parts ? root : host.getAttribute("flow") === "page",
      back,
      ahead,
      label: nameOf(host) || (root ? nameOf(document) : ""),
      agent: agentName(),
      initialOpen: openingView(host)?.id ?? null,
    };
  };

defineWidget("lf-tabs", TabSet, {
  inputs: tabSetInputs(false),
  statics: { lfPatch: "members" },
});
