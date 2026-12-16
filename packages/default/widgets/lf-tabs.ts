/* lf-tabs: several views of one page, one panel on screen at a time, drawn by an Effect
 * UI component (runtime/effect-widget.js).
 *
 * What it draws (single-tree Effect UI):
 * - The component draws its own `<lf-tabs>`, and in it the strip of tabs (and thin-width
 *   bar for side lists) directly beside the authored `<lf-tab>` children via
 *   `drawSource`, with no wrapper elements, so the strip comes first in reading and focus
 *   order and every panel attribute (`data-lf-view`, `hidden`, `data-lf-scroll`,
 *   `role`, `aria-label`, `aria-labelledby`, `tabindex`) is declarative. Under a
 *   Layout-less `<main>`, each `<lf-tab>` acts as a `data-lf-layout-shell` size
 *   container for its child page Layout.
 * - The keys on a tab (`Contribute`) are the strip's own scope, so they apply where focus
 *   is on a tab and never in a panel.
 * - `TabFacts` derives reactive page structure (`root`, `flow`, strip `label`, `agent`),
 *   per-panel version comparison change counts, and per-panel obligation state
 *   (`readObligations(get, panelSource)`, with `answerWords` on vertical lists) purely
 *   over `Source` without mutating host attributes or classes.
 * - `OpenPanel`, `ShowTab`, `FocusDrawer`, `HideDrawer`, and `PageStrip` handle runtime
 *   focus, scrolling, `viewsOf(host).show(open, previous)`, and reveal highlights on the
 *   committed DOM. `FollowStrip` on `.lf-tabstrip` follows `viewsOf(host).reveals`, reads
 *   inherited `:dir(rtl)`, and watches horizontal strip width changes; a side list's bar
 *   is watched while its thin-width drawer is open, and the selection underline hears its
 *   travel end while it travels.
 * - `TabViews` owns the strip, keys, and view synchronization; `TabSet` wraps it for
 *   authored `<lf-tabs>` widgets and `inlineTabs` wraps it for embedded tab views inside
 *   other widgets (such as `lf-text-document`).
 *
 * Unupgraded, panels stack as labeled sections; authored content is never replaced. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  ListNavigation,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import type { View } from "effect/ui";
import {
  agentName,
  answerWords,
  backgroundFlash,
  comparisonChanges,
  focusDestination,
  nameOf,
  readObligations,
  readPageSource,
  scrollIntoView,
  sourceById,
} from "/runtime/widget-api.js";
import {
  defineWidget,
  type DrawnKeys,
  drawRoot,
  drawSource,
  ReadingRegions,
  type ScopeKeysParts,
  type SourceElement,
  type SourceNode,
  SourceNodes,
  viewsOf,
  WalkStop,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";
import {
  actionPress,
  offerAttributes,
  selectableAttributes,
} from "/runtime/lib/controls.js";
import { contents, listenEvents } from "/runtime/lib/effect-helpers.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { actionIcon, actionSvg, iconSvg } from "/runtime/lib/icon-paths.js";
import { PRESS } from "/runtime/lib/keys.js";
import { hostIn } from "/runtime/lib/shadow-tree.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import { counted } from "/runtime/lib/words.js";
import { tally } from "/runtime/lib/obligation-tally.js";
import { TitleWhereCut } from "/runtime/lib/tooltip.js";
import {
  createSearchCountsFamily,
  EMPTY_SEARCH_COUNTS,
  makeSearchIndex,
  rangeStartNode,
  type SearchCountsState,
} from "./search-counts.js";

const SETS = "lf-tabs";
const EMPTY_CHILDREN: readonly SourceNode[] = Object.freeze([]);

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
// with, which the tab shows in place of its label and summary where text can't say it;
// `label` stays the panel's name, the tab's accessible name, and every place that takes
// only text.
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
export type TabsPanel = typeof TabsPanel.Type;

export type TabFactsValue = Readonly<{
  panels: readonly TabsPanel[];
  root: boolean;
  flow: boolean;
  label: string;
  agent: string;
}>;

const TabsProps = Schema.Struct({
  ...widgetProps,
});
type TabsProps = typeof TabsProps.Type;

const TabsModel = Schema.Struct({
  // The open panel, and the tab focus was last on, by their panels' ids.
  open: Schema.NullOr(Schema.String),
  focused: Schema.NullOr(Schema.String),
  // Whether the selection underline travels to the open tab.
  travel: Schema.Boolean,
  // Whether the set reads right-to-left (`dir="rtl"` or an ancestor `:dir(rtl)`).
  rtl: Schema.Boolean,
  // Whether a thin side list or page-of-parts vertical overlay popover drawer is open.
  drawerOpen: Schema.Boolean,
  // The panel a key's step last opened, while the reader stands on its tab, and the
  // count of steps that names each (`WalkStop`).
  walked: Schema.NullOr(Schema.Struct({ id: Schema.String, step: Schema.Number })),
});
type TabsModel = typeof TabsModel.Type;

export const TabsMessage = UiSchema.TaggedEnum({
  PressedTab: { id: Schema.String, pointer: Schema.Boolean },
  FocusedTab: { id: Schema.String },
  SteppedToTab: { id: Schema.String },
  DrawerChanged: { open: Schema.Boolean },
  LeftDrawer: {},
  RevealedPanel: { id: Schema.String },
  SyncedOpen: { id: Schema.String },
  PressedStripEdge: { to: Schema.Literals(["start", "end"]) },
  ScrolledStrip: {},
  EndedTravel: {},
  Revised: {},
  DirectionRead: { rtl: Schema.Boolean },
  ResizedStrip: {},
  DrawerWidened: {},
});
type TabsMessage = typeof TabsMessage.Type;

// The id of the tab that shows the panel `id`, which the panel's `aria-labelledby`
// names. Its `lf-` keeps it out of the ids a comment anchors to.
const tabId = (id: string) => `lf-tab-${id}`;

// The nodes the view draws that the Commands act on: the strip (whose parent is
// `<lf-tabs>`), the thin-width bar, and each tab, by its panel's id.
const StripRef = Html.ref("TabSet.strip", "div");
const BarRef = Html.ref("TabSet.bar", "div");
const TabRef = Html.ref("TabSet.tab", "span");
const TabNameRef = Html.ref("TabSet.tab-name", "span");

// The active reveal highlight for each tab set, so a later switch cancels only it.
const revealFlash = new WeakMap<Element, Animation>();

// ---------------------------------------------------------------------------
// Pure Source helpers (panels, initial open selection, page navigation status)
// ---------------------------------------------------------------------------

const isMemberNode = (node: SourceNode): node is SourceElement =>
  typeof node !== "string" && node.tag === "lf-tab";

const memberNodesOf = (children: readonly SourceNode[] | undefined): SourceElement[] =>
  (children ?? []).filter((child): child is SourceElement => isMemberNode(child));

function resolveEffectiveOpen(
  modelOpen: string | null,
  activeView: string | null | undefined,
  panels: readonly TabsPanel[],
): string | null {
  if (modelOpen !== null && panels.some((panel) => panel.id === modelOpen))
    return modelOpen;
  if (activeView && panels.some((panel) => panel.id === activeView)) return activeView;
  return panels[0]?.id ?? null;
}

const samePanelIds = (a: readonly TabsPanel[], b: readonly TabsPanel[]) =>
  a === b || (a.length === b.length && a.every((panel, i) => panel.id === b[i]?.id));

// The set's own Source in the page when it has no id, matched by the children it draws,
// since the page keeps their identity.
const findInSource = (
  nodes: readonly SourceNode[],
  children: readonly SourceNode[],
): SourceElement | null => {
  for (const item of nodes) {
    if (typeof item === "string") continue;
    if (item.tag === "lf-tabs" && item.children === children) return item;
    if (item.tag === "template" || item.opaque) continue;
    const found = findInSource(item.children, children);
    if (found) return found;
  }
  return null;
};

const panelFaceMarkup = (panel: SourceElement): string | null => {
  const first = panel.children.find(
    (child): child is SourceElement => typeof child !== "string",
  );
  return first?.tag === "template" ? (first.markup ?? "") : null;
};

// ---------------------------------------------------------------------------
// Reactive Source / Obligation / Diff facts (`TabFacts`)
// ---------------------------------------------------------------------------

type TabFactsKey = Readonly<{
  id: string;
  side: boolean;
  flowPage: boolean;
  ariaLabel: string;
  labelAttr: string;
  children: readonly SourceNode[];
}>;

function factsKeyFor(props: TabsProps): TabFactsKey {
  const attrs = props.attrs ?? {};
  return {
    id: props.id ?? attrs.id ?? "",
    side: attrs.list === "side",
    flowPage: attrs.flow === "page",
    ariaLabel: attrs["aria-label"] ?? "",
    labelAttr: attrs.label ?? "",
    children: props.children ?? EMPTY_CHILDREN,
  };
}

export const TabFacts = UiAtom.family(
  Atom.family((key: TabFactsKey) =>
    Atom.make((get): TabFactsValue => {
      const pageNodes = readPageSource(get);
      const main = pageNodes.find(
        (node): node is SourceElement =>
          typeof node !== "string" && node.tag === "main",
      );
      const matchesSelf = (node: SourceElement) =>
        key.id ? node.attrs.id === key.id : node.children === key.children;
      let root = false;
      if (main) {
        const firstTabs = main.children.find(
          (child): child is SourceElement =>
            typeof child !== "string" && child.tag === "lf-tabs",
        );
        root = firstTabs !== undefined && matchesSelf(firstTabs);
      }
      const pageViews = root && main?.marks?.["data-lf-layout-shell"] === "views";
      const members = memberNodesOf(key.children);
      const panels: TabsPanel[] = members.map((node) => {
        const held = readObligations(get, node);
        const items = key.side && held?.asks ? held.all : null;
        return {
          id: node.attrs.id ?? "",
          label: node.attrs.label ?? "",
          summary: node.attrs.summary ?? null,
          group: node.attrs.group ?? null,
          face: panelFaceMarkup(node),
          changes: comparisonChanges(get, node).length,
          asked: items && {
            ...tally(items),
            words: items.length === 1 ? answerWords(get, items[0]!) : "",
          },
          onMe: Boolean(held?.user.length),
        };
      });

      const byId = key.id
        ? (sourceById(get, key.id) as SourceElement | undefined)
        : undefined;
      const set =
        byId?.tag === "lf-tabs"
          ? byId
          : key.id
            ? null
            : findInSource(pageNodes, key.children);
      const label =
        (set ? nameOf(get, set) : key.ariaLabel.trim() || key.labelAttr.trim()) ||
        (root && typeof document !== "undefined" ? nameOf(get, document) : "");

      return {
        panels,
        root,
        flow: key.flowPage || pageViews,
        label,
        agent: agentName(get),
      };
    }),
  ),
  { name: "TabSet.facts" },
);

// ---------------------------------------------------------------------------
// What an act does: the Commands, on the drawn strip and committed panels
// ---------------------------------------------------------------------------

// A tab the row runs past is scrolled into the strip, and only the strip: a page strip
// sticks, and scrolling the page to it would move the view being read.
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
 *  a step by key or a reveal. */
export const OpenPanel = Command.make(
  "OpenPanel",
  {
    args: {
      opens: Schema.NullOr(Schema.String),
      left: Schema.NullOr(Schema.String),
      how: Opening,
      flow: Schema.Boolean,
    },
  },
  ({ opens, left: leftId, how, flow }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const strip = Option.getOrNull(yield* refs.lookup(StripRef));
      const host = strip?.parentElement ?? null;
      const bar = Option.getOrNull(yield* refs.lookup(BarRef));
      if (!strip || !host) return Component.noop;
      const panels = viewsOf(host).members;
      const panelOf = (id: string | null) =>
        (id !== null && panels.find((panel) => panel.id === id)) || null;
      const open =
        how === "arrival"
          ? ((yield* viewsOf(host).opening()) ?? panelOf(opens))
          : panelOf(opens);
      const previous = panelOf(leftId);
      const tab = open && Option.getOrNull(yield* refs.lookup(TabRef.at(open.id)));
      const switched = open !== null && open !== previous;
      // A box's own switch made while its strip (or thin-width bar) is pinned opens the
      // panel at its start. Only check bar visibility when a press or step could pin.
      const pinned =
        switched &&
        (how === "press" || how === "step") &&
        !flow &&
        host.getBoundingClientRect().top <
          (bar && bar.checkVisibility() ? bar : strip).getBoundingClientRect().top - 1;
      if (switched) {
        if (how !== "reveal") yield* viewsOf(host).show(open, previous);
        revealFlash.get(host)?.cancel();
      }
      if (tab) {
        if (how === "step" && open) focusDestination(tab, "move");
        if (strip.checkVisibility()) showTab(tab, how === "step" ? null : strip);
        const name =
          open && Option.getOrNull(yield* refs.lookup(TabNameRef.at(open.id)));
        if (how === "reveal" && switched && previous && name) {
          const flash = backgroundFlash(name);
          if (flash) revealFlash.set(host, flash);
        }
      }
      if ((how === "press" || how === "reveal") && strip.matches(":popover-open"))
        strip.hidePopover();
      if (pinned) scrollIntoView(host, { block: "start", behavior: "instant" });
      if (switched) layoutChanged(host);
      return how === "arrival" && open && open.id && open.id !== opens
        ? TabsMessage.SyncedOpen({ id: open.id })
        : Component.noop;
    }),
);

/** Bring the open tab into the strip, as the strip's width changes. */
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

/** Move focus into a thin side list's open overlay drawer to the active tab and bring it
 *  into view inside the drawer. */
export const FocusDrawer = Command.make(
  "FocusDrawer",
  { args: { id: Schema.NullOr(Schema.String) } },
  ({ id }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const strip = Option.getOrNull(yield* refs.lookup(StripRef));
      const host = strip?.parentElement ?? null;
      const tab =
        id !== null ? Option.getOrNull(yield* refs.lookup(TabRef.at(id))) : null;
      const inSet = host?.contains(document.activeElement);
      if (strip && tab && inSet && strip.checkVisibility()) {
        focusDestination(tab, "move");
        showTab(tab, strip);
      }
      return Component.noop;
    }),
);

/** Close a thin side list's open popover drawer. */
export const HideDrawer = Command.make("HideDrawer", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const strip = Option.getOrNull(yield* refs.lookup(StripRef));
    if (strip?.matches(":popover-open")) strip.hidePopover();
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
        const ahead = strip.matches(":dir(rtl)") ? -1 : 1;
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

function opened(
  panels: readonly TabsPanel[],
  model: TabsModel,
  opts: {
    side: boolean;
    flow: boolean;
    activeView: string | null | undefined;
  },
  id: string,
  how: typeof Opening.Type,
  pointer: boolean,
) {
  const ids = panels.map((panel) => panel.id);
  const to = ids.indexOf(id);
  if (to < 0) return null;
  const currentOpen =
    model.open !== null && ids.includes(model.open)
      ? model.open
      : opts.activeView && ids.includes(opts.activeView)
        ? opts.activeView
        : (ids[0] ?? null);
  const from = currentOpen === null ? -1 : ids.indexOf(currentOpen);
  const travel =
    to === from
      ? model.travel
      : !opts.side && pointer && from >= 0 && Math.abs(to - from) === 1;
  const command = OpenPanel.make({
    opens: panels[to]?.id ?? null,
    left: panels[from]?.id ?? null,
    how,
    flow: opts.flow,
  });
  // A key's step stands on the tab it opens; any other opening leaves the place the
  // last step said.
  const walked = how === "step" ? { id, step: (model.walked?.step ?? 0) + 1 } : null;
  return { model: { ...model, open: id, travel, walked }, command };
}

// The counts of a panel whose markup asks the user nothing.
const unasked = { onUser: 0, onAgent: 0, open: 0, total: 0, words: "" };

/** What a tab says of its panel beyond its name: the words its answer line shows, and
 *  its description, which says what the tab shows only as a mark, its summary where
 *  the tab doesn't show it, the version diff's marked passages, and its obligations'
 *  state where the answer line leaves it out. */
export function rowFacts(
  panel: TabsPanel,
  { side, agent, matches = 0 }: { side: boolean; agent: string; matches?: number },
) {
  const { onUser, onAgent, open, total, words } = panel.asked ?? unasked;
  // A thread can need the user even when every question has an answer.
  const mine = onUser > 0 || panel.onMe;
  const icon = mine ? actionIcon("on-me") : open ? "waiting" : total ? "check" : null;
  const turn = onUser ? "To answer" : onAgent ? `On ${agent}` : "Open";
  const answer = total === 1 && !open ? words : "";
  const group = side ? panel.group : null;
  const summarized = side && panel.face === null && panel.summary !== null;
  const progress = () => {
    if (!total) return "";
    if (open)
      return total === 1 ? turn : `${turn}, ${total - open} of ${total} answered`;
    if (total > 1)
      return mine ? `${counted(total, "question")} answered` : `All ${total} answered`;
    if (answer && panel.face !== null) return `Answered: ${answer}`;
    return mine ? "" : "Answered";
  };
  const { changes } = panel;
  const description = [
    group && `${group} group`,
    summarized ? "" : panel.summary,
    changes ? counted(changes, "change") : "",
    matches && !changes ? counted(matches, "match", "matches") : "",
    panel.onMe && !onUser ? "To answer" : "",
    progress(),
  ]
    .filter(Boolean)
    .join(". ");
  return {
    answer,
    icon,
    summarized,
    status: mine ? "To answer" : open ? turn : "Answered",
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

// A step past either end comes round to the other; from no open tab, it takes the
// end it faces (`ListNavigation.step`).
function stepPanelId(
  panels: readonly TabsPanel[],
  from: string | null,
  by: 1 | -1,
): string | undefined {
  const at = panels.findIndex((panel) => panel.id === from);
  return panels[ListNavigation.step(at, panels.length - 1, by)]?.id;
}

/** The keys on a tab, which step from the tab focus is on, as in the ARIA tabs
 *  pattern. */
function tabKeys(
  panels: readonly TabsPanel[],
  open: string | null,
  side: boolean,
  model: TabsModel,
): DrawnKeys<TabsMessage> {
  const { focused } = model;
  const from = focused ?? open;
  const step = (by: 1 | -1) => stepPanelId(panels, from, by);
  const to = (id: string | undefined) =>
    id === undefined ? {} : { message: TabsMessage.SteppedToTab({ id }) };
  const { previous: back, next: ahead } = ListNavigation.arrowKeys(
    "horizontal",
    model.rtl,
  );
  return {
    title: "On a tab",
    rows: [
      {
        id: "tab.activate",
        keys: PRESS,
        title: model.drawerOpen ? "open the tab and close the list" : "open the tab",
        // A switch made while the strip is pinned opens the panel at its start
        // (`OpenPanel`), taking the user there as a step does. Each tab is this
        // command's control, so a click on one says so as the key does.
        travels: true,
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
        keys: side ? [back, "ArrowUp"] : [back],
        title: "Previous tab",
        repeat: true,
        travels: true,
        ...to(step(-1)),
      },
      {
        id: "tab.next",
        keys: side ? [ahead, "ArrowDown"] : [ahead],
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
        ...to(panels[0]?.id),
      },
      {
        id: "tab.last",
        keys: ["End"],
        title: "Last tab",
        travels: true,
        ...to(panels.at(-1)?.id),
      },
    ],
  };
}

// A symbol the strip shows, which is no press of its own.
const Icon = (h: Html.H<TabsMessage>, action: string, className: string) =>
  actionSvg(h, action, className);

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
    authored: boolean;
    agent: string;
    matches: number;
    activeMatch: boolean;
  },
) => {
  const { answer, icon, summarized, status, description } = rowFacts(panel, facts);
  const { side, authored, matches, activeMatch } = facts;
  return h.span
    .key(`tab:${panel.id}`)
    .ref(TabRef.at(panel.id))
    .attrs(
      side
        ? selectableAttributes("tab", undefined, "row")
        : selectableAttributes("tab", "lf-tab-btn"),
    )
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
        .attr("data-lf-gen", authored ? "1" : undefined)
        .attr("data-lf-said", authored ? "" : undefined)
        .children(
          panel.face === null
            ? panel.label
            : h.span.class("lf-tab-face").prop("innerHTML", panel.face),
          side ? null : h.span.class("lf-tab-mark").attr("aria-hidden", "true"),
        ),
      summarized
        ? h.span
            .class("lf-tab-summary")
            .attr("data-lf-gen", "1")
            .attr("data-lf-said", "")
            .children(panel.summary ?? "")
        : null,
      panel.asked?.total === 1
        ? h.span.class("lf-tab-answer").onMount(TitleWhereCut({})).children(answer)
        : null,
      authored
        ? h.span
            .class("lf-tabdiff lf-chip")
            .children(panel.changes ? `Δ${panel.changes}` : "")
        : null,
      authored
        ? h.span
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
            )
        : null,
      icon
        ? h.span
            .class("lf-tab-status")
            .attr("aria-hidden", "true")
            .attr("title", status)
            .children(iconSvg(h, icon, "lf-tab-status-icon"))
        : null,
    );
};

// ---------------------------------------------------------------------------
// What the set hears: Leaf's reveals and the strip's size
// ---------------------------------------------------------------------------

// Mounted on `.lf-tabstrip` (whose parent is `<lf-tabs>`): reads inherited `:dir(rtl)`
// once on mount, follows Leaf's reveals for `<lf-tabs>`, and watches inline width
// changes on horizontal strips so the open tab stays in view and underline travel ends.
// A side list's bar is watched only while its thin-width drawer is open so widening past
// 41.5rem closes it; the selection underline hears its travel end while travelling.
export const FollowStrip = Mount.makeStream(
  "FollowTabStrip",
  { args: { watchWidth: Schema.Boolean } },
  (strip: HTMLElement, _initial, changes) =>
    Stream.callback<TabsMessage>((queue) =>
      Effect.gen(function* () {
        const host = strip.parentElement;
        if (!host) return;
        Queue.offerUnsafe(
          queue,
          TabsMessage.DirectionRead({ rtl: host.matches(":dir(rtl)") }),
        );
        yield* Effect.forkScoped(
          Stream.runForEach(viewsOf(host).reveals, (panel) =>
            Effect.sync(() =>
              Queue.offerUnsafe(queue, TabsMessage.RevealedPanel({ id: panel.id })),
            ),
          ),
        );
        const sizes = sizeObserver(() =>
          Queue.offerUnsafe(queue, TabsMessage.ResizedStrip()),
        );
        let observing = false;
        const setWatching = (watchWidth: boolean) => {
          if (watchWidth === observing) return;
          observing = watchWidth;
          if (watchWidth) sizes.observe(strip);
          else sizes.disconnect();
        };
        yield* Effect.addFinalizer(() => Effect.sync(() => sizes.disconnect()));
        yield* Stream.runForEach(changes, ({ watchWidth }) =>
          Effect.sync(() => setWatching(watchWidth)),
        );
      }),
    ),
);

export const WatchDrawerBar = Mount.makeStream(
  "WatchTabDrawerBar",
  {},
  (bar: HTMLElement) =>
    listenEvents<TabsMessage>((send) => {
      // Observe the enclosing `<lf-tabs>` container (shallower than sibling
      // `.lf-tabstrip`) so `HideDrawer` closes the popover in the same frame without
      // triggering a ResizeObserver loop error on `.lf-tabstrip`.
      const host = bar.parentElement;
      if (!host) return () => {};
      const sizes = sizeObserver(() => {
        if (bar.checkVisibility()) return;
        sizes.disconnect();
        send(TabsMessage.DrawerWidened());
      });
      sizes.observe(host);
      return () => sizes.disconnect();
    }),
);

export const TrackTravel = Mount.makeStream(
  "TrackTabTravel",
  {},
  (selection: HTMLElement) =>
    listenEvents<TabsMessage>((send, signal) =>
      selection.addEventListener(
        "transitionend",
        () => {
          const moving = selection
            .getAnimations()
            .some(
              (anim) => anim.playState === "running" || anim.playState === "paused",
            );
          if (!moving) send(TabsMessage.EndedTravel());
        },
        { signal },
      ),
    ),
);

// ---------------------------------------------------------------------------
// Derived page search state per tab set (`TabSearch`)
// ---------------------------------------------------------------------------

export type TabSearchState = SearchCountsState;
export const EMPTY_TAB_SEARCH: TabSearchState = EMPTY_SEARCH_COUNTS;

type TabSearchScope = Readonly<{
  holderId: string;
  panelIds: readonly string[];
}>;

const searchScopeFor = (props: TabsProps): TabSearchScope => ({
  holderId: props.id ?? props.attrs?.id ?? "",
  panelIds: memberNodesOf(props.children).map((node) => node.attrs.id ?? ""),
});

function createPanelSearchIndex(scope: TabSearchScope) {
  if (typeof document === "undefined") return makeSearchIndex(0, () => -1);
  const indexByPanel = new Map<Element, number>();
  let host: Element | null = scope.holderId
    ? document.getElementById(scope.holderId)
    : null;
  for (let i = 0; i < scope.panelIds.length; i++) {
    const id = scope.panelIds[i];
    const panel = id ? document.getElementById(id) : null;
    if (!panel) continue;
    indexByPanel.set(panel, i);
    if (!host) host = panel.closest(SETS);
  }
  if (!host || !indexByPanel.size)
    return makeSearchIndex(scope.panelIds.length, () => -1);
  const root = host.getRootNode();
  return makeSearchIndex(scope.panelIds.length, (match: StaticRange): number => {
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
 *  holds the active match. */
export const TabSearch = createSearchCountsFamily({
  name: "TabSearch",
  ready: (scope: TabSearchScope) => scope.panelIds.length > 0,
  build: (scope: TabSearchScope) => createPanelSearchIndex(scope),
});

// ---------------------------------------------------------------------------
// The shared tab view (`TabViews`), authored widget (`TabSet`), and embedded helper
// ---------------------------------------------------------------------------

const TabSearchSchema = Schema.Struct({
  open: Schema.Boolean,
  counts: Schema.Array(Schema.Number),
  active: Schema.Number,
});

const TabViewsProps = Schema.Struct({
  panels: Schema.Array(TabsPanel),
  label: Schema.String,
  side: Schema.Boolean,
  flow: Schema.Boolean,
  root: Schema.Boolean,
  agent: Schema.String,
  rtl: Schema.Boolean,
  activeView: Schema.NullOr(Schema.String),
  search: TabSearchSchema,
  children: Schema.optional(SourceNodes),
});

export const TabViews = Html.component({
  name: "TabViews",
  props: TabViewsProps,
  model: TabsModel,
  message: TabsMessage,
  slots: ["panels"],
}).make({
  init: ($) => {
    const { props } = $;
    const initialOpen = resolveEffectiveOpen(null, props.activeView, props.panels);
    return $.set({
      open: initialOpen,
      focused: null,
      travel: false,
      rtl: props.rtl,
      drawerOpen: false,
      walked: null,
    }).run(
      OpenPanel.make({
        opens: initialOpen,
        left: null,
        how: "arrival",
        flow: false,
      }),
    );
  },
  // A revision of the panels may take away the one whose tab the walk stands on.
  onPropsChange: (props, previous) =>
    samePanelIds(props.panels, previous.panels) ? undefined : TabsMessage.Revised(),
  update: {
    PressedTab: ($, { id, pointer }) => {
      const { panels, side, flow, activeView } = $.props;
      const next = opened(
        panels,
        $.model,
        { side, flow, activeView },
        id,
        "press",
        pointer,
      );
      return next ? $.set(next.model).run(next.command) : $.model;
    },
    SteppedToTab: ($, { id }) => {
      const { panels, side, flow, activeView } = $.props;
      const next = opened(panels, $.model, { side, flow, activeView }, id, "step", false);
      return next ? $.set(next.model).run(next.command) : $.model;
    },
    DrawerChanged: ($, { open }) => {
      const next = $.evolve({ drawerOpen: open });
      return open ? next.run(FocusDrawer.make({ id: $.model.open })) : next;
    },
    LeftDrawer: ($) => ($.model.drawerOpen ? $.run(HideDrawer.make()) : $.model),
    RevealedPanel: ($, { id }) => {
      const { panels, side, flow, activeView } = $.props;
      const next = opened(
        panels,
        $.model,
        { side, flow, activeView },
        id,
        "reveal",
        false,
      );
      return next ? $.set(next.model).run(next.command) : $.model;
    },
    SyncedOpen: ($, { id }) => ($.model.open === id ? $.model : $.evolve({ open: id })),
    FocusedTab: ($, { id }) =>
      $.model.focused === id ? $.model : $.evolve({ focused: id }),
    // A tab drawn again for a panel a revision brings back is no new step.
    Revised: ($) => {
      const { walked } = $.model;
      const stands = $.props.panels.some((panel) => panel.id === walked?.id);
      return walked && !stands ? $.evolve({ walked: null }) : $.model;
    },
    PressedStripEdge: ($, { to }) => $.run(PageStrip.make({ to })),
    ScrolledStrip: ($) => ($.model.travel ? $.evolve({ travel: false }) : $.model),
    EndedTravel: ($) => ($.model.travel ? $.evolve({ travel: false }) : $.model),
    DirectionRead: ($, { rtl }) => (rtl === $.model.rtl ? $.model : $.evolve({ rtl })),
    ResizedStrip: ($) => {
      const next = $.model.travel ? $.evolve({ travel: false }) : $;
      return $.model.open !== null
        ? next.run(ShowTab.make({ id: $.model.open }))
        : next;
    },
    DrawerWidened: ($) =>
      $.run(
        HideDrawer.make(),
        ...($.model.open !== null ? [ShowTab.make({ id: $.model.open })] : []),
      ),
  },
  view: (h, model) => {
    const {
      panels,
      label,
      side,
      flow,
      root,
      agent,
      activeView,
      search,
      children: sourceChildren,
    } = h.props;
    const authored = sourceChildren !== undefined;
    const openId = resolveEffectiveOpen(model.open, activeView, panels);

    // The tab a key's step opened stands as the walk's stop among the tabs, which the
    // first and last tab bound.
    const { walked } = model;
    const ends = [panels[0], panels.at(-1)].map((end) => end && tabId(end.id));
    const tab = (keys: ScopeKeysParts, panel: TabsPanel, index: number) => {
      const matches = search.open ? (search.counts[index] ?? 0) : 0;
      const activeMatch = search.open && search.active === index;
      const [first, last] = ends;
      const base = Tab(h, panel, panel.id === openId, {
        side,
        authored,
        agent,
        matches,
        activeMatch,
      });
      const withWalk =
        walked?.id === panel.id && first && last
          ? base.onMount(
              WalkStop({
                noun: "Tab",
                position: index + 1,
                total: panels.length,
                step: walked.step,
                list: [first, last],
              }),
            )
          : base;
      return keys.control(withWalk, "tab.activate");
    };

    const tabsWith = (keys: ScopeKeysParts) =>
      side
        ? runsOf(panels).map((run) =>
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
                run.panels.map(({ panel, index }) => tab(keys, panel, index)),
              ),
          )
        : panels.map((panel, index) => tab(keys, panel, index));

    const activeIndex =
      side && openId !== null ? panels.findIndex((panel) => panel.id === openId) : -1;
    const activePanel = side
      ? activeIndex >= 0
        ? panels[activeIndex]
        : panels[0]
      : undefined;
    const activeFacts = activePanel
      ? rowFacts(activePanel, { side: true, agent })
      : null;
    // The drawer a side list's bar opens, named by an id no other instance gives its own.
    const stripId = side ? h.id("strip") : undefined;

    const baseBar = side
      ? h.div
          .key("bar")
          .ref(BarRef)
          .attrs(offerAttributes("div", "lf-tabbar"))
          .attr("data-lf-root-header", flow ? "" : undefined)
          .children(
            actionPress(
              h,
              "word",
              "lf-tabbar-toggle",
              undefined,
              { key: "lf-tabbar-toggle" },
              (press) =>
                press
                  .attr("popovertarget", stripId)
                  // `dom/layer-stack.js` (`hearLayers`) owns `aria-expanded` on
                  // `popovertarget` triggers via `beforetoggle`; writing it from the
                  // view on `toggle` restates the already-updated attribute.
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
                    activeFacts?.icon === actionIcon("on-me")
                      ? h.span
                          .key("on-me")
                          .class("lf-tabbar-on-me")
                          .attr("aria-hidden", "true")
                          .children(Icon(h, "on-me", "lf-tab-on-me-icon"))
                      : null,
                    panels.length > 0 && activeIndex >= 0
                      ? h.span
                          .key("count")
                          .class("lf-tabbar-count")
                          .children(`${activeIndex + 1} / ${panels.length}`)
                      : null,
                    iconSvg(h, "down", "lf-tabbar-chevron"),
                  ),
            ),
            panels.length > 1
              ? h.span.class("lf-tabbar-steps").children(
                  actionPress(
                    h,
                    "symbol",
                    "lf-tabbar-step",
                    "Previous tab",
                    { key: "previous", action: "previous" },
                    (press) =>
                      press.on("click", () =>
                        TabsMessage.PressedTab({
                          id: stepPanelId(panels, openId, -1)!,
                          pointer: false,
                        }),
                      ),
                  ),
                  actionPress(
                    h,
                    "symbol",
                    "lf-tabbar-step",
                    "Next tab",
                    { key: "next", action: "next" },
                    (press) =>
                      press.on("click", () =>
                        TabsMessage.PressedTab({
                          id: stepPanelId(panels, openId, 1)!,
                          pointer: false,
                        }),
                      ),
                  ),
                )
              : null,
          )
      : null;
    const bar =
      baseBar && model.drawerOpen ? baseBar.onMount(WatchDrawerBar()) : baseBar;

    // The keys work on the strip, which says which they are. A side list scrolls its
    // column or open drawer as a reading region, from a part's layer beside it.
    const strip = (
      regions: Component.Headless.Parts<typeof ReadingRegions>,
      keys: ScopeKeysParts,
    ) => {
      const selection = () => {
        const el = h.span
          .key("selection")
          .class("lf-tab-selection")
          .attr("aria-hidden", "true");
        return model.travel ? el.onMount(TrackTravel()) : el;
      };
      const baseStrip = keys
        .control(keys.scope(regions.region(h.div, { name: side ? "list" : "" })))
        .ref(StripRef)
        .attrs(offerAttributes("div", side ? "lf-tabstrip lf-popover" : "lf-tabstrip"))
        .attr("id", stripId)
        .attr("popover", side ? "auto" : undefined)
        .attr("role", "tablist")
        .attr("aria-label", label || undefined)
        .attr("aria-orientation", side ? "vertical" : undefined)
        .attr("data-lf-page-views", root ? "" : undefined)
        .attr("data-lf-root-header", flow && !side ? "" : undefined)
        .attr("data-lf-selection-travel", model.travel ? "" : undefined)
        .onMount(FollowStrip({ watchWidth: !side }))
        .children(
          side ? null : Edge(h, "start"),
          tabsWith(keys),
          side ? null : Edge(h, "end"),
          side ? null : selection(),
        );

      const stripWithBehavior = side
        ? baseStrip.on("toggle", ({ open }) => TabsMessage.DrawerChanged({ open }))
        : baseStrip;
      return model.travel
        ? stripWithBehavior.on("scroll", () => TabsMessage.ScrolledStrip())
        : stripWithBehavior;
    };

    // The panel `activeView` names stays drawn until `OpenPanel`'s
    // `viewsOf(host).show(open, previous)` names the next one, so Leaf captures the
    // leaving panel's reading place while it is still visible; the new name then reaches
    // `activeView`, and Leaf restores the incoming panel's place once the flush that
    // draws it commits. Where `activeView` names no panel, before the set's first show,
    // `openId` is drawn.
    const shownPanelId =
      activeView && panels.some((panel) => panel.id === activeView) ? activeView : openId;
    const authoredPanels = authored
      ? sourceChildren.map((child) => {
          if (!isMemberNode(child)) return drawSource(h, child);
          const panelId = child.attrs.id ?? "";
          const isOpen = panelId === shownPanelId;
          const authoredLabelledBy = child.attrs["aria-labelledby"];
          const labelledBy =
            !authoredLabelledBy || authoredLabelledBy.startsWith("lf-tab-")
              ? tabId(panelId)
              : authoredLabelledBy;
          return drawSource(h, child, {
            attrs: {
              "data-lf-view": "",
              "data-lf-focus-face": "control",
              hidden: isOpen ? undefined : "",
              "data-lf-scroll": side ? "panel" : "",
              role: "tabpanel",
              "aria-label": child.attrs.label ?? undefined,
              "aria-labelledby": labelledBy,
              tabindex: isOpen ? "0" : "-1",
            },
          });
        })
      : [];

    return contents(h, [
      bar,
      withKeys(h, tabKeys(panels, openId, side, model), (keys) =>
        ReadingRegions(h, {
          key: "strip",
          view: (regions) => strip(regions, keys),
        }),
      ),
      ...(authored ? authoredPanels : [h.slots.panels]),
    ]);
  },
});

const plainPanel = ({
  id,
  label,
}: {
  readonly id: string;
  readonly label: string;
}): TabsPanel => ({
  id,
  label,
  summary: null,
  group: null,
  face: null,
  changes: 0,
  asked: null,
  onMe: false,
});

/** Canonical attributes for a generated `<lf-tab>` panel inside `inlineTabs`. */
export const tabPanelAttrs = (id: string, label: string) => ({
  id,
  label,
  role: "tabpanel",
  "aria-label": label,
  "aria-labelledby": tabId(id),
  "data-lf-view": "",
  "data-lf-focus-face": "control",
  tabindex: "0",
});

/** Embedded horizontal `<lf-tabs>` for another widget's generated panels (such as a text
 *  document's Preview and Source views), sharing `TabViews`'s strip, keyboard navigation,
 *  reveal sync, and view-store persistence without `TabFacts` or `TabSearch`. */
export function inlineTabs<Msg, R>(
  h: Html.H<Msg>,
  options: {
    readonly id: string;
    readonly label: string;
    readonly panels: readonly { readonly id: string; readonly label: string }[];
  },
  panels: View.Input<Msg, R>,
) {
  return h
    .el("lf-tabs")
    .attr("id", options.id)
    .attr("data-lf-gen", "1")
    .attr("data-lf-views", "")
    .attr("data-lf-rendered", "")
    .attr("data-lf-view-members", "lf-tab")
    .attr("data-lf-focus-face", "over")
    .children(
      TabViews(h, {
        key: options.id,
        props: {
          panels: options.panels.map(plainPanel),
          label: options.label,
          side: false,
          flow: false,
          root: false,
          agent: "",
          rtl: false,
          activeView: null,
          search: EMPTY_TAB_SEARCH,
        },
        slots: { panels },
      }),
    );
}

export const TabSet = Html.component({
  name: "TabSet",
  props: TabsProps,
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    facts: {
      provider: TabFacts,
      select: (_model, props) => factsKeyFor(props),
    },
    search: {
      provider: TabSearch,
      select: (_model, props) => searchScopeFor(props),
    },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const { attrs, children, activeView } = h.props;
    const { panels, root, flow, label, agent } = h.reads.facts;
    return drawRoot(h, (host) =>
      host.attr("data-lf-focus-face", "over").children(
        TabViews(h, {
          key: "views",
          props: {
            panels,
            label,
            side: attrs?.list === "side",
            flow,
            root,
            agent,
            rtl: attrs?.dir === "rtl",
            activeView: activeView ?? null,
            search: h.reads.search,
            children: children ?? EMPTY_CHILDREN,
          },
        }),
      ),
    );
  },
});

export default defineWidget("lf-tabs", TabSet);
