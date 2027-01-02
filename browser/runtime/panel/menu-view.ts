/* The Leaf menu and its search matches, as the floating panel draws them (panel/menu.js):
   the page's status, which the head holds at the lines it first took (`MenuStatus`), over
   a bar of tools and the rows. Every row is one press across the panel, naming what it
   leads to with its end's facts beside it, and carries what its press says. A row the menu
   holds after its item left offer stands disabled. While the menu's search holds the
   field, the rows are its options. */
import { Html, Mount, Effect, Schema, UiSchema } from "/vendor/effect-ui.js";
import { wordsText } from "../base/voice.js";
import { KeySequence, neutralSteps } from "../dom/keyboard/key-sequence.js";
import { keepsFocus } from "../lib/effect-helpers.js";
import { actionName, actionSvg, symbolSvg } from "../shared/symbols.js";
import { buttonAttributes } from "../lib/controls.js";
import { renderInline, type Inline } from "../lib/inline.js";
import { tooltip } from "../lib/tooltip.js";
import type { createMenu } from "./menu.js";
import { menuRow } from "./menu-row.js";
import { PanelEvents } from "./panel-events.js";
import {
  holdsSearch,
  ListboxRef,
  optionAttrs,
  PanelRowRef,
  walkRow,
  statusNodes,
  StatusWord,
} from "./panel-helpers.js";

const MenuLines = Schema.Struct({
  summary: Schema.Number,
  explain: Schema.Number,
});
/** A row of the menu, or the rule between two parts of it, which has no label. */
export type MenuItem = Readonly<{
  key: string;
  label?: Inline;
  note?: string | null;
  /** The action whose symbol and word it wears in the bar of tools, where it stands there. */
  tool?: string | undefined;
  /** The words at its end, and the keys that run it from where focus stands. */
  value?: string | null | undefined;
  keys?: readonly string[];
  /** Whether errors wait unseen behind it. */
  dot?: boolean;
  /** Whether it opens a list over the menu. */
  opens?: boolean;
  urgent?: boolean;
  disabled?: boolean;
  command?: string | null;
  press?: PanelEvents;
}>;
type MenuViewProps = ReturnType<ReturnType<typeof createMenu>["menu"]>;

const MenuStatusMessage = UiSchema.TaggedEnum({ HeldLines: MenuLines.fields });

const measureMenuLines = (state: HTMLElement, part: "summary" | "explain") => {
  const line = state.querySelector(`.lf-fp-${part}`);
  if (!line) return 0;
  const lineHeight = Number.parseFloat(getComputedStyle(line).lineHeight);
  return lineHeight > 0
    ? Math.round(line.getBoundingClientRect().height / lineHeight)
    : 0;
};

// Measures the lines each part of the head takes as it first draws.
export const HoldMenuLines = Mount.make(
  "FloatingPanel.holdMenuLines",
  {},
  (state: HTMLElement) =>
    Effect.sync(() =>
      MenuStatusMessage.HeldLines({
        summary: measureMenuLines(state, "summary"),
        explain: measureMenuLines(state, "explain"),
      }),
    ),
);

const statePart = <Msg>(
  h: Html.H<Msg>,
  name: "summary" | "explain",
  words: readonly StatusWord[],
  held: { readonly summary: number; readonly explain: number } | null,
  speaker: string | null = null,
  step = "",
) => {
  const show = held ? held[name] > 0 : words.length > 0;
  if (!show) return null;
  const base = h.span.key(`${name}:${step}`).class(`lf-fp-${name}`);
  return (held ? base.style({ "--lines": String(held[name]) }) : base).children(
    speaker === null ? null : [h.span.class("lf-fp-speaker").children(speaker), " "],
    statusNodes(h, words),
  );
};

// The menu's head, which says the page's status: Leaf's mark in the status's tone, then
// the agent's name before words of its own, as a message's head has it, and their age.
// The words wear the face and sheen the comment field gives them, which the menu's
// search stands in place of. Without these the line reads as the first of the menu's
// rows, whose type it shares. Leaf's words need no name, since they say who they are
// about. While the menu stands open, a status
// that re-wraps to more lines, or fewer, would move the head's words or the rows under
// it. So the head measures the lines each of its parts takes as it is first drawn, and
// keeps those lines while it is drawn.
// A later status re-wraps inside them, ending in an ellipsis where it runs past them.
// Each opening draws its view afresh (panel-view.ts, `stageView`), and the menu's
// search draws no head, so the next opening, or the menu back from its search, measures
// the status it then shows. Rejected: holding the head's height and scrolling what runs
// past it, which still moves the words a re-wrap carries across its edge.
export const MenuStatus = Html.component({
  name: "MenuStatus",
  props: Schema.Struct({
    tone: Schema.String,
    speaker: Schema.NullOr(Schema.String),
    summary: Schema.Array(StatusWord),
    age: Schema.String,
    explain: Schema.Array(StatusWord),
  }),
  model: Schema.NullOr(MenuLines),
  message: MenuStatusMessage,
}).make({
  init: () => null,
  update: { HeldLines: ($, { summary, explain }) => $.model ?? { summary, explain } },
  view: (h, held) => {
    const { tone, speaker, summary, age, explain } = h.props;
    const state = h.div
      .class("lf-fp-state")
      .attr("data-lf-held-lines", held !== null ? "" : undefined)
      .attr("data-lf-tone", tone || undefined)
      .children(
        symbolSvg(h, "leaf", "lf-fp-status-mark"),
        // Each step of the agent's work is drawn anew, so the sheen passes over it once.
        statePart(
          h,
          "summary",
          summary,
          held,
          speaker,
          tone === "working" ? wordsText(summary) : "",
        ),
        age ? h.span.key("age").class("lf-fp-value").children(age) : null,
        statePart(h, "explain", explain, held),
      );
    return held === null ? state.onMount(HoldMenuLines()) : state;
  },
});

const itemView = <Msg>(
  h: Html.H<Msg | PanelEvents>,
  item: MenuItem,
  combobox: boolean,
  selectedKey: string | null,
  stop: string | null,
) => {
  const { key, label, note, value, keys, press, tool, disabled = false } = item;
  if (label === undefined)
    return h.hr
      .key(key)
      .class("lf-fp-rule")
      .attr("role", combobox ? "none" : undefined);
  const caps = keys?.length ? KeySequence(h, neutralSteps(keys)) : null;
  const row = (
    tool === undefined
      ? menuRow(
          h,
          [
            renderInline(h, label),
            ...(note ? [" ", h.span.class("lf-fp-note").children(note)] : []),
            item.dot === undefined
              ? null
              : h.span
                  .class("lf-fp-error-dot")
                  .attr("aria-hidden", "true")
                  .attr("data-lf-shown", item.dot ? "" : undefined),
          ],
          [
            value ? h.span.class("lf-fp-value").children(value) : null,
            caps,
            item.opens ? symbolSvg(h, "next", "lf-fp-chevron") : null,
          ],
        )
      : h.button
          .attrs(buttonAttributes("row", "lf-fp-item lf-fp-tool"))
          .children(
            actionSvg(h, tool, "lf-fp-tool-symbol"),
            actionName(tool),
            h.span.class("lf-fp-tool-key").children(caps),
          )
  )
    .ref(PanelRowRef.at(key))
    .attrs(optionAttrs(combobox, combobox && key === selectedKey, disabled))
    .on("mousedown", () => undefined, holdsSearch(combobox))
    .attrs({
      ...(disabled ? {} : walkRow(key, key === stop)),
      "data-lf-row": key,
      "data-lf-command": item.command ?? undefined,
      "data-lf-urgent": item.urgent ? "" : undefined,
      "data-lf-opens": item.opens ? "" : undefined,
    })
    .disabled(disabled);
  return tooltip(h, press ? row.on("click", press) : row, { key, side: "inline-end" });
};

export const menuWalkStops = ({ rows }: MenuViewProps): string[] =>
  rows.filter((row) => row.label !== undefined && !row.disabled).map(({ key }) => key);

export const menuView = <Msg>(
  h: Html.H<Msg | PanelEvents>,
  { status, rows, empty }: MenuViewProps,
  {
    combobox = false,
    selectedKey = null as string | null,
    stop = null as string | null,
  } = {},
) => {
  const draw = (item: MenuItem) => itemView(h, item, combobox, selectedKey, stop);
  const tools = rows.filter(({ tool }) => tool !== undefined);
  const items = [
    tools.length
      ? h.div
          .key("tools")
          .class("lf-fp-tools")
          .attr("data-lf-joined", "")
          .attr("role", "group")
          .attr("aria-label", "Tools")
          .children(tools.map(draw))
      : null,
    ...rows.filter(({ tool }) => tool === undefined).map(draw),
  ];
  return h.div.class("lf-fp-menu").children(
    status ? MenuStatus(h, { key: "state", props: status }) : null,
    empty ? h.p.key("empty").class("lf-rows-empty").children("Nothing matches.") : null,
    combobox
      ? h.div
          .key("options")
          .ref(ListboxRef)
          .class("lf-fp-menu-rows")
          .attr("role", "listbox")
          .attr("aria-label", "Menu")
          .on("mousedown", () => undefined, keepsFocus)
          .children(items)
      : items,
  );
};
