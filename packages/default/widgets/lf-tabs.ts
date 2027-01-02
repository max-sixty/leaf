/* lf-tabs: several views of one page, one panel on screen at a time, listed in a row
 * of tabs or, with `list="side"`, in a column beside the open panel, which a narrow set
 * folds into a drawer under a bar (`tabs.css`).
 *
 * `Tabs` draws an authored `<lf-tabs>`, and `inlineTabs` a set another widget draws,
 * both through `TabViews`. Leaf's view store names the open panel (`activeView`). The
 * Model's `open` answers where it names none, as for an inline set, and says which panel
 * a reveal left.
 *
 * A closed panel is plain `hidden`, so the browser's own find misses its words, and
 * Leaf's `/` search finds them. `hidden="until-found"` would let the browser reach them,
 * but Firefox styles everything such a panel holds each time the page loads, and the
 * maintainer chose the faster load.
 *
 * Without this module the panels stack as labeled sections. */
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
  type View,
} from "/vendor/effect-ui.js";
import {
  backgroundFlash,
  comparisonChanges,
  nameOf,
  readWork,
  readPageSource,
  sourceById,
  AgentName,
  Leaf,
  Tell,
  type WidgetComponent,
  type WidgetKeys,
  type RenderedKeys,
  renderHost,
  renderSource,
  Focus,
  ReadingRegions,
  scrollerFor,
  scrollIntoView,
  type SourceElement,
  type SourceNode,
  SourceNodes,
  viewsOf,
  WalkStop,
  widgetProps,
  withKeys,
} from "/runtime/leaf.js";
import {
  buttonView,
  controlAttributes,
  selectableAttributes,
} from "/runtime/lib/controls.js";
import { contents, observeSize } from "/runtime/lib/effect-helpers.js";
import { statusSvg, type StatusMark } from "/runtime/lib/status-mark.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import { renderInline, InlineSchema, inlineText } from "/runtime/lib/inline.js";
import { PRESS } from "/runtime/lib/keys.js";
import { upFrom } from "/runtime/lib/composed-tree.js";
import {
  elementChildren,
  isViewElement,
  viewChildren,
} from "/runtime/lib/source-nodes.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import { counted } from "/runtime/lib/text-format.js";
import { tally } from "/runtime/lib/tally.js";
import { TitleWhereCut } from "/runtime/lib/tooltip.js";
import {
  EMPTY_SEARCH_COUNTS,
  searchCounts,
  SearchCountsSchema,
} from "./search-counts.js";

const TabsPanel = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  summary: Schema.optional(Schema.String),
  group: Schema.optional(Schema.String),
  face: Schema.optional(Schema.String),
  changes: Schema.optional(Schema.Number),
  asked: Schema.optional(
    Schema.Struct({
      awaitingUser: Schema.Number,
      awaitingAgent: Schema.Number,
      open: Schema.Number,
      total: Schema.Number,
      words: InlineSchema,
    }),
  ),
  questions: Schema.optional(Schema.Boolean),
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
  open: Schema.String,
  focused: Schema.String,
  rtl: Schema.Boolean,
  drawerOpen: Schema.Boolean,
  wrapped: Schema.Boolean,
  walked: Schema.NullOr(Schema.Struct({ id: Schema.String, step: Schema.Number })),
});
type TabsModel = typeof TabsModel.Type;

export const TabsMessage = UiSchema.TaggedEnum({
  Opened: { id: Schema.String, how: Opening },
  Focused: { id: Schema.String },
  DrawerChanged: { open: Schema.Boolean },
  LeftDrawer: {},
  Wrapped: { wrapped: Schema.Boolean },
  DirectionRead: { rtl: Schema.Boolean },
  Resized: {},
  Revised: {},
});
const Msg = TabsMessage;
type Msg = typeof TabsMessage.Type;

const tabId = (id: string) => `lf-tab-${id}`;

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
          elementChildren(nodes).find((node) => node.tag === tag);
        const main = tagged(readPageSource(get), "main");
        const root = main && tagged(main.children, "lf-tabs")?.attrs.id === key.id;
        const set = sourceById(get, key.id, key.scope) as SourceElement | undefined;
        return {
          panels: viewChildren(key.children).map((node) => {
            const held = readWork(get, node);
            const items = key.side ? held.all : undefined;
            const first = elementChildren(node.children)[0];
            return {
              id: node.attrs.id ?? "",
              label: node.attrs.label ?? "",
              summary: node.attrs.summary,
              group: node.attrs.group,
              face: first?.tag === "template" ? (first.markup ?? "") : undefined,
              changes: comparisonChanges(get, node).length,
              asked: items && {
                ...tally(items),
                words: items.length === 1 ? (items[0]!.answer?.summary ?? "") : "",
              },
              questions: held.user.length > 0,
            };
          }),
          root: Boolean(root),
          flow:
            key.flowPage ||
            Boolean(root && main?.marks?.["data-lf-layout-shell"] === "views"),
          label:
            (set && inlineText(nameOf(get, set))) ||
            (root ? inlineText(nameOf(get, document)) : ""),
          agent: get(AgentName.atom),
        };
      }),
  ),
  { name: "Tabs.facts" },
);

export function rowFacts(
  { asked, questions, face, summary, group, changes }: TabsPanel,
  { side, agent, matches = 0 }: { side: boolean; agent: string; matches?: number },
) {
  const {
    awaitingUser = 0,
    awaitingAgent = 0,
    open = 0,
    total = 0,
    words = "",
  } = asked ?? {};
  const mine = questions || awaitingUser > 0;
  const answer = total === 1 && !open ? words : "";
  const shown = side && !answer && face === undefined;
  const standing: StatusMark | null = mine
    ? "user"
    : open
      ? "agent"
      : total
        ? "done"
        : null;
  const status = mine
    ? "Waiting on me"
    : awaitingAgent
      ? `Waiting on ${agent}`
      : open
        ? "Open"
        : total
          ? "Answered"
          : "";
  return {
    answer,
    standing,
    status,
    description: [
      side && group && `${group} group`,
      !shown && summary,
      changes && counted(changes, "change"),
      matches && counted(matches, "match", "matches"),
      total > 1 && !mine && !open ? `All ${total} answered` : status,
      mine && !awaitingUser && awaitingAgent && `Waiting on ${agent}`,
      total > 1 && (mine || open) && `${total - open} of ${total} answered`,
      face !== undefined && inlineText(answer),
    ]
      .filter(Boolean)
      .join(". "),
  };
}

export const TabSearch = searchCounts("TabSearch", (ids: readonly string[]) => {
  const slots = new Map(ids.map((id, index) => [id, index]));
  return {
    size: ids.length,
    slotOf(node) {
      for (let at = upFrom(node); at; at = upFrom(at)) {
        const slot = slots.get(at.id);
        if (slot !== undefined) return slot;
      }
      return -1;
    },
  };
});

const StripRef = Html.ref("Tabs.strip", "div");
const BarRef = Html.ref("Tabs.bar", "div");
const TabRef = Html.ref("Tabs.tab", "span");

const drawn = <Node>(ref: Renderer.Ref<Node>) =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    return Option.getOrNull(yield* refs.lookup(ref));
  });

function showTab(tab: HTMLElement, within: Element | null) {
  if (!tab.checkVisibility()) return;
  const heading = tab.parentElement?.querySelector(":scope > .lf-tab-group");
  const including = heading ? document.createRange() : null;
  including?.setStartBefore(heading!);
  including?.setEndAfter(tab);
  scrollIntoView(tab, { including, block: "nearest", within });
}

const flashes = new WeakMap<Element, Animation>();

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
      const top = (box: Element) => box.getBoundingClientRect().top;
      const pastStart = (at: number) => at - top(host) - host.clientTop;
      const head = bar?.checkVisibility() ? bar : strip;
      const headTop =
        switched && !flow && (how === "press" || how === "step") ? top(head) : null;
      // Read before `showTab`, whose own scroll to a tab is no sticking to take back.
      const stuck = headTop !== null && pastStart(headTop) >= 1;
      const pushedUp =
        pastStart(head.getBoundingClientRect().bottom) > host.clientHeight - 1;
      if (switched && how !== "reveal") yield* views.show(panel);
      const tab = yield* drawn(TabRef.at(id));
      if (switched) flashes.get(host)?.cancel();
      if (tab) {
        if (how === "step") Focus.to(tab, "move");
        const inDrawer = strip.matches(":popover-open");
        showTab(tab, how === "step" && !inDrawer ? null : strip);
        const flash =
          how === "reveal" &&
          switched &&
          left &&
          backgroundFlash(tab.querySelector(".lf-tab-btn > .lf-tab-name") ?? tab);
        if (flash) flashes.set(host, flash);
      }
      if (how !== "step" && strip.matches(":popover-open")) strip.hidePopover();
      // Under a stuck head the new panel opens at its start, and the head stays where it
      // was pressed. A landing would keep room above the set and carry the head down. A
      // head the set's end had pushed up must come down for the start to show, so it lands.
      if (stuck && pushedUp) scrollIntoView(host, { block: "start" });
      else if (stuck) {
        const past = pastStart(headTop);
        if (past >= 1) scrollerFor(host).scrollBy({ top: -past, behavior: "instant" });
      }
      if (switched) layoutChanged(host);
      return Component.noop;
    }),
);

export const ShowTab = Command.make(
  "ShowTab",
  { args: { id: Schema.String, focus: Schema.Boolean } },
  ({ id, focus }) =>
    Effect.gen(function* () {
      const strip = yield* drawn(StripRef);
      const tab = yield* drawn(TabRef.at(id));
      if (!strip || !tab) return Component.noop;
      if (focus && strip.parentElement?.contains(document.activeElement))
        Focus.to(tab, "move");
      showTab(tab, strip);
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

export const FollowStrip = Mount.makeStream(
  "FollowTabStrip",
  { args: { side: Schema.Boolean } },
  (strip: HTMLElement, { side }) => {
    const host = strip.parentElement;
    if (!host) return Stream.empty;
    const top = (tab: Element | null) => tab?.getBoundingClientRect().top;
    let height = strip.clientHeight;
    const sizes = observeSize(strip).pipe(
      Stream.map((): Msg | null => {
        if (!side) {
          const wrapped = top(strip.firstElementChild) !== top(strip.lastElementChild);
          return Msg.Wrapped({ wrapped });
        }
        const was = height;
        height = strip.matches(":popover-open") ? 0 : strip.clientHeight;
        if (strip.previousElementSibling?.checkVisibility()) return null;
        const open = strip.querySelector('[aria-selected="true"]');
        const at = top(open)! - top(strip)!;
        return !was || (at >= 0 && at < was) ? Msg.Resized() : null;
      }),
      Stream.filter((message): message is Msg => message !== null),
    );
    return Stream.merge(
      viewsOf(host).reveals.pipe(
        Stream.map(({ id }) => Msg.Opened({ id, how: "reveal" })),
      ),
      Stream.concat(
        Stream.succeed(Msg.DirectionRead({ rtl: host.matches(":dir(rtl)") })),
        sizes,
      ),
    );
  },
);

const TabViewsProps = Schema.Struct({
  facts: Facts,
  side: Schema.Boolean,
  activeView: Schema.NullOr(Schema.String),
  search: SearchCountsSchema,
  children: Schema.optional(SourceNodes),
});
type TabViewsProps = typeof TabViewsProps.Type;

const openIn = (
  { facts, activeView }: Pick<TabViewsProps, "facts" | "activeView">,
  open: string,
) =>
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
): RenderedKeys<Msg> {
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
  const { id, label, face, changes } = panel;
  const matches = search.counts[index] ?? 0;
  const row = rowFacts(panel, { side, agent, matches });
  const underName = face === undefined ? panel.summary : undefined;
  const said = children && { "data-lf-gen": "1", "data-lf-said": "" };
  return h.span
    .key(`tab:${id}`)
    .ref(TabRef.at(id))
    .attrs(
      side
        ? selectableAttributes("tab", undefined, "row")
        : selectableAttributes("tab", "lf-tab-btn"),
    )
    .attrs({
      id: tabId(id),
      "data-lf-carry": id,
      "aria-controls": id,
      "aria-label": face === undefined ? undefined : label,
      "aria-selected": open ? "true" : "false",
      "aria-description": row.description || undefined,
      "data-lf-tab-mark": changes
        ? "changed"
        : matches
          ? search.active === index
            ? "active"
            : "match"
          : undefined,
      tabindex: open ? "0" : "-1",
    })
    .on("click", () => Msg.Opened({ id, how: "press" }))
    .on("focus", () => Msg.Focused({ id }))
    .children(
      h.span
        .class("lf-tab-name")
        .attrs(said ?? {})
        .children(
          face === undefined
            ? label
            : h.span.class("lf-tab-face").prop("innerHTML", face),
        ),
      side &&
        underName !== undefined &&
        h.span
          .class("lf-tab-summary")
          // An answer stands in the summary's place, whose room the row keeps.
          .style({ visibility: row.answer ? "hidden" : undefined })
          .attrs(said ?? {})
          .children(underName),
      row.answer &&
        h.span
          .class("lf-tab-answer")
          .onMount(TitleWhereCut({}))
          .children(renderInline(h, row.answer)),
      row.standing &&
        h.span
          .class("lf-tab-status")
          .attr("aria-hidden", "true")
          .attr("title", row.status)
          .children(statusSvg(h, row.standing)),
    );
};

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
    .attrs(controlAttributes("div", "lf-tabbar"))
    .attr("data-lf-root-header", flow ? "" : undefined)
    .children(
      buttonView(h, "word", "lf-tabbar-toggle", undefined, { key: "toggle" }, (press) =>
        press
          .attrs({
            popovertarget: stripId,
            // Leaf keeps this current as the popover toggles (dom/layer-stack.js).
            "aria-expanded": "false",
            "aria-description": row?.description || undefined,
          })
          .children(
            symbolSvg(h, "sidebar", "lf-tabbar-symbol"),
            panel?.group && h.span.class("lf-tabbar-group").children(panel.group),
            panel?.group &&
              h.span.class("lf-tabbar-sep").attr("aria-hidden", "true").children("·"),
            h.span.class("lf-tabbar-label").children(panel?.label ?? ""),
            row?.standing === "user" &&
              h.span
                .class("lf-tab-status lf-tabbar-question")
                .attr("aria-hidden", "true")
                .children(statusSvg(h, row.standing)),
            panel &&
              h.span.class("lf-tabbar-count").children(`${at + 1}/${panels.length}`),
            symbolSvg(h, "down", "lf-tabbar-chevron"),
          ),
      ),
      panels.length > 1 &&
        steps.map(([action, by]) =>
          buttonView(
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
      wrapped: false,
      walked: null,
    }).run(
      OpenPanel.make({
        id: openIn($.props, ""),
        from: "",
        how: "arrival",
        flow: false,
      }),
    ),
  // A tab drawn again for a panel a revision brings back is no new step.
  onPropsChange: (props, previous) =>
    props.facts === previous.facts ? undefined : Msg.Revised(),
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
    Wrapped: ($, { wrapped }) => $.evolve({ wrapped }),
    DirectionRead: ($, { rtl }) => $.evolve({ rtl }),
    Resized: ($) =>
      $.run(
        HideDrawer.make(),
        ShowTab.make({ id: openIn($.props, $.model.open), focus: false }),
      ),
    Revised: ($) => {
      const { walked } = $.model;
      return walked && !$.props.facts.panels.some((panel) => panel.id === walked.id)
        ? $.evolve({ walked: null })
        : $.model;
    },
  },
  view: (h, model) => {
    const { facts, side, children } = h.props;
    const { panels, flow, root, label } = facts;
    const open = openIn(h.props, model.open);
    const { walked } = model;
    const stripId = h.id("strip");

    const tabs = (keys: WidgetKeys) =>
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

    const column = (keys: WidgetKeys) => {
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

    const strip = withKeys(h, tabKeys(h.props, model, open), (keys) =>
      ReadingRegions(h, {
        key: side ? "column" : "row",
        view: ({ region }) => {
          const list = keys
            .control(keys.scope(side ? region(h.div, { name: "list" }) : h.div))
            .ref(StripRef)
            .attrs(
              controlAttributes("div", side ? "lf-tabstrip lf-popover" : "lf-tabstrip"),
            )
            .attrs({
              id: side ? stripId : undefined,
              role: "tablist",
              "aria-label": label || undefined,
              "data-lf-top-level-views": root ? "" : undefined,
              "data-lf-one-mark": side
                ? undefined
                : '[aria-selected="true"] > .lf-tab-name',
            })
            .onMount(FollowStrip({ side }));
          return side
            ? list
                .attr("popover", "auto")
                .attr("aria-orientation", "vertical")
                .on("toggle", ({ open }) => Msg.DrawerChanged({ open }))
                .children(
                  model.drawerOpen &&
                    h.div
                      .key("shade")
                      .class("lf-tabstrip-shade")
                      .attr("aria-hidden", "true")
                      .on("click", Msg.LeftDrawer()),
                  column(keys),
                )
            : list
                .attr("data-lf-root-header", flow && !model.wrapped ? "" : undefined)
                .attr("data-lf-wrapped", model.wrapped ? "" : undefined)
                .children(tabs(keys));
        },
      }),
    );

    return contents(h, [
      side && Bar(h, h.props, open, stripId),
      strip,
      ...(children?.map((child) => {
        if (!isViewElement(child)) return renderSource(h, child);
        const { id = "", label = "", ...attrs } = child.attrs;
        const panel = tabPanelAttrs(id, label);
        return renderSource(h, child, {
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
  return h
    .el("lf-tabs")
    .attrs({
      id,
      "data-lf-gen": "1",
      "data-lf-views": "",
      "data-lf-focus-face": "over",
    })
    .children(
      TabViews(h, {
        key: id,
        props: {
          facts: {
            panels,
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

const TabsRoot = Renderer.ref<HTMLElement>("Tabs.root");
const HostMessage = UiSchema.TaggedEnum({ Asked: { tab: Schema.String } });

/** Opens the panel another widget asks for (`--set`). */
const ShowPanel = Command.make(
  "ShowPanel",
  { args: { tab: Schema.String } },
  ({ tab }) =>
    Effect.gen(function* () {
      const host = yield* drawn(TabsRoot);
      const views = host && viewsOf(host);
      const panel = views?.members.find(({ id }) => id === tab);
      if (views && panel) yield* views.show(panel);
      return Component.noop;
    }),
);

export const Tabs = Html.component({
  name: "Tabs",
  props: Schema.Struct(widgetProps),
  model: Schema.Null,
  message: HostMessage,
  reads: {
    leaf: {
      provider: Leaf,
      optional: true,
      onChange: (ask) =>
        ask?._tag === "Invoke" && ask.command === "--set"
          ? HostMessage.Asked({ tab: ask.value })
          : undefined,
    },
    facts: {
      provider: TabFacts,
      select: (_, { id, scope, attrs, children }) => ({
        id: id ?? "",
        scope: scope || undefined,
        side: attrs.list === "side",
        flowPage: attrs.flow === "page",
        children,
      }),
    },
    search: {
      provider: TabSearch,
      select: (_, { children }) =>
        viewChildren(children).map((panel) => panel.attrs.id ?? ""),
    },
  },
}).make({
  init: () => null,
  update: { Asked: ($, { tab }) => $.run(ShowPanel.make({ tab })) },
  view: (h) =>
    renderHost(h, (host) =>
      host
        .ref(TabsRoot)
        .attr("data-lf-focus-face", "over")
        .children(
          Tell(h, {
            key: "choice",
            props: {
              outputs: {
                choice: {
                  value: openIn(
                    { facts: h.reads.facts, activeView: h.props.activeView ?? null },
                    "",
                  ),
                  options: h.reads.facts.panels.map(({ id, label }) => ({
                    value: id,
                    label,
                  })),
                  disabled: false,
                },
              },
            },
          }),
          TabViews(h, {
            key: "views",
            props: {
              facts: h.reads.facts,
              side: h.props.attrs.list === "side",
              activeView: h.props.activeView ?? null,
              search: h.reads.search,
              children: h.props.children ?? [],
            },
          }),
        ),
    ),
});

export default Tabs satisfies WidgetComponent;
