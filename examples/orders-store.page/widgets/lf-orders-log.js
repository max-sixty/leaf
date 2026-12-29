/* lf-orders-log: the slow-query log from a `slow-query-log` source. It shows the newest
 * runs, the longest, or one row per statement, filtered by client, shard and query; a row
 * opens to its SQL, parameters and where its duration sits among every run of that
 * statement.
 *
 * The view, filters and open rows are this tab's (`kept`), keyed by query id, so a new
 * delivery of the log redraws the rows around an open one and leaves it open. Each query
 * row is a datum: Ask opens Leaf's comment box on it, and Leaf marks and opens its
 * conversations beside the row. */
import { Html, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  datumMarks,
  defineWidget,
  drawRoot,
  Kept,
  widgetProps,
  WidgetReveal,
} from "/runtime/effect-widget.js";
import { ComposeThread } from "/runtime/threads.js";
import { PresentCopy } from "/runtime/widget-api.js";
import { actionPress, offerAttributes } from "/runtime/lib/controls.js";
import { counted } from "/runtime/lib/words.js";
import { Delivered, SHARDS, clock, icon, lane, median, secs } from "../orders.js";

const Msg = UiSchema.TaggedEnum({
  Chose: {
    field: Schema.Literals(["view", "client", "shard", "query"]),
    value: Schema.String,
  },
  Toggled: { key: Schema.String },
  ShowRuns: { query: Schema.String },
  Asked: { datum: Schema.String },
  Travelled: { id: Schema.Number, key: Schema.String },
});

// What the last trip Leaf made to a query here came to (`WidgetReveal`).
const Shown = Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Schema.String) });

const Props = Schema.Struct({ ...widgetProps, log: Schema.optional(Delivered) });
const Model = Schema.Struct({
  view: Schema.String,
  client: Schema.String,
  shard: Schema.String,
  query: Schema.String,
  open: Schema.Array(Schema.String),
  shown: Schema.NullOr(Shown),
});

const HEAD = {
  time: ["Finished", "Shard", "Client", "Duration"],
  dur: ["Finished", "Shard", "Client", "Duration"],
  sql: ["Runs", "Mostly on", "Client", "Longest"],
};
const VIEWS = [
  ["time", "Newest"],
  ["dur", "Longest"],
  ["sql", "By statement"],
];

// The queries one row of "By statement" stands for: those their client gives one name.
const kind = (q) => q.action || q.statement;
const named = (words) => oneLine(words.replaceAll("_", " "));
const oneLine = (sql) => sql.replace(/\s+/g, " ").trim();
// A statement's keywords and parameters, each drawn in a span of its own class.
const TOKEN =
  /\b(SELECT|FROM|JOIN|ON|WHERE|AND|OR|GROUP BY|ORDER BY|LIMIT|UPDATE|SET|INSERT INTO|VALUES|CONFLICT|DO NOTHING|FOR UPDATE OF|SKIP LOCKED|AS|DISTINCT|DESC|ANY)\b|\$\d+/g;
const highlight = (h, sql) => {
  const out = [];
  let at = 0;
  for (const match of sql.matchAll(TOKEN)) {
    if (match.index > at) out.push(sql.slice(at, match.index));
    out.push(h.span.class(match[1] ? "kw" : "pm").children(match[0]));
    at = match.index + match[0].length;
  }
  if (at < sql.length) out.push(sql.slice(at));
  return out;
};
// A scale's top: the next 1, 2 or 5 times a power of ten at or above `v`.
const niceTop = (v) => {
  const step = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 5, 10].map((m) => m * step).find((top) => top >= v);
};

const kept = (props, name, fallback) => {
  const v = props.kept?.[name];
  return v === undefined ? fallback : v;
};

const Log = Html.component({
  name: "lf-orders-log",
  props: Props,
  model: Model,
  message: Msg,
  // Leaf asks the log to draw a query a link or a thread names (`#log-table:q-123`):
  // where the filters hide it, the log clears them and opens that row.
  reads: {
    reveal: {
      provider: WidgetReveal,
      optional: true,
      onChange: (trip) => (trip ? Msg.Travelled(trip) : undefined),
      report: (model) => model.shown,
    },
  },
}).make({
  init: ({ props }) => ({
    view: kept(props, "view", "time"),
    client: kept(props, "client", ""),
    shard: kept(props, "shard", ""),
    query: kept(props, "query", ""),
    open: kept(props, "open", []),
    shown: null,
  }),
  update: {
    Chose: ($, { field, value }) =>
      $.evolve({ [field]: value }).run(
        Kept.set({ id: $.props.id ?? "", name: field, scope: $.props.scope }, value),
      ),
    ShowRuns: ($, { query }) =>
      $.evolve({ view: "dur", query }).run(
        Kept.set({ id: $.props.id ?? "", name: "view", scope: $.props.scope }, "dur"),
        Kept.set({ id: $.props.id ?? "", name: "query", scope: $.props.scope }, query),
      ),
    Toggled: ($, { key }) => {
      const open = $.model.open.includes(key)
        ? $.model.open.filter((k) => k !== key)
        : [...$.model.open, key];
      return $.evolve({ open }).run(
        Kept.set({ id: $.props.id ?? "", name: "open", scope: $.props.scope }, open),
      );
    },
    Asked: ($, { datum }) => $.run(ComposeThread.make({ datum })),
    Travelled: ($, { id, key }) => {
      const run = ($.props.log?.value?.rows ?? []).find(
        (r) => r.kind !== "control" && `q-${r.id}` === key,
      );
      if (!run) return $.evolve({ shown: () => ({ id, at: null }) });
      const { view, client, shard, query } = $.model;
      const shown = () => ({ id, at: key });
      if (
        view !== "sql" &&
        (!client || run.client === client) &&
        (!shard || run.shard === shard) &&
        (!query || kind(run) === query)
      )
        return $.evolve({ shown });
      const row = `q:${run.id}`;
      const open = $.model.open.includes(row) ? $.model.open : [...$.model.open, row];
      const cleared = { view: "time", client: "", shard: "", query: "", open };
      return $.evolve({ ...cleared, shown }).run(
        ...Object.entries(cleared).map(([name, value]) =>
          Kept.set({ id: $.props.id ?? "", name, scope: $.props.scope }, value),
        ),
      );
    },
  },
  view: (h, model) => {
    const log = h.props.log?.value ?? null;
    const origin = h.props.log?.origin ?? null;
    const rows = log?.rows ?? [];
    const queries = rows.filter((r) => r.kind !== "control");
    const counts = new Map();
    for (const q of queries) counts.set(q.client, (counts.get(q.client) || 0) + 1);
    const clients = [...counts.keys()].sort(
      (a, b) => counts.get(b) - counts.get(a) || a.localeCompare(b),
    );
    const kinds = [
      ...new Set([...(model.query ? [model.query] : []), ...queries.map(kind)]),
    ].sort((a, b) => named(a).localeCompare(named(b)));
    const match = (r) =>
      (!model.client || r.client === model.client) &&
      (!model.shard || r.shard === model.shard) &&
      (!model.query || kind(r) === model.query);
    const picked = queries.filter(match);
    const maxDur = Math.max(10, ...queries.map((q) => q.seconds));
    const bySql = new Map();
    for (const q of queries) {
      if (!bySql.has(q.statement)) bySql.set(q.statement, []);
      bySql.get(q.statement).push(q);
    }
    let list;
    let count;
    if (model.view === "sql") {
      const groups = new Map();
      for (const q of picked) {
        const k = kind(q);
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(q);
      }
      const total = (runs) => runs.reduce((s, q) => s + q.seconds, 0);
      list = [...groups.values()]
        .map((runs) => ({
          key: `g:${runs[0].action || oneLine(runs[0].statement)}`,
          kind: "group",
          runs,
        }))
        .sort((x, y) => total(y.runs) - total(x.runs));
      count = counted(list.length, "kind of query", "kinds of query");
    } else {
      list = rows.filter((r) =>
        r.kind === "control" ? !model.client && !model.shard && !model.query : match(r),
      );
      if (model.view === "dur")
        list = list
          .filter((r) => r.kind !== "control")
          .sort((x, y) => y.seconds - x.seconds);
      list = list.map((r) =>
        r.kind === "control"
          ? { key: `c:${r.id}`, kind: "control", r }
          : { key: `q:${r.id}`, kind: "query", r },
      );
      count =
        picked.length === queries.length
          ? ""
          : `${picked.length} of ${queries.length} queries`;
    }
    const [a, b, c, d] = HEAD[model.view];
    const body = [];
    for (const item of list) {
      const open = model.open.includes(item.key);
      if (item.kind === "control") body.push(controlRow(h, item));
      else if (item.kind === "group") {
        body.push(groupRow(h, item, maxDur, open));
        if (open) body.push(groupDetail(h, item));
      } else {
        body.push(queryRow(h, item, maxDur, open, origin));
        if (open) body.push(queryDetail(h, item, bySql.get(item.r.statement)));
      }
    }
    return drawRoot(h, (root) =>
      root.children(
        h.p
          .key("sub")
          .class("log-sub")
          .children(`Statements over 1 s, the latest ${queries.length}`),
        h.div
          .key("filters")
          .class("filters")
          .attr("role", "toolbar")
          .attr("aria-label", "Filter slow queries")
          .children(
            seg(
              h,
              "view",
              "Show",
              VIEWS.map(([v, label]) => [v, label, null]),
              model.view,
            ),
            seg(
              h,
              "client",
              "Client",
              [
                ["", "All clients", queries.length],
                ...clients.map((cl) => [cl, cl, counts.get(cl)]),
              ],
              model.client,
            ),
            pick(
              h,
              "query",
              "Query",
              "All queries",
              kinds.map((k) => [k, named(k)]),
              model.query,
            ),
            pick(
              h,
              "shard",
              "Shard",
              "All shards",
              SHARDS.map((s) => [s, s]),
              model.shard,
            ),
            h.p.class("count").children(count),
          ),
        h.div
          .key("grid")
          .class("lgrid")
          .attr("role", "table")
          .attr("aria-label", "Slow queries")
          .children(
            h.div
              .key("head")
              .class("lrow lhead")
              .attr("role", "row")
              .children(
                h.span.attr("aria-hidden", "true"),
                h.span.class("h-a").attr("role", "columnheader").children(a),
                h.span.class("h-b").attr("role", "columnheader").children(b),
                h.span.class("h-c").attr("role", "columnheader").children(c),
                h.span
                  .class("c-dur")
                  .attr("role", "columnheader")
                  .children(h.span.class("h-d").children(d)),
                h.span.class("c-sql").attr("role", "columnheader").children("Query"),
                h.span.attr("aria-hidden", "true"),
              ),
            body,
            list.length
              ? null
              : h.p
                  .key("empty")
                  .class("empty")
                  .children("No slow queries match these filters."),
          ),
      ),
    );
  },
});

function pick(h, field, label, all, options, current) {
  return h.label.class("sel").children(
    h.span.class("vh").children(label),
    h.select
      .attr("name", field)
      .on("change", ({ value }) => Msg.Chose({ field, value }))
      .children(
        [["", all], ...options].map(([value, text]) =>
          h.option
            .key(value)
            .attr("value", value)
            .prop("selected", current === value)
            .children(text),
        ),
      ),
  );
}

function seg(h, field, label, options, current) {
  return h.div
    .class("seg")
    .attr("role", "group")
    .attr("aria-label", label)
    .children(
      options.map(([value, text, n]) =>
        h.button
          .key(`${field}:${value}`)
          .attr("type", "button")
          .attr("aria-pressed", String(current === value))
          .on("click", Msg.Chose({ field, value }))
          .children(text, n == null ? null : h.span.class("n").children(String(n))),
      ),
    );
}

// A query by the name its client tags it with, or by its statement where it has none;
// opening its row shows the statement whole.
const stmt = (h, q) =>
  q.action
    ? h.span.class("qname").children(q.action.replaceAll("_", " "))
    : h.span.class("sqlline").children(oneLine(q.statement));

// The first cell's button opens the row, as a press on any other cell but the lane does,
// so Ask in the lane opens only the comment box.
const chevron = (h, key, open, what) =>
  h.span
    .class("chev")
    .attr("role", "cell")
    .children(
      h.button
        .attr("type", "button")
        .attr("aria-expanded", String(open))
        .attr("aria-label", `Show ${what}`)
        .on("click", Msg.Toggled({ key }))
        .children(icon(h, "i-chev")),
    );

function queryRow(h, { key, r: q }, maxDur, open, origin) {
  const datum = `q-${q.id}`;
  const toggle = Msg.Toggled({ key });
  return h.div
    .key(key)
    .class(open ? "lrow q open" : "lrow q")
    .attr("id", datum)
    .attr("role", "row")
    .attrs(
      datumMarks(datum, origin, {
        identity: datum,
        label: `${q.client} on ${q.shard} ${q.role}, ${secs(q.seconds)} s at ${clock(q.at)}`,
      }),
    )
    .children(
      chevron(h, key, open, `the query that finished at ${clock(q.at)}`),
      h.span.class("t").attr("role", "cell").on("click", toggle).children(clock(q.at)),
      h.span
        .class("where")
        .attr("role", "cell")
        .on("click", toggle)
        .children(h.b.children(q.shard), h.span.children(q.role)),
      h.span.class("who").attr("role", "cell").on("click", toggle).children(q.client),
      h.span
        .class("dur")
        .attr("role", "cell")
        .on("click", toggle)
        .children(
          h.span.class("num").children(`${secs(q.seconds)}\u00a0s`),
          h.span
            .class("bar")
            .style({ "--w": `${(q.seconds / maxDur) * 100}%` })
            .children(h.i),
        ),
      h.span
        .class("stmt")
        .attr("role", "cell")
        .on("click", toggle)
        .children(stmt(h, q)),
      lane(h, {
        name: `this ${q.client} query`,
        ask: Msg.Asked({ datum }),
        cell: true,
      }),
    );
}

function groupRow(h, { key, runs }, maxDur, open) {
  const ds = runs.map((q) => q.seconds);
  const lo = Math.min(...ds);
  const hi = Math.max(...ds);
  const md = median(ds);
  const on = new Map();
  for (const q of runs)
    on.set(`${q.shard} ${q.role}`, (on.get(`${q.shard} ${q.role}`) || 0) + 1);
  const [top, topN] = [...on].sort((x, y) => y[1] - x[1])[0];
  const [shard, role] = top.split(" ");
  const mostly =
    runs.length === 1
      ? [h.b.children(shard), h.span.children(role)]
      : topN / runs.length > 0.5
        ? [h.b.children(shard), h.span.children(`${topN} of ${runs.length}`)]
        : [h.span.style({ margin: "0" }).children(`${on.size} shards`)];
  const toggle = Msg.Toggled({ key });
  return h.div
    .key(key)
    .class(open ? "lrow q grp open" : "lrow q grp")
    .attr("role", "row")
    .children(
      chevron(
        h,
        key,
        open,
        `every run of ${runs[0].action?.replaceAll("_", " ") ?? "this query"}`,
      ),
      h.span
        .class("t")
        .attr("role", "cell")
        .on("click", toggle)
        .children(`${runs.length} ${runs.length === 1 ? "run" : "runs"}`),
      h.span.class("where").attr("role", "cell").on("click", toggle).children(mostly),
      h.span
        .class("who")
        .attr("role", "cell")
        .on("click", toggle)
        .children(runs[0].client),
      h.span
        .class("dur")
        .attr("role", "cell")
        .on("click", toggle)
        .children(
          h.span.class("num").children(`${secs(hi)}\u00a0s`),
          h.span
            .class("bar range")
            .style({
              "--lo": `${(lo / maxDur) * 100}%`,
              "--hi": `${(hi / maxDur) * 100}%`,
              "--md": `${(md / maxDur) * 100}%`,
            })
            .children(h.i, h.b),
        ),
      h.span
        .class("stmt")
        .attr("role", "cell")
        .on("click", toggle)
        .children(stmt(h, runs[0])),
      h.span.class("lane").attr("role", "cell"),
    );
}

function controlRow(h, { key, r }) {
  return h.div
    .key(key)
    .class("lrow ctl")
    .attr("role", "row")
    .children(
      h.span,
      h.span.class("t").attr("role", "cell").children(clock(r.at)),
      h.span
        .class("ctlmsg")
        .attr("role", "cell")
        .children(
          r.reports === "analytics"
            ? "Report queries moved to the warehouse"
            : "Report queries moved back to the shard replicas",
        ),
    );
}

function codeBlock(h, sql, params) {
  return h.div.class("code").children(
    h.pre.children(highlight(h, sql)),
    // Copy stands at the statement's corner and copies it as written.
    h.div.attrs(offerAttributes("div", "code-tools lf-mark-bar")).children(
      actionPress(h, "mark", undefined, "Copy code", { action: "copy" }, (press) =>
        press.onMount(
          PresentCopy({
            value: sql,
            success: "Code copied",
            error: "Unable to copy code",
          }),
        ),
      ),
    ),
    params?.length
      ? h.dl
          .class("params")
          .children(
            params.flatMap((v, i) => [
              h.dt.key(`t${i}`).children(`$${i + 1}`),
              h.dd.key(`d${i}`).children(v),
            ]),
          )
      : null,
  );
}

// Every run of one statement as a dot on its own scale, from 0 to a round figure past
// its longest, with a tick at the median; `me`, the run the row is about, stands out.
function strip(h, runs, me) {
  const ds = runs.map((q) => q.seconds);
  const md = median(ds);
  const top = niceTop(Math.max(...ds));
  const at = (v) => `${(v / top) * 100}%`;
  return [
    h.div
      .class("strip")
      .attr("aria-hidden", "true")
      .children(
        runs.map((q) =>
          h.i
            .key(String(q.id))
            .class(q.id === me ? "me" : "")
            .style({ left: at(q.seconds) }),
        ),
        h.b.style({ left: at(md) }),
      ),
    h.div
      .class("strip-axis")
      .attr("aria-hidden", "true")
      .style({ "--md": at(md) })
      .children(
        h.span.children("0\u00a0s"),
        h.span.class("md").children(`median ${secs(md)}\u00a0s`),
        h.span.children(`${top}\u00a0s`),
      ),
    me == null
      ? null
      : h.p.class("strip-key").attr("aria-hidden", "true").children(h.i, "this run"),
  ];
}

function sameText(runs) {
  const ds = runs.map((q) => q.seconds);
  const on = new Map();
  for (const q of runs) on.set(q.shard, (on.get(q.shard) || 0) + 1);
  const [top, topN] = [...on].sort((a, b) => b[1] - a[1])[0];
  const where =
    runs.length > 2 && topN / runs.length > 0.5 ? `, ${topN} of them on ${top}` : "";
  return `${runs.length} runs of this query in the log${where}. Median ${secs(median(ds))}\u00a0s, longest ${secs(Math.max(...ds))}\u00a0s`;
}

function queryDetail(h, { r: q }, same) {
  const started = Date.parse(q.at) - q.seconds * 1000;
  return h.div
    .key(`d:${q.id}`)
    .class("detail")
    .attr("role", "row")
    .children(
      h.div.attr("role", "cell").children(codeBlock(h, q.statement, q.params)),
      h.div
        .class("facts")
        .attr("role", "cell")
        .children(
          h.p
            .class("when")
            .children(`Started ${clock(started)} UTC, finished ${clock(q.at)} UTC`),
          same.length < 2
            ? h.p.class("same").children("The only run of this query in the log.")
            : [
                h.p.class("same").children(`${sameText(same)}.`),
                ...strip(h, same, q.id),
              ],
          h.div.class("acts").children(
            h.button
              .class("btn agent")
              .attr("type", "button")
              .on("click", Msg.Asked({ datum: `q-${q.id}` }))
              .children(icon(h, "i-ask"), "Ask about this query"),
          ),
        ),
    );
}

function groupDetail(h, { key, runs }) {
  const total = runs.reduce((s, q) => s + q.seconds, 0);
  return h.div
    .key(`d${key}`)
    .class("detail")
    .attr("role", "row")
    .children(
      h.div.attr("role", "cell").children(codeBlock(h, runs[0].statement)),
      h.div
        .class("facts")
        .attr("role", "cell")
        .children(
          h.p
            .class("same")
            .children(`${sameText(runs)}, ${secs(total)}\u00a0s in total.`),
          strip(h, runs, null),
          h.div.class("acts").children(
            h.button
              .class("btn")
              .attr("type", "button")
              .on("click", Msg.ShowRuns({ query: kind(runs[0]) }))
              .children("Show each run"),
          ),
        ),
    );
}

export default defineWidget("lf-orders-log", Log, {
  kept: ["view", "client", "shard", "query", "open"],
});
