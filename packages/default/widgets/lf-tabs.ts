/* lf-tabs: several views of one page, one panel on screen at a time, drawn by an Effect
 * UI component (runtime/effect-widget.js).
 *
 * What it draws (single-tree Effect UI):
 * - The component draws the strip of tabs (and thin-width bar for side lists and page
 *   parts) directly beside the authored `<lf-tab>` / `<lf-part>` children via `Contents`
 *   and `drawSource`, with no wrapper elements, so the strip comes first in reading and
 *   focus order and every panel attribute (`data-lf-view`, `hidden`, `data-lf-scroll`,
 *   `role`, `aria-label`, `aria-labelledby`, `tabindex`) is declarative.
 *   In a page of parts (`lf-parts`), each `<lf-part>` carries its own Layout directly.
 * - The keys on a tab (`Contribute`) are the strip's own scope, so they apply where focus
 *   is on a tab and never in a panel.
 * - `TabFacts` derives reactive page structure (`root`, `flow`, strip `label`, `agent`),
 *   per-panel version comparison change counts, and (for vertical lists) per-panel
 *   obligation state (`readObligations(get, panelSource)`, `answerWords`) purely over
 *   `Source` without mutating host attributes or classes.
 * - `OpenPanel`, `ShowTab`, `FocusDrawer`, `HideDrawer`, and `PageStrip` handle runtime
 *   focus, scrolling, `viewsOf(host).show(open)`, and reveal highlights on the committed
 *   DOM. `TrackStrip` subscribes to `viewsOf(host).reveals` and measures strip geometry.
 *
 * Unupgraded, panels stack as labeled sections; authored content is never replaced. */
import {
  Atom,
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
  UiAtom,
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
  readPageSource,
  scrollIntoView,
} from "/runtime/widget-api.js";
import {
  Contribute,
  defineWidget,
  drawSource,
  viewsOf,
  widgetProps,
  type DrawnKeys,
  type SourceElement,
  type SourceNode,
} from "/runtime/effect-widget.js";
import { contents } from "/runtime/lib/effect-helpers.js";
import {
  actionPress,
  offerAttributes,
  pressAttributes,
  selectableAttributes,
} from "/runtime/lib/controls.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { actionSvg, iconSvg } from "/runtime/lib/icon-paths.js";
import { PRESS } from "/runtime/lib/keys.js";
import { hostIn } from "/runtime/lib/shadow-tree.js";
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
const LAYOUT_BOX_CLASS = /\blayout-(?:column|sidebar|workspace)\b/;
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
  // Stable DOM id for the popover drawer target, preserved across live revisions.
  stripId: Schema.String,
  // Whether the selection underline travels to the open tab.
  travel: Schema.Boolean,
  // What the strip's last measure found: whether its names run down a column, whether
  // a side list's list scrolls on its own (`--lf-holds-height`), and text direction.
  vertical: Schema.Boolean,
  holds: Schema.Boolean,
  rtl: Schema.Boolean,
  // Whether a thin side list or page-of-parts vertical overlay popover drawer is open.
  drawerOpen: Schema.Boolean,
});
type TabsModel = typeof TabsModel.Type;

export const TabsMessage = UiSchema.TaggedEnum({
  PressedTab: { id: Schema.String, pointer: Schema.Boolean },
  FocusedTab: { id: Schema.String },
  SteppedToTab: { id: Schema.String },
  DrawerChanged: { open: Schema.Boolean },
  LeftDrawer: {},
  RevealedPanel: { id: Schema.String },
  PressedStripEdge: { to: Schema.Literals(["start", "end"]) },
  ScrolledStrip: {},
  EndedTravel: {},
  ResizedStrip: {
    vertical: Schema.Boolean,
    holds: Schema.Boolean,
    thin: Schema.Boolean,
    rtl: Schema.Boolean,
  },
});
type TabsMessage = typeof TabsMessage.Type;

// The id of the tab that shows the panel `id`, which the panel's `aria-labelledby`
// names. Its `lf-` keeps it out of the ids a comment anchors to.
const tabId = (id: string) => `lf-tab-${id}`;

// The nodes the view draws that the Commands act on: the strip, the thin-width bar,
// and each tab, by its panel's id.
const StripRef = Html.ref("TabSet.strip", "div");
const BarRef = Html.ref("TabSet.bar", "div");
const SelectionRef = Html.ref("TabSet.selection", "span");
const TabRef = Html.ref("TabSet.tab", "span");
const TabNameRef = Html.ref("TabSet.tab-name", "span");

// The active reveal highlight for each tab set, so a later switch cancels only it.
const revealFlash = new WeakMap<Element, Animation>();

let nextStripId = 0;

// ---------------------------------------------------------------------------
// Pure Source helpers (panels, initial open selection, page navigation status)
// ---------------------------------------------------------------------------

const isPartsHost = (props: TabsProps, defaultParts: boolean): boolean =>
  defaultParts ||
  (props.children ?? []).some(
    (child) => typeof child !== "string" && child.tag === "lf-part",
  );

const isMemberNode = (node: SourceNode, parts: boolean): node is SourceElement =>
  typeof node !== "string" && node.tag === (parts ? "lf-part" : "lf-tab");

const memberNodesOf = (
  children: readonly SourceNode[] | undefined,
  parts: boolean,
): SourceElement[] =>
  (children ?? []).filter((child): child is SourceElement =>
    isMemberNode(child, parts),
  );

const sourceContainsId = (node: SourceElement, targetId: string): boolean => {
  if (node.attrs.id === targetId) return true;
  if (node.tag === "template" || node.opaque) return false;
  for (const child of node.children)
    if (typeof child !== "string" && sourceContainsId(child, targetId)) return true;
  return false;
};

const decodedFragment = (raw: string): string => {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};

const fragmentIds = (): string[] => {
  if (typeof location === "undefined") return [];
  const raw = location.hash.slice(1);
  if (!raw) return [];
  const at = raw.indexOf(":");
  return at > 0
    ? [decodedFragment(raw), decodedFragment(raw.slice(0, at))]
    : [decodedFragment(raw)];
};

const isReloadNavigation = (): boolean => {
  if (typeof performance === "undefined" || !performance.getEntriesByType) return false;
  const entry = performance.getEntriesByType("navigation")[0] as
    | PerformanceNavigationTiming
    | undefined;
  return entry?.type === "reload";
};

const storedOpen = (holderId: string): string | null => {
  if (!holderId || typeof window === "undefined") return null;
  return window.lfStorage?.tabStore?.get(`lf-open:${holderId}`) ?? null;
};

function resolveInitialPanel(
  holderId: string,
  members: readonly SourceElement[],
  activeView: string | null | undefined,
): string | null {
  if (activeView && members.some((m) => (m.attrs.id ?? "") === activeView))
    return activeView;
  const named: (string | null)[][] = [fragmentIds(), [storedOpen(holderId)]];
  if (isReloadNavigation()) named.reverse();
  for (const ids of named) {
    for (const target of ids) {
      if (!target) continue;
      const hit = members.find((m) => sourceContainsId(m, target));
      if (hit) return hit.attrs.id ?? null;
    }
  }
  return members[0]?.attrs.id ?? null;
}

function resolveEffectiveOpen(
  modelOpen: string | null,
  activeView: string | null | undefined,
  members: readonly SourceElement[],
): string | null {
  if (modelOpen !== null && members.some((m) => (m.attrs.id ?? "") === modelOpen))
    return modelOpen;
  if (activeView && members.some((m) => (m.attrs.id ?? "") === activeView))
    return activeView;
  return members[0]?.attrs.id ?? null;
}

const findInSource = (
  nodes: readonly SourceNode[],
  tag: string,
  id: string,
  children: readonly SourceNode[],
): { node: SourceElement; ancestors: SourceElement[] } | null => {
  const stack: SourceElement[] = [];
  const visit = (list: readonly SourceNode[]): SourceElement | null => {
    for (const item of list) {
      if (typeof item === "string") continue;
      if (item.tag === tag && (id ? item.attrs.id === id : item.children === children))
        return item;
      if (item.tag === "template" || item.opaque) continue;
      stack.push(item);
      const found = visit(item.children);
      if (found) return found;
      stack.pop();
    }
    return null;
  };
  const found = visit(nodes);
  return found ? { node: found, ancestors: stack } : null;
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
  parts: boolean;
  flowPage: boolean;
  ariaLabel: string;
  labelAttr: string;
  children: readonly SourceNode[];
}>;

const factsKeyCache = new WeakMap<readonly SourceNode[], Map<string, TabFactsKey>>();

function factsKeyFor(props: TabsProps, defaultParts: boolean): TabFactsKey {
  const children = props.children ?? EMPTY_CHILDREN;
  const attrs = props.attrs ?? {};
  const id = props.id ?? attrs.id ?? "";
  const side = attrs.list === "side";
  const parts = isPartsHost(props, defaultParts);
  const flowPage = attrs.flow === "page";
  const ariaLabel = attrs["aria-label"] ?? "";
  const labelAttr = attrs.label ?? "";
  const signature = `${id}\0${side ? 1 : 0}\0${parts ? 1 : 0}\0${flowPage ? 1 : 0}\0${ariaLabel}\0${labelAttr}`;
  let bySig = factsKeyCache.get(children);
  if (!bySig) {
    bySig = new Map();
    factsKeyCache.set(children, bySig);
  }
  let key = bySig.get(signature);
  if (!key) {
    key = Equal.byReferenceUnsafe({
      id,
      side,
      parts,
      flowPage,
      ariaLabel,
      labelAttr,
      children,
    });
    bySig.set(signature, key);
  }
  return key;
}

export const TabFacts = UiAtom.family(
  (key: TabFactsKey) =>
    Atom.make((get): TabFactsValue => {
      const pageNodes = readPageSource(get);
      const tag = key.parts ? "lf-parts" : "lf-tabs";
      const main = pageNodes.find(
        (node): node is SourceElement =>
          typeof node !== "string" && node.tag === "main",
      );
      const matchesSelf = (node: SourceElement) =>
        key.id ? node.attrs.id === key.id : node.children === key.children;
      let root = false;
      if (main) {
        if (key.parts) {
          const isDirectChild = main.children.some(
            (child) =>
              typeof child !== "string" &&
              child.tag === "lf-parts" &&
              matchesSelf(child),
          );
          root = isDirectChild && !LAYOUT_BOX_CLASS.test(main.attrs.class ?? "");
        } else {
          const firstTabs = main.children.find(
            (child): child is SourceElement =>
              typeof child !== "string" && child.tag === "lf-tabs",
          );
          root = firstTabs !== undefined && matchesSelf(firstTabs);
        }
      }
      const down = key.side || (key.parts && root);
      const members = memberNodesOf(key.children, key.parts);
      const panels: TabsPanel[] = members.map((node) => {
        const held = down ? readObligations(get, node) : null;
        const items = held?.asks ? held.all : null;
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

      const located = findInSource(pageNodes, tag, key.id, key.children);
      let label = located
        ? nameOf(get, located.node)
        : key.ariaLabel.trim() || key.labelAttr.trim();
      if (!label && located) {
        for (let i = located.ancestors.length - 1; i >= 0; i--) {
          const ancestor = located.ancestors[i]!;
          if (ancestor === main) break;
          const ancestorName = nameOf(get, ancestor);
          if (ancestorName) {
            label = ancestorName;
            break;
          }
        }
      }
      if (!label && root && typeof document !== "undefined") {
        label = nameOf(get, document);
      }

      return {
        panels,
        root,
        flow: key.parts ? root : key.flowPage,
        label,
        agent: agentName(get),
      };
    }),
  { name: "TabSet.facts" },
);

// ---------------------------------------------------------------------------
// What an act does: the Commands, on the drawn strip and committed panels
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
      // A box's own switch made while its strip (or thin-width bar) is pinned opens the
      // panel at its start. Only check bar visibility when a press or step could pin.
      const pinned =
        switched &&
        (how === "press" || how === "step") &&
        !flow &&
        host.getBoundingClientRect().top <
          (bar && bar.checkVisibility() ? bar : strip).getBoundingClientRect().top - 1;
      if (switched) {
        if (how !== "reveal") viewsOf(host).show(open);
        revealFlash.get(host)?.cancel();
      }
      if (tab) {
        if (how === "step" && open) {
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
      if (switched)
        for (const owner of [previous && childOf(previous), childOf(open), host])
          if (owner) layoutChanged(owner);
      return Component.noop;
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

/** Move focus into a thin side list or page of parts' open overlay drawer to the active
 *  tab and bring it into view inside the drawer. */
export const FocusDrawer = Command.make(
  "FocusDrawer",
  { args: { id: Schema.NullOr(Schema.String) } },
  ({ id }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const strip = Option.getOrNull(yield* refs.lookup(StripRef));
      const tab =
        id !== null ? Option.getOrNull(yield* refs.lookup(TabRef.at(id))) : null;
      const inSet = strip?.closest(SETS)?.contains(document.activeElement);
      if (strip && tab && inSet && strip.checkVisibility()) {
        focusDestination(tab, "move");
        showTab(tab, strip);
      }
      return Component.noop;
    }),
);

/** Close a thin side list or page of parts' open popover drawer. */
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

function opened(
  panels: readonly TabsPanel[],
  model: TabsModel,
  opts: {
    side: boolean;
    parts: boolean;
    root: boolean;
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
  const down = opts.side || (opts.parts && opts.root);
  const travel =
    to === from
      ? model.travel
      : !down && pointer && from >= 0 && Math.abs(to - from) === 1;
  const command = OpenPanel.make({
    opens: panels[to]?.id ?? null,
    left: panels[from]?.id ?? null,
    how,
    flow: opts.flow,
  });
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
  const answered = total > 0 && open === 0;
  const only = total === 1;
  const turn = onUser ? "To answer" : onAgent ? `On ${agent}` : "Open";
  const answer = answered ? (only ? words : "") : total && !onUser ? turn : "";
  const group = side ? panel.group : null;
  const summarized = down && panel.face === null && panel.summary !== null;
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

// A step past either end comes round to the other; from no open tab, it takes the
// end it faces.
function stepPanelId(
  panels: readonly TabsPanel[],
  from: string | null,
  by: 1 | -1,
): string | undefined {
  if (panels.length === 0) return undefined;
  const at = from === null ? -1 : panels.findIndex((panel) => panel.id === from);
  return panels[
    at < 0
      ? by > 0
        ? 0
        : panels.length - 1
      : (at + by + panels.length) % panels.length
  ]?.id;
}

/** The keys on a tab, which step from the tab focus is on, as in the ARIA tabs
 *  pattern. */
function tabKeys(
  panels: readonly TabsPanel[],
  open: string | null,
  down: boolean,
  model: TabsModel,
): DrawnKeys<TabsMessage> {
  const { focused } = model;
  const from = focused ?? open;
  const step = (by: 1 | -1) => stepPanelId(panels, from, by);
  const to = (id: string | undefined) =>
    id === undefined ? {} : { message: TabsMessage.SteppedToTab({ id }) };
  const back = model.rtl ? "ArrowRight" : "ArrowLeft";
  const ahead = model.rtl ? "ArrowLeft" : "ArrowRight";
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
    down: boolean;
    agent: string;
    matches: number;
    activeMatch: boolean;
  },
) => {
  const { answer, answered, summarized, waiting, description } = rowFacts(panel, facts);
  const { down, matches, activeMatch } = facts;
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
          down ? null : h.span.class("lf-tab-mark").attr("aria-hidden", "true"),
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
    );
};

// ---------------------------------------------------------------------------
// What the set hears: Leaf's reveals and the strip's size
// ---------------------------------------------------------------------------

export const TrackStrip = Mount.makeStream(
  "TrackStrip",
  { args: {} },
  (view: HTMLElement) =>
    Stream.callback<TabsMessage, never, Renderer.Refs>((queue) =>
      Effect.gen(function* () {
        const refs = yield* Renderer.Refs;
        const strip = Option.getOrNull(yield* refs.lookup(StripRef));
        const bar = Option.getOrNull(yield* refs.lookup(BarRef));
        const selection = Option.getOrNull(yield* refs.lookup(SelectionRef));
        const host = view.closest<HTMLElement>(SETS);
        if (!host) return;
        const views = viewsOf(host);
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
              if (!stripResized && !thinChanged) return;
              const style = getComputedStyle(strip);
              Queue.offerUnsafe(
                queue,
                TabsMessage.ResizedStrip({
                  vertical: style.flexDirection === "column",
                  holds: style.getPropertyValue("--lf-holds-height").trim() === "1",
                  thin,
                  rtl: style.direction === "rtl",
                }),
              );
            });
            if (strip) sizes.observe(strip);
            if (bar) sizes.observe(bar);
            const endTravel = () => {
              if (
                selection &&
                !selection
                  .getAnimations()
                  .some(
                    (anim) =>
                      anim.playState === "running" || anim.playState === "paused",
                  )
              )
                Queue.offerUnsafe(queue, TabsMessage.EndedTravel());
            };
            selection?.addEventListener("transitionend", endTravel);
            return () => {
              sizes.disconnect();
              selection?.removeEventListener("transitionend", endTravel);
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

type TabSearchScope = Readonly<{
  holderId: string;
  panelIds: readonly string[];
}>;

const EMPTY_SEARCH_SCOPE: TabSearchScope = Equal.byReferenceUnsafe({
  holderId: "",
  panelIds: Object.freeze([]),
});

const searchScopeCache = new WeakMap<
  readonly SourceNode[],
  Map<string, TabSearchScope>
>();

function searchScopeFor(props: TabsProps, defaultParts: boolean): TabSearchScope {
  const children = props.children;
  if (!children?.length) return EMPTY_SEARCH_SCOPE;
  const parts = isPartsHost(props, defaultParts);
  const holderId = props.id ?? props.attrs?.id ?? "";
  const key = `${holderId}\0${parts ? 1 : 0}`;
  let byKey = searchScopeCache.get(children);
  if (!byKey) {
    byKey = new Map();
    searchScopeCache.set(children, byKey);
  }
  let scope = byKey.get(key);
  if (!scope) {
    const panelIds = memberNodesOf(children, parts).map((node) => node.attrs.id ?? "");
    scope = Equal.byReferenceUnsafe({ holderId, panelIds });
    byKey.set(key, scope);
  }
  return scope;
}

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
// The component factory (`TabSet` for `lf-tabs`, `PartsSet` for `lf-parts`)
// ---------------------------------------------------------------------------

export function createTabSet(defaultParts: boolean) {
  return Html.component({
    name: defaultParts ? "PartsSet" : "TabSet",
    props: TabsProps,
    model: TabsModel,
    message: TabsMessage,
    reads: {
      facts: {
        owner: TabFacts,
        select: (_model, props) => factsKeyFor(props, defaultParts),
      },
      search: {
        owner: TabSearch,
        select: (_model, props) => searchScopeFor(props, defaultParts),
      },
    },
  }).make({
    init: ($) => {
      const { props } = $;
      const parts = isPartsHost(props, defaultParts);
      const members = memberNodesOf(props.children, parts);
      const id = props.id ?? props.attrs?.id ?? "";
      const initialOpen = resolveInitialPanel(id, members, props.activeView);
      const stripId = `lf-tabstrip-${++nextStripId}`;
      const rtl = props.attrs?.dir === "rtl";
      return $.set({
        open: initialOpen,
        focused: null,
        stripId,
        travel: false,
        vertical: false,
        holds: false,
        rtl,
        drawerOpen: false,
      }).run(
        OpenPanel.make({
          opens: initialOpen,
          left: null,
          how: "arrival",
          flow: false,
        }),
      );
    },
    update: {
      PressedTab: ($, { id, pointer }) => {
        const parts = isPartsHost($.props, defaultParts);
        const side = $.props.attrs?.list === "side";
        const { panels, root, flow } = $.reads.facts;
        const next = opened(
          panels,
          $.model,
          { side, parts, root, flow, activeView: $.props.activeView },
          id,
          "press",
          pointer,
        );
        return next ? $.set(next.model).run(next.command) : $.model;
      },
      SteppedToTab: ($, { id }) => {
        const parts = isPartsHost($.props, defaultParts);
        const side = $.props.attrs?.list === "side";
        const { panels, root, flow } = $.reads.facts;
        const next = opened(
          panels,
          $.model,
          { side, parts, root, flow, activeView: $.props.activeView },
          id,
          "step",
          false,
        );
        return next ? $.set(next.model).run(next.command) : $.model;
      },
      DrawerChanged: ($, { open }) => {
        const next = $.evolve({ drawerOpen: open });
        return open ? next.run(FocusDrawer.make({ id: $.model.open })) : next;
      },
      LeftDrawer: ($) => ($.model.drawerOpen ? $.run(HideDrawer.make()) : $.model),
      RevealedPanel: ($, { id }) => {
        const parts = isPartsHost($.props, defaultParts);
        const side = $.props.attrs?.list === "side";
        const { panels, root, flow } = $.reads.facts;
        const next = opened(
          panels,
          $.model,
          { side, parts, root, flow, activeView: $.props.activeView },
          id,
          "reveal",
          false,
        );
        return next ? $.set(next.model).run(next.command) : $.model;
      },
      FocusedTab: ($, { id }) =>
        $.model.focused === id ? $.model : $.evolve({ focused: id }),
      PressedStripEdge: ($, { to }) => $.run(PageStrip.make({ to })),
      ScrolledStrip: ($) => ($.model.travel ? $.evolve({ travel: false }) : $.model),
      EndedTravel: ($) => ($.model.travel ? $.evolve({ travel: false }) : $.model),
      ResizedStrip: ($, { vertical, holds, thin, rtl }) => {
        const parts = isPartsHost($.props, defaultParts);
        const side = $.props.attrs?.list === "side";
        const { root } = $.reads.facts;
        const down = side || (parts && root);
        const measured = $.evolve({ travel: false, vertical, holds, rtl });
        const commands = [
          ...(!thin && down ? [HideDrawer.make()] : []),
          ...($.model.open !== null ? [ShowTab.make({ id: $.model.open })] : []),
        ];
        return commands.length ? measured.run(...commands) : measured;
      },
    },
    view: (h, model) => {
      const props = h.props;
      const parts = isPartsHost(props, defaultParts);
      const side = props.attrs?.list === "side";
      const { panels, root, flow, label, agent } = h.reads.facts;
      const { search } = h.reads;
      const down = side || (parts && root);
      const members = memberNodesOf(props.children, parts);
      const openId = resolveEffectiveOpen(model.open, props.activeView, members);

      const tab = (panel: TabsPanel, index: number) => {
        const matches = search.open ? (search.counts[index] ?? 0) : 0;
        const activeMatch = search.open && search.active === index;
        return Tab(h, panel, panel.id === openId, {
          side,
          down,
          agent,
          matches,
          activeMatch,
        });
      };

      const tabs = side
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
                run.panels.map(({ panel, index }) => tab(panel, index)),
              ),
          )
        : panels.map(tab);

      const activeIndex =
        openId === null ? -1 : panels.findIndex((panel) => panel.id === openId);
      const activePanel = activeIndex >= 0 ? panels[activeIndex] : panels[0];
      const activeFacts = activePanel
        ? rowFacts(activePanel, { side, down, agent })
        : null;
      const stripId = down ? model.stripId : undefined;

      const bar = down
        ? h.div
            .key("bar")
            .ref(BarRef)
            .attrs(offerAttributes("div", "lf-tabbar"))
            .attr("data-lf-root-header", flow ? "" : undefined)
            .children(
              h.button
                .attrs(pressAttributes("word", "lf-tabbar-toggle"))
                .attr("popovertarget", stripId)
                .attr("aria-expanded", "false")
                .attr("aria-description", activeFacts?.description || undefined)
                .children(
                  iconSvg(h, "sidebar", "lf-tabbar-icon"),
                  side && activePanel?.group
                    ? h.span
                        .key("group")
                        .class("lf-tabbar-group")
                        .children(activePanel.group)
                    : null,
                  side && activePanel?.group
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
                  panels.length > 0 && activeIndex >= 0
                    ? h.span
                        .key("count")
                        .class("lf-tabbar-count")
                        .children(`${activeIndex + 1} / ${panels.length}`)
                    : null,
                  iconSvg(h, "down", "lf-tabbar-chevron"),
                ),
              panels.length > 1
                ? h.span.class("lf-tabbar-steps").children(
                    actionPress(h, "symbol", "lf-tabbar-step", "Previous tab", {
                      action: "previous",
                    }).on("click", () =>
                      TabsMessage.PressedTab({
                        id: stepPanelId(panels, openId, -1)!,
                        pointer: false,
                      }),
                    ),
                    actionPress(h, "symbol", "lf-tabbar-step", "Next tab", {
                      action: "next",
                    }).on("click", () =>
                      TabsMessage.PressedTab({
                        id: stepPanelId(panels, openId, 1)!,
                        pointer: false,
                      }),
                    ),
                  )
                : null,
            )
        : null;

      const baseStrip = h.div
        .ref(StripRef)
        .attrs(offerAttributes("div", down ? "lf-tabstrip lf-popover" : "lf-tabstrip"))
        .attr("id", stripId)
        .attr("popover", down ? "auto" : undefined)
        .attr("role", "tablist")
        .attr("aria-label", label || undefined)
        .attr("aria-orientation", model.vertical ? "vertical" : undefined)
        .attr("data-lf-page-views", root ? "" : undefined)
        .attr("data-lf-scroll", side && model.holds ? "list" : "")
        .attr("data-lf-root-header", flow && !parts ? "" : undefined)
        .attr("data-lf-down", down ? "" : undefined)
        .attr("data-lf-selection-travel", model.travel ? "" : undefined)
        .onMount(Contribute({ keys: tabKeys(panels, openId, down, model) }))
        .children(
          Edge(h, "start"),
          tabs,
          Edge(h, "end"),
          h.span
            .key("selection")
            .ref(SelectionRef)
            .class("lf-tab-selection")
            .attr("aria-hidden", "true")
            .onMount(TrackStrip({})),
        );

      const stripWithToggle = down
        ? baseStrip.on("toggle", ({ open }) => TabsMessage.DrawerChanged({ open }))
        : baseStrip;

      // On a Leaf page (`props.activeView` present), let `activeView` drive panel
      // `hidden` so `OpenPanel`'s `viewsOf(host).show(open)` captures the leaving
      // panel's reading place while it is still visible, then flips visibility through
      // `activeViewAtom` and restores the incoming panel's place in `afterDraw`.
      const shownPanelId =
        props.activeView && members.some((m) => (m.attrs.id ?? "") === props.activeView)
          ? props.activeView
          : openId;
      const authoredPanels = (props.children ?? []).map((child) => {
        if (!isMemberNode(child, parts)) return drawSource(h, child);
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
            hidden: isOpen ? undefined : "",
            "data-lf-scroll": side ? "panel" : "",
            role: "tabpanel",
            "aria-label": child.attrs.label ?? undefined,
            "aria-labelledby": labelledBy,
            tabindex: isOpen ? "0" : "-1",
          },
        });
      });

      return contents(h, [
        bar,
        model.travel
          ? stripWithToggle.on("scroll", () => TabsMessage.ScrolledStrip())
          : stripWithToggle,
        ...authoredPanels,
      ]);
    },
  });
}

export const TabSet = createTabSet(false);

export default defineWidget("lf-tabs", TabSet);
