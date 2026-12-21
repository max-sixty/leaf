/* The Leaf menu, its search matches, and its group subviews (Navigate, Annotations), as
   the floating panel draws them (panel/menu.js): the page's status, which the head holds
   at the lines it first took (`MenuStatus`), over the rows. Every row is one press across
   the panel, naming what it leads to with its end's facts beside it, and carries what its
   press says; a copy shortcut copies where the press lands instead (`WatchCopy`,
   transport/copy-control.ts). A row the menu holds after its item left offer stands
   disabled. While the menu's search holds the field, the rows are its options. */
import { Html, Mount, Effect, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  KeySequence,
  keySequenceModel,
  neutralSteps,
} from "../dom/keyboard/key-sequence.js";
import { actionSvg, iconSvg } from "../lib/icon-paths.js";
import { drawInline, type Inline } from "../lib/inline.js";
import { tooltip } from "../lib/tooltip.js";
import { capitalized } from "../lib/words.js";
import { WatchCopy } from "../transport/copy-control.js";
import type { createMenu } from "./menu.js";
import { menuRow } from "./menu-row.js";
import { PanelEvents } from "./panel-events.js";
import {
  holdsSearch,
  keepsFocus,
  ListboxRef,
  optionAttrs,
  PanelRowRef,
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
  /** What its tooltip adds, and what it copies, under the name its notice says. */
  detail?: string | null;
  copies?: Readonly<{ words: string; name: string }>;
  press?: PanelEvents;
}>;
type MenuViewProps = ReturnType<ReturnType<typeof createMenu>["menu" | "group"]>;

const MenuStatusMessage = UiSchema.TaggedEnum({ HeldLines: MenuLines.fields });

const measureMenuLines = (state: HTMLElement, part: "summary" | "explain") => {
  const line = state.querySelector(`.lf-fp-${part}`);
  if (!line) return 0;
  const lineHeight = Number.parseFloat(getComputedStyle(line).lineHeight);
  return lineHeight > 0
    ? Math.round(line.getBoundingClientRect().height / lineHeight)
    : 0;
};

// Measures the lines each part of the head takes as it first draws a real status.
const HoldMenuLines = Mount.make(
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
) => {
  const show = held ? held[name] > 0 : words.length > 0;
  if (!show) return null;
  const base = h.span.key(name).class(`lf-fp-${name}`);
  return (held ? base.style({ "--lines": String(held[name]) }) : base).children(
    statusNodes(h, words),
  );
};

// The menu's head, which says the page's status. While the menu stands open, a status
// that re-wraps to more lines, or fewer, would move the head's words or the rows under
// it. So the head measures the lines each of its parts takes once the first real
// status arrives (Connecting… is not yet one), and keeps those lines while it is drawn.
// A later status re-wraps inside them, ending in an ellipsis where it runs past them.
// Each opening draws its view afresh (panel-view.ts, `stageView`), and the menu's
// search draws no head, so the next opening, or the menu back from its search, measures
// the status it then shows. Rejected: holding the head's height and scrolling what runs
// past it, which still moves the words a re-wrap carries across its edge.
export const MenuStatus = Html.component({
  name: "MenuStatus",
  props: Schema.Struct({
    summary: Schema.Array(StatusWord),
    explain: Schema.Array(StatusWord),
    ready: Schema.optional(Schema.Boolean),
  }),
  model: Schema.NullOr(MenuLines),
  message: MenuStatusMessage,
}).make({
  init: () => null,
  update: { HeldLines: ($, { summary, explain }) => $.model ?? { summary, explain } },
  view: (h, held) => {
    const { summary, explain, ready } = h.props;
    const state = h.div
      .class("lf-fp-state")
      .attr("data-lf-held-lines", held !== null ? "" : undefined)
      .children(
        statePart(h, "summary", summary, held),
        statePart(h, "explain", explain, held),
      );
    return ready && held === null ? state.onMount(HoldMenuLines()) : state;
  },
});


const itemView = <Msg>(
  h: Html.H<Msg>,
  item: MenuItem,
  onEvent: (event: PanelEvents) => Msg,
  combobox: boolean,
  selectedKey: string | null,
) => {
  const { key, label, note, value, keys, copies, press, disabled = false } = item;
  if (label === undefined)
    return h.hr
      .key(key)
      .class("lf-fp-rule")
      .attr("role", combobox ? "none" : undefined);
  const row = menuRow(
    h,
    [
      drawInline(h, label),
      note ? h.span.class("lf-fp-note").children(note) : null,
      item.dot === undefined
        ? null
        : h.span
            .class("lf-fp-error-dot")
            .attr("aria-hidden", "true")
            .attr("data-lf-shown", item.dot ? "" : undefined),
    ],
    [
      value ? h.span.class("lf-fp-value").children(value) : null,
      keys?.length ? KeySequence(h, keySequenceModel(neutralSteps(keys))) : null,
      item.opens ? iconSvg(h, "next", "lf-fp-chevron") : null,
      copies ? actionSvg(h, "copy", "lf-fp-copy-icon") : null,
    ],
  )
    .ref(PanelRowRef.at(key))
    .attrs(optionAttrs(combobox, combobox && key === selectedKey, disabled))
    .on("mousedown", () => undefined, holdsSearch(combobox))
    .attrs({
      "data-lf-walk-key": disabled ? undefined : key,
      "data-lf-row": key,
      "data-lf-command": item.command ?? undefined,
      "data-lf-urgent": item.urgent ? "" : undefined,
      "data-lf-opens": item.opens ? "" : undefined,
    })
    .disabled(disabled);
  return tooltip(
    h,
    copies
      ? row.onMount(
          WatchCopy({
            value: copies.words,
            success: `${capitalized(copies.name)} copied`,
            error: `${capitalized(copies.name)} not copied · select it to copy`,
          }).pipe(
            Mount.map((outcome) =>
              onEvent(
                outcome === "copied" ? PanelEvents.Copied() : PanelEvents.CopyRefused(),
              ),
            ),
          ),
        )
      : press
        ? row.on("click", onEvent(press))
        : row,
    { key, side: "inline-end", detail: [item.detail ?? null] },
  );
};

export const menuWalkStops = ({ rows }: MenuViewProps): string[] =>
  rows.filter((row) => row.label !== undefined && !row.disabled).map(({ key }) => key);

export const menuView = <Msg>(
  h: Html.H<Msg>,
  { status, rows, empty }: MenuViewProps,
  onEvent: (event: PanelEvents) => Msg,
  { combobox = false, selectedKey = null as string | null } = {},
) => {
  const items = rows.map((item) => itemView(h, item, onEvent, combobox, selectedKey));
  return h.div.class("lf-fp-menu").children(
    status ? MenuStatus(h, { key: "state", props: status }) : null,
    empty
      ? h.p
          .key("empty")
          .class("lf-rows-empty")
          .children("No row, thread or version matches.")
      : null,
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
