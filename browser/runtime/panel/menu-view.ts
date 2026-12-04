/* The leaf's menu, its search matches, and its group subviews (Navigate, Annotations),
   a view of the floating panel (panel/floating-panel.js, `VIEWS`).

   A stateless Effect UI view (`menuView`) rendered directly inside `FloatingPanelView`
   (`panel/panel-view.ts`). Its props carry:
   - `status`: the page's status summary and explanation lines for the root menu, with
     `heldLines` once `HoldMenuLines` has locked the line counts of the first real status
     for this opening; null on search results and group subviews.
   - `rows`: the ordered, keyed menu rows (`errors`, `group`, `control`, `copy`,
     `thread`, `version`, `rule`), already seated by `floating-panel.js` for the root
     menu so rows that leave while the menu stands stay disabled in place.
   - `searchQuery`: non-null when showing menu search results, which shows the empty
     match line when `rows` is empty, followed by the rule and "Search commands for …".
   - `observeFeedback`: exposure observer for agent status sentences (`ObserveFeedback`). */
import { Effect, Html, Mount, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  KeySequence,
  keySequenceModel,
  neutralSteps,
} from "../dom/keyboard/key-sequence.js";
import { iconSvg } from "../lib/icon-paths.js";
import { CopyMenuRow, menuRow } from "./menu-row.js";
import {
  ObserveFeedbackFnSchema,
  PanelRowRef,
  statusNodes,
  StatusWord,
  type ObserveFeedbackFn,
} from "./panel-helpers.js";

const MenuLines = Schema.Struct({
  summary: Schema.Number,
  explain: Schema.Number,
});

const MenuStatusProps = Schema.Struct({
  summary: Schema.Array(StatusWord),
  explain: Schema.Array(StatusWord),
  heldLines: Schema.NullOr(MenuLines),
  ready: Schema.optional(Schema.Boolean),
});

export const MenuRowItem = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("rule"),
    key: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("errors"),
    key: Schema.String,
    count: Schema.Number,
    unseen: Schema.Boolean,
    disabled: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("group"),
    key: Schema.String,
    name: Schema.String,
    label: Schema.String,
    value: Schema.String,
    disabled: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("copy"),
    key: Schema.String,
    row: Schema.String,
    label: Schema.String,
    copies: Schema.String,
    disabled: Schema.Boolean,
    title: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("control"),
    key: Schema.String,
    row: Schema.String,
    label: Schema.String,
    value: Schema.String,
    shortcut: Schema.Array(Schema.String),
    command: Schema.NullOr(Schema.String),
    urgent: Schema.Boolean,
    disabled: Schema.Boolean,
    opens: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal("thread"),
    key: Schema.String,
    threadKey: Schema.String,
    name: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("version"),
    key: Schema.String,
    version: Schema.NullOr(Schema.Number),
    current: Schema.Boolean,
    active: Schema.Boolean,
    name: Schema.String,
    note: Schema.NullOr(Schema.String),
  }),
]);
export type MenuRowItem = typeof MenuRowItem.Type;

export const MenuViewProps = Schema.Struct({
  status: Schema.NullOr(MenuStatusProps),
  rows: Schema.Array(MenuRowItem),
  searchQuery: Schema.NullOr(Schema.String),
  observeFeedback: Schema.NullOr(ObserveFeedbackFnSchema),
});
export type MenuViewProps = typeof MenuViewProps.Type;

const VersionShow = {
  version: Schema.NullOr(Schema.Number),
  current: Schema.Boolean,
  active: Schema.Boolean,
};

export const MenuViewEvents = UiSchema.TaggedEnum({
  PressedErrors: {},
  PressedGroup: { name: Schema.String },
  PressedControl: { key: Schema.String },
  Copied: {},
  CopyRefused: {},
  PressedThread: { key: Schema.String },
  PressedVersion: VersionShow,
  PressedFindCommands: { query: Schema.String },
  HeldLines: { summary: Schema.Number, explain: Schema.Number },
});
export type MenuViewEvents = (typeof MenuViewEvents)["Type"];

const measureMenuLines = (state: HTMLElement, part: "summary" | "explain") => {
  const line = state.querySelector(`.lf-fp-${part}`);
  if (!line) return 0;
  const lineHeight = Number.parseFloat(getComputedStyle(line).lineHeight);
  return lineHeight > 0
    ? Math.round(line.getBoundingClientRect().height / lineHeight)
    : 0;
};

// The menu grows upward from the row, so a status re-wrapping the head would carry
// every row above up or down under the reader. Mounted once the first real status
// arrives for this opening (`ready && heldLines === null`) to measure each head part's
// lines and report them so the opening locks `--lines` for the rest of its stay.
const HoldMenuLines = Mount.make(
  "FloatingPanel.holdMenuLines",
  {},
  (state: HTMLElement) =>
    Effect.sync(() =>
      MenuViewEvents.HeldLines({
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
  observe: ObserveFeedbackFn | null,
) => {
  const show = held ? held[name] > 0 : words.length > 0;
  if (!show) return null;
  const base = h.span.key(name).class(`lf-fp-${name}`);
  return (held ? base.style({ "--lines": String(held[name]) }) : base).children(
    statusNodes(h, words, observe),
  );
};

const renderRow = <Msg>(
  h: Html.H<Msg>,
  item: MenuRowItem,
  onEvent: (event: MenuViewEvents) => Msg,
  combobox: boolean,
  selectedKey: string | null,
) => {
  const selected = combobox && item.key === selectedKey;
  const optionAttrs = (disabled = false) =>
    combobox
      ? {
          role: "option",
          ...(disabled
            ? {}
            : {
                "aria-selected": String(selected),
                "data-lf-selected": String(selected),
              }),
        }
      : {};
  switch (item.kind) {
    case "rule":
      return h.hr
        .key(item.key)
        .class("lf-fp-rule")
        .attr("role", combobox ? "none" : undefined);
    case "errors":
      return menuRow(
        h,
        [
          "Errors",
          h.span
            .class("lf-fp-error-dot")
            .attr("aria-hidden", "true")
            .attr("data-lf-shown", item.unseen ? "" : undefined),
        ],
        [
          h.span.class("lf-fp-value").children(String(item.count)),
          iconSvg(h, "next", "lf-fp-chevron"),
        ],
      )
        .key(item.key)
        .ref(PanelRowRef.at(item.key))
        .attrs(optionAttrs(item.disabled))
        .attr("data-lf-walk-key", item.disabled ? undefined : item.key)
        .attr("data-lf-row", "errors")
        .attr("data-lf-opens", "")
        .disabled(item.disabled)
        .on("click", onEvent(MenuViewEvents.PressedErrors()));
    case "group":
      return menuRow(h, item.label, [
        item.value ? h.span.class("lf-fp-value").children(item.value) : null,
        iconSvg(h, "next", "lf-fp-chevron"),
      ])
        .key(item.key)
        .ref(PanelRowRef.at(item.key))
        .attrs(optionAttrs(item.disabled))
        .attr("data-lf-walk-key", item.disabled ? undefined : item.key)
        .attr("data-lf-row", `group:${item.name}`)
        .attr("data-lf-opens", "")
        .disabled(item.disabled)
        .on("click", onEvent(MenuViewEvents.PressedGroup({ name: item.name })));
    case "copy":
      return CopyMenuRow(h, {
        key: item.key,
        row: item.row,
        label: item.label,
        copies: item.copies,
        disabled: item.disabled,
        title: item.title,
        combobox,
        selected,
        onCopy: onEvent(MenuViewEvents.Copied()),
        onError: onEvent(MenuViewEvents.CopyRefused()),
      });
    case "control":
      return menuRow(h, item.label, [
        item.value ? h.span.class("lf-fp-value").children(item.value) : null,
        item.shortcut.length
          ? KeySequence(h, keySequenceModel(neutralSteps(item.shortcut)))
          : null,
        item.opens ? iconSvg(h, "next", "lf-fp-chevron") : null,
      ])
        .key(item.key)
        .ref(PanelRowRef.at(item.key))
        .attrs(optionAttrs(item.disabled))
        .attr("data-lf-walk-key", item.disabled ? undefined : item.key)
        .attr("data-lf-row", item.row)
        .attr("data-lf-command", item.command ?? undefined)
        .attr("data-lf-urgent", item.urgent ? "" : undefined)
        .attr("data-lf-opens", item.opens ? "" : undefined)
        .disabled(item.disabled)
        .on("click", onEvent(MenuViewEvents.PressedControl({ key: item.row })));
    case "thread":
      return menuRow(h, item.name, h.span.class("lf-fp-value").children("Thread"))
        .key(item.key)
        .ref(PanelRowRef.at(item.key))
        .attrs(optionAttrs())
        .attr("data-lf-walk-key", item.key)
        .attr("data-lf-row", `thread:${item.threadKey}`)
        .on("click", onEvent(MenuViewEvents.PressedThread({ key: item.threadKey })));
    case "version":
      return menuRow(
        h,
        item.note
          ? [item.name, h.span.class("lf-fp-note").children(item.note)]
          : item.name,
        h.span.class("lf-fp-value").children("Version"),
      )
        .key(item.key)
        .ref(PanelRowRef.at(item.key))
        .attrs(optionAttrs())
        .attr("data-lf-walk-key", item.key)
        .prop("lfPreview", item.note ? () => ({ detail: [item.note] }) : null)
        .on(
          "click",
          onEvent(
            MenuViewEvents.PressedVersion({
              version: item.version,
              current: item.current,
              active: item.active,
            }),
          ),
        );
  }
};

const isMenuWalkRow = (item: MenuRowItem) =>
  item.kind !== "rule" && !("disabled" in item && item.disabled);

export const menuWalkStops = ({ rows, searchQuery }: MenuViewProps): string[] => {
  const stops = rows.filter(isMenuWalkRow).map((row) => row.key);
  if (searchQuery !== null) stops.push("find-commands");
  return stops;
};

export const menuView = <Msg>(
  h: Html.H<Msg>,
  { status, rows, searchQuery, observeFeedback }: MenuViewProps,
  onEvent: (event: MenuViewEvents) => Msg,
  selection?: { readonly combobox: boolean; readonly selectedKey: string | null },
) => {
  const combobox = Boolean(selection?.combobox);
  const selectedKey = selection?.selectedKey ?? null;
  const statusEl = status
    ? (() => {
        const state = h.div
          .key("state")
          .class("lf-fp-state")
          .attr("data-lf-held-lines", status.heldLines !== null ? "" : undefined)
          .children(
            statePart(h, "summary", status.summary, status.heldLines, observeFeedback),
            statePart(h, "explain", status.explain, status.heldLines, observeFeedback),
          );
        return status.ready && status.heldLines === null
          ? state.onMount(Mount.map(HoldMenuLines(), onEvent))
          : state;
      })()
    : null;
  const emptyEl =
    searchQuery !== null && rows.length === 0
      ? h.p
          .key("empty")
          .class("lf-rows-empty")
          .children("No row, thread or version matches.")
      : null;
  const findSelected = combobox && selectedKey === "find-commands";
  const rowNodes = [
    ...rows.map((item) => renderRow(h, item, onEvent, combobox, selectedKey)),
    searchQuery !== null
      ? h.hr
          .key("find-rule")
          .class("lf-fp-rule")
          .attr("role", combobox ? "none" : undefined)
      : null,
    searchQuery !== null
      ? menuRow(h, `Search commands for “${searchQuery}”`)
          .key("find-commands")
          .ref(PanelRowRef.at("find-commands"))
          .attr("role", combobox ? "option" : undefined)
          .attr(
            "aria-selected",
            combobox ? (findSelected ? "true" : "false") : undefined,
          )
          .attr(
            "data-lf-selected",
            combobox ? (findSelected ? "true" : "false") : undefined,
          )
          .attr("data-lf-walk-key", "find-commands")
          .on(
            "click",
            onEvent(MenuViewEvents.PressedFindCommands({ query: searchQuery })),
          )
      : null,
  ];
  return h.div
    .class("lf-fp-menu")
    .children(
      statusEl,
      emptyEl,
      combobox
        ? h.div
            .key("options")
            .class("lf-fp-menu-rows")
            .attr("role", "listbox")
            .attr("aria-label", "Menu")
            .children(rowNodes)
        : rowNodes,
    );
};
