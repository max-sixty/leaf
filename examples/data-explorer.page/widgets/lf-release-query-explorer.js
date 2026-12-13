import {
  Command,
  Component,
  Effect,
  Html,
  HtmlCommand,
  Mount,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { defineWidget, drawRoot, widgetProps } from "/runtime/effect-widget.js";
import { offerAttributes, pressAttributes } from "/runtime/lib/controls.js";
import { noop } from "/runtime/lib/effect-helpers.js";
import { PlaygroundMessage, PlaygroundShare } from "/widgets/lf-playground.js";

const RELEASES = [
  { service: "Checkout", region: "europe", risk: 72, owner: "payments" },
  { service: "Catalog", region: "europe", risk: 31, owner: "discovery" },
  { service: "Ledger", region: "americas", risk: 84, owner: "payments" },
  { service: "Search", region: "asia", risk: 46, owner: "discovery" },
  { service: "Fraud", region: "europe", risk: 91, owner: "risk" },
  { service: "Identity", region: "americas", risk: 38, owner: "platform" },
];
const DEFAULT_FILTERS = {
  rows: [
    { id: "filter-1", field: "region", operator: "is", value: "europe" },
    { id: "filter-2", field: "risk", operator: "above", value: "40" },
  ],
  order: ["filter-1", "filter-2"],
};
const FIELDS = [
  ["region", "Region"],
  ["risk", "Risk"],
  ["owner", "Owner"],
];
const OPERATORS = [
  ["is", "is"],
  ["above", "is above"],
  ["contains", "contains"],
];

function matches(release, row) {
  const actual = release[row.field];
  if (row.operator === "above") return Number(actual) > Number(row.value);
  if (row.operator === "contains")
    return String(actual).toLowerCase().includes(row.value.toLowerCase());
  return String(actual).toLowerCase() === row.value.toLowerCase();
}

function instructionText(filters, limit) {
  const rows = filters.order.map((id) => filters.rows.find((row) => row.id === id));
  const conditions = rows
    .map((row) => `${row.field} ${row.operator} ${row.value}`)
    .join(" and ");
  const filterTask = conditions ? `Require ${conditions}` : "Apply no filters";
  return `Implement the release query in release-report.sql. ${filterTask}. Return at most ${limit} matching releases in source order, and show the query plus its result-table test.`;
}

const Msg = UiSchema.TaggedEnum({
  Added: {},
  Updated: { id: Schema.String, field: Schema.String, value: Schema.String },
  Moved: { id: Schema.String, offset: Schema.Number },
  Removed: { id: Schema.String },
  SyncPlayground: {},
});

const InitSync = Command.make("ReleaseQuery.initSync", {}, () =>
  Effect.succeed(Msg.SyncPlayground()),
);

const ValueInput = Html.ref("ReleaseQuery.value", "input");
const AddButton = Html.ref("ReleaseQuery.add", "button");

// Avoid writing `.value` when the field already matches, so typing keeps
// its native caret and browser undo stack across sibling reorders.
const SyncValue = Mount.make(
  "ReleaseQuery.syncValue",
  { args: { value: Schema.String } },
  (input, _args, changes) =>
    Stream.runForEach(changes, ({ value }) =>
      Effect.sync(() => {
        if (input.value !== value) input.value = value;
      }),
    ).pipe(Effect.as(Component.noop)),
);

const labelledSelect = (h, name, label, options, selected, onChange) =>
  h.label.children(
    label,
    h.select
      .attrs(offerAttributes("select", ""))
      .attr("name", name)
      .value(selected)
      .on("change", ({ value }) => onChange(value))
      .children(
        options.map(([value, words]) =>
          h.option.key(value).attr("value", value).children(words),
        ),
      ),
  );

const ReleaseQueryExplorer = Html.component({
  name: "ReleaseQueryExplorer",
  props: Schema.Struct({ ...widgetProps }),
  model: Schema.Struct({ pendingFocus: Schema.NullOr(Schema.String) }),
  message: Msg,
  reads: {
    playground: {
      provider: PlaygroundShare,
      optional: true,
      onChange: () => Msg.SyncPlayground(),
      report: (_model, props) => ({
        slices: {
          filters: {
            default: DEFAULT_FILTERS,
            editor: props.id || "release-query-explorer",
          },
        },
      }),
    },
  },
}).make({
  init: ($) => $.set({ pendingFocus: null }).run(InitSync.make()),
  update: {
    Added: ($) => {
      const state = $.reads.playground?.values?.filters ?? DEFAULT_FILTERS;
      const next =
        Math.max(0, ...state.rows.map((row) => Number(row.id.split("-").at(-1)))) + 1;
      const id = `filter-${next}`;
      const filters = {
        rows: [
          ...state.rows,
          { id, field: "owner", operator: "is", value: "platform" },
        ],
        order: [...state.order, id],
      };
      return $.evolve({ pendingFocus: id }).send(
        PlaygroundShare,
        PlaygroundMessage.SetValues({ values: { filters } }),
      );
    },
    Updated: ($, { id, field, value }) => {
      const state = $.reads.playground?.values?.filters ?? DEFAULT_FILTERS;
      const filters = {
        ...state,
        rows: state.rows.map((row) =>
          row.id === id ? { ...row, [field]: value } : row,
        ),
      };
      return $.send(
        PlaygroundShare,
        PlaygroundMessage.SetValues({ values: { filters } }),
      );
    },
    Moved: ($, { id, offset }) => {
      const state = $.reads.playground?.values?.filters ?? DEFAULT_FILTERS;
      const from = state.order.indexOf(id);
      const to = from + offset;
      if (to < 0 || to >= state.order.length) return $;
      const order = [...state.order];
      [order[from], order[to]] = [order[to], order[from]];
      return $.send(
        PlaygroundShare,
        PlaygroundMessage.SetValues({ values: { filters: { ...state, order } } }),
      );
    },
    Removed: ($, { id }) => {
      const state = $.reads.playground?.values?.filters ?? DEFAULT_FILTERS;
      const index = state.order.indexOf(id);
      const order = state.order.filter((rowId) => rowId !== id);
      const filters = {
        rows: state.rows.filter((row) => row.id !== id),
        order,
      };
      const target = order[Math.min(index, order.length - 1)] ?? null;
      return $.send(
        PlaygroundShare,
        PlaygroundMessage.SetValues({ values: { filters } }),
      ).run(
        target
          ? HtmlCommand.focus(ValueInput.at(target), noop)
          : HtmlCommand.focus(AddButton, noop),
      );
    },
    SyncPlayground: ($) => {
      const shared = $.reads.playground;
      if (!shared) return $;
      const filters = shared.values?.filters;
      const limit = Number(shared.values?.limit ?? 4);
      let step = $;
      if ($.model.pendingFocus && filters?.order?.includes($.model.pendingFocus)) {
        const focusId = $.model.pendingFocus;
        step = step
          .evolve({ pendingFocus: null })
          .run(HtmlCommand.focus(ValueInput.at(focusId), noop));
      }
      if (filters) {
        const text = instructionText(filters, limit);
        if (text !== shared.instruction)
          step = step.send(PlaygroundShare, PlaygroundMessage.SetInstruction({ text }));
      }
      return step;
    },
  },
  view: (h) => {
    const values = h.reads.playground?.values;
    const filters = values?.filters ?? DEFAULT_FILTERS;
    const limit = Number(values?.limit ?? 4);
    const byId = new Map(filters.rows.map((row) => [row.id, row]));
    const last = filters.order.length - 1;
    const filtered = RELEASES.filter((release) =>
      filters.order.every((id) => matches(release, byId.get(id))),
    ).slice(0, limit);
    return drawRoot(h, (root) =>
      root.children(
        h.div
          .class("query-toolbar")
          .attr("data-lf-said", "")
          .children(
            "Releases must match every filter.",
            h.button
              .ref(AddButton)
              .attrs(pressAttributes("word", "query-add"))
              .on("click", Msg.Added())
              .children("Add filter"),
          ),
        h.div.class("query-rows").children(
          filters.order.map((id, index) => {
            const row = byId.get(id);
            return h.div
              .key(id)
              .class("query-row")
              .attr("data-filter-id", id)
              .attr("role", "group")
              .attr("aria-label", `Filter ${index + 1}`)
              .children(
                labelledSelect(h, `${id}-field`, "Field", FIELDS, row.field, (value) =>
                  Msg.Updated({ id, field: "field", value }),
                ),
                labelledSelect(
                  h,
                  `${id}-operator`,
                  "Operator",
                  OPERATORS,
                  row.operator,
                  (value) => Msg.Updated({ id, field: "operator", value }),
                ),
                h.label.class("query-value").children(
                  "Value",
                  h.input
                    .ref(ValueInput.at(id))
                    .attrs(offerAttributes("input", "", { type: "text" }))
                    .attr("type", "text")
                    .attr("name", `${id}-value`)
                    .onMount(SyncValue({ value: row.value }))
                    .on("input", ({ value }) =>
                      Msg.Updated({ id, field: "value", value }),
                    ),
                ),
                h.div.class("query-row-actions").children(
                  h.button
                    .attrs(pressAttributes("word", "small"))
                    .attr("aria-disabled", index === 0 ? "true" : undefined)
                    .on("click", Msg.Moved({ id, offset: -1 }))
                    .children("Move up"),
                  h.button
                    .attrs(pressAttributes("word", "small"))
                    .attr("aria-disabled", index === last ? "true" : undefined)
                    .on("click", Msg.Moved({ id, offset: 1 }))
                    .children("Move down"),
                  h.button
                    .attrs(pressAttributes("word", "small"))
                    .on("click", Msg.Removed({ id }))
                    .children("Remove"),
                ),
              );
          }),
        ),
        h.p
          .class("query-result-count")
          .attr("aria-live", "polite")
          .attr("data-lf-said", "")
          .children(
            `${filtered.length} ${filtered.length === 1 ? "release" : "releases"} shown`,
          ),
        h.div
          .class("query-table-frame")
          .attr("data-lf-said", "")
          .children(
            h.table
              .class("query-results")
              .children(
                h.thead.children(
                  h.tr.children(
                    h.th.children("Service"),
                    h.th.children("Region"),
                    h.th.attr("align", "right").children("Risk"),
                    h.th.children("Owner"),
                  ),
                ),
                h.tbody.children(
                  filtered.map((release) =>
                    h.tr
                      .key(release.service)
                      .children(
                        h.td.children(release.service),
                        h.td.children(release.region),
                        h.td.attr("align", "right").children(String(release.risk)),
                        h.td.children(release.owner),
                      ),
                  ),
                ),
              ),
          ),
      ),
    );
  },
});

export default defineWidget("lf-release-query-explorer", ReleaseQueryExplorer);
