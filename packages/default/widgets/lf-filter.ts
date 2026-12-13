/* The rows stay in the authored tree, including while hidden. That keeps open
 * disclosures and links intact. Find and Leaf travel can expose a filtered row
 * until the next edit without throwing away what the reader typed. */
import {
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  defineWidget,
  drawRoot,
  drawSource,
  Kept,
  type SourceElement,
  type SourceNode,
  sourceText,
  widgetProps,
} from "/runtime/effect-widget.js";
import { asSearchField } from "/runtime/widget-api.js";
import { listenEvents } from "/runtime/lib/effect-helpers.js";
import {
  offerAttributes,
  pressAttributes,
  radioGroup,
  searchFieldMarks,
  searchFieldView,
} from "/runtime/lib/controls.js";

const searchMarks = searchFieldMarks("lf-filter-search", {
  name: "search",
  label: "Search",
});
const Criteria = Schema.Struct({
  query: Schema.String,
  fields: Schema.Record(Schema.String, Schema.String),
});
const empty = { query: "", fields: {} };
const read = Schema.decodeUnknownOption(Criteria);
const Message = UiSchema.TaggedEnum({
  Changed: { criteria: Criteria },
  Found: { key: Schema.String },
});
// Keys typed into the search stay with Leaf (`asSearchField`).
const SearchField = Mount.make("Filter.SearchField", {}, (field: HTMLInputElement) =>
  Effect.sync(() => {
    asSearchField(field);
    return Component.noop;
  }),
);
// A row Find or Leaf travel reveals in the filter's own `<lf-filter>` stays shown.
const Watch = Mount.makeStream("Filter.Watch", {}, (host: HTMLElement) =>
  listenEvents<typeof Message.Type>((send, signal) => {
    host.addEventListener(
      "beforematch",
      (event) => {
        const target = event.target;
        if (!(target instanceof Element) || target.closest("lf-filter") !== host)
          return;
        const key = target.getAttribute("data-lf-filter-hidden");
        if (key) send(Message.Found({ key }));
      },
      { signal },
    );
  }),
);

// A section supplies a heading and default field values to its rows.
function inventory(nodes: readonly SourceNode[], fields: readonly string[]) {
  const options = fields.map(() => new Set<string>());
  const rows = new Map<
    SourceElement,
    { group: SourceElement | undefined; values: string[]; heading: string }
  >();
  const row = (node: SourceNode, group?: SourceElement, heading = "") => {
    if (typeof node === "string") return;
    const values = fields.map((field, i) => {
      const attr = "data-" + field;
      const value = node.attrs[attr] ?? group?.attrs[attr] ?? "";
      if (value) options[i]?.add(value);
      return value;
    });
    rows.set(node, { group, values, heading });
  };
  for (const node of nodes) {
    if (typeof node === "string" || node.tag !== "section") {
      row(node);
      continue;
    }
    const first = node.children.find((child) => typeof child !== "string");
    const title = first && /^(h[1-6]|hgroup)$/u.test(first.tag) ? first : null;
    const heading = title ? sourceText(title) : "";
    for (const child of node.children) if (child !== title) row(child, node, heading);
  }

  return { rows, options };
}

const Filter = Html.component({
  name: "Filter",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({ criteria: Criteria, revealed: Schema.Array(Schema.String) }),
  message: Message,
}).make({
  init: ({ props }) => ({
    criteria: Option.getOrElse(read(props.kept?.filter), () => empty),
    revealed: [],
  }),
  update: {
    Changed: ($, { criteria }) =>
      $.evolve({ criteria, revealed: [] }).run(
        Kept.set(
          { id: $.props.id ?? "", name: "filter", scope: $.props.scope },
          criteria,
        ),
      ),
    Found: ($, { key }) => $.evolve({ revealed: [...$.model.revealed, key] }),
  },
  view: (h, { criteria, revealed }) => {
    const nodes = h.props.children ?? [];
    const fields = [...new Set(h.props.attrs?.by?.trim().split(/\s+/u) ?? [])];
    const { rows, options } = inventory(nodes, fields);
    // A revision can remove a value the reader chose.
    const picks = fields.map((field, i) => {
      const value = criteria.fields[field] ?? "";
      return options[i]?.has(value) ? value : "";
    });
    const words = criteria.query.toLowerCase().split(/\s+/u).filter(Boolean);
    const visible = new Set(revealed);
    let shown = 0;
    for (const [node, { group, heading, values }] of rows) {
      if (!visible.has(node.key)) {
        if (picks.some((pick, i) => pick && values[i] !== pick)) continue;
        if (words.length) {
          const text = [heading, ...values, sourceText(node)].join(" ").toLowerCase();
          if (!words.every((word) => text.includes(word))) continue;
        }
      }
      visible.add(node.key);
      if (group) visible.add(group.key);
      shown++;
    }

    const controls = fields.map((field, i) => {
      const name = field.replaceAll("-", " ");
      const label = name.charAt(0).toUpperCase() + name.slice(1);
      const items = ["", ...(options[i] ?? [])];
      const pick = (value: string) =>
        Message.Changed({
          criteria: { ...criteria, fields: { ...criteria.fields, [field]: value } },
        });
      if (i === 0)
        return radioGroup(h, {
          label,
          items,
          value: (value) => value,
          checked: (value) => value === picks[i],
          onPick: pick,
          render: (button, value) => button.children(value || "All"),
        });
      return h.select
        .attrs(offerAttributes("select"))
        .attr("aria-label", label)
        .value(picks[i] ?? "")
        .on("change", ({ value }) => pick(value))
        .children(
          items.map((value) =>
            h.option.attr("value", value).children(value || `Any ${name}`),
          ),
        );
    });
    const search = (query: string) =>
      Message.Changed({ criteria: { ...criteria, query } });
    const tools = h.div
      .class("lf-filter-tools")
      .attr("data-lf-gen", "1")
      .attr("data-lf-filter-active", shown < rows.size ? "" : undefined)
      .children(
        controls[0],
        searchFieldView(h, searchMarks, {
          value: criteria.query,
          input: (input) =>
            input
              .onMount(SearchField())
              .value(criteria.query)
              .on("input", ({ value }) => search(value)),
          onClear: search(""),
        }),
        controls.slice(1),
        h.div.class("lf-filter-results").children(
          h.span
            .attr("role", "status")
            .children(shown ? `${shown} of ${rows.size}` : "No matches"),
          h.button
            .attrs(pressAttributes("word"))
            .on("click", Message.Changed({ criteria: empty }))
            .children("Reset"),
        ),
      );
    const attrs = (node: SourceElement) =>
      visible.has(node.key)
        ? {}
        : { "data-lf-filter-hidden": node.key, hidden: "until-found" };
    const drawRow = (node: SourceNode) =>
      typeof node === "string" || !rows.has(node)
        ? drawSource(h, node)
        : drawSource(h, node, { attrs: attrs(node) });
    return drawRoot(h, (root) =>
      root.onMount(Watch()).children(
        tools,
        nodes.map((node) =>
          typeof node !== "string" && node.tag === "section"
            ? drawSource(h, node, {
                attrs: attrs(node),
                children: node.children.map(drawRow),
              })
            : drawRow(node),
        ),
      ),
    );
  },
});
export default defineWidget("lf-filter", Filter, { kept: ["filter"] });
