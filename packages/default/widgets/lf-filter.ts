/* Search and filter rows or direct `<lf-options>` children participating in `FilterShare`.
 * Rows stay in the authored tree while hidden so open disclosures, selections and links
 * remain intact, and Find / in-page travel reveal filtered rows until the next edit
 * without erasing the reader's query.
 *
 * Exports `FilterShare` so custom filter widgets and filterable children such as
 * `lf-options` can coordinate without coupling to `lf-filter`'s UI:
 * - A filterable child reads `FilterShare` (`optional: true`), reports
 *   `Array<{ key, selected?, attrs, text }>`, marks hidden items with
 *   `hidden="until-found"` and `data-lf-filter-hidden="<key>"`, and relies on bubbling
 *   `beforematch` for reveal.
 * - A custom filter host provides `FilterShare` (`name: "Filter"`, value `string[] | null`
 *   of visible item keys, `collects` the child reports) and listens for `beforematch` on
 *   its host element.
 * - `<lf-filter>` wraps only direct `<lf-options>` children in `FilterScope`, known
 *   statically on first render, so sibling headers stay untouched and questions nested
 *   inside filtered rows (`<details>`, `<lf-group>`, etc.) never hijack the outer filter. */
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
import { contents, listenEvents } from "/runtime/lib/effect-helpers.js";
import {
  offerAttributes,
  pressAttributes,
  radioGroup,
  searchFieldMarks,
  searchFieldView,
} from "/runtime/lib/controls.js";
import { iconSvg } from "/runtime/lib/icon-paths.js";
import { FilterReport, FilterShare } from "./filter-share.js";

export { FilterShare };

const ScopeMessage = UiSchema.TaggedEnum({
  Collected: { reports: Schema.Array(FilterReport) },
});

const FilterScope = Html.component({
  name: "Filter",
  props: Schema.Struct({ visible: Schema.NullOr(Schema.Array(Schema.String)) }),
  model: Schema.Null,
  message: ScopeMessage,
  events: ScopeMessage,
  shares: {
    key: FilterShare,
    schema: Schema.NullOr(Schema.Array(Schema.String)),
    value: ({ props }) => props.visible,
    collects: {
      schema: FilterReport,
      onChange: (reports) => ScopeMessage.Collected({ reports }),
    },
  },
}).make({
  init: () => null,
  update: {
    Collected: ($, { reports }) => $.emit(ScopeMessage.Collected({ reports })),
  },
  parts: () => ({}),
});

const SelectionState = Schema.Literals(["all", "selected", "unselected"]);
type SelectionState = typeof SelectionState.Type;

const Criteria = Schema.Struct({
  query: Schema.String,
  fields: Schema.Record(Schema.String, Schema.Array(Schema.String)),
  state: SelectionState,
});
type Criteria = typeof Criteria.Type;

const searchMarks = searchFieldMarks("lf-filter-search", {
  name: "search",
  label: "Search",
});
// First `by` field renders inline pill buttons up to 4 distinct values ("All" + 4);
// longer first fields and later fields open multi-select popover menus.
const MAX_PILL_VALUES = 4;

const empty: Criteria = { query: "", fields: {}, state: "all" };
const read = Schema.decodeUnknownOption(Criteria);

const Message = UiSchema.TaggedEnum({
  Changed: { criteria: Criteria },
  ToggleValue: { field: Schema.String, value: Schema.String },
  ClearField: { field: Schema.String },
  Found: { key: Schema.String },
  Reported: { key: Schema.String, reports: Schema.Array(FilterReport) },
});
type Msg = typeof Message.Type;

// Keys typed into the search stay with Leaf (`asSearchField`).
const SearchField = Mount.make("Filter.SearchField", {}, (field: HTMLInputElement) =>
  Effect.sync(() => {
    asSearchField(field);
    return Component.noop;
  }),
);
// A row Find or Leaf travel reveals in the filter's own `<lf-filter>` stays shown. A
// nested filter's row passes through too, and its key, unique on the page, names no row
// of this one, so revealing it here changes nothing.
const Watch = Mount.makeStream("Filter.Watch", {}, (host: HTMLElement) =>
  listenEvents<Msg>((send, signal) => {
    host.addEventListener(
      "beforematch",
      (event) => {
        const target = event.target;
        if (!(target instanceof Element)) return;
        const key = target.getAttribute("data-lf-filter-hidden");
        if (key) send(Message.Found({ key }));
      },
      { signal },
    );
  }),
);

// A section supplies a heading and default field values to its rows.
function inventory(nodes: readonly SourceNode[], fields: readonly string[]) {
  const rows = new Map<
    SourceElement,
    { group: SourceElement | undefined; values: string[]; text: string }
  >();
  const row = (node: SourceNode, group?: SourceElement, heading = "") => {
    if (typeof node === "string") return;
    const values = fields.map((field) => {
      const attr = `data-${field}`;
      return node.attrs[attr] ?? group?.attrs[attr] ?? "";
    });
    rows.set(node, { group, values, text: [heading, sourceText(node)].join(" ") });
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
  return rows;
}

// Snapshot the keys to hide when filtering by selection state, so toggling an already-
// visible row keeps it in place and newly added options appear immediately.
function snapshotHidden(
  reports: readonly FilterReport[],
  state: SelectionState,
): string[] | null {
  if (state === "all") return null;
  const hideSelected = state === "unselected";
  const hidden: string[] = [];
  for (const report of reports) {
    for (const item of report) {
      if (item.selected === hideSelected) hidden.push(item.key);
    }
  }
  return hidden;
}

function matches(
  picks: readonly (readonly string[])[],
  values: readonly string[],
  words: readonly string[],
  text: string,
): boolean {
  for (let i = 0; i < picks.length; i++) {
    const pick = picks[i];
    if (pick && pick.length && !pick.includes(values[i] ?? "")) return false;
  }
  if (words.length) {
    const haystack = `${values.join(" ")} ${text}`.toLowerCase();
    if (!words.every((word) => haystack.includes(word))) return false;
  }
  return true;
}

interface FacetInfo {
  readonly field: string;
  readonly label: string;
  readonly selected: readonly string[];
  readonly asPills: boolean;
  readonly options: readonly { value: string; count: number; checked: boolean }[];
}

function renderFacetMenu(h: Html.H<Msg>, facet: FacetInfo) {
  const popId = h.id("pop", facet.field);
  const count = facet.selected.length;
  const text = count > 0 ? `${facet.label} (${count})` : facet.label;
  return h.span
    .key(`anchor-${facet.field}`)
    .class("lf-filter-anchor")
    .attr("data-lf-gen", "1")
    .children([
      h.button
        .attrs(pressAttributes("word", "lf-filter-trigger"))
        .attr("popovertarget", popId)
        .attr("aria-pressed", count > 0 ? "true" : "false")
        .attr(
          "aria-label",
          count > 0 ? `${facet.label} (${count} selected)` : `Filter by ${facet.label}`,
        )
        .children([
          h.span
            .attr("data-lf-room", `${facet.label} (${facet.options.length})`)
            .children(h.span.children(text)),
          iconSvg(h, "down", "lf-filter-chev"),
        ]),
      h.div
        .key(popId)
        .attr("id", popId)
        .attr("popover", "auto")
        .class("lf-popover lf-filter-menu")
        .attr("data-lf-gen", "1")
        .attr("role", "group")
        .attr("aria-label", `Filter by ${facet.label}`)
        .children([
          h.div.class("lf-filter-menu-head").children([
            h.span.class("lf-filter-menu-title").children(facet.label),
            h.button
              .attrs(pressAttributes("word", "lf-filter-menu-clear"))
              .attr("aria-disabled", count === 0 ? "true" : undefined)
              .on("click", Message.ClearField({ field: facet.field }))
              .children("Clear"),
          ]),
          h.div.class("lf-filter-menu-list").children(
            facet.options.map((opt) =>
              h.label
                .key(`opt-${facet.field}-${opt.value}`)
                .class("lf-filter-menu-row lf-choice")
                .attr("data-lf-zero", opt.count === 0 && !opt.checked ? "" : undefined)
                .children([
                  h.input
                    .attrs(offerAttributes("input", "", { type: "checkbox" }))
                    .attr("type", "checkbox")
                    .attr("name", `filter-${facet.field}`)
                    .checked(opt.checked)
                    .on("change", () =>
                      Message.ToggleValue({ field: facet.field, value: opt.value }),
                    ),
                  h.span.class("lf-filter-menu-val").children(opt.value),
                  h.span.class("lf-filter-menu-cnt").children(String(opt.count)),
                ]),
            ),
          ),
        ]),
    ]);
}

const keptCriteria = (
  props: { readonly id?: string | undefined; readonly scope?: string | undefined },
  criteria: Criteria,
) => Kept.set({ id: props.id ?? "", name: "filter", scope: props.scope }, criteria);

const isOptions = (node: SourceNode): node is SourceElement =>
  typeof node !== "string" && node.tag === "lf-options";

const nextHeldHidden = (
  children: readonly SourceNode[] | undefined,
  reports: Readonly<Record<string, readonly FilterReport[]>>,
  state: SelectionState,
): string[] | null => {
  if (state === "all") return null;
  const targets = (children ?? []).filter(isOptions);
  if (!targets.length || !targets.every((node) => node.key in reports)) return null;
  return snapshotHidden(
    targets.flatMap((node) => reports[node.key] ?? []),
    state,
  );
};

const Filter = Html.component({
  name: "FilterWidget",
  props: Schema.Struct(widgetProps),
  model: Schema.Struct({
    criteria: Criteria,
    revealed: Schema.Array(Schema.String),
    reports: Schema.Record(Schema.String, Schema.Array(FilterReport)),
    heldHidden: Schema.NullOr(Schema.Array(Schema.String)),
  }),
  message: Message,
}).make({
  init: ({ props }) => ({
    criteria: Option.getOrElse(read(props.kept?.filter), () => empty),
    revealed: [],
    reports: {},
    heldHidden: null,
  }),
  update: {
    Changed: ($, { criteria }) => {
      const heldHidden = nextHeldHidden(
        $.props.children,
        $.model.reports,
        criteria.state,
      );
      return $.evolve({ criteria, revealed: [], heldHidden }).run(
        keptCriteria($.props, criteria),
      );
    },
    ToggleValue: ($, { field, value }) => {
      const prev = $.model.criteria.fields[field] ?? [];
      const nextVals = prev.includes(value)
        ? prev.filter((v) => v !== value)
        : [...prev, value];
      const nextFields: Record<string, readonly string[]> = {
        ...$.model.criteria.fields,
        [field]: nextVals,
      };
      if (!nextVals.length) delete nextFields[field];
      const criteria: Criteria = { ...$.model.criteria, fields: nextFields };
      const heldHidden = nextHeldHidden(
        $.props.children,
        $.model.reports,
        criteria.state,
      );
      return $.evolve({ criteria, revealed: [], heldHidden }).run(
        keptCriteria($.props, criteria),
      );
    },
    ClearField: ($, { field }) => {
      if (!$.model.criteria.fields[field]?.length) return $.model;
      const nextFields: Record<string, readonly string[]> = {
        ...$.model.criteria.fields,
      };
      delete nextFields[field];
      const criteria: Criteria = { ...$.model.criteria, fields: nextFields };
      const heldHidden = nextHeldHidden(
        $.props.children,
        $.model.reports,
        criteria.state,
      );
      return $.evolve({ criteria, revealed: [], heldHidden }).run(
        keptCriteria($.props, criteria),
      );
    },
    Found: ($, { key }) =>
      $.model.revealed.includes(key)
        ? $.model
        : $.evolve({ revealed: [...$.model.revealed, key] }),
    Reported: ($, { key, reports }) => {
      if (
        key in $.model.reports &&
        JSON.stringify($.model.reports[key]) === JSON.stringify(reports)
      )
        return $.model;
      const nextReports = { ...$.model.reports, [key]: reports };
      const heldHidden =
        $.model.heldHidden === null
          ? nextHeldHidden($.props.children, nextReports, $.model.criteria.state)
          : $.model.heldHidden;
      return $.evolve({ reports: nextReports, heldHidden });
    },
  },
  view: (h, { criteria, revealed, reports, heldHidden }) => {
    const nodes = h.props.children ?? [];
    const fields = [
      ...new Set((h.props.attrs?.by?.trim().split(/\s+/u) ?? []).filter(Boolean)),
    ];
    // Delegate via `FilterShare` only when `<lf-filter>` directly wraps `<lf-options>`.
    // Deciding statically from authored children avoids a first-render mode flip and
    // leaves `<lf-options>` questions nested inside filtered rows untouched.
    const delegatedKeys = new Set(nodes.filter(isOptions).map((node) => node.key));
    const delegated = delegatedKeys.size > 0;
    const sharedReports = delegated
      ? [...delegatedKeys].flatMap((key) => reports[key] ?? [])
      : [];
    const sharedItems = sharedReports.flat();
    const directRows = delegated ? null : inventory(nodes, fields);

    interface Entry {
      readonly key: string;
      readonly values: readonly string[];
      readonly text: string;
      readonly group?: SourceElement | undefined;
      readonly selected?: boolean | undefined;
    }
    const entries: Entry[] = directRows
      ? [...directRows].map(([node, row]) => ({
          key: node.key,
          values: row.values,
          text: row.text,
          group: row.group,
        }))
      : sharedItems.map((item) => ({
          key: item.key,
          values: fields.map((field) => item.attrs[`data-${field}`] ?? ""),
          text: item.text,
          selected: item.selected,
        }));

    const totalByField = fields.map(() => new Map<string, number>());
    for (const entry of entries) {
      fields.forEach((_field, i) => {
        const val = entry.values[i] ?? "";
        if (!val) return;
        const map = totalByField[i];
        if (map) map.set(val, (map.get(val) ?? 0) + 1);
      });
    }

    // A revision can remove a value the reader chose.
    const picks = fields.map((field, i) => {
      const valid = totalByField[i];
      return (criteria.fields[field] ?? []).filter((val) => valid?.has(val));
    });
    const words = criteria.query.toLowerCase().split(/\s+/u).filter(Boolean);
    const revealedSet = new Set(revealed);
    const effectiveHidden =
      heldHidden ??
      (criteria.state !== "all" ? snapshotHidden(sharedReports, criteria.state) : null);
    const hiddenSet = effectiveHidden ? new Set(effectiveHidden) : null;
    const visibleDirect = new Set<string>(revealed);
    const visibleShared: string[] = [];
    const filterActive =
      picks.some((p) => p.length > 0) || words.length > 0 || criteria.state !== "all";

    let shown = 0;
    let selectedCount = 0;
    let hasSelection = false;
    for (const entry of entries) {
      if (entry.selected !== undefined) {
        hasSelection = true;
        if (entry.selected) selectedCount++;
      }
      if (!revealedSet.has(entry.key)) {
        if (hiddenSet?.has(entry.key)) continue;
        if (!matches(picks, entry.values, words, entry.text)) continue;
      }
      shown++;
      if (directRows) {
        visibleDirect.add(entry.key);
        if (entry.group) visibleDirect.add(entry.group.key);
      } else {
        visibleShared.push(entry.key);
      }
    }

    // Disjunctive facet counts exclude each facet's own selection.
    const facets: FacetInfo[] = [];
    fields.forEach((field, fi) => {
      const totalsMap = totalByField[fi] ?? new Map<string, number>();
      if (totalsMap.size === 0) return;
      const name = field.replaceAll("-", " ");
      const label = name.charAt(0).toUpperCase() + name.slice(1);
      const asPills = fi === 0 && totalsMap.size <= MAX_PILL_VALUES;
      const counts = new Map<string, number>();
      for (const val of totalsMap.keys()) counts.set(val, 0);
      const otherPicks = picks.map((p, idx) => (idx === fi ? [] : p));
      for (const entry of entries) {
        if (hiddenSet?.has(entry.key)) continue;
        if (!matches(otherPicks, entry.values, words, entry.text)) continue;
        const val = entry.values[fi] ?? "";
        if (val && counts.has(val)) counts.set(val, (counts.get(val) ?? 0) + 1);
      }
      const pickedSet = new Set(picks[fi] ?? []);
      const orderedKeys = asPills
        ? [...totalsMap.keys()]
        : [...totalsMap.entries()]
            .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
            .map(([value]) => value);
      facets.push({
        field,
        label,
        selected: picks[fi] ?? [],
        asPills,
        options: orderedKeys.map((value) => ({
          value,
          count: counts.get(value) ?? 0,
          checked: pickedSet.has(value),
        })),
      });
    });

    const firstFacet = facets[0];
    const pillControl = firstFacet?.asPills
      ? radioGroup(h, {
          label: firstFacet.label,
          items: ["", ...firstFacet.options.map((o) => o.value)],
          value: (value) => value,
          checked: (value) =>
            value === ""
              ? firstFacet.selected.length === 0
              : firstFacet.selected.includes(value),
          onPick: (value) =>
            Message.Changed({
              criteria: {
                ...criteria,
                fields: {
                  ...criteria.fields,
                  [firstFacet.field]: value ? [value] : [],
                },
              },
            }),
          render: (button, value) => button.children(value || "All"),
        })
      : null;

    const menuControls = facets
      .filter((facet) => !facet.asPills)
      .map((facet) => renderFacetMenu(h, facet));

    const toggleState = (target: "selected" | "unselected") =>
      Message.Changed({
        criteria: { ...criteria, state: criteria.state === target ? "all" : target },
      });
    const selectionControls = hasSelection
      ? h.div
          .key("state-group")
          .class("lf-filter-state")
          .attr("data-lf-gen", "1")
          .attr("role", "group")
          .attr("aria-label", "Selection")
          .children([
            h.button
              .key("state-selected")
              .attrs(pressAttributes("word"))
              .attr("aria-pressed", criteria.state === "selected" ? "true" : "false")
              .on("click", toggleState("selected"))
              .children("Selected"),
            h.button
              .key("state-unselected")
              .attrs(pressAttributes("word"))
              .attr("aria-pressed", criteria.state === "unselected" ? "true" : "false")
              .on("click", toggleState("unselected"))
              .children("Unselected"),
          ])
      : null;

    const search = (query: string) =>
      Message.Changed({ criteria: { ...criteria, query } });
    const statusText =
      delegated && sharedReports.length === 0
        ? ""
        : shown
          ? hasSelection
            ? `${shown} of ${entries.length} · ${selectedCount} selected`
            : `${shown} of ${entries.length}`
          : "No matches";

    const tools = h.div
      .class("lf-filter-tools")
      .attr("data-lf-gen", "1")
      .attr("data-lf-filter-active", shown < entries.length ? "" : undefined)
      .children([
        pillControl,
        searchFieldView(h, searchMarks, {
          value: criteria.query,
          input: (input) =>
            input
              .onMount(SearchField())
              .value(criteria.query)
              .on("input", ({ value }) => search(value)),
          onClear: search(""),
        }),
        ...menuControls,
        selectionControls,
        h.div.class("lf-filter-results").children([
          h.span.attr("role", "status").children(statusText),
          h.button
            .attrs(pressAttributes("word"))
            .on("click", Message.Changed({ criteria: empty }))
            .children("Reset"),
        ]),
      ]);

    const attrs = (node: SourceElement) =>
      visibleDirect.has(node.key)
        ? {}
        : { "data-lf-filter-hidden": node.key, hidden: "until-found" };
    const drawRow = (node: SourceNode) =>
      typeof node === "string" || !directRows?.has(node)
        ? drawSource(h, node)
        : drawSource(h, node, { attrs: attrs(node) });

    const renderedChildren = nodes.map((node) => {
      if (delegated) {
        return isOptions(node)
          ? FilterScope(h, {
              key: `filter-scope-${node.key}`,
              props: {
                visible: filterActive && sharedItems.length > 0 ? visibleShared : null,
              },
              onEmit: {
                Collected: ({ reports: next }) =>
                  Message.Reported({ key: node.key, reports: next }),
              },
              view: () => drawSource(h, node),
            })
          : drawSource(h, node);
      }
      if (typeof node !== "string" && node.tag === "section") {
        return drawSource(h, node, {
          attrs: attrs(node),
          children: node.children.map(drawRow),
        });
      }
      return drawRow(node);
    });

    return drawRoot(h, (root) =>
      root.onMount(Watch()).children(tools, contents(h, renderedChildren)),
    );
  },
});

export default defineWidget("lf-filter", Filter, { kept: ["filter"] });
