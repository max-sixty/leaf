/* lf-orders-shards: the eight shards, one row each, from two sources at once: the `metrics`
 * readings (disk and its week, replica lag and its half hour) and the slow-query log,
 * whose runs on each replica stand as bars under that replica's lag.
 *
 * The pointer on any lag line sets one moment for all eight: the crosshair stands at it
 * on every line and the Now column reads each shard's lag then. An authored child with
 * `data-after="sN"` (the agent's note) stands under shard sN's row, joined to it; its
 * `data-at` time is marked on that shard's line while it is in the window. Each row is a
 * datum, so Ask opens Leaf's comment box on the shard, and Leaf marks and opens its
 * conversations beside the row. */
import {
  Atom,
  Effect,
  Html,
  Mount,
  Queue,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  itemMarks,
  renderHost,
  renderSource,
  Kept,
  readThreads,
  widgetProps,
  ComposeThread,
} from "/runtime/leaf.js";
import {
  DISK_CRIT,
  DISK_WARN,
  Delivered,
  LAG_CRIT,
  LAG_STEP,
  LAG_WARN,
  SHARDS,
  clamp,
  clock,
  icon,
  lane,
  level,
  nf,
  secs,
  statusIcon,
} from "../orders.js";

const Msg = UiSchema.TaggedEnum({
  Pointed: { at: Schema.NullOr(Schema.Number) },
  Asked: { item: Schema.String },
  ToggledNote: {},
});

const Props = Schema.Struct({
  ...widgetProps,
  metrics: Schema.optional(Delivered),
  log: Schema.optional(Delivered),
});

// The pointer's place along any lag line, as a fraction of its width, or null off them.
const Pointer = Mount.makeStream("lf-orders-shards/Pointer", { args: {} }, (host) =>
  Stream.callback((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const move = (event) => {
          const spark =
            event.target instanceof Element && event.target.closest(".spark");
          if (!spark) return Queue.offerUnsafe(queue, Msg.Pointed({ at: null }));
          const r = spark.getBoundingClientRect();
          Queue.offerUnsafe(
            queue,
            Msg.Pointed({ at: clamp((event.clientX - r.left) / r.width, 0, 1) }),
          );
        };
        const leave = () => Queue.offerUnsafe(queue, Msg.Pointed({ at: null }));
        host.addEventListener("pointermove", move);
        host.addEventListener("pointerleave", leave);
        return () => {
          host.removeEventListener("pointermove", move);
          host.removeEventListener("pointerleave", leave);
        };
      }),
      (off) => Effect.sync(off),
    ),
  ),
);

const yOf = (v, ymax) => 99 - (v / ymax) * 93;

function pathOf(series, ymax) {
  let line = "";
  let area = "";
  let run = [];
  const flush = () => {
    if (!run.length) return;
    const pts = run.map(([x, y]) => `${x} ${y.toFixed(2)}`).join("L");
    line += `M${pts}`;
    area += `M${run[0][0]} 99.5L${pts}L${run.at(-1)[0]} 99.5Z`;
    run = [];
  };
  series.forEach((v, i) => (v == null ? flush() : run.push([i, yOf(v, ymax)])));
  flush();
  return { line, area };
}

function slopePerDay(series) {
  const pts = series.map((v, i) => [i, v]).filter((p) => p[1] != null);
  const n = pts.length;
  const mx = pts.reduce((a, p) => a + p[0], 0) / n;
  const my = pts.reduce((a, p) => a + p[1], 0) / n;
  let sxy = 0;
  let sxx = 0;
  for (const [x, y] of pts) {
    sxy += (x - mx) * (y - my);
    sxx += (x - mx) ** 2;
  }
  return (sxy / sxx) * 24; // the disk history has one point an hour
}

function lagOf(readings) {
  const m = readings.metrics;
  const series = SHARDS.map((s) => m[`shard_lag.${s}`]?.series ?? []);
  const top = Math.max(0, ...series.flat().filter((v) => v != null));
  return {
    series,
    ymax: Math.max(40, Math.ceil(top / 10) * 10),
    n: Math.max(2, ...series.map((s) => s.length)),
    at: Date.parse(readings.at),
  };
}

const ShardsNoteHidden = Kept.atom({
  key: "noteHidden",
  schema: Schema.Boolean,
  defaultValue: () => false,
});

// The shards an open thread is about. Leaf marks those, so each gives the mark the place
// its Ask takes on the others.
const Discussed = UiAtom.share(
  Atom.make((get) =>
    readThreads(get)
      .threads.filter((thread) => !thread.resolved && thread.anchor?.item)
      .map((thread) => thread.anchor.item),
  ),
  { name: "Shards.discussed" },
);

const Shards = Html.component({
  name: "lf-orders-shards",
  props: Props,
  model: Schema.Struct({
    at: Schema.NullOr(Schema.Number),
  }),
  message: Msg,
  reads: {
    noteHidden: { provider: ShardsNoteHidden, select: (_model, props) => props },
    discussed: Discussed,
  },
}).make({
  init: () => ({ at: null }),
  update: {
    Pointed: ($, { at }) => ($.model.at === at ? $ : $.evolve({ at })),
    Asked: ($, { item }) => $.run(ComposeThread.make({ item })),
    ToggledNote: ($) => $.run(ShardsNoteHidden.set($.props, !$.reads.noteHidden)),
  },
  view: (h, model) => {
    const { noteHidden, discussed } = h.reads;
    const readings = h.props.metrics?.value ?? null;
    const origin = h.props.metrics?.origin ?? null;
    const log = h.props.log?.value ?? null;
    const notes = new Map(
      (h.props.children ?? [])
        .filter((c) => typeof c !== "string" && c.attrs["data-after"])
        .map((c) => [c.attrs["data-after"], c]),
    );
    const head = h.div
      .key("head")
      .class("srow shead")
      .attr("role", "row")
      .children(
        h.span.attr("role", "columnheader").children("Shard"),
        h.span
          .class("c-disk")
          .attr("role", "columnheader")
          .children("Disk", h.span.class("wide").children(" used")),
        h.span.class("c-growth num").attr("role", "columnheader").children("Per day"),
        h.span.class("c-lag").attr("role", "columnheader").children("Replica lag"),
        h.span
          .class("c-now num")
          .attr("role", "columnheader")
          .children(nowHead(h, readings, model.at)),
        h.span.attr("aria-hidden", "true"),
      );
    if (!readings)
      return renderHost(h, (root) =>
        root.children(
          head,
          h.p.key("wait").class("empty").children("Waiting for the first readings."),
        ),
      );
    const lag = lagOf(readings);
    const idx = model.at == null ? null : Math.round(model.at * (lag.n - 1));
    const span = (lag.n - 1) * LAG_STEP * 1000;
    const start = lag.at - span;
    const rows = [];
    SHARDS.forEach((s, k) => {
      const note = notes.get(s);
      rows.push(
        shardRow(h, {
          s,
          k,
          readings,
          origin,
          lag,
          idx,
          log,
          start,
          span,
          note,
          noteHidden,
          asks: !discussed.includes(`shard-${s}`),
        }),
      );
      if (note)
        rows.push(
          h.div
            .key(`note:${s}`)
            .class("note-slot")
            .attr("role", "row")
            .attr("hidden", noteHidden ? "until-found" : undefined)
            .on("beforematch", Msg.ToggledNote())
            .children(h.div.attr("role", "cell").children(renderSource(h, note))),
        );
    });
    return renderHost(h, (root) =>
      root
        .class(idx != null && "hover")
        .style({ "--xh": String(idx == null ? 0 : idx / (lag.n - 1)) })
        .onMount(Pointer({}))
        .children(head, rows, axis(h, lag)),
    );
  },
});

function nowHead(h, readings, at) {
  if (!readings || at == null) return h.span.attr("id", "now-head").children("Now");
  const lag = lagOf(readings);
  const i = Math.round(at * (lag.n - 1));
  return h.span
    .attr("id", "now-head")
    .class("hist")
    .children(clock(lag.at - (lag.n - 1 - i) * LAG_STEP * 1000));
}

function shardRow(
  h,
  { s, k, readings, origin, lag, idx, log, start, span, note, noteHidden, asks },
) {
  const m = readings.metrics;
  const disk = m[`shard_disk.${s}`];
  const dv = disk?.value;
  const st = dv == null ? "" : level(dv, DISK_WARN, DISK_CRIT);
  const g = disk?.series ? slopePerDay(disk.series) : null;
  const series = lag.series[k];
  const quiet = Math.max(0, ...series.filter((v) => v != null)) < LAG_WARN;
  const { line, area } = pathOf(series, lag.ymax);
  const now = idx == null ? series.at(-1) : series[idx];
  const runs = (log?.rows ?? []).filter(
    (r) => r.shard === s && r.role === "replica" && Date.parse(r.at) > start,
  );
  const datum = `shard-${s}`;
  const noteAt = note?.attrs["data-at"] ? Date.parse(note.attrs["data-at"]) : NaN;
  const noteI = lag.n - 1 - (lag.at - noteAt) / (LAG_STEP * 1000);
  const notePeak = Number(note?.attrs["data-peak"] ?? 0);
  const cls = ["srow", "shard"];
  if (st === "warn") cls.push("disk-warn");
  if (st === "crit") cls.push("disk-crit");
  if (quiet) cls.push("quiet");
  if (note && !noteHidden) cls.push("noted");
  const clip = `over30-${s}`;
  return itemMarks(h.div, datum, origin, { label: `Shard ${s}` })
    .class(cls.join(" "))
    .attr("id", datum)
    .attr("role", "row")
    .children(
      h.span.class("sid").attr("role", "rowheader").children(s),
      h.span
        .class("meter")
        .attr("role", "cell")
        .attr("aria-hidden", "true")
        .children(h.i.style({ "--v": `${clamp(dv ?? 0, 0, 100)}%` })),
      h.span
        .class("pct")
        .attr("role", "cell")
        .children(statusIcon(h, st), dv == null ? "–" : `${nf(dv, 1)}%`),
      h.span
        .class("growth num")
        .attr("role", "cell")
        .children(g == null ? "" : `${g >= 0 ? "+" : "−"}${nf(Math.abs(g), 2)}%`),
      h.span
        .class("spark")
        .attr("role", "cell")
        .attr("aria-hidden", "true")
        .children(
          h.svg
            .attr("viewBox", `0 0 ${lag.n - 1} 100`)
            .attr("preserveAspectRatio", "none")
            .children(
              h.defs.children(
                h.clipPath
                  .attr("id", clip)
                  .attr("clipPathUnits", "userSpaceOnUse")
                  .children(
                    h.rect
                      .attr("x", "-1")
                      .attr("y", "-10")
                      .attr("width", "100000")
                      .attr("height", String(yOf(LAG_CRIT, lag.ymax) + 10)),
                  ),
              ),
              h.line
                .class("base")
                .attrs({ x1: "0", x2: String(lag.n - 1), y1: "99.5", y2: "99.5" }),
              h.path.class("area").attr("d", area),
              h.path.class("ln").attr("d", line),
              h.g
                .attr("clip-path", `url(#${clip})`)
                .children(
                  h.path.class("area hot-area").attr("d", area),
                  h.path.class("ln hot").attr("d", line),
                ),
            ),
          h.i.class("xhair"),
          h.i.class("hdot").style({ "--hy": `${yOf(now ?? 0, lag.ymax)}%` }),
          h.span.class("runs").children(
            runs.map((r) => {
              const end = Date.parse(r.at);
              const from = Math.max(start, end - r.seconds * 1000);
              return h.i
                .key(`run:${r.id}`)
                .class("run")
                .attr("data-q", String(r.id))
                .style({
                  left: `${((from - start) / span) * 100}%`,
                  width: `${((Math.min(end, lag.at) - from) / span) * 100}%`,
                });
            }),
          ),
          noteI >= 0 && noteI <= lag.n - 1
            ? h.i.class("nmark").style({
                "--nx": `${(noteI / (lag.n - 1)) * 100}%`,
                "--ny": `${Math.max(14, yOf(notePeak, lag.ymax))}%`,
              })
            : null,
        ),
      h.span
        .class("now")
        .attr("role", "cell")
        .children(
          now == null
            ? "–"
            : [...statusIcon(h, level(now, LAG_WARN, LAG_CRIT)), `${secs(now)} s`],
        ),
      note
        ? h.span
            .class("lane")
            .attr("role", "cell")
            .children(
              h.button
                .class("mark")
                .attr("type", "button")
                .attr("aria-expanded", String(!noteHidden))
                .attr("aria-label", `The agent’s note on ${s}’s replica lag`)
                .on("click", Msg.ToggledNote())
                .children(icon(h, "i-agent"), h.b.children("!")),
            )
        : asks
          ? lane(h, { name: `shard ${s}`, ask: Msg.Asked({ item: datum }), cell: true })
          : h.span.class("lane").attr("role", "cell"),
    );
}

// Under the lines, their time axis, then the key to what they draw, each on a row of
// its own so no label stands over another at any width.
function axis(h, lag) {
  return [
    h.div
      .key("axis")
      .class("srow saxis")
      .attr("aria-hidden", "true")
      .children(
        h.span
          .class("c-lag")
          .children(h.span.children("30 min ago"), h.span.children("now")),
      ),
    h.div
      .key("key")
      .class("srow skey")
      .attr("aria-hidden", "true")
      .children(
        h.p
          .class("c-lag")
          .children(
            h.span.children(h.i.class("k-run"), "slow query on the replica"),
            h.span.children(h.i.class("k-hot"), `over ${LAG_CRIT} s`),
            h.span.children(`scale 0–${lag.ymax} s`),
          ),
      ),
  ];
}

export default Shards;
