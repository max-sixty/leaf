/* The Leaf menu, its search matches, and its group subviews (Navigate, Annotations),
   a view of the floating panel (panel/floating-panel.js, `VIEWS`).

   A stateless Effect UI view (`menuView`) rendered directly inside `FloatingPanelView`
   (`panel/panel-view.ts`), whose head is a component of its own (`MenuStatus`), since it
   holds the lines it first took. Its props carry:
   - `status`: the page's status summary and explanation lines for the root menu, which
     the head draws; null on search results and group subviews.
   - `rows`: the ordered, keyed menu rows (`errors`, `group`, `control`, `copy`,
     `thread`, `version`, `rule`), already seated by `menuSeatsAtom` (menu-controller.js) for the root
     menu so rows that leave while the menu stands stay disabled in place.
   - `searchQuery`: non-null when showing menu search results, which shows the empty
     match line when `rows` is empty, followed by the rule and "Search commands for …".
   - `observeFeedback`: exposure observer for the agent's status lines (`ObserveFeedback`). */
import { Effect, Html, Mount, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  KeySequence,
  keySequenceModel,
  neutralSteps,
} from "../dom/keyboard/key-sequence.js";
import { iconSvg } from "../lib/icon-paths.js";
import { drawInline, InlineSchema } from "../lib/inline.js";
import { CopyMenuRow, menuRow } from "./menu-row.js";
import {
  holdsSearch,
  keepsFocus,
  ListboxRef,
  ObserveFeedbackFnSchema,
  optionAttrs,
  PanelRowRef,
  statusNodes,
  StatusWord,
  type ObserveFeedbackFn,
} from "./panel-helpers.js";
import { tooltip } from "../lib/tooltip.js";

const MenuLines = Schema.Struct({
  summary: Schema.Number,
  explain: Schema.Number,
});

const MenuStatusProps = Schema.Struct({
  summary: Schema.Array(StatusWord),
  explain: Schema.Array(StatusWord),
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
    name: InlineSchema,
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
  // A press of a row of the page's controls, by a click or by the key that pressed it
  // from the menu's search (`binding`).
  PressedControl: { key: Schema.String, binding: Schema.NullOr(Schema.String) },
  Copied: {},
  CopyRefused: {},
  PressedThread: { key: Schema.String },
  PressedVersion: VersionShow,
  PressedFindCommands: { query: Schema.String },
});
export type MenuViewEvents = (typeof MenuViewEvents)["Type"];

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
  observe: ObserveFeedbackFn | null,
) => {
  const show = held ? held[name] > 0 : words.length > 0;
  if (!show) return null;
  const base = h.span.key(name).class(`lf-fp-${name}`);
  return (held ? base.style({ "--lines": String(held[name]) }) : base).children(
    statusNodes(h, words, observe),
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
    ...MenuStatusProps.fields,
    observeFeedback: Schema.NullOr(ObserveFeedbackFnSchema),
  }),
  model: Schema.NullOr(MenuLines),
  message: MenuStatusMessage,
}).make({
  init: () => null,
  update: { HeldLines: ($, { summary, explain }) => $.model ?? { summary, explain } },
  view: (h, held) => {
    const { summary, explain, ready, observeFeedback } = h.props;
    const state = h.div
      .class("lf-fp-state")
      .attr("data-lf-held-lines", held !== null ? "" : undefined)
      .children(
        statePart(h, "summary", summary, held, observeFeedback),
        statePart(h, "explain", explain, held, observeFeedback),
      );
    return ready && held === null ? state.onMount(HoldMenuLines()) : state;
  },
});

const renderRow = <Msg>(
  h: Html.H<Msg>,
  item: MenuRowItem,
  onEvent: (event: MenuViewEvents) => Msg,
  combobox: boolean,
  selectedKey: string | null,
) => {
  const selected = combobox && item.key === selectedKey;
  const option = (disabled = false) => optionAttrs(combobox, selected, disabled);
  switch (item.kind) {
    case "rule":
      return h.hr
        .key(item.key)
        .class("lf-fp-rule")
        .attr("role", combobox ? "none" : undefined);
    case "errors":
      return tooltip(
        h,
        menuRow(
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
          .ref(PanelRowRef.at(item.key))
          .attrs(option(item.disabled))
          .on("mousedown", () => undefined, holdsSearch(combobox))
          .attr("data-lf-walk-key", item.disabled ? undefined : item.key)
          .attr("data-lf-row", "errors")
          .attr("data-lf-opens", "")
          .disabled(item.disabled)
          .on("click", onEvent(MenuViewEvents.PressedErrors())),
        { key: item.key, side: "inline-end" },
      );
    case "group":
      return tooltip(
        h,
        menuRow(h, item.label, [
          item.value ? h.span.class("lf-fp-value").children(item.value) : null,
          iconSvg(h, "next", "lf-fp-chevron"),
        ])
          .ref(PanelRowRef.at(item.key))
          .attrs(option(item.disabled))
          .on("mousedown", () => undefined, holdsSearch(combobox))
          .attr("data-lf-walk-key", item.disabled ? undefined : item.key)
          .attr("data-lf-row", `group:${item.name}`)
          .attr("data-lf-opens", "")
          .disabled(item.disabled)
          .on("click", onEvent(MenuViewEvents.PressedGroup({ name: item.name }))),
        { key: item.key, side: "inline-end" },
      );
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
      return tooltip(
        h,
        menuRow(h, item.label, [
          item.value ? h.span.class("lf-fp-value").children(item.value) : null,
          item.shortcut.length
            ? KeySequence(h, keySequenceModel(neutralSteps(item.shortcut)))
            : null,
          item.opens ? iconSvg(h, "next", "lf-fp-chevron") : null,
        ])
          .ref(PanelRowRef.at(item.key))
          .attrs(option(item.disabled))
          .on("mousedown", () => undefined, holdsSearch(combobox))
          .attr("data-lf-walk-key", item.disabled ? undefined : item.key)
          .attr("data-lf-row", item.row)
          .attr("data-lf-command", item.command ?? undefined)
          .attr("data-lf-urgent", item.urgent ? "" : undefined)
          .attr("data-lf-opens", item.opens ? "" : undefined)
          .disabled(item.disabled)
          .on(
            "click",
            onEvent(MenuViewEvents.PressedControl({ key: item.row, binding: null })),
          ),
        { key: item.key, side: "inline-end" },
      );
    case "thread":
      return tooltip(
        h,
        menuRow(
          h,
          drawInline(h, item.name),
          h.span.class("lf-fp-value").children("Thread"),
        )
          .ref(PanelRowRef.at(item.key))
          .attrs(option())
          .on("mousedown", () => undefined, holdsSearch(combobox))
          .attr("data-lf-walk-key", item.key)
          .attr("data-lf-row", `thread:${item.threadKey}`)
          .on("click", onEvent(MenuViewEvents.PressedThread({ key: item.threadKey }))),
        { key: item.key, side: "inline-end" },
      );
    case "version":
      return tooltip(
        h,
        menuRow(
          h,
          item.note
            ? [item.name, h.span.class("lf-fp-note").children(item.note)]
            : item.name,
          h.span.class("lf-fp-value").children("Version"),
        )
          .ref(PanelRowRef.at(item.key))
          .attrs(option())
          .on("mousedown", () => undefined, holdsSearch(combobox))
          .attr("data-lf-walk-key", item.key)
          .on(
            "click",
            onEvent(
              MenuViewEvents.PressedVersion({
                version: item.version,
                current: item.current,
                active: item.active,
              }),
            ),
          ),
        { key: item.key, side: "inline-end" },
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
    ? MenuStatus(h, { key: "state", props: { ...status, observeFeedback } })
    : null;
  const emptyEl =
    searchQuery !== null && rows.length === 0
      ? h.p
          .key("empty")
          .class("lf-rows-empty")
          .children("No row, thread or version matches.")
      : null;
  const rowNodes = [
    ...rows.map((item) => renderRow(h, item, onEvent, combobox, selectedKey)),
    searchQuery !== null
      ? h.hr
          .key("find-rule")
          .class("lf-fp-rule")
          .attr("role", combobox ? "none" : undefined)
      : null,
    searchQuery !== null
      ? tooltip(
          h,
          menuRow(h, `Search commands for “${searchQuery}”`)
            .ref(PanelRowRef.at("find-commands"))
            .attrs(optionAttrs(combobox, combobox && selectedKey === "find-commands"))
            .on("mousedown", () => undefined, holdsSearch(combobox))
            .attr("data-lf-walk-key", "find-commands")
            .on(
              "click",
              onEvent(MenuViewEvents.PressedFindCommands({ query: searchQuery })),
            ),
          { key: "find-commands", side: "inline-end" },
        )
      : null,
  ];
  return h.div.class("lf-fp-menu").children(
    statusEl,
    emptyEl,
    combobox
      ? h.div
          .key("options")
          .ref(ListboxRef)
          .class("lf-fp-menu-rows")
          .attr("role", "listbox")
          .attr("aria-label", "Menu")
          .on("mousedown", () => undefined, keepsFocus)
          .children(rowNodes)
      : rowNodes,
  );
};
