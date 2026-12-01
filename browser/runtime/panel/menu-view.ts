/* The leaf's menu, its search matches, and its group subviews (Navigate, Annotations),
   a view of the floating panel (panel/floating-panel.js, `VIEWS`).

   One Effect UI component (`MenuView`). Its props carry:
   - `status`: the page's status summary and explanation lines for the root menu, with
     `heldLines` when the opening has locked line counts (`holdMenu`); null on search
     results and group subviews.
   - `rows`: the ordered, keyed menu rows (`errors`, `group`, `control`, `copy`,
     `thread`, `version`, `rule`), already seated by `floating-panel.js` for the root
     menu so rows that leave while the menu stands stay disabled in place.
   - `searchQuery`: non-null when showing menu search results, which shows the empty
     match line when `rows` is empty, followed by the rule and "Search commands for …".
   - `observeFeedback`: exposure observer for agent status sentences (`ObserveFeedback`).

   It keeps no state of its own and emits typed events back to `floating-panel.js`. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  KeySequence,
  keySequenceModel,
  neutralSteps,
} from "../dom/keyboard/key-sequence.js";
import { iconSvg } from "../lib/icon-paths.js";
import { CopyMenuRow, menuRow } from "./menu-row.js";
import {
  ObserveFeedbackFnSchema,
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

const MenuViewMessage = UiSchema.TaggedEnum({
  PressedErrors: {},
  PressedGroup: { name: Schema.String },
  PressedControl: { key: Schema.String },
  Copied: {},
  CopyRefused: {},
  PressedThread: { key: Schema.String },
  PressedVersion: VersionShow,
  PressedFindCommands: { query: Schema.String },
});
type MenuViewMessage = (typeof MenuViewMessage)["Type"];
type H = Html.H<MenuViewMessage>;

export const MenuViewEvents = UiSchema.TaggedEnum({
  PressedErrors: {},
  PressedGroup: { name: Schema.String },
  PressedControl: { key: Schema.String },
  Copied: {},
  CopyRefused: {},
  PressedThread: { key: Schema.String },
  PressedVersion: VersionShow,
  PressedFindCommands: { query: Schema.String },
});
export type MenuViewEvents = (typeof MenuViewEvents)["Type"];

const statePart = (
  h: H,
  name: "summary" | "explain",
  words: readonly StatusWord[],
  held: { readonly summary: number; readonly explain: number } | null,
  observe: ObserveFeedbackFn | null,
) => {
  const show = held ? held[name] > 0 : words.length > 0;
  if (!show) return null;
  const base = h.span.key(name).class(`lf-fp-${name}`);
  return (held ? base.style({ "--lines": String(held[name]) }) : base).children(
    ...statusNodes(h, words, observe),
  );
};

const renderRow = (h: H, item: MenuRowItem) => {
  switch (item.kind) {
    case "rule":
      return h.hr.key(item.key).class("lf-fp-rule");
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
        .attr("data-lf-row", "errors")
        .attr("data-lf-opens", "")
        .disabled(item.disabled)
        .on("click", MenuViewMessage.PressedErrors());
    case "group":
      return menuRow(h, item.label, [
        item.value ? h.span.class("lf-fp-value").children(item.value) : null,
        iconSvg(h, "next", "lf-fp-chevron"),
      ])
        .key(item.key)
        .attr("data-lf-row", `group:${item.name}`)
        .attr("data-lf-opens", "")
        .disabled(item.disabled)
        .on("click", MenuViewMessage.PressedGroup({ name: item.name }));
    case "copy":
      return CopyMenuRow(h, {
        key: item.key,
        row: item.row,
        label: item.label,
        copies: item.copies,
        disabled: item.disabled,
        title: item.title,
        onCopy: MenuViewMessage.Copied(),
        onError: MenuViewMessage.CopyRefused(),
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
        .attr("data-lf-row", item.row)
        .attr("data-lf-command", item.command ?? undefined)
        .attr("data-lf-urgent", item.urgent ? "" : undefined)
        .attr("data-lf-opens", item.opens ? "" : undefined)
        .disabled(item.disabled)
        .on("click", MenuViewMessage.PressedControl({ key: item.row }));
    case "thread":
      return menuRow(h, item.name, h.span.class("lf-fp-value").children("Thread"))
        .key(item.key)
        .attr("data-lf-row", `thread:${item.threadKey}`)
        .on("click", MenuViewMessage.PressedThread({ key: item.threadKey }));
    case "version":
      return menuRow(
        h,
        item.note
          ? [item.name, h.span.class("lf-fp-note").children(item.note)]
          : item.name,
        h.span.class("lf-fp-value").children("Version"),
      )
        .key(item.key)
        .prop("lfPreview", item.note ? () => ({ detail: [item.note] }) : null)
        .on(
          "click",
          MenuViewMessage.PressedVersion({
            version: item.version,
            current: item.current,
            active: item.active,
          }),
        );
  }
};

export const MenuView = Html.component({
  name: "MenuView",
  props: MenuViewProps,
  model: Schema.Struct({}),
  message: MenuViewMessage,
  events: MenuViewEvents,
}).make({
  init: () => ({}),
  update: {
    PressedErrors: ($) => $.emit(MenuViewEvents.PressedErrors()),
    PressedGroup: ($, { name }) => $.emit(MenuViewEvents.PressedGroup({ name })),
    PressedControl: ($, { key }) => $.emit(MenuViewEvents.PressedControl({ key })),
    Copied: ($) => $.emit(MenuViewEvents.Copied()),
    CopyRefused: ($) => $.emit(MenuViewEvents.CopyRefused()),
    PressedThread: ($, { key }) => $.emit(MenuViewEvents.PressedThread({ key })),
    PressedVersion: ($, version) => $.emit(MenuViewEvents.PressedVersion(version)),
    PressedFindCommands: ($, { query }) =>
      $.emit(MenuViewEvents.PressedFindCommands({ query })),
  },
  view: (h) => {
    const { status, rows, searchQuery, observeFeedback } = h.props;
    return h.div.class("lf-fp-menu").children(
      status
        ? h.div
            .key("state")
            .class("lf-fp-state")
            .attr("data-lf-held-lines", status.heldLines !== null ? "" : undefined)
            .children(
              statePart(
                h,
                "summary",
                status.summary,
                status.heldLines,
                observeFeedback,
              ),
              statePart(
                h,
                "explain",
                status.explain,
                status.heldLines,
                observeFeedback,
              ),
            )
        : null,
      ...rows.map((item) => renderRow(h, item)),
      searchQuery !== null && rows.length === 0
        ? h.p
            .key("empty")
            .class("lf-rows-empty")
            .children("No row, thread or version matches.")
        : null,
      searchQuery !== null ? h.hr.key("find-rule").class("lf-fp-rule") : null,
      searchQuery !== null
        ? menuRow(h, `Search commands for “${searchQuery}”`)
            .key("find-commands")
            .on("click", MenuViewMessage.PressedFindCommands({ query: searchQuery }))
        : null,
    );
  },
});
