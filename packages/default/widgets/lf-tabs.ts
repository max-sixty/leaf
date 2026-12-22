/* lf-tabs: several views of one page, one panel on screen at a time, listed in a row
 * of tabs or, with `list="side"`, in a column beside the open panel, which a narrow set
 * folds into a drawer under a bar (`tabs.css`).
 *
 * `Tabs` draws an authored `<lf-tabs>`, and `inlineTabs` a set another widget draws,
 * both through `TabViews`. Leaf's view store names the open panel (`activeView`). The
 * Model's `open` answers where it names none, as for an inline set, and says which panel
 * a reveal left.
 * Without this module the panels stack as labelled sections. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  ListNavigation,
  Mount,
  Option,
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
  readWork,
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
import { drawInline, InlineSchema, inlineText } from "/runtime/lib/inline.js";
import { PRESS } from "/runtime/lib/keys.js";
import { upFrom } from "/runtime/lib/shadow-tree.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import { counted } from "/runtime/lib/words.js";
import { tally } from "/runtime/lib/tally.js";
import { TitleWhereCut } from "/runtime/lib/tooltip.js";
import {
  createSearchCountsFamily,
  EMPTY_SEARCH_COUNTS,
  makeSearchIndex,
  rangeStartNode,
  SearchCountsSchema,
} from "./search-counts.js";

const TabsPanel = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  summary: Schema.NullOr(Schema.String),
  group: Schema.NullOr(Schema.String),
  // The markup of the <template> the panel opens with, which its tab shows.
  face: Schema.NullOr(Schema.String),
  changes: Schema.Number,
  // A side list's questions in this panel, with the answer's words to a single one.
  asked: Schema.NullOr(
    Schema.Struct({
      onUser: Schema.Number,
      onAgent: Schema.Number,
      open: Schema.Number,
      total: Schema.Number,
      words: InlineSchema,
    }),
  ),
  onMe: Schema.Boolean,
});
export type TabsPanel = typeof TabsPanel.Type;

const Facts = Schema.Struct({
  panels: Schema.Array(TabsPanel),
  root: Schema.Boolean,
  flow: Schema.Boolean,
  label: Schema.String,
  agent: Schema.String,
});

const Opening = Schema.Literals(["arrival", "press", "step", "reveal"]);

const TabsModel = Schema.Struct({
  // Panels by id, empty where there is none.
  open: Schema.String,
  focused: Schema.String,
  rtl: Schema.Boolean,
  drawerOpen: Schema.Boolean,
  walked: Schema.NullOr(Schema.Struct({ id: Schema.String, step: Schema.Number })),
});
type TabsModel = typeof TabsModel.Type;

export const TabsMessage = UiSchema.TaggedEnum({
  Opened: { id: Schema.String, how: Opening },
  Focused: { id: Schema.String },
  DrawerChanged: { open: Schema.Boolean },
  LeftDrawer: {},
  Paged: { by: Schema.Number },
  DirectionRead: { rtl: Schema.Boolean },
  Resized: {},
});
const Msg = TabsMessage;
type Msg = typeof TabsMessage.Type;

const tabId = (id: string) => `lf-tab-${id}`;
const isPanel = (node: SourceNode): node is SourceElement =>
  typeof node !== "string" && Boolean(node.view);
const panelsIn = (children: readonly SourceNode[] = []) => children.filter(isPanel);

// ---------- What each tab says of its panel ----------

export const TabFacts = UiAtom.family(
  Atom.family(
    (key: {
      id: string;
      scope: string | undefined;
      side: boolean;
      flowPage: boolean;
      children: readonly SourceNode[] | undefined;
    }) =>
      Atom.make((get): typeof Facts.Type => {
        const tagged = (nodes: readonly SourceNode[], tag: string) =>
          nodes.find(
            (node): node is SourceElement =>
              typeof node !== "string" && node.tag === tag,
          );
        const main = tagged(readPageSource(get), "main");
        const root = main && tagged(main.children, "lf-tabs")?.attrs.id === key.id;
        const set = sourceById(get, key.id, key.scope) as SourceElement | undefined;
        return {
          panels: panelsIn(key.children).map((node) => {
            const held = readWork(get, node);
            const items = key.side && held.asks ? held.all : null;
            const first = node.children.find((child) => typeof child !== "string");
            return {
              id: node.attrs.id ?? "",
              label: node.attrs.label ?? "",
              summary: node.attrs.summary ?? null,
              group: node.attrs.group ?? null,
              face: first?.tag === "template" ? (first.markup ?? "") : null,
              changes: comparisonChanges(get, node).length,
              asked: items && {
                ...tally(items),
                words: items.length === 1 ? answerWords(get, items[0]!) : "",
              },
              onMe: held.user.length > 0,
            };
          }),
          root: Boolean(root),
          flow:
            key.flowPage ||
            Boolean(root && main?.marks?.["data-lf-layout-shell"] === "views"),
          label:
            (set && inlineText(nameOf(get, set))) ||
            (root ? inlineText(nameOf(get, document)) : ""),
          agent: agentName(get),
        };
      }),
  ),
  { name: "Tabs.facts" },
);

/** What a tab shows and says of its panel beyond its name. */
export function rowFacts(
  { asked, onMe, face, summary, group, changes }: TabsPanel,
  { side, agent, matches = 0 }: { side: boolean; agent: string; matches?: number },
) {
  const { onUser = 0, onAgent = 0, open = 0, total = 0, words = "" } = asked ?? {};
  const mine = onMe || onUser > 0;
  const answer = total === 1 && !open ? words : "";
  const summarized = side && face === null && summary !== null;
  const status = mine
    ? "To answer"
    : onAgent
      ? `On ${agent}`
      : open
        ? "Open"
        : total > 1
          ? `All ${total} answered`
          : total
            ? "Answered"
            : "";
  return {
    answer,
    icon: mine ? actionIcon("on-me") : open ? "waiting" : total ? "check" : null,
    summarized,
    status,
    description: [
      side && group && `${group} group`,
      !summarized && summary,
      changes && counted(changes, "change"),
      matches && counted(matches, "match", "matches"),
      status,
      total > 1 && (mine || open) && `${total - open} of ${total} answered`,
      face !== null && inlineText(answer),
    ]
      .filter(Boolean)
      .join(". "),
  };
}

export const TabSearch = createSearchCountsFamily({
  name: "TabSearch",
  ready: (ids: readonly string[]) => ids.length > 0,
  build: (ids) => {
    const slots = new Map(ids.map((id, index) => [id, index]));
    return makeSearchIndex(ids.length, (match) => {
      for (let at = upFrom(rangeStartNode(match)); at; at = upFrom(at)) {
        const slot = slots.get(at.id);
        if (slot !== undefined) return slot;
      }
      return -1;
    });
  },
});

// ---------- What an act does to the drawn set ----------

const StripRef = Html.ref("Tabs.strip", "div");
const BarRef = Html.ref("Tabs.bar", "div");
const TabRef = Html.ref("Tabs.tab", "span");

const drawn = <Node>(ref: Renderer.Ref<Node>) =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    return Option.getOrNull(yield* refs.lookup(ref));
  });

// Brings a tab into view, with its group's heading where both fit.
function landTab(tab: HTMLElement, within: Element | null) {
  if (!tab.checkVisibility()) return;
  const heading = tab.parentElement?.querySelector(":scope > .lf-tab-group");
  const including = heading ? document.createRange() : null;
  including?.setStartBefore(heading!);
  including?.setEndAfter(tab);
  scrollIntoView(tab, { including, block: "nearest", within });
}

/** Shows the panel `id`, by how it opened: the set's arrival, a press, a step by key or
 *  a reveal, which Leaf's store has already shown. */
export const OpenPanel = Command.make(
  "OpenPanel",
  {
    args: {
      id: Schema.String,
      from: Schema.String,
      how: Opening,
      flow: Schema.Boolean,
    },
  },
  ({ id, from, how, flow }) =>
    Effect.gen(function* () {
      const strip = yield* drawn(StripRef);
      const host = strip?.parentElement;
      if (!strip || !host) return Component.noop;
      const views = viewsOf(host);
      const saved = how === "arrival" ? yield* views.opening() : null;
      if (saved?.id && saved.id !== id) return Msg.Opened({ id: saved.id, how });
      const panelOf = (name: string) =>
        views.members.find((panel) => panel.id === name) ?? null;
      const [panel, left] = [panelOf(id), panelOf(from)];
      const switched = panel !== left;
      const bar = yield* drawn(BarRef);
      const header = bar?.checkVisibility() ? bar : strip;
      const pinned =
        switched &&
        !flow &&
        (how === "press" || how === "step") &&
        host.getBoundingClientRect().top < header.getBoundingClientRect().top - 1;
      if (switched && how !== "reveal") yield* views.show(panel, left);
      const tab = yield* drawn(TabRef.at(id));
      const leaving = switched && (yield* drawn(TabRef.at(from)));
      if (leaving) for (const flash of leaving.getAnimations()) flash.cancel();
      if (tab) {
        if (how === "step") focusDestination(tab, "move");
        landTab(tab, how === "step" ? null : strip);
        if (how === "reveal" && switched && left) backgroundFlash(tab);
      }
      if (how !== "step" && strip.matches(":popover-open")) strip.hidePopover();
      if (pinned) scrollIntoView(host, { block: "start" });
      if (switched) layoutChanged(host);
      return Component.noop;
    }),
);

/** Brings the open tab into the list, and `focus` puts a user already in the set on it. */
export const ShowTab = Command.make(
  "ShowTab",
  { args: { id: Schema.String, focus: Schema.Boolean } },
  ({ id, focus }) =>
    Effect.gen(function* () {
      const strip = yield* drawn(StripRef);
      const tab = yield* drawn(TabRef.at(id));
      if (!strip || !tab) return Component.noop;
      if (focus) {
        if (!strip.parentElement?.contains(document.activeElement))
          return Component.noop;
        focusDestination(tab, "move");
      }
      landTab(tab, strip);
      return Component.noop;
    }),
);

export const HideDrawer = Command.make("HideDrawer", {}, () =>
  Effect.gen(function* () {
    const strip = yield* drawn(StripRef);
    if (strip?.matches(":popover-open")) strip.hidePopover();
    return Component.noop;
  }),
);

/** Scrolls the row by this many of its own widths. */
export const PageStrip = Command.make(
  "PageStrip",
  { args: { by: Schema.Number } },
  ({ by }) =>
    Effect.gen(function* () {
      const strip = yield* drawn(StripRef);
      strip?.scrollBy({
        left: by * strip.clientWidth,
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches
          ? "instant"
          : "smooth",
      });
      return Component.noop;
    }),
);

/** Follows Leaf's reveals and the set's width: a row's own, or, while a side list's
 *  drawer stands open, whether its bar still shows. */
export const FollowStrip = Mount.makeStream(
  "FollowTabStrip",
  { args: { side: Schema.Boolean } },
  (strip: HTMLElement, { side }) => {
    const host = strip.parentElement;
    if (!host) return Stream.empty;
    return Stream.merge(
      viewsOf(host).reveals.pipe(
        Stream.map(({ id }) => Msg.Opened({ id, how: "reveal" })),
      ),
      listenEvents<Msg>((send) => {
        send(Msg.DirectionRead({ rtl: host.matches(":dir(rtl)") }));
        const sizes = sizeObserver(() => {
          if (
            !side ||
            (strip.matches(":popover-open") &&
              !strip.previousElementSibling?.checkVisibility())
          )
            send(Msg.Resized());
        });
        sizes.observe(side ? host : strip);
        return () => sizes.disconnect();
      }),
    );
  },
);

// ---------- The set ----------

const TabViewsProps = Schema.Struct({
  facts: Facts,
  side: Schema.Boolean,
  activeView: Schema.NullOr(Schema.String),
  search: SearchCountsSchema,
  children: Schema.optional(SourceNodes),
});
type TabViewsProps = typeof TabViewsProps.Type;

const openIn = ({ facts, activeView }: TabViewsProps, open: string) =>
  [activeView, open].find((id) => facts.panels.some((panel) => panel.id === id)) ??
  facts.panels[0]?.id ??
  "";

const stepFrom = (panels: readonly TabsPanel[], from: string, by: 1 | -1) => {
  const at = panels.findIndex((panel) => panel.id === from);
  return panels[ListNavigation.step(at, panels.length - 1, by)]?.id;
};

function tabKeys(
  { facts: { panels }, side }: TabViewsProps,
  { focused, rtl, drawerOpen }: TabsModel,
  open: string,
): DrawnKeys<Msg> {
  const from = focused || open;
  const { previous, next } = ListNavigation.arrowKeys("horizontal", rtl);
  const step = (name: string, keys: string[], id: string | undefined) => ({
    id: `tab.${name}`,
    keys,
    title: `${name[0]!.toUpperCase()}${name.slice(1)} tab`,
    repeat: true,
    travels: true,
    ...(id !== undefined && { message: Msg.Opened({ id, how: "step" }) }),
  });
  const leave = (name: string, key: string) => ({
    id: `tab.leave-${name}`,
    keys: [key],
    title: `leave ${name}`,
    native: true,
    message: Msg.LeftDrawer(),
  });
  return {
    title: "On a tab",
    rows: [
      {
        id: "tab.activate",
        keys: PRESS,
        title: drawerOpen ? "open the tab and close the list" : "open the tab",
        travels: true,
        ...(focused && (focused !== open || drawerOpen)
          ? { message: Msg.Opened({ id: focused, how: "press" }) }
          : { when: false }),
      },
      ...(drawerOpen ? [leave("forward", "Tab"), leave("backward", "Shift+Tab")] : []),
      step(
        "previous",
        side ? [previous, "ArrowUp"] : [previous],
        stepFrom(panels, from, -1),
      ),
      step("next", side ? [next, "ArrowDown"] : [next], stepFrom(panels, from, 1)),
      step("first", ["Home"], panels[0]?.id),
      step("last", ["End"], panels.at(-1)?.id),
    ],
  };
}

const Tab = (
  h: Html.H<Msg>,
  panel: TabsPanel,
  { side, facts: { agent }, search, children }: TabViewsProps,
  { index, open }: { index: number; open: boolean },
) => {
  const { id, label, face, changes, asked } = panel;
  const matches = search.counts[index] ?? 0;
  const row = rowFacts(panel, { side, agent, matches });
  const said = children && { "data-lf-gen": "1", "data-lf-said": "" };
  return h.span
    .key(`tab:${id}`)
    .ref(TabRef.at(id))
    .attrs(
      selectableAttributes(
        "tab",
        side ? undefined : "lf-tab-btn",
        side ? "row" : undefined,
      ),
    )
    .attrs({
      id: tabId(id),
      "aria-controls": id,
      "aria-label": face === null ? undefined : label,
      "aria-selected": open ? "true" : "false",
      "aria-description": row.description || undefined,
      tabindex: open ? "0" : "-1",
    })
    .on("click", () => Msg.Opened({ id, how: "press" }))
    .on("focus", () => Msg.Focused({ id }))
    .children(
      h.span
        .class("lf-tab-name")
        .attrs(said ?? {})
        .children(
          face === null ? label : h.span.class("lf-tab-face").prop("innerHTML", face),
        ),
      row.summarized &&
        h.span
          .class("lf-tab-summary")
          .attrs(said ?? {})
          .children(panel.summary),
      asked?.total === 1 &&
        h.span
          .class("lf-tab-answer")
          .onMount(TitleWhereCut({}))
          .children(drawInline(h, row.answer)),
      h.span.class("lf-tabdiff lf-chip").children(changes ? `Δ${changes}` : ""),
      h.span.class("lf-tab-matches lf-chip").attrs({
        "aria-hidden": "true",
        "data-lf-tab-matches": matches ? String(matches) : undefined,
        "data-lf-tone": search.active === index ? "ok" : "warn",
      }),
      row.icon &&
        h.span
          .class("lf-tab-status")
          .attr("aria-hidden", "true")
          .attr("title", row.status)
          .children(iconSvg(h, row.icon, "lf-tab-status-icon")),
    );
};

// A narrow side list's one line: the open tab's name, which opens the list, and a step
// either way.
const Bar = (
  h: Html.H<Msg>,
  { facts: { panels, flow, agent } }: TabViewsProps,
  open: string,
  stripId: string,
) => {
  const at = panels.findIndex((panel) => panel.id === open);
  const panel = panels[at];
  const row = panel && rowFacts(panel, { side: true, agent });
  const steps = [
    ["previous", -1],
    ["next", 1],
  ] as const;
  return h.div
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
        { key: "toggle" },
        (press) =>
          press
            .attrs({
              popovertarget: stripId,
              // Leaf keeps this current as the popover toggles (dom/layer-stack.js).
              "aria-expanded": "false",
              "aria-description": row?.description || undefined,
            })
            .children(
              iconSvg(h, "sidebar", "lf-tabbar-icon"),
              panel?.group && h.span.class("lf-tabbar-group").children(panel.group),
              h.span.class("lf-tabbar-label").children(panel?.label ?? ""),
              row?.icon === actionIcon("on-me") &&
                h.span
                  .class("lf-tab-status lf-tabbar-on-me")
                  .attr("aria-hidden", "true")
                  .children(iconSvg(h, row.icon, "lf-tab-status-icon")),
              h.span.class("lf-tabbar-count").children(`${at + 1} / ${panels.length}`),
              iconSvg(h, "down", "lf-tabbar-chevron"),
            ),
      ),
      panels.length > 1 &&
        steps.map(([action, by]) =>
          actionPress(
            h,
            "symbol",
            "lf-tabbar-step",
            action === "next" ? "Next tab" : "Previous tab",
            { key: action, action },
            (press) =>
              press.on("click", () =>
                Msg.Opened({ id: stepFrom(panels, open, by)!, how: "press" }),
              ),
          ),
        ),
    );
};

export const TabViews = Html.component({
  name: "TabViews",
  props: TabViewsProps,
  model: TabsModel,
  message: TabsMessage,
  slots: ["panels"],
}).make({
  init: ($) =>
    $.set({
      open: openIn($.props, ""),
      focused: "",
      rtl: false,
      drawerOpen: false,
      walked: null,
    }).run(
      OpenPanel.make({
        id: openIn($.props, ""),
        from: "",
        how: "arrival",
        flow: false,
      }),
    ),
  update: {
    Opened: ($, { id, how }) => {
      const { panels, flow } = $.props.facts;
      if (!panels.some((panel) => panel.id === id)) return $.model;
      const step = ($.model.walked?.step ?? 0) + 1;
      // A reveal has already moved Leaf's store to `id`.
      const before = how === "reveal" ? { ...$.props, activeView: null } : $.props;
      const from = how === "arrival" ? "" : openIn(before, $.model.open);
      return $.evolve({ open: id, walked: how === "step" ? { id, step } : null }).run(
        OpenPanel.make({ id, from, how, flow }),
      );
    },
    Focused: ($, { id }) => $.evolve({ focused: id }),
    DrawerChanged: ($, { open }) => {
      const next = $.evolve({ drawerOpen: open });
      const id = openIn($.props, $.model.open);
      return open ? next.run(ShowTab.make({ id, focus: true })) : next;
    },
    LeftDrawer: ($) => $.run(HideDrawer.make()),
    Paged: ($, { by }) => $.run(PageStrip.make({ by: $.model.rtl ? -by : by })),
    DirectionRead: ($, { rtl }) => $.evolve({ rtl }),
    Resized: ($) =>
      $.run(
        HideDrawer.make(),
        ShowTab.make({ id: openIn($.props, $.model.open), focus: false }),
      ),
  },
  view: (h, model) => {
    const { facts, side, children } = h.props;
    const { panels, flow, root, label } = facts;
    const open = openIn(h.props, model.open);
    const { walked } = model;
    const stripId = h.id("strip");

    const tabs = (keys: ScopeKeysParts) =>
      panels.map((panel, index) => {
        const tab = Tab(h, panel, h.props, { index, open: panel.id === open });
        return keys.control(
          walked?.id === panel.id
            ? tab.onMount(
                WalkStop({
                  noun: "Tab",
                  position: index + 1,
                  total: panels.length,
                  step: walked.step,
                  list: [tabId(panels[0]!.id), tabId(panels.at(-1)!.id)],
                }),
              )
            : tab,
          "tab.activate",
        );
      });

    const column = (keys: ScopeKeysParts) => {
      const rows = tabs(keys);
      const starts = panels.flatMap(({ group }, index) =>
        index && panels[index - 1]!.group === group ? [] : [index],
      );
      return starts.map((start, run) => {
        const { id, group } = panels[start]!;
        return h.div
          .key(`run:${id}`)
          .class("lf-tab-run")
          .attr("role", "none")
          .children(
            group &&
              h.span
                .key("group")
                .class("lf-tab-group lf-rows-head")
                .attrs({
                  "aria-hidden": "true",
                  "data-lf-gen": "1",
                  "data-lf-said": "",
                })
                .children(group),
            rows.slice(start, starts[run + 1]),
          );
      });
    };

    const edge = (action: "previous" | "next", by: number) =>
      h.span
        .key(action)
        .class("lf-tabstrip-scroll")
        .attrs({ "data-lf-to": action, "aria-hidden": "true" })
        .on("click", () => Msg.Paged({ by }))
        .children(actionSvg(h, action, "lf-tabstrip-scroll-icon"));

    const strip = withKeys(h, tabKeys(h.props, model, open), (keys) =>
      ReadingRegions(h, {
        key: side ? "column" : "row",
        view: ({ region }) => {
          const list = keys
            .control(keys.scope(region(h.div, { name: side ? "list" : "" })))
            .ref(StripRef)
            .attrs(
              offerAttributes("div", side ? "lf-tabstrip lf-popover" : "lf-tabstrip"),
            )
            .attrs({
              id: stripId,
              role: "tablist",
              "aria-label": label || undefined,
              "data-lf-page-views": root ? "" : undefined,
            })
            .onMount(FollowStrip({ side }));
          return side
            ? list
                .attr("popover", "auto")
                .attr("aria-orientation", "vertical")
                .on("toggle", ({ open }) => Msg.DrawerChanged({ open }))
                .children(column(keys))
            : list
                .attr("data-lf-root-header", flow ? "" : undefined)
                .children(edge("previous", -0.8), tabs(keys), edge("next", 0.8));
        },
      }),
    );

    return contents(h, [
      side && Bar(h, h.props, open, stripId),
      strip,
      ...(children?.map((child) => {
        if (!isPanel(child)) return drawSource(h, child);
        const { id = "", label = "", ...attrs } = child.attrs;
        const panel = tabPanelAttrs(id, label);
        return drawSource(h, child, {
          attrs: {
            ...panel,
            "aria-labelledby": attrs["aria-labelledby"] ?? panel["aria-labelledby"],
            "data-lf-scroll": side ? "panel" : "",
            hidden: id === open ? undefined : "",
            tabindex: id === open ? "0" : "-1",
          },
        });
      }) ?? [h.slots.panels]),
    ]);
  },
});

/** The attributes every panel wears, which a widget drawing its own for `inlineTabs`
 *  puts on them. */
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

/** A row of tabs another widget draws over panels of its own, such as a text document's
 *  Preview and Source. */
export function inlineTabs<Msg, const C extends View.Input<Msg, unknown>>(
  h: Html.H<Msg>,
  {
    id,
    label,
    panels,
  }: {
    readonly id: string;
    readonly label: string;
    readonly panels: readonly { readonly id: string; readonly label: string }[];
  },
  drawnPanels: C,
) {
  const plain = {
    summary: null,
    group: null,
    face: null,
    changes: 0,
    asked: null,
    onMe: false,
  };
  return h
    .el("lf-tabs")
    .attrs({
      id,
      "data-lf-gen": "1",
      "data-lf-views": "",
      "data-lf-rendered": "",
      "data-lf-view-members": "lf-tab",
      "data-lf-focus-face": "over",
    })
    .children(
      TabViews(h, {
        key: id,
        props: {
          facts: {
            panels: panels.map((panel) => ({ ...plain, ...panel })),
            label,
            root: false,
            flow: false,
            agent: "",
          },
          side: false,
          activeView: null,
          search: EMPTY_SEARCH_COUNTS,
        },
        slots: { panels: drawnPanels },
      }),
    );
}

export const Tabs = Html.component({
  name: "Tabs",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    facts: {
      provider: TabFacts,
      select: (_, { id, scope, attrs, children }) => ({
        id: id ?? "",
        scope: scope || undefined,
        side: attrs?.list === "side",
        flowPage: attrs?.flow === "page",
        children,
      }),
    },
    search: {
      provider: TabSearch,
      select: (_, { children }) =>
        panelsIn(children).map((panel) => panel.attrs.id ?? ""),
    },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (host) =>
      host.attr("data-lf-focus-face", "over").children(
        TabViews(h, {
          key: "views",
          props: {
            facts: h.reads.facts,
            side: h.props.attrs?.list === "side",
            activeView: h.props.activeView ?? null,
            search: h.reads.search,
            children: h.props.children ?? [],
          },
        }),
      ),
    ),
});

export default defineWidget("lf-tabs", Tabs);
