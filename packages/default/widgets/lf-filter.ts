/* Search and filter rows or direct `<lf-options>` children participating in `FilterShare`.
 * Rows stay in the authored tree while hidden so open disclosures, selections and links
 * remain intact, and Find / in-page travel reveal filtered rows until the next edit
 * without erasing the reader's query.
 *
 * Exports `FilterShare` so custom filter widgets and filterable children such as
 * `lf-options` can coordinate without coupling to `lf-filter`'s UI:
 * - A filterable child reads `FilterShare` (`optional: true`), reports
 *   `Array<{ key, id?, selected?, attrs, text }>`, marks hidden items with
 *   `hidden="until-found"` and `data-lf-filter-hidden="<key>"`, and relies on bubbling
 *   `beforematch` for reveal. `id` is the item's own, and the filter's `rows` output
 *   lists only items that have one.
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
  HtmlCommand,
  Mount,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  type WidgetComponent,
  renderHost,
  renderSource,
  Kept,
  type SourceElement,
  type SourceNode,
  sourceText,
  Tell,
  widgetProps,
} from "/runtime/leaf.js";
import { listenEvents, noop } from "/runtime/lib/effect-helpers.js";
import { reportFailure } from "/runtime/lib/failure.js";
import {
  buttonView,
  controlAttributes,
  buttonAttributes,
  radioGroup,
  searchFieldMarks,
  searchFieldView,
} from "/runtime/lib/controls.js";
import { elementChildren } from "/runtime/lib/source-nodes.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import { labelWords } from "/runtime/lib/text-format.js";
import {
  ANY,
  isOn,
  NumberRange,
  numerals,
  Range,
  roomOf,
  within,
} from "./filter-numbers.js";
import { FilterReport, FilterShare } from "./filter-share.js";

export { FilterShare };

const FilterReports = Schema.Array(FilterReport);
const sameReports = Schema.toEquivalence(FilterReports);

const ScopeMessage = UiSchema.TaggedEnum({
  Collected: { reports: FilterReports },
});

export const FilterScope = Html.component({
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
  update: ($, msg) => $.emit(msg),
});

const SelectionState = Schema.Literals(["all", "selected", "unselected"]);
type SelectionState = typeof SelectionState.Type;
const stateNames = { all: "All", selected: "Selected", unselected: "Unselected" };

const Criteria = Schema.Struct({
  query: Schema.String,
  fields: Schema.Record(Schema.String, Schema.Array(Schema.String)),
  ranges: Schema.Record(Schema.String, Range),
  state: SelectionState,
});
type Criteria = typeof Criteria.Type;

const searchMarks = searchFieldMarks("lf-filter-search", {
  name: "search",
  label: "Find",
});

const SearchRef = Html.ref("Filter.search", "input");

const empty: Criteria = { query: "", fields: {}, ranges: {}, state: "all" };

export const FilterKept = Kept.atom({
  key: "filter",
  schema: Criteria,
  defaultValue: () => empty,
});

const Message = UiSchema.TaggedEnum({
  Changed: { criteria: Criteria },
  ClearedSearch: {},
  ToggleValue: { field: Schema.String, value: Schema.String },
  ClearField: { field: Schema.String },
  Ranged: { field: Schema.String, range: Range },
  Found: { key: Schema.String },
  Placed: { lang: Schema.String },
  Reported: { key: Schema.String, reports: FilterReports },
});
type Msg = typeof Message.Type;

// A row Find or Leaf travel reveals in the filter's own `<lf-filter>` stays shown. A
// nested filter's row passes through too, and its key, unique on the page, names no row
// of this one, so revealing it here changes nothing. It also tells the author of a cell
// whose number can't be read, since its row would leave every range without a word, and
// says the language round the filter.
const Watch = Mount.makeStream(
  "Filter.Watch",
  { args: { unread: Schema.optional(Schema.String) } },
  (host: HTMLElement, _initial, changes) =>
    Stream.merge(
      listenEvents<Msg>((send, signal) => {
        send(
          Message.Placed({ lang: host.closest<HTMLElement>("[lang]")?.lang || "en" }),
        );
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
      changes.pipe(
        Stream.tap(({ unread }) =>
          Effect.sync(() => {
            if (unread) reportFailure(host, new TypeError(unread));
          }),
        ),
        Stream.drain,
      ),
    ),
);

const oneLine = (node: SourceNode) => labelWords(sourceText(node));

// A cell's value is the one its `<data>` states, or else its words.
const stated = (node: SourceElement): string | undefined =>
  node.tag === "data" && node.attrs.value !== undefined
    ? node.attrs.value
    : elementChildren(node.children)
        .map(stated)
        .find((value) => value !== undefined);

/** Text as Search compares it: a number is marked where it starts, after any zeros, so
 * "6" finds 06 March and 64 but not 16 March. */
const searchable = (text: string) =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/(?<!\d)0*(?=\d)/gu, "$&\0");

interface Row {
  readonly group: SourceElement | undefined;
  readonly values: readonly string[];
  /** The language each value is in, or null where a `<data>` states it. */
  readonly langs: readonly (string | null)[];
  readonly text: string;
}

// The names in a list, such as `Status, Last touched`.
const names = (list = "") =>
  list
    .split(",")
    .map((name) => name.trim())
    .filter(Boolean);
const slug = (field: string) => `data-${field.toLowerCase().replaceAll(" ", "-")}`;

/** The language in force at each element, `lang` round them all. */
const langsIn = (
  nodes: readonly SourceNode[],
  lang: string,
  found = new Map<SourceElement, string>(),
) => {
  for (const node of elementChildren(nodes)) {
    found.set(node, node.attrs.lang || lang);
    langsIn(node.children, found.get(node)!, found);
  }
  return found;
};

/** The rows the filter holds, and the elements that hold them: a section, whose heading
 *  and field values its rows take, a list, a box round a table, and the table's body,
 *  whose fields are the columns its headings name. */
function inventory(
  nodes: readonly SourceNode[],
  fields: readonly string[],
  lang: string,
) {
  const spoken = langsIn(nodes, lang);
  const rows = new Map<SourceElement, Row>();
  const holders = new Set<SourceElement>();
  const slugs = fields.map(slug);
  // A `<div>` with nothing in it but a table, such as a scroll box, is no row of its own
  // unless it gives a field.
  const boxes = ({ tag, attrs, children }: SourceElement) =>
    tag === "div" &&
    elementChildren(children).some((node) => node.tag === "table") &&
    children.every((node) =>
      typeof node === "string" ? !node.trim() : node.tag === "table",
    ) &&
    !slugs.some((slug) => slug in attrs);

  const table = (node: SourceElement, words: string) => {
    const parts = elementChildren(node.children);
    const head = parts.find((part) => part.tag === "thead");
    const names = elementChildren(elementChildren(head?.children).at(-1)?.children).map(
      oneLine,
    );
    const columns = fields.map((field) =>
      names.findIndex((name) => name.toLowerCase() === field.toLowerCase()),
    );
    const missing = fields.filter((_, i) => columns[i] === -1);
    if (missing.length)
      throw new Error(
        `lf-filter names ${missing.join(", ")}, and the table's headings are ${names.join(", ")}`,
      );
    for (const body of parts.filter((part) => part.tag === "tbody")) {
      holders.add(body);
      // A row that names the rows under it.
      const bands = elementChildren(body.children).filter((line) =>
        elementChildren(line.children).some((cell) => cell.attrs.scope === "rowgroup"),
      );
      const heading = bands.map(oneLine).join(" ");
      for (const line of elementChildren(body.children)) {
        if (bands.includes(line)) continue;
        const cells = elementChildren(line.children);
        const own = columns.map((at) =>
          cells.length === names.length ? cells[at] : undefined,
        );
        rows.set(line, {
          group: body,
          values: own.map((cell) => (cell ? (stated(cell) ?? oneLine(cell)) : "")),
          langs: own.map((cell) =>
            cell && stated(cell) !== undefined ? null : spoken.get(cell ?? line)!,
          ),
          text: [words, heading, ...cells.map(oneLine)].join(" "),
        });
      }
    }
  };
  const read = (children: readonly SourceNode[], group?: SourceElement, words = "") => {
    for (const node of elementChildren(children)) {
      if (node.tag === "table") {
        holders.add(node);
        table(node, words);
      } else if (node.tag === "ul" || node.tag === "ol" || boxes(node)) {
        holders.add(node);
        read(node.children, group, words);
      } else if (node.tag === "section" && !group) {
        holders.add(node);
        const [first] = elementChildren(node.children);
        const title = first && /^(h[1-6]|hgroup)$/u.test(first.tag) ? first : null;
        read(
          node.children.filter((child) => child !== title),
          node,
          title ? sourceText(title) : "",
        );
      } else
        rows.set(node, {
          group,
          values: slugs.map((slug) => node.attrs[slug] ?? group?.attrs[slug] ?? ""),
          langs: slugs.map(() => spoken.get(node)!),
          text: [words, sourceText(node)].join(" "),
        });
    }
  };
  read(nodes);
  return { rows, holders };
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

// Decimals past the sixth are a computed number's noise.
const PRECISE = 6;
/** The number in a cell's `bare` digits, or null. */
const numberIn = (digits: string) =>
  digits && Number.isFinite(Number(digits))
    ? Number(Number(digits).toFixed(PRECISE))
    : null;
const decimalsIn = (digits: string) =>
  Math.min(PRECISE, /\.(\d+)/u.exec(digits)?.[1]?.length ?? 0);

interface FacetInfo {
  readonly field: string;
  readonly label: string;
  readonly selected: readonly string[];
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
        .attrs(buttonAttributes("word", "lf-filter-trigger"))
        .attr("popovertarget", popId)
        // Leaf keeps this current as the popover toggles (dom/layer-stack.js).
        .attr("aria-expanded", "false")
        .attr("aria-pressed", count > 0 ? "true" : "false")
        .attr(
          "aria-label",
          count > 0 ? `${facet.label} (${count} selected)` : `Filter by ${facet.label}`,
        )
        .children([
          h.span
            .attr("data-lf-room", `${facet.label} (${facet.options.length})`)
            .children(h.span.children(text)),
          symbolSvg(h, "down", "lf-filter-chev"),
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
          h.div.class("lf-rows-head lf-filter-menu-head").children([
            h.span.class("lf-filter-menu-title").children(facet.label),
            h.button
              .attrs(buttonAttributes("word", "lf-filter-menu-clear"))
              .attr("aria-disabled", count === 0 ? "true" : undefined)
              .on("click", Message.ClearField({ field: facet.field }))
              .children("Clear"),
          ]),
          h.div.class("lf-filter-menu-list").children(
            facet.options.map((opt) =>
              h.label
                .key(`opt-${facet.field}-${opt.value}`)
                .class("lf-filter-menu-row lf-choice")
                .attr(
                  "data-lf-filter-zero",
                  opt.count === 0 && !opt.checked ? "" : undefined,
                )
                .children([
                  h.input
                    .attrs(controlAttributes("input", "", { type: "checkbox" }))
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

const FilterProps = Schema.Struct(widgetProps);
const FilterModel = Schema.Struct({
  revealed: Schema.Array(Schema.String),
  reports: Schema.Record(Schema.String, FilterReports),
  heldHidden: Schema.NullOr(Schema.Array(Schema.String)),
  /** The language round the filter, or null until `Watch` has read it. */
  spoken: Schema.NullOr(Schema.String),
});
type FilterStep = Component.Step<typeof FilterModel.Type, Msg, never> & {
  readonly props: typeof FilterProps.Type;
};

const applyCriteria = ($: FilterStep, criteria: Criteria) => {
  const heldHidden = nextHeldHidden($.props.children, $.model.reports, criteria.state);
  return $.evolve({ revealed: [], heldHidden }).run(FilterKept.set($.props, criteria));
};

export const Filter = Html.component({
  name: "FilterWidget",
  props: FilterProps,
  model: FilterModel,
  message: Message,
  reads: {
    criteria: {
      provider: FilterKept,
      select: (_model, props) => props,
    },
  },
}).make({
  init: () => ({
    revealed: [],
    reports: {},
    heldHidden: null,
    spoken: null,
  }),
  update: {
    Placed: ($, { lang }) => $.evolve({ spoken: lang }),
    Changed: ($, { criteria }) => applyCriteria($, criteria),
    ClearedSearch: ($) =>
      applyCriteria($, { ...$.reads.criteria, query: "" }).run(
        HtmlCommand.focus(SearchRef, noop),
      ),
    ToggleValue: ($, { field, value }) => {
      const prev = $.reads.criteria.fields[field] ?? [];
      const nextVals = prev.includes(value)
        ? prev.filter((v) => v !== value)
        : [...prev, value];
      const nextFields: Record<string, readonly string[]> = {
        ...$.reads.criteria.fields,
        [field]: nextVals,
      };
      if (!nextVals.length) delete nextFields[field];
      return applyCriteria($, { ...$.reads.criteria, fields: nextFields });
    },
    ClearField: ($, { field }) => {
      if (!$.reads.criteria.fields[field]?.length) return $.model;
      const nextFields: Record<string, readonly string[]> = {
        ...$.reads.criteria.fields,
      };
      delete nextFields[field];
      return applyCriteria($, { ...$.reads.criteria, fields: nextFields });
    },
    Ranged: ($, { field, range }) => {
      const { [field]: _, ...ranges } = $.reads.criteria.ranges;
      return applyCriteria($, {
        ...$.reads.criteria,
        ranges: isOn(range) ? { ...ranges, [field]: range } : ranges,
      });
    },
    Found: ($, { key }) =>
      $.model.revealed.includes(key)
        ? $.model
        : $.evolve({ revealed: [...$.model.revealed, key] }),
    Reported: ($, { key, reports }) => {
      const prev = $.model.reports[key];
      if (prev !== undefined && sameReports(prev, reports)) return $.model;
      const nextReports = { ...$.model.reports, [key]: reports };
      const heldHidden =
        $.model.heldHidden === null
          ? nextHeldHidden($.props.children, nextReports, $.reads.criteria.state)
          : $.model.heldHidden;
      return $.evolve({ reports: nextReports, heldHidden });
    },
  },
  view: (h, { revealed, reports, heldHidden, spoken }) => {
    const lang = spoken ?? "en";
    const criteria = h.reads.criteria;
    const nodes = h.props.children ?? [];
    // A field of numbers has a unit, if only an empty one.
    const fields: { name: string; unit?: string }[] = [
      ...names(h.props.attrs.by).map((name) => ({ name })),
      ...names(h.props.attrs.numbers).map((field) => {
        const [name = "", unit = ""] = field.split(/:(.*)/su);
        return { name: name.trim(), unit: unit.trim() };
      }),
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
    const held = delegated
      ? null
      : inventory(
          nodes,
          fields.map(({ name }) => name),
          lang,
        );
    const directRows = held?.rows;

    interface Entry {
      readonly key: string;
      readonly id?: string | undefined;
      readonly values: readonly string[];
      readonly digits: readonly string[];
      readonly numbers: readonly (number | null)[];
      readonly text: string;
      readonly group?: SourceElement | undefined;
      readonly selected?: boolean | undefined;
    }
    const read: readonly (Omit<Entry, "digits" | "numbers"> & Pick<Row, "langs">)[] =
      directRows
        ? [...directRows].map(([{ key, attrs }, row]) => ({
            key,
            id: attrs.id,
            ...row,
          }))
        : sharedItems.map((item) => ({
            ...item,
            values: fields.map(({ name }) => item.attrs[slug(name)] ?? ""),
            langs: fields.map(() => item.attrs.lang || lang),
          }));
    const reading = new Map(
      [...new Set(read.flatMap(({ langs }) => langs))].map(
        (each) => [each, numerals(each ?? "en")] as const,
      ),
    );
    const entries = read.map((entry): Entry => {
      const digits = fields.map(({ unit }, i) =>
        unit === undefined
          ? ""
          : reading.get(entry.langs[i]!)!(entry.values[i] ?? "", unit),
      );
      return { ...entry, digits, numbers: digits.map(numberIn) };
    });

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
    const picks = fields.map(({ name }, i) => {
      const valid = totalByField[i];
      return (criteria.fields[name] ?? []).filter((val) => valid?.has(val));
    });
    const tests = fields.map(({ name, unit }, i) => {
      const range = criteria.ranges[name];
      const pick = picks[i] ?? [];
      if (unit === undefined)
        return pick.length
          ? (entry: Entry) => pick.includes(entry.values[i] ?? "")
          : undefined;
      return (
        range &&
        (({ numbers: { [i]: number = null } }: Entry) =>
          number !== null && within(range, number))
      );
    });
    const words = searchable(criteria.query).split(/\s+/u).filter(Boolean);
    const revealedSet = new Set(revealed);
    const effectiveHidden =
      heldHidden ??
      (criteria.state !== "all" ? snapshotHidden(sharedReports, criteria.state) : null);
    const hiddenSet = effectiveHidden ? new Set(effectiveHidden) : null;
    // Whether a row passes every filter but those `spared`.
    const passes = (entry: Entry, spared?: (field: number) => boolean) => {
      if (hiddenSet?.has(entry.key)) return false;
      if (!tests.every((test, i) => !test || spared?.(i) || test(entry))) return false;
      if (!words.length) return true;
      const haystack = searchable(`${entry.values.join(" ")} ${entry.text}`);
      return words.every((word) => haystack.includes(word));
    };
    const visibleDirect = new Set<string>(revealed);
    const visibleShared: string[] = [];
    const filterActive =
      tests.some(Boolean) || words.length > 0 || criteria.state !== "all";

    let shown = 0;
    let selectedCount = 0;
    let hasSelection = false;
    for (const entry of entries) {
      if (entry.selected !== undefined) {
        hasSelection = true;
        if (entry.selected) selectedCount++;
      }
      if (!revealedSet.has(entry.key) && !passes(entry)) continue;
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
    // The rows every other filter leaves.
    const without = (fi: number) =>
      entries.filter((entry) => passes(entry, (i) => i === fi));
    fields.forEach(({ name: field, unit }, fi) => {
      if (unit !== undefined) return;
      const totalsMap = totalByField[fi] ?? new Map<string, number>();
      if (totalsMap.size === 0) return;
      const counts = new Map<string, number>();
      for (const val of totalsMap.keys()) counts.set(val, 0);
      for (const entry of without(fi)) {
        const val = entry.values[fi] ?? "";
        if (val && counts.has(val)) counts.set(val, (counts.get(val) ?? 0) + 1);
      }
      const pickedSet = new Set(picks[fi] ?? []);
      facets.push({
        field,
        label: field,
        selected: picks[fi] ?? [],
        options: [...totalsMap.keys()].map((value) => ({
          value,
          count: counts.get(value) ?? 0,
          checked: pickedSet.has(value),
        })),
      });
    });

    const menuControls = facets.map((facet) => renderFacetMenu(h, facet));

    const numbersAt = (rows: readonly Entry[], fi: number) =>
      rows.flatMap((entry) => entry.numbers[fi] ?? []);
    const numberFields = fields.flatMap(({ name: label, unit }, fi) => {
      const values = numbersAt(entries, fi);
      if (unit === undefined || !values.length) return [];
      const decimals = Math.max(
        ...entries.map(({ digits }) => decimalsIn(digits[fi]!)),
      );
      const left = numbersAt(without(fi), fi);
      return {
        label,
        unit,
        decimals,
        lang: read.map(({ langs }) => langs[fi]).find(Boolean) ?? lang,
        values,
        left,
        range: criteria.ranges[label] ?? ANY,
      };
    });

    const selectionControls = hasSelection
      ? radioGroup(h, {
          key: "state-group",
          label: "Selection",
          items: SelectionState.literals,
          value: (state) => state,
          checked: (state) => criteria.state === state,
          onPick: (state) => Message.Changed({ criteria: { ...criteria, state } }),
          render: (button, state) => button.children(stateNames[state]),
        })
      : null;

    // A range also takes away the rows that have no number, which its bars don't count.
    const blanks = entries.filter(
      (entry) =>
        !passes(entry) &&
        passes(
          entry,
          (i) => fields[i]?.unit !== undefined && entry.numbers[i] === null,
        ),
    ).length;
    const ranged = fields.filter(({ unit }, i) => unit !== undefined && tests[i]);

    const search = (query: string) =>
      Message.Changed({ criteria: { ...criteria, query } });
    const statusText =
      delegated && sharedReports.length === 0
        ? ""
        : [
            shown ? `${shown} of ${entries.length}` : "No matches",
            blanks &&
              `${blanks} ${blanks === 1 ? "has" : "have"} no ${ranged.map(({ name }) => name).join(" or ")}`,
            shown && hasSelection && `${selectedCount} selected`,
          ]
            .filter(Boolean)
            .join(" · ");

    const tools = h.div
      .class("lf-filter-tools")
      .attr("data-lf-gen", "1")
      .attr("data-lf-filter-active", shown < entries.length ? "" : undefined)
      .children([
        searchFieldView(h, searchMarks, {
          value: criteria.query,
          input: (input) =>
            input
              .ref(SearchRef)
              .value(criteria.query)
              .on("input", ({ value }) => search(value)),
          onClear: Message.ClearedSearch(),
        }),
        ...menuControls,
        selectionControls,
        h.div
          .class("lf-filter-results")
          .children([
            h.span.attr("role", "status").children(statusText),
            buttonView(
              h,
              "symbol",
              undefined,
              undefined,
              { key: "reset", action: "reset" },
              (press) => press.on("click", Message.Changed({ criteria: empty })),
            ),
          ]),
        numberFields.length
          ? h.div
              .key("numbers")
              .class("lf-filter-numbers")
              .style({ "--room": `${Math.max(...numberFields.map(roomOf))}ch` })
              .children(
                numberFields.map((props) =>
                  NumberRange(h, {
                    key: `number-${props.label}`,
                    props,
                    onEmit: {
                      Changed: ({ range }) =>
                        Message.Ranged({ field: props.label, range }),
                    },
                  }),
                ),
              )
          : null,
      ]);

    // What another widget reads: the rows that match, whether or not Find has brought
    // back another.
    const matching = entries.flatMap((entry) =>
      entry.id && passes(entry) ? [entry.id] : [],
    );
    const attrs = (node: SourceElement) =>
      visibleDirect.has(node.key)
        ? {}
        : { "data-lf-filter-hidden": node.key, hidden: "until-found" };
    const groups = new Set([...(directRows?.values() ?? [])].map(({ group }) => group));
    const draw = (node: SourceNode): ReturnType<typeof renderSource<Msg>> => {
      if (typeof node === "string") return renderSource(h, node);
      if (directRows?.has(node)) return renderSource(h, node, { attrs: attrs(node) });
      if (!held?.holders.has(node)) return renderSource(h, node);
      return renderSource(h, node, {
        attrs: groups.has(node) ? attrs(node) : {},
        children: node.children.map(draw),
      });
    };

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
              view: () => renderSource(h, node),
            })
          : renderSource(h, node);
      }
      return draw(node);
    });

    const unread = fields.flatMap(({ name, unit }, i) => {
      if (!directRows || unit === undefined || spoken === null) return [];
      const bad = entries.find(
        ({ values, numbers }) => numbers[i] === null && /\d/u.test(values[i] ?? ""),
      )?.values[i];
      return bad
        ? `lf-filter reads no number${unit && ` in ${unit}`} in “${bad}”, under ${name}`
        : [];
    })[0];

    return renderHost(h, (root) =>
      root
        .onMount(Watch(unread ? { unread } : {}))
        .children(
          tools,
          renderedChildren,
          Tell(h, { key: "rows", props: { outputs: { rows: matching } } }),
        ),
    );
  },
});

export default Filter satisfies WidgetComponent;
