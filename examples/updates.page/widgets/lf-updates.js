/* lf-updates: the packages a codebase is behind on, its code drawn whole beside them, and
 * a thread from each change that touches the code to the lines it touches.
 *
 * Each package stands in one of three places, and the marks before its name say which.
 * Pressing a name opens the package over the cloth: what happened when it was tried, the
 * changes that land here in their authors' words, and the lines they land on. The foot
 * adds up the batch and hands it over as a written order.
 *
 * What the person settles is recorded whole at each change (`place`, `read`, `hand`), so
 * one Undo takes back one stroke. What is open is this tab's (`kept`). */
import {
  Atom,
  Command,
  Html,
  HtmlCommand,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  itemMarks,
  defineWidget,
  renderHost,
  renderSource,
  InputReading,
  Kept,
  Leaf,
  RecordAction,
  UndoAction,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";
import { OpenThread, readThreads } from "/runtime/threads.js";
import { noop } from "/runtime/lib/effect-helpers.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import {
  bytes,
  count,
  day,
  diffsOf,
  lay,
  listed,
  many,
  movedSince,
  orderOf,
  placeOf,
  reckon,
  secs,
  signed,
  TOTAL,
  WHERE,
  WHERE_WORDS,
} from "../updates.js";
import { drawCloth, followRow, holdCloth, outside, strokes, Threads } from "../draw.js";

const Msg = UiSchema.TaggedEnum({
  Opened: { id: Schema.String },
  OpenedThread: { id: Schema.String },
  Closed: {},
  Reached: { id: Schema.String },
  Walked: { by: Schema.Number },
  Aimed: { id: Schema.NullOr(Schema.String) },
  Placed: { id: Schema.String, where: Schema.String },
  PlacedHere: { where: Schema.String },
  Followed: {},
  Stroked: { where: Schema.String, ids: Schema.Array(Schema.String) },
  StrokeEnded: {},
  StrokeDropped: {},
  Reasoned: { id: Schema.String, value: Schema.String },
  Dated: { id: Schema.String, value: Schema.String },
  ReasonDone: { id: Schema.String },
  Reread: {
    entry: Schema.String,
    name: Schema.String,
    counts: Schema.Boolean,
    words: Schema.String,
  },
  ToggledLast: {},
  ClosedLast: {},
  ShowedOrder: {},
  Handed: {},
  TookBack: {},
  Travelled: { id: Schema.Number, key: Schema.String },
  Sized: { width: Schema.Number, height: Schema.Number, row: Schema.Number },
});

const Model = Schema.Struct({
  stop: Schema.NullOr(Schema.String),
  aimed: Schema.NullOr(Schema.String),
  stroke: Schema.NullOr(
    Schema.Struct({ where: Schema.String, ids: Schema.Array(Schema.String) }),
  ),
  // The cloth's height, and a row's beside it.
  size: Schema.Struct({
    width: Schema.Number,
    height: Schema.Number,
    row: Schema.Number,
  }),
  order: Schema.Boolean,
  // Whether what became of the last round is shown.
  last: Schema.Boolean,
  // Row awaiting focus after moving into or out of Drop.
  follow: Schema.NullOr(Schema.Struct({ id: Schema.String, where: Schema.String })),
  shown: Schema.NullOr(
    Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Schema.String) }),
  ),
});

// ---- The recorded state and the reckoning --------------------------------------------

const settledOf = (props) => ({
  places: props.state?.place?.detail?.places ?? {},
  entries: props.state?.read?.detail?.entries ?? {},
});

let held = {};
function readingOf(props, model, typed) {
  const data = props.updates?.value;
  if (!data) return null;
  if (
    held.data === data &&
    held.state === props.state &&
    held.stroke === model.stroke &&
    held.typed === typed
  )
    return held.reading;
  const settled = settledOf(props);
  // Words still being typed count from the first letter, wherever a reason is read.
  for (const [id, reason] of Object.entries(typed)) {
    const group = data.groups.find((g) => g.id === id);
    if (group)
      settled.places = {
        ...settled.places,
        [id]: {
          where: group.suggest.where,
          ...settled.places[id],
          reason: reason.trim(),
        },
      };
  }
  const painting = model.stroke
    ? Object.fromEntries(
        model.stroke.ids.map((id) => [
          id,
          { ...settled.places[id], where: model.stroke.where },
        ]),
      )
    : null;
  const reading = reckon(data, settled, painting);
  held = {
    data,
    state: props.state,
    stroke: model.stroke,
    typed,
    reading,
  };
  return reading;
}

const ORDER = ["breaks", "drop", "touches", "clear", "unread"];
const rowIds = (r) => ORDER.flatMap((kind) => r.found(kind).map((g) => g.id));

const PageThreads = UiAtom.share(
  Atom.make((get) => readThreads(get).threads),
  { name: "lf-updates/threads" },
);

// The group a comment's or a link's key is about.
const groupOfKey = (r, key) => {
  if (!key) return null;
  if (r.group(key)) return key;
  const head = key.split("/")[0];
  if (r.group(head)) return head;
  const by = r.groups.find(
    (g) =>
      g.members.some((p) => key.startsWith(`${p.id}/`)) ||
      g.tried.some((t) => key === `${t.id}/error`) ||
      g.at.some((id) => id === key),
  );
  return by?.id ?? null;
};

const Row = Html.ref("lf-updates/Row", "button");
const Pane = Html.ref("lf-updates/Pane", "section");
const Order = Html.ref("lf-updates/Order", "section");
const Hand = Html.ref("lf-updates/Hand", "button");
const Last = Html.ref("lf-updates/Last", "button");

const UPDATES_KEPT = {
  open: Kept.atom({
    key: "open",
    schema: Schema.NullOr(Schema.String),
    defaultValue: () => null,
  }),
  typed: Kept.atom({
    key: "typed",
    schema: Schema.Record(Schema.String, Schema.String),
    defaultValue: () => ({}),
  }),
};

const keep = ($, name, value) => UPDATES_KEPT[name].set($.props, value);
const record = (verb, detail) =>
  RecordAction.make({ verb, detail, summary: detail.says }).pipe(Command.asNoop);
const live = (props) => !props.readonly && Boolean(props.state);

const show = ($, open) => $.evolve({ order: false }).run(keep($, "open", open));

/* Put groups somewhere. One already back where it was suggested needs no record of its own,
 * unless the person gave it a reason or a day. */
function place($, ids, change, says, next = $) {
  if (!live($.props)) return next;
  const reading = readingOf($.props, { ...$.model, stroke: null }, $.reads.typed);
  const places = { ...settledOf($.props).places };
  for (const [id, reason] of Object.entries($.reads.typed)) {
    const group = reading.group(id);
    places[id] = {
      ...places[id],
      where: group.where,
      reason: reason.trim(),
    };
  }
  for (const id of ids) {
    const group = reading.group(id);
    places[id] = {
      ...places[id],
      where: group.where,
      ...change,
    };
  }
  return next.run(record("place", { places, says }));
}

const placeWords = (reading, ids, where) => {
  const names = ids.map((id) => reading.group(id).name);
  const verb = {
    now: ["goes in now", "go in now"],
    fix: ["goes with its fix", "go with their fixes"],
    wait: ["waits", "wait"],
    drop: ["is dropped instead", "are dropped instead"],
  }[where];
  return names.length > 4
    ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more ${verb[1]}`
    : `${listed(names)} ${verb[names.length === 1 ? 0 : 1]}`;
};

const Updates = Html.component({
  name: "lf-updates",
  props: Schema.Struct({
    ...widgetProps,
    updates: Schema.optional(InputReading()),
  }),
  model: Model,
  message: Msg,
  reads: {
    open: { provider: UPDATES_KEPT.open, select: (_model, props) => props },
    typed: { provider: UPDATES_KEPT.typed, select: (_model, props) => props },
    leaf: {
      provider: Leaf,
      optional: true,
      onChange: (ask) =>
        ask?._tag === "Show" ? Msg.Travelled({ id: ask.id, key: ask.key }) : undefined,
      report: (model) => ({ shown: model.shown }),
    },
    threads: PageThreads,
  },
}).make({
  init: () => ({
    stop: null,
    aimed: null,
    stroke: null,
    size: { width: 640, height: 718, row: 22 },
    order: false,
    last: false,
    follow: null,
    shown: null,
  }),
  update: {
    Opened: ($, { id }) =>
      $.reads.open === id
        ? show($, null)
        : show($, id)
            .evolve({ stop: id })
            .run(
              // In a narrow window the package covers the list, so it takes the keys.
              HtmlCommand.focus($.model.size.row > 22 ? Pane : Row.at(id), noop),
            ),
    OpenedThread: ($, { id }) =>
      $.run(OpenThread.make({ thread: id }).pipe(Command.asNoop)),
    ToggledLast: ($) =>
      $.evolve({ last: !$.model.last }).run(HtmlCommand.focus(Last, noop)),
    ClosedLast: ($) => $.evolve({ last: false }),
    Closed: ($) => {
      if ($.model.last)
        return $.evolve({ last: false }).run(HtmlCommand.focus(Last, noop));
      if ($.model.order)
        return $.evolve({ order: false }).run(HtmlCommand.focus(Hand, noop));
      if (!$.reads.open) return $;
      const back = $.reads.open;
      return show($, null)
        .evolve({ stop: back })
        .run(HtmlCommand.focus(Row.at(back), noop));
    },
    Sized: ($, { width, height, row }) => {
      const { size } = $.model;
      return size.width === width && size.height === height && size.row === row
        ? $
        : $.evolve({ size: () => ({ width, height, row }) });
    },
    Reached: ($, { id }) => ($.model.stop === id ? $ : $.evolve({ stop: id })),
    Aimed: ($, { id }) => ($.model.aimed === id ? $ : $.evolve({ aimed: id })),
    Walked: ($, { by }) => {
      const ids = rowIds(readingOf($.props, $.model, $.reads.typed));
      const at = ids.indexOf($.model.stop ?? $.reads.open ?? ids[0]);
      const next = ids[Math.min(ids.length - 1, Math.max(0, at + by))];
      const moved = $.reads.open ? show($, next) : $;
      return moved
        .evolve({ stop: next })
        .run(
          HtmlCommand.focus(Row.at(next), noop),
          HtmlCommand.scrollIntoView(Row.at(next), noop, { block: "nearest" }),
        );
    },
    Placed: ($, { id, where }) => {
      const reading = readingOf($.props, $.model, $.reads.typed);
      const was = reading.group(id).where;
      if (was === where) return $;
      return place($, [id], { where }, placeWords(reading, [id], where));
    },
    PlacedHere: ($, { where }) => {
      const reading = readingOf($.props, $.model, $.reads.typed);
      const id = $.model.stop ?? $.reads.open;
      if (!id) return $;
      const was = reading.group(id).where;
      if (was === where) return $;
      // Moving into or out of Drop remounts the row in another section; follow it once it lands.
      const tracked =
        was === "drop" || where === "drop"
          ? $.evolve({ follow: () => ({ id, where }) })
          : $;
      return place($, [id], { where }, placeWords(reading, [id], where), tracked);
    },
    Followed: ($) => ($.model.follow ? $.evolve({ follow: null }) : $),
    Stroked: ($, stroke) =>
      live($.props)
        ? $.evolve({ stroke: () => ({ where: stroke.where, ids: [...stroke.ids] }) })
        : $,
    StrokeDropped: ($) => $.evolve({ stroke: null }),
    StrokeEnded: ($) => {
      const { stroke } = $.model;
      if (!stroke) return $;
      const reading = readingOf($.props, { ...$.model, stroke: null }, $.reads.typed);
      const ids = stroke.ids.filter((id) => reading.group(id).where !== stroke.where);
      const done = $.evolve({ stroke: null });
      return ids.length
        ? place(
            $,
            ids,
            { where: stroke.where },
            placeWords(reading, ids, stroke.where),
            done,
          )
        : done;
    },
    Reasoned: ($, { id, value }) => {
      const typed = { ...$.reads.typed, [id]: value };
      return $.run(keep($, "typed", typed));
    },
    ReasonDone: ($, { id }) => {
      const value = $.reads.typed[id];
      const group = readingOf($.props, $.model, $.reads.typed).group(id);
      if (value === undefined) return $;
      const typed = Object.fromEntries(
        Object.entries($.reads.typed).filter(([k]) => k !== id),
      );
      const done = $.run(keep($, "typed", typed));
      const { places } = settledOf($.props);
      if (value.trim() === (places[id]?.reason ?? group.suggest.reason ?? ""))
        return done;
      return place(
        $,
        [id],
        { reason: value.trim() },
        `${group.name} waits because: ${value.trim() || "no reason given"}`,
        done,
      );
    },
    Dated: ($, { id, value }) => {
      const group = readingOf($.props, $.model, $.reads.typed).group(id);
      const until = value || null;
      if (until === group.until) return $;
      return place(
        $,
        [id],
        { until },
        until
          ? `Look at ${group.name} again on ${day(until, true)}`
          : `No day to look at ${group.name} again`,
      );
    },
    Reread: ($, { entry, name, counts, words }) => {
      if (!live($.props)) return $;
      const entries = { ...settledOf($.props).entries, [entry]: counts };
      const plain = words.replaceAll("`", "");
      const short = plain.length > 90 ? `${plain.slice(0, 88)}…` : plain;
      return $.run(
        record("read", {
          entries,
          says: `${counts ? "This does touch our code" : "This doesn’t touch our code"}: ${name}, “${short}”`,
        }),
      );
    },
    ShowedOrder: ($) =>
      $.model.order
        ? $.evolve({ order: false })
        : $.evolve({ order: true }).run(HtmlCommand.focus(Order, noop)),
    Handed: ($) => {
      const r = readingOf($.props, $.model, $.reads.typed);
      const ids = (where) => r.of(where).map((g) => g.id);
      return $.evolve({ order: true }).run(
        RecordAction.make({
          verb: "hand",
          detail: {
            text: orderOf(r),
            now: ids("now"),
            fix: ids("fix"),
            wait: ids("wait"),
            drop: ids("drop"),
            fixes: diffsOf(r),
          },
          summary: "Hand the order over",
        }).pipe(Command.asNoop),
        HtmlCommand.focus(Order, noop),
      );
    },
    TookBack: ($) =>
      $.run(
        UndoAction.make({ verb: "hand" }).pipe(Command.asNoop),
        HtmlCommand.focus(Order, noop),
      ),
    Travelled: ($, { id, key }) => {
      const reading = readingOf($.props, $.model, $.reads.typed);
      const group = reading && groupOfKey(reading, key);
      if (!group) return $.evolve({ shown: () => ({ id, at: null }) });
      const next =
        key === group
          ? $.evolve({ stop: group })
          : show($, group).evolve({ stop: group });
      return next.evolve({ shown: () => ({ id, at: key }) });
    },
  },
  view: (h, model) => {
    const r = readingOf(h.props, model, h.reads.typed);
    const own = (h.props.children ?? []).map((child) => renderSource(h, child));
    if (!r) return renderHost(h, (root) => root.children(own));
    const open = h.reads.open ? (r.group(h.reads.open) ?? null) : null;
    const threadsByGroup = groupThreadsOf(r, h.props.id, h.reads.threads ?? []);
    return renderHost(h, (root) =>
      root.children(
        withKeys(
          h,
          {
            title: "On the packages",
            rows: [
              {
                id: "updates.up",
                title: "Package above",
                keys: ["ArrowUp"],
                repeat: true,
                message: Msg.Walked({ by: -1 }),
              },
              {
                id: "updates.down",
                title: "Package below",
                keys: ["ArrowDown"],
                repeat: true,
                message: Msg.Walked({ by: 1 }),
              },
              {
                id: "updates.now",
                title: "Put it in now",
                keys: ["1"],
                message: Msg.PlacedHere({ where: "now" }),
              },
              {
                id: "updates.fix",
                title: "Put it in with a fix",
                keys: ["2"],
                message: Msg.PlacedHere({ where: "fix" }),
              },
              {
                id: "updates.wait",
                title: "Let it wait",
                keys: ["3"],
                message: Msg.PlacedHere({ where: "wait" }),
              },
              {
                id: "updates.drop",
                title: "Drop it instead",
                keys: ["4"],
                message: Msg.PlacedHere({ where: "drop" }),
              },
              {
                id: "updates.close",
                title: "Close what’s open",
                keys: ["Escape"],
                when: Boolean(open) || model.order || model.last,
                message: Msg.Closed(),
              },
            ],
          },
          (keys) =>
            keys
              .scope(h.div)
              .key("loom")
              .class(`loom${open ? " opened" : ""}${model.order ? " ordering" : ""}`)
              .children(
                head(h, model, r, own),
                field(h, model, r, open, threadsByGroup),
                foot(h, model, r),
              ),
        ),
      ),
    );
  },
});

// The words of a changelog, with what it sets as code set as code.
const quoted = (h, words) =>
  words
    .split(/(`[^`]+`)/)
    .map((part, i) =>
      part[0] === "`" && part.length > 2
        ? h.code.key(String(i)).children(part.slice(1, -1))
        : part,
    );
const marks = (key, label) => itemMarks(key, null, { identity: key, label });

const plainExcerpt = (text, limit = 44) => {
  const flat = (text ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[`*_#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (flat.length <= limit) return flat;
  const cut = flat.slice(0, limit).replace(/\s+\S*$/, "");
  return `${cut.replace(/[,;:—–-]+$/, "")}…`;
};

const firstSentence = (text, limit = 64) => {
  const flat = (text ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[`*_#]/g, "")
    .split(/\n+/)[0]
    .replace(/\s+/g, " ")
    .trim();
  const stop = flat.match(/^.*?[.!?](?= |$)/)?.[0] ?? flat;
  return plainExcerpt(stop, limit);
};

function groupThreadsOf(r, widgetId, threads) {
  const map = new Map();
  for (const t of threads) {
    if (t.resolved) continue;
    if (widgetId && t.anchor?.element && t.anchor.element !== widgetId) continue;
    const gid = groupOfKey(r, t.anchor?.item ?? "");
    if (!gid) continue;
    if (!map.has(gid)) map.set(gid, []);
    map.get(gid).push(t);
  }
  return map;
}

// ---- The head ------------------------------------------------------------------------

const finding = (h, tone, words) => [
  h.span.class(`finding ${tone}`).children(words),
  " ",
];

function head(h, model, r, own) {
  const breaks = r.packs(r.found("breaks"));
  const drops = r.packs(r.found("drop"));
  const touches = r.packs(r.found("touches"));
  const clear = r.packs(r.found("clear"));
  const unread = r.packs(r.found("unread"));
  return h.header
    .key("head")
    .class("head")
    .children(
      own,
      h.p
        .key("asof")
        .class("asof")
        .children(`Leaf as it stood on ${day(r.data.code.on, true)}`),
      h.p.class("lede").children(
        // Each finding is kept in one piece where it fits on a line.
        finding(h, "", `${many(r.behind, "package")} behind.`),
        breaks
          ? finding(
              h,
              "bad",
              `${count(breaks)} ${breaks === 1 ? "breaks" : "break"} it.`,
            )
          : finding(h, "", "Nothing breaks."),
        drops ? finding(h, "drop", `${count(drops)} to drop.`) : null,
        touches
          ? finding(
              h,
              "touch",
              `${count(touches)} ${touches === 1 ? "touches it and still passes" : "touch it and still pass"}.`,
            )
          : null,
        finding(
          h,
          "",
          `${count(clear)} ${clear === 1 ? "reaches" : "reach"} nothing in its ${count(TOTAL)} lines.`,
        ),
        unread
          ? finding(
              h,
              "",
              `${count(unread)} ${unread === 1 ? "passes, but its" : "pass, but their"} notes couldn’t be read.`,
            )
          : null,
      ),
      lastTime(h, model, r),
    );
}

function lastTime(h, model, r) {
  const { last } = r.data;
  if (!last.items.length) return null;
  const back = last.items.filter((i) => i.back);
  const box = h.div.key("last").class("last");
  return (model.last ? box.onMount(outside(Msg.ClosedLast())()) : box).children(
    h.button
      .ref(Last)
      .class("word")
      .attr("type", "button")
      .attr("aria-expanded", String(model.last))
      .on("click", Msg.ToggledLast())
      .children(
        `Last time: ${count(last.items.length - back.length)} stayed in, ${count(back.length)} ${back.length === 1 ? "was" : "were"} put back`,
      ),
    model.last
      ? h.ul.key("items").children(
          last.items.map((item) =>
            h.li
              .key(item.id)
              .class(item.back ? "back" : "")
              .attrs(marks(`last/${item.id}`, item.name))
              .children(
                h.span.class("when").children(day(item.on)),
                h.a.attr("href", item.url).children(item.name),
                h.span.children(` ${item.from} to ${item.to}`),
                h.p.children(item.says),
              ),
          ),
        )
      : null,
  );
}

// ---- The packages and the cloth ------------------------------------------------------

const TITLES = {
  breaks: (n) => (n === 1 ? "breaks it" : "break it"),
  drop: () => "to drop instead",
  touches: (n) => (n === 1 ? "touches it and passes" : "touch it and pass"),
  clear: (n) => (n === 1 ? "reaches nothing" : "reach nothing"),
  unread: (n) => (n === 1 ? "passes, its notes unread" : "pass, their notes unread"),
};

// Whether a change is the one that breaks the build, or only lands on a line.
const tone = (g, m) => (g.breaks && m.broke ? "breaks" : "touches");
const toneAt = (g, id) =>
  g.matters.some((m) => !m.off && m.at.includes(id) && tone(g, m) === "breaks")
    ? "breaks"
    : "touches";

function field(h, model, r, open, threadsByGroup) {
  const lit = new Map();
  for (const g of r.groups)
    for (const id of g.at) {
      if (!lit.has(id)) lit.set(id, []);
      lit.get(id).push(g);
    }
  const aimed = model.aimed;
  const threads = open
    ? open.matters
        .filter((m) => !m.off)
        .map((m) => [`row:${open.id}`, `m:${m.id}`, `t ${tone(open, m)} on`])
    : r.groups.flatMap((g) =>
        g.at.map((id) => [
          `row:${g.id}`,
          `s:${id}`,
          `t ${toneAt(g, id)}${g.where === "wait" ? " waiting" : ""}${aimed ? (aimed === g.id || aimed === id ? " on" : " off") : ""}`,
        ]),
      );
  if (open)
    for (const m of open.matters)
      if (!m.off)
        for (const id of m.at)
          threads.push([`w:${m.id}`, `c:${id}`, `t ${tone(open, m)} on`]);
  return h.div
    .key("field")
    .class("field")
    .onMount(strokes(Msg)())
    .children(
      h.div
        .key("out")
        .class("out")
        .children(ORDER.map((kind) => list(h, model, r, kind, open, threadsByGroup))),
      open ? pane(h, r, open, threadsByGroup) : cloth(h, model, r, lit),
      h.svg
        .key("threads")
        .class("threads")
        .attr("aria-hidden", "true")
        .attr("data-threads", JSON.stringify(threads))
        .onMount(Threads()),
    );
}

function list(h, model, r, kind, open, threadsByGroup) {
  const groups = r.found(kind);
  if (!groups.length) return null;
  return h.section
    .key(kind)
    .class(`list ${kind}`)
    .attr("aria-label", TITLES[kind](r.packs(groups)))
    .children(
      h.h2.children(
        h.span
          .class("where")
          .attr("aria-hidden", "true")
          .children(
            kind === ORDER.find((k) => r.found(k).length)
              ? ["now", "fix", "wait"].map((w) => h.i.key(w).children(w))
              : null,
          ),
        `${count(r.packs(groups))} ${TITLES[kind](r.packs(groups))}`,
      ),
      h.div
        .class("rows")
        .children(
          groups.flatMap((g) => rowWithThread(h, model, r, g, open, threadsByGroup)),
        ),
    );
}

function rowWithThread(h, model, r, g, open, threadsByGroup) {
  const own = threadsByGroup.get(g.id) ?? [];
  const via =
    !own.length && g.reachedBy ? (threadsByGroup.get(g.reachedBy)?.[0] ?? null) : null;
  return [
    row(h, model, r, g, open, own.length > 0, via),
    ...own.map((t) => threadLine(h, g, t)),
  ];
}

function threadLine(h, g, t) {
  const opener = t.msgs.find((m) => m.text)?.text ?? t.title ?? "";
  const replies = t.msgs.filter((m) => m.author === "agent" && m.text);
  const reply = [...replies].reverse().find((m) => !m.progress) ?? replies.at(-1);
  const needsYou = Boolean(reply && t.leading?.next_actor === "user");
  // The short form of one reply stands for that reply alone, not for what came after it.
  const outcome =
    reply && g.outcome?.after === reply.id
      ? g.outcome.says
      : reply
        ? firstSentence(reply.text)
        : t.leading?.next_actor === "agent"
          ? "with agent"
          : "";
  return h.button
    .key(`thread:${t.id}`)
    .class(`said-line${needsYou ? " needs-you" : ""}`)
    .attr("type", "button")
    .attr("aria-description", `Opens the thread on ${g.name}`)
    .on("click", Msg.OpenedThread({ id: t.id }))
    .children(
      h.span.class("said-q").children(`“${plainExcerpt(opener, 32)}”`),
      outcome
        ? h.span
            .class("said-r")
            .children(
              " ",
              reply?.agent ? h.b.children(`${reply.agent}: `) : "— ",
              outcome,
            )
        : null,
    );
}

function row(h, model, r, g, open, hasThread, via) {
  const first = g.members[0];
  const stop = model.stop ?? rowIds(r)[0];
  const { from, to } = first;
  const quietNote =
    g.found === "clear" || g.found === "unread"
      ? (g.says ?? (g.where === "wait" && g.reason ? g.reason : null))
      : null;
  const nameBtn = h.button
    .ref(Row.at(g.id))
    .class(`name${via ? " has-via" : ""}`)
    .attr("type", "button")
    .attr("data-lf-said", "")
    .attr("data-end", open ? `row:${g.id}` : undefined)
    .attrs(marks(g.id, g.name))
    .attr("aria-expanded", String(open?.id === g.id))
    .attr(
      "aria-description",
      `${g.where === "drop" ? `${from} dropped` : `from ${from} to ${to}`}, ${WHERE_WORDS[g.where]}`,
    )
    .attr("tabindex", stop === g.id ? "0" : "-1")
    .on("click", Msg.Opened({ id: g.id }))
    .on("focus", Msg.Reached({ id: g.id }))
    .on("pointerenter", Msg.Aimed({ id: g.id }))
    .on("pointerleave", Msg.Aimed({ id: null }));
  const follow = model.follow?.id === g.id && model.follow.where === g.where;
  return h.div
    .key(g.id)
    .class(
      `row ${g.found}${g.at.length ? "" : " quiet"}${open?.id === g.id ? " sel" : ""}${g.moved ? " moved" : ""}${hasThread ? " has-thread" : ""} is-${g.where}`,
    )
    .attr("data-group", g.id)
    .children(
      slots(h, g),
      (follow ? nameBtn.onMount(followRow(Msg.Followed())()) : nameBtn).children(
        h.span
          .class("pack")
          .children(
            g.name,
            g.members.length > 1 ? h.i.children(` ×${g.members.length}`) : null,
          ),
        g.found === "clear" || g.found === "unread"
          ? quietNote
            ? h.span.class("why quiet-note").children(quietNote)
            : h.span
                .class("why was")
                .children(`from ${from}`, h.i.children(` to ${to}`))
          : h.span
              .class("why")
              .attr("data-end", open || via ? undefined : `row:${g.id}`)
              .children(
                g.says ??
                  (g.where === "drop"
                    ? "drop from package.json"
                    : g.breaks
                      ? "fails"
                      : "changes something you use"),
              ),
        // On a phone, where the map has no room, the files it lands on are named.
        g.at.length
          ? h.span
              .class("lands")
              .children(
                [
                  ...new Set(g.at.map((id) => r.data.spots[id].f.split("/").at(-1))),
                ].join(", "),
              )
          : null,
        h.span.class("ver").children(g.where === "drop" ? h.del.children(from) : to),
      ),
      via
        ? h.button
            .key(`via:${g.id}`)
            .class("via")
            .attr("type", "button")
            .attr("data-end", open ? undefined : `row:${g.id}`)
            .attr(
              "aria-label",
              `Reached from thread on ${r.group(g.reachedBy)?.name ?? g.reachedBy}`,
            )
            .on("click", Msg.OpenedThread({ id: via.id }))
            .children(
              `↳ ${g.reachedLabel ?? r.group(g.reachedBy)?.name ?? g.reachedBy}`,
            )
        : null,
    );
}

// The three places, before the name: now, with a fix, waiting. A dropped package shows
// `drop` across the track while keeping the three slots clickable to restore it.
function slots(h, g) {
  return h.span
    .class(`slots${g.where === "drop" ? " is-drop" : ""}`)
    .attr("aria-hidden", "true")
    .children(
      WHERE.map((where) =>
        h.span
          .key(where)
          .class(`slot ${where}${g.where === where ? " here" : ""}`)
          .attr("data-where", where),
      ),
      g.where === "drop"
        ? h.span.key("drop-tag").class("drop-tag").children("× drop")
        : null,
    );
}

// Which of the packages on a line a press there opens: one that breaks, if any does.
const firstOf = (id, groups) =>
  groups.find((each) => toneAt(each, id) === "breaks") ?? groups[0];

function cloth(h, model, r, lit) {
  const { spots } = r.data;
  const drawn = holdCloth(lay(r.data, model.size));
  const share = (n) => `${(n / drawn.width) * 100}%`;
  // A part too narrow for its name goes without.
  const roomy = (p) =>
    ((p.end - p.x) / drawn.width) * model.size.width > (p.name.length + 2) * 6.6;
  const near = (id, groups) =>
    model.aimed === id || groups.some((g) => g.id === model.aimed);
  // One name for each file, beside a line that something touches, where it lies on no other
  // name. One with no such place shows once a hand is on its thread.
  const boxes = [];
  const named = [];
  const byFile = new Map();
  for (const [id, groups] of lit) {
    const { f } = spots[id];
    if (!byFile.has(f)) byFile.set(f, []);
    byFile.get(f).push({
      id,
      now: near(id, groups),
      broke: groups.some((g) => toneAt(g, id) === "breaks"),
    });
  }
  const weight = (list) =>
    list.reduce((n, s) => n + (s.now ? 100 : s.broke || !spots[s.id].test ? 10 : 1), 0);
  for (const [file, list] of [...byFile].sort(
    ([, a], [, b]) => weight(b) - weight(a),
  )) {
    const base = file.split("/").at(-1);
    // “Untested” is about one line, so that line is named.
    const wordsOf = (s) =>
      s.now || !spots[s.id].test ? `${base}:${spots[s.id].l}` : base;
    const aimedAt = list.filter((s) => s.now);
    const tries = aimedAt.length
      ? aimedAt
      : list.sort(
          (a, b) =>
            Number(b.broke) - Number(a.broke) ||
            Number(!spots[b.id].test) - Number(!spots[a.id].test) ||
            spots[a.id].l - spots[b.id].l,
        );
    const free = tries.find((each) => {
      const { id } = each;
      const wide = (wordsOf(each).length + (spots[id].test ? 0 : 9)) * 6.6;
      const at = placeOf(drawn, file, spots[id].l);
      const x = (at.x + at.w) * model.size.width;
      const box = { x, y: at.y * model.size.height, end: x + wide + 14 };
      if (
        x + wide > model.size.width + 8 ||
        boxes.some((b) => Math.abs(b.y - box.y) < 15 && b.x < box.end && box.x < b.end)
      )
        return false;
      boxes.push(box);
      return true;
    });
    const at = free ?? aimedAt[0];
    if (at) named.push([file, { ...at, words: wordsOf(at) }]);
  }
  return h.div
    .key("cloth")
    .class(`cloth${model.aimed ? " aiming" : ""}`)
    .children(
      h.div
        .class("parts")
        .attr("aria-hidden", "true")
        .children(
          drawn.parts.filter(roomy).map((p) =>
            h.span
              .key(p.name)
              .style({ left: share(p.x) })
              .children(p.name),
          ),
        ),
      h.div.class("weave").children(
        h.canvas
          .attr("aria-hidden", "true")
          .attr("data-laid", `${model.size.height} ${model.size.row}`)
          .onMount(drawCloth(Msg)()),
        // A file is pressed by the line nearest the hand.
        [...byFile].flatMap(([file, list]) => {
          const { column, run } = drawn.files.get(file);
          const lines = list
            .map(({ id }) => ({ id, y: placeOf(drawn, file, spots[id].l).y }))
            .sort((a, b) => a.y - b.y);
          return lines.map(({ id, y }, i) => {
            const top = i ? (lines[i - 1].y + y) / 2 : run.from / drawn.LONG;
            const end =
              i < lines.length - 1
                ? (y + lines[i + 1].y) / 2
                : (run.from + run.n) / drawn.LONG;
            return h.button
              .key(`file:${id}`)
              .class("block")
              .attr("type", "button")
              .attr("tabindex", "-1")
              .attr("aria-hidden", "true")
              .style({
                left: share(column.x),
                width: share(column.w),
                top: `${top * 100}%`,
                height: `${(end - top) * 100}%`,
              })
              .on("click", Msg.Opened({ id: firstOf(id, lit.get(id)).id }))
              .on("pointerenter", Msg.Aimed({ id }))
              .on("pointerleave", Msg.Aimed({ id: null }));
          });
        }),
        [...lit].map(([id, groups]) => {
          const s = spots[id];
          const at = placeOf(drawn, s.f, s.l);
          if (!at) return null;
          const g = firstOf(id, groups);
          const on = near(id, groups);
          const waiting = groups.every((each) => each.where === "wait");
          return h.button
            .key(id)
            .class(
              `spot ${toneAt(g, id)}${waiting ? " waiting" : ""}${on ? " on" : model.aimed ? " off" : ""}`,
            )
            .attr("type", "button")
            .attr("tabindex", "-1")
            .attr("data-end", `s:${id}`)
            .attrs(marks(id, `${s.f}, line ${s.l}`))
            .attr(
              "aria-label",
              `${s.f}, line ${s.l}, from ${listed(groups.map((each) => each.name))}`,
            )
            .style({
              left: `${at.x * 100}%`,
              width: `${at.w * 100}%`,
              top: `${at.y * 100}%`,
            })
            .on("click", Msg.Opened({ id: g.id }))
            .on("pointerenter", Msg.Aimed({ id }))
            .on("pointerleave", Msg.Aimed({ id: null }));
        }),
        named.map(([file, { id, now, words }]) => {
          const at = placeOf(drawn, file, spots[id].l);
          const waiting = (lit.get(id) ?? []).every((each) => each.where === "wait");
          return h.button
            .key(`tag:${file}`)
            .class(`tag${now ? " on" : ""}${waiting ? " waiting" : ""}`)
            .attr("type", "button")
            .attr("tabindex", "-1")
            .attr("aria-hidden", "true")
            .style({ left: `${(at.x + at.w) * 100}%`, top: `${at.y * 100}%` })
            .on("click", Msg.Opened({ id: firstOf(id, lit.get(id)).id }))
            .on("pointerenter", Msg.Aimed({ id }))
            .on("pointerleave", Msg.Aimed({ id: null }))
            .children(words, spots[id].test ? null : h.i.children(" untested"));
        }),
      ),
    );
}

// ---- One package ---------------------------------------------------------------------

function pane(h, r, g, threadsByGroup) {
  const own = threadsByGroup.get(g.id) ?? [];
  const via =
    !own.length && g.reachedBy ? (threadsByGroup.get(g.reachedBy)?.[0] ?? null) : null;
  return h.section
    .key(`pane:${g.id}`)
    .ref(Pane)
    .attr("tabindex", "-1")
    .on("focusin", Msg.Reached({ id: g.id }))
    .class(`pane ${g.found}`)
    .attr("aria-label", g.name)
    .children(
      h.header.children(
        h.div.class("title").children(
          h.h2.children(g.name),
          h.button
            .class("close")
            .attr("type", "button")
            .attr("aria-label", "Close")
            .on("click", Msg.Closed())
            .children(symbolSvg(h, "cross", "close-mark")),
        ),
        h.ul
          .class("members")
          .children(
            g.members.map((p) =>
              h.li
                .key(p.id)
                .children(
                  g.members.length > 1
                    ? h.b.children(
                        p.twin
                          ? `${p.name} on ${p.eco === "npm" ? "npm" : "PyPI"}`
                          : p.name,
                      )
                    : null,
                  h.span.children(
                    `${p.from} of ${day(p.fromDate, true)} to ${p.to} of ${day(p.toDate, true)}`,
                  ),
                  p.between > 1
                    ? h.span.class("soft").children(`${count(p.between)} releases`)
                    : null,
                ),
            ),
          ),
        g.together ? h.p.class("together").children(g.together) : null,
        places(h, r, g),
        own.length
          ? h.div
              .key("pane-threads")
              .class("pane-threads")
              .children(own.map((t) => threadLine(h, g, t)))
          : via
            ? h.div
                .key("pane-via")
                .class("pane-threads")
                .children(
                  h.button
                    .class("said-line")
                    .attr("type", "button")
                    .on("click", Msg.OpenedThread({ id: via.id }))
                    .children(
                      h.span
                        .class("said-r")
                        .children(
                          `↳ Reached from thread on ${r.group(g.reachedBy)?.name ?? g.reachedBy}`,
                        ),
                    ),
                )
            : null,
      ),
      tried(h, g),
      Math.abs(g.size) >= 1000
        ? h.p
            .key("size")
            .class("size")
            .attrs(marks(`${g.id}/size`, `${g.name} download size`))
            .children(
              g.sizeWhen
                ? `${g.size > 0 ? "Adds" : "Takes"} ${bytes(Math.abs(g.size))} compressed — ${g.sizeWhen}.`
                : `${g.size > 0 ? "Adds" : "Takes"} ${bytes(Math.abs(g.size))} ${g.size > 0 ? "to" : "off"} what a page can download, compressed.`,
            )
        : null,
      g.matters.length
        ? h.div
            .key("matters")
            .class("matters")
            .children(matters(h, r, g))
        : g.none || g.found !== "unread"
          ? h.p
              .key("none")
              .class("none")
              .children(g.none ?? "Nothing in between lands on a line of yours.")
          : null,
      holes(h, g),
      g.fix ? fix(h, g) : null,
      rests(h, r, g),
    );
}

function rests(h, r, g) {
  const items = g.members.map((p) => ({
    p,
    entries: r.data.packages.find((each) => each.id === p.id).rest,
  }));
  const allUnreadSame =
    items.length > 1 &&
    items.every(({ p }) => (!p.notes.url || !p.entries) && p.notes.says) &&
    new Set(items.map(({ p }) => p.notes.says)).size === 1;
  if (allUnreadSame) {
    return h.p.key(`rest:${g.id}`).class("none").children(items[0].p.notes.says);
  }
  return g.members.map((p) => rest(h, r, p));
}

function places(h, r, g) {
  const typed = h.reads.typed[g.id];
  return h.div
    .key("places")
    .class("places")
    .children(
      h.div
        .class("choose")
        .attr("role", "radiogroup")
        .attr("aria-label", `Where ${g.name} goes`)
        .children(
          [
            ["now", "Now"],
            ["fix", g.fix && g.where !== "drop" ? "With its fix" : "With a fix"],
            ["wait", "Wait"],
            ["drop", "Drop"],
          ].map(([where, words]) =>
            h.label
              .key(where)
              .class(g.where === where ? "on" : "")
              .children(
                h.input
                  .attr("type", "radio")
                  .attr("name", `where-${g.id}`)
                  .checked(g.where === where)
                  .on("change", () => Msg.Placed({ id: g.id, where })),
                h.span.class(`slot-mark ${where}`).attr("aria-hidden", "true"),
                h.span.children(words),
              ),
          ),
        ),
      g.where === "fix" && !g.fix
        ? h.p
            .key("unwritten")
            .children("Nobody has written one. Handing over asks for it.")
        : null,
      g.where === "wait" && g.members.some((p) => p.holes.length)
        ? h.p.key("open-holes").children(
            `Until then ${many(
              g.members.reduce((n, p) => n + p.holes.length, 0),
              "security hole it closes stays",
              "security holes it closes stay",
            )} open.`,
          )
        : null,
      g.where === "wait"
        ? h.div
            .key("until")
            .class("until")
            .children(
              h.label.children(
                h.span.children("Look again"),
                h.input
                  .attr("type", "date")
                  .value(g.until ?? "")
                  .on("change", ({ value }) => Msg.Dated({ id: g.id, value })),
              ),
              h.label.class("because").children(
                h.span.children("Because"),
                h.textarea
                  .attr("rows", "1")
                  .value(typed ?? g.reason)
                  .on("input", ({ value }) => Msg.Reasoned({ id: g.id, value }))
                  .on("change", () => Msg.ReasonDone({ id: g.id }))
                  .on("blur", () => Msg.ReasonDone({ id: g.id })),
              ),
            )
        : null,
    );
}

function tried(h, g) {
  return h.div
    .key("tried")
    .class("tried")
    .children(
      g.tried.map((t) =>
        h.div
          .key(t.id)
          .class("trial")
          .children(
            t.name ? h.h3.children(t.name) : null,
            h.ul.class("steps").children(
              t.steps.map((s) =>
                h.li
                  .key(s.name)
                  .class(s.ok ? "ok" : "bad")
                  .children(
                    h.span.class("what").children(s.name),
                    h.span.class("how").children(s.says),
                    h.span.class("secs").children(s.s === null ? "" : secs(s.s)),
                  ),
              ),
            ),
            t.error
              ? h.pre
                  .class("error")
                  .attrs(marks(`${t.id}/error`, "What failed"))
                  .children(t.error)
              : null,
          ),
      ),
    );
}

/* A line that two changes land on is shown beside the first, and both threads end there. */
function matters(h, r, g) {
  const seen = new Set();
  return g.matters.map((m) => {
    const fresh = m.off ? [] : m.at.filter((id) => !seen.has(id) && seen.add(id));
    return matter(h, r, g, m, fresh);
  });
}

function matter(h, r, g, m, fresh) {
  const { spots } = r.data;
  return h.article
    .key(m.id)
    .class(`matter ${tone(g, m)}${m.off ? " off" : ""}`)
    .children(
      h.div
        .class("words")
        .attr("data-end", `m:${m.id}`)
        .attrs(marks(m.id, `${m.pack.name} ${m.v}`))
        .children(
          m.quote
            ? h.blockquote.attr("data-end", `w:${m.id}`).children(quoted(h, m.quote))
            : null,
          m.says
            ? h.p
                .attr("data-end", m.quote ? undefined : `w:${m.id}`)
                .class("says")
                .children(m.says)
            : null,
          h.p.class("src").children(
            m.url
              ? h.a.attr("href", m.url).children(`${m.pack.name} ${m.v}`)
              : h.span.children(`${m.pack.name} ${m.v}`),
            h.button
              .class("word")
              .attr("type", "button")
              .attr(
                "aria-label",
                m.off
                  ? "Put it back: it does touch our code"
                  : "Cross it out: it doesn’t touch our code",
              )
              .on("click", () =>
                Msg.Reread({
                  entry: m.id,
                  name: m.pack.name,
                  counts: m.off,
                  words: m.quote ?? m.says,
                }),
              )
              .children(m.off ? "Put it back" : "Cross out"),
          ),
        ),
      m.off
        ? null
        : h.div
            .class("ours")
            .children(
              m.at.length
                ? fresh.map((id) => excerpt(h, id, spots[id], g))
                : h.p
                    .class("nowhere")
                    .children(
                      "You say it does. Which lines, the agent looks for when you hand this over.",
                    ),
            ),
    );
}

function excerpt(h, id, s, g) {
  return h.figure
    .key(id)
    .class(`code${s.test ? "" : " bare"}`)
    .attrs(marks(id, `${s.f}, line ${s.l}`))
    .children(
      h.figcaption.children(
        h.a.attr("href", s.url).children(s.f, h.b.children(`:${s.l}`)),
        s.test
          ? h.span
              .class("test")
              .children(
                s.test.split("/").at(-1),
                g.suggest.where === "wait"
                  ? " tests this"
                  : s.ran
                    ? `: ${count(s.ran.pass)} pass${s.ran.fail ? `, ${count(s.ran.fail)} fail` : ""} with ${g.suggest.where === "fix" ? "the fix" : "this"} in`
                    : " wasn’t run",
              )
          : h.span.class("untested").children("nothing tests this"),
      ),
      h.pre
        .attr("tabindex", "0")
        .attr("aria-label", `${s.f} from line ${s.start}`)
        .children(
          s.code.map((line, i) => {
            const n = s.start + i;
            const hit = n >= s.l && n <= s.end;
            return h.span
              .key(String(n))
              .class(hit ? "l hit" : "l")
              .attr("data-end", n === s.l ? `c:${id}` : undefined)
              .children(h.i.children(String(n)), h.span.children(line || " "));
          }),
        ),
    );
}

function holes(h, g) {
  const all = g.members.flatMap((p) => p.holes.map((hole) => ({ ...hole, pack: p })));
  if (!all.length) return null;
  return h.details
    .key("holes")
    .class("rest")
    .attr("data-lf-open-key", `holes-${g.id}`)
    .children(
      h.summary.children(`Closes ${many(all.length, "security hole")}`),
      h.ul.children(
        all.map((hole, i) =>
          h.li
            .key(String(i))
            .children(
              h.span.class("v").children(hole.pack.name),
              hole.id
                ? h.a
                    .attr("href", `https://github.com/advisories/${hole.id}`)
                    .children(hole.id)
                : h.span.class("t").children(quoted(h, hole.quote)),
            ),
        ),
      ),
    );
}

const fix = (h, g) =>
  h.div
    .key("mend")
    .class("mend")
    .children(
      h.h3.children(g.where === "drop" ? "The removal" : "The fix"),
      h.p.children(g.fix.says),
      g.fix.proof
        ? h.ul
            .key("proof")
            .class("proof")
            .children(
              g.fix.proof.map((each, i) =>
                h.li
                  .key(String(i))
                  .class(each.tests.length ? "" : "none-tests")
                  .children(
                    h.p.children(each.says),
                    each.tests.length
                      ? h.ul.children(
                          each.tests
                            .slice(0, 4)
                            .map((test) => h.li.key(test).children(test)),
                          each.tests.length > 4
                            ? h.li
                                .key("more")
                                .children(`and ${count(each.tests.length - 4)} more`)
                            : null,
                        )
                      : null,
                  ),
              ),
            )
        : null,
      h.pre
        .class("diff")
        .attr("tabindex", "0")
        .attr("aria-label", "The fix as a diff")
        .attrs(marks(`${g.id}/fix`, `The fix for ${g.name}`))
        .children(
          g.fix.diff.split("\n").map((line, i) =>
            h.span
              .key(String(i))
              .class(
                `l ${line.startsWith("+++ ") || line.startsWith("--- ") ? "file" : line[0] === "+" ? "add" : line[0] === "-" ? "cut" : line.startsWith("@@") ? "at" : ""}`,
              )
              .children(line || " "),
          ),
        ),
      h.ul.class("steps").children(
        g.fix.steps.map((s) =>
          h.li
            .key(s.name)
            .class(s.ok ? "ok" : "bad")
            .children(
              h.span.class("what").children(s.name),
              h.span.class("how").children(s.says),
              h.span.class("secs").children(s.s === null ? "" : secs(s.s)),
            ),
        ),
      ),
    );

function rest(h, r, p) {
  const entries = r.data.packages.find((each) => each.id === p.id).rest;
  const left = p.entries - entries.length - p.matters.length;
  if (!p.notes.url || !p.entries)
    return h.p
      .key(`rest:${p.id}`)
      .class("none")
      .children(p.notes.says ?? "No changelog could be reached for this one.");
  if (!entries.length)
    return h.p
      .key(`rest:${p.id}`)
      .class("none")
      .children(
        h.a.attr("href", p.notes.url).children(`${p.name}’s changelog`),
        " has nothing else.",
      );
  return h.details
    .key(`rest:${p.id}`)
    .class("rest")
    .attr("data-lf-open-key", `rest-${p.id}`)
    .children(
      h.summary.children(
        `${many(p.entries - p.matters.filter((m) => m.quote).length, "other change")} in ${p.name}, not about your code`,
      ),
      h.ul.children(
        entries.map((e, i) =>
          h.li.key(String(i)).children(
            h.span.class("v").children(e.v),
            h.span.class("t").children(quoted(h, e.quote)),
            h.button
              .class("word")
              .attr("type", "button")
              .on("click", () =>
                Msg.Reread({
                  entry: `${p.id}/${i}`,
                  name: p.name,
                  counts: true,
                  words: e.quote,
                }),
              )
              .children("Touches us"),
          ),
        ),
      ),
      h.p.children(
        h.a
          .attr("href", p.notes.url)
          .children(
            left > 0 ? `${count(left)} more in the changelog` : "The changelog",
          ),
      ),
    );
}

// ---- The foot ------------------------------------------------------------------------

function foot(h, model, r) {
  const n = r.packs(r.now);
  const told = h.props.state?.hand?.detail;
  const handed = told?.text ? told : null;
  const order = orderOf(r);
  const same = handed && handed.text === order;
  const { run, broken } = r;
  const part = (where, words) =>
    h.li
      .key(where)
      .children(
        h.i.class(`slot-mark ${where}`).attr("aria-hidden", "true"),
        h.span.children(words),
      );
  const fixes = r.packs(r.of("fix"));
  const drops = r.packs(r.of("drop"));
  const wait = r.packs(r.of("wait"));
  // “pass together, close 19 security holes and land on 6 untested lines”
  const does = (how) =>
    `, ${listed(
      [
        how,
        r.holes.length ? `close ${many(r.holes.length, "security hole")}` : null,
        r.bare ? `land on ${many(r.bare, "untested line")}` : null,
      ].filter(Boolean),
    )}`;
  const outcome = run
    ? run.ok
      ? does("pass together")
      : h.span.class("bad").children(` and fail together: ${run.says}`)
    : broken.length
      ? h.span
          .class("bad")
          .children(
            `, and ${listed(broken.slice(0, 2).map((g) => g.name))}${broken.length > 2 ? ` and ${broken.length - 2} more` : ""} ${broken.length === 1 ? "breaks" : "break"} it`,
          )
      : r.wider
        ? does("pass in a larger mix")
        : ", a mix nobody has run together yet";
  return h.div
    .key("foot")
    .class("foot")
    .children(
      model.order ? orderSheet(h, r, order, handed, same) : null,
      h.div.class("bar").children(
        h.ul
          .class("sum")
          .attr("aria-live", "polite")
          .children(
            n
              ? part("now", [h.b.children(`${count(n)} go in now`), outcome])
              : part("now", [h.b.children("Nothing goes in now")]),
            fixes ? part("fix", [h.b.children(count(fixes)), " with a fix"]) : null,
            drops ? part("drop", [h.b.children(count(drops)), " drop"]) : null,
            wait
              ? part("wait", [
                  h.b.children(count(wait)),
                  wait === 1 ? " waits" : " wait",
                ])
              : null,
          ),
        h.button
          .ref(Hand)
          .class("hand")
          .attr("type", "button")
          .attr("aria-expanded", String(model.order))
          .on("click", Msg.ShowedOrder())
          .children(same ? "Handed over" : handed ? "Changed since" : "Hand over"),
      ),
    );
}

// What the batch comes to, for somebody about to hand it over.
const sums = (h, r) =>
  h.dl
    .key("sums")
    .class("sums")
    .children(
      [
        r.run
          ? [
              count(r.run.tests),
              `tests ${r.run.ok ? "pass" : "run"}, in ${secs(r.run.s)}`,
            ]
          : null,
        [
          count(r.lines),
          `of your lines touched, ${r.bare ? count(r.bare) : "none"} of them untested`,
        ],
        [
          count(r.holes.length),
          r.holes.length === 1 ? "security hole closed" : "security holes closed",
        ],
        [
          signed(r.size),
          `across the Now batch’s ${bytes(r.data.base.size)} of bundles`,
        ],
      ]
        .filter(Boolean)
        .map(([n, words]) =>
          h.div.key(words).children(h.dt.children(n), h.dd.children(words)),
        ),
    );

const sinceWords = (moved) =>
  !moved.length
    ? "You’ve changed a reason, a day or a reading since."
    : moved.length > 3
      ? `Since then you’ve moved ${moved.length} of them.`
      : `Since then ${listed(moved)}.`;

function orderSheet(h, r, order, handed, same) {
  return h.section
    .key("order")
    .ref(Order)
    .attr("tabindex", "0")
    .class("order")
    .attr("aria-label", "The order")
    .children(
      h.div
        .class("words")
        .attrs(marks("order", "The order"))
        .children(
          (same ? handed.text : order).split("\n\n").flatMap((part, i) => {
            const lines = part.split("\n");
            const listed = lines.filter((line) => line.startsWith("  "));
            return [
              ...lines
                .filter((line) => !line.startsWith("  "))
                .map((line, j) => h.p.key(`${i}.${j}`).children(line)),
              listed.length
                ? h.ul
                    .key(`${i}.list`)
                    .class(
                      listed.length > 6 && listed.every((line) => line.length < 72)
                        ? "many"
                        : "",
                    )
                    .children(
                      listed.map((line, j) =>
                        h.li.key(String(j)).children(line.trim()),
                      ),
                    )
                : null,
            ];
          }),
        ),
      h.div.class("doing").children(
        h.button
          .key("close-order")
          .class("close order-close")
          .attr("type", "button")
          .attr("aria-label", "Close order")
          .on("click", Msg.ShowedOrder())
          .children(symbolSvg(h, "cross", "close-mark")),
        r.now.length ? sums(h, r) : null,
        same
          ? [
              h.p.key("stands").children("Handed over as it stands."),
              h.button
                .key("back")
                .class("word")
                .attr("type", "button")
                .on("click", Msg.TookBack())
                .children("Take it back"),
            ]
          : [
              handed
                ? h.p.key("was").children(sinceWords(movedSince(r, handed)))
                : null,
              h.button
                .key("go")
                .class("go")
                .attr("type", "button")
                .on("click", Msg.Handed())
                .children(handed ? "Hand this over instead" : "Hand it over"),
            ],
      ),
    );
}

export default defineWidget("lf-updates", Updates, {
  standIn: (key, data) => {
    const value = data?.updates?.value;
    if (!value) return [key];
    const group = groupOfKey(reckon(value), key);
    return group && group !== key ? [key, group] : [key];
  },
});
