/* Place: the whole page in miniature, with the life of each part of it beside it.
 *
 * The page's own picture is laid out in columns, or, where those would make its words too
 * small to read, in one that scrolls. The lane at a column's side runs from the page's
 * first day to now, the same for every part: a tick where its words were rewritten, a dot
 * under it where the user spoke of it. A part nobody has touched has an empty lane, so
 * what stands out is where the work went.
 *
 * Pressing a part opens its story, each writing with what it replaced and what the agent
 * was answering, and each goes on to the thread, the revision or the place on the page. A
 * page of one part, such as an app, is its story alone. */
import {
  AsyncResult,
  Effect,
  Html,
  HtmlCommand,
  ListNavigation,
  Mount,
  Option,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import type { KeyScope } from "../../dom/keyboard/key-reading.js";
import { KeyScopeRows } from "../../dom/keyboard/key-scopes.js";
import { actionPress, buttonAttributes } from "../../lib/controls.js";
import { noop, observeSize } from "../../lib/effect-helpers.js";
import { walkStepRows } from "../../shared/keys.js";
import { alignInlineText, type TextRun } from "../../shared/text-alignment.js";
import { tooltip } from "../../lib/tooltip.js";
import { counted, excerptWords } from "../../shared/text-format.js";
import { scrollIntoView } from "../../readings/landing-scroll.js";
import { messageLink } from "../../records/thread/address.js";
import { pageUrl } from "../../state/context.js";
import { Destination, ViewEvents } from "./dialog.js";
import {
  placeAtom,
  type Place,
  type PlacePart,
  type Said,
  type Writing,
} from "./place-history.js";

const PlaceReading = UiAtom.share(placeAtom, { name: "PagePlace.reading" });
const PartRef = Html.ref("PagePlace.part", "button");

const Message = UiSchema.TaggedEnum({
  Sized: { width: Schema.Number, height: Schema.Number },
  Picked: { key: Schema.String },
  Pressed: { binding: Schema.NullOr(Schema.String) },
  Went: { to: Destination },
});
type H = Html.H<typeof Message.Type>;

const LANE = { least: 84, most: 260, inset: 24 };
const GAP = 28;
// Above the columns, the days' names.
const HEAD = 16;
/** The scales between which the page's words can be read and still look like a map. */
const SCALE = { least: 0.34, most: 0.62 };
type Column = { from: number; to: number; parts: number[] };

/** The page cut into columns between its parts, at the largest scale at which they all
 *  stand in the room, or in one that scrolls where that leaves its words unreadable. */
function layOut({ area, parts }: Place, width: number, height: number) {
  const inOrder = [...parts.keys()].sort((a, b) => parts[a]!.box.y - parts[b]!.box.y);
  const cut = (tallest: number) => {
    const columns: Column[] = [];
    let column: Column | null = null;
    for (const [n, i] of inOrder.entries()) {
      const { box, heading } = parts[i]!;
      // A heading stays with what it heads.
      const last = (heading && parts[inOrder[n + 1]!]?.box) || box;
      if (!column || last.y + last.height - column.from > tallest) {
        const from: number = column ? Math.max(column.to, box.y - 8) : area.y;
        columns.push((column = { from, to: from, parts: [] }));
      }
      column.parts.push(i);
      column.to = Math.max(column.to, box.y + box.height + 4);
    }
    return columns;
  };
  const fit = (count: number) =>
    Math.min(SCALE.most, ((width + GAP) / count - GAP - LANE.least) / area.width);
  for (let scale = SCALE.most; scale >= SCALE.least; scale *= 0.97) {
    const columns = cut(height / scale);
    if (scale <= fit(columns.length)) {
      const spare = (width + GAP) / columns.length - GAP - area.width * scale;
      return { scale, columns, lane: Math.min(LANE.most, spare) };
    }
  }
  const scale = fit(1);
  const lane = Math.min(LANE.most, width - area.width * scale);
  return { scale, lane, columns: cut(Infinity) };
}

/** Where a moment stands along the lanes, from 0 to 1. Time runs while something is
 *  going on, and a night or an idle hour takes the room of `REST`. */
const REST = 20 * 60_000;
function axisOf(moments: readonly number[]) {
  const stood = new Map<number, number>();
  let run = 0;
  for (const [i, at] of moments.entries()) {
    if (i) run += Math.min(REST, at - moments[i - 1]!);
    stood.set(at, run);
  }
  return (at: number) => (run ? stood.get(at)! / run : 0);
}

// Kept, since making a format costs far more than using one.
const format = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(undefined, options);
const DAY = format({ weekday: "short", day: "numeric", month: "short" });
const TIME = format({ hour: "numeric", minute: "2-digit" });
const WEEKDAY = {
  narrow: format({ weekday: "narrow" }),
  short: format({ weekday: "short" }),
};

const TICK = 7;
/** A column's lane: a band for every other day, then each part's life. */
const laneOf = (
  h: H,
  { moments, parts }: Place,
  column: Column,
  scale: number,
  width: number,
) => {
  const axis = axisOf(moments);
  const x = (moment: number) => axis(moment) * width;
  const foot = (column.to - column.from) * scale;
  const days = [...Map.groupBy(moments, (at) => DAY.format(at)).values()].map(
    (day) => day[0]!,
  );
  let bands = "";
  let written = "";
  const labels = days.map((day, i) => {
    const [from, to] = [x(day), days[i + 1] ? x(days[i + 1]!) : width];
    if (i % 2) bands += `M${from} 0H${to}V${foot}H${from}z`;
    const name = WEEKDAY[to - from < 30 ? "narrow" : "short"].format(day);
    return to - from < 9
      ? null
      : h.svgText.attrs({ x: `${from + 1}`, y: "-4" }).children(name);
  });
  const dots = column.parts.flatMap((i) => {
    const { box, writings, said } = parts[i]!;
    const middle = (box.y + box.height / 2 - column.from) * scale;
    const rewrites = writings.filter(({ edits }) => edits.length);
    for (const { at } of rewrites) written += `M${x(at)} ${middle}v${-TICK}`;
    return said.map(({ at, thread }) =>
      h.circle.attrs({
        class: thread ? "lf-place-said" : "lf-place-chose",
        cx: `${x(at)}`,
        cy: `${middle + 3}`,
        r: "2",
      }),
    );
  });
  return h.svg
    .attrs({
      class: "lf-place-lane",
      "aria-hidden": "true",
      width: `${width}`,
      height: `${foot}`,
    })
    .children(
      labels,
      h.path.attrs({ class: "lf-place-day", d: bands }),
      h.path.attrs({ class: "lf-place-written", d: written }),
      dots,
    );
};

const nameOf = ({ name }: PlacePart) => excerptWords(name, 80).replace(/\W+…$/, "…");

/** Scrolls the map to the part whose story shows where the user has picked none, and
 *  makes it the pick, so that what happens later leaves them reading it. */
const ComeIntoView = Mount.make(
  "PagePlace.comeIntoView",
  { args: { key: Schema.String } },
  (part: Element, { key }) =>
    Effect.sync(() => {
      scrollIntoView(part, { block: "nearest" });
      return Message.Picked({ key });
    }),
);

const mapOf = (
  h: H,
  place: Place,
  { width, height }: { width: number; height: number },
  shown: PlacePart | null,
  settled: boolean,
) => {
  const { scale, lane, columns } = layOut(place, width, height);
  const { area, picture, parts } = place;
  const px = (length: number) => `${length * scale}px`;
  return columns.map((column) =>
    h.div
      .key(String(column.from))
      .class("lf-place-column")
      .style({
        width: `${area.width * scale + lane}px`,
        height: px(column.to - column.from),
        backgroundImage: `url(${picture})`,
        backgroundSize: px(area.width),
        backgroundPosition: `0 ${px(area.y - column.from)}`,
      })
      .children(
        laneOf(h, place, column, scale, lane - LANE.inset),
        column.parts.map((i) => {
          const part = parts[i]!;
          const { box, key } = part;
          const press = h.button
            .attrs(buttonAttributes("inline", "lf-place-part"))
            .key(key)
            .ref(PartRef.at(key))
            .attrs({
              "data-lf-bare": "",
              tabindex: part === (shown ?? parts[0]) ? "0" : "-1",
              "aria-pressed": `${part === shown}`,
              "aria-label": nameOf(part),
            })
            .style({
              top: px(box.y - column.from),
              left: px(box.x - area.x),
              height: px(box.height),
            })
            .on("click", Message.Picked({ key }))
            .children(
              h.span.class("lf-place-wash").children(
                part.seen
                  ? null
                  : h.span
                      .class("lf-place-unseen")
                      .style({ width: px(box.width) })
                      .children(nameOf(part)),
              ),
            );
          return part === shown && !settled
            ? press.onMount(ComeIntoView({ key }))
            : press;
        }),
      ),
  );
};

/** A rewrite's unchanged stretches cut to the words beside what changed. */
const KEPT = 36;
const trimmed = (runs: readonly TextRun[]) =>
  runs.map((run, i) => {
    if (run.kind !== "same" || run.text.length < KEPT * 2) return run;
    const head = i ? run.text.slice(0, KEPT).replace(/\S*$/, "") : "";
    const tail = i < runs.length - 1 ? run.text.slice(-KEPT).replace(/^\S*/, "") : "";
    return { ...run, text: `${head}…${tail}` };
  });

/** What a writing did: the words it changed, or when it had said the same before. */
const wrote = (h: H, { at, edits }: Writing) => {
  const line = h.p.class("lf-redline");
  if (!edits.length) return [line.children("Written")];
  return edits.map(({ was, is, again }) =>
    again === null
      ? line.children(
          trimmed(alignInlineText(was, is)).map(({ kind, text }) =>
            kind === "same" ? text : (kind === "delete" ? h.del : h.ins).children(text),
          ),
        )
      : line.children(
          `Back to its words of ${DAY.format(again) === DAY.format(at) ? "" : `${DAY.format(again)}, `}${TIME.format(again)}`,
        ),
  );
};
const quoted = (h: H, { words, thread }: Pick<Said, "words" | "thread">) => {
  const quote = `“${excerptWords(words, 90)}”`;
  return thread
    ? h.a
        .attr("href", messageLink(thread))
        .on("click", Message.Went({ to: thread }), { preventDefault: "always" })
        .children(quote)
    : quote;
};

/** One line of a story. The same choice made several times in a row in one day is one,
 *  from `first` to `at`. */
type Told = {
  at: number;
  first: number;
  times: number;
  what: { writing: Writing } | { said: Said };
};
const sameAs = (one: Told["what"]) =>
  "said" in one ? (one.said.thread ?? one.said.words) : one.writing.activation;
/** What happened to a part, newest first. */
export function storyOf({ writings, said }: Pick<PlacePart, "writings" | "said">) {
  const named = new Set(writings.map(({ cause }) => cause?.thread));
  const events = [
    // Words that a writing names are said there.
    ...said
      .filter(({ thread }) => !thread || !named.has(thread))
      .map((one) => ({ at: one.at, what: { said: one } })),
    ...writings.map((writing) => ({ at: writing.at, what: { writing } })),
  ].sort((a, b) => b.at - a.at);
  const told: Told[] = [];
  for (const { at, what } of events) {
    const last = told.at(-1);
    if (
      last &&
      sameAs(last.what) === sameAs(what) &&
      DAY.format(last.at) === DAY.format(at)
    ) {
      last.first = at;
      last.times += 1;
    } else told.push({ at, first: at, times: 1, what });
  }
  return told;
}

const toldView = (h: H, { at, first, times, what }: Told) => {
  const time = h.a.class("lf-place-time").children(TIME.formatRange(first, at));
  const count = times > 1 ? `, ${times} times` : null;
  if ("said" in what)
    return [
      time,
      h.p.children(what.said.thread ? quoted(h, what.said) : what.said.words, count),
    ];
  const { activation, cause } = what.writing;
  return [
    tooltip(h, time.attr("href", pageUrl(`revisions/${activation}.html?pin`)), {
      key: `${at}`,
      name: "Open the page as it was",
    }),
    ...wrote(h, what.writing),
    cause
      ? h.p
          .class("lf-place-quiet")
          .children(cause.answers ? "Answering " : "During ", quoted(h, cause))
      : null,
  ];
};

const times = (count: number) =>
  count === 1 ? "once" : count === 2 ? "twice" : `${count} times`;
const storyView = (h: H, part: PlacePart) => {
  const rewrites = part.writings.length - 1;
  const returns = part.writings.filter(
    ({ edits }) => edits.length && edits.every(({ again }) => again !== null),
  ).length;
  const told = storyOf(part);
  return (
    h.section
      // Another part's story starts at its top.
      .key(`story:${part.key}`)
      .class("lf-place-story")
      .attr("aria-label", "Its story")
      .children(
        h.p.class("lf-place-name").children(nameOf(part)),
        h.p
          .class("lf-place-quiet")
          .children(
            rewrites > 0 ? `Rewritten ${times(rewrites)}` : "Never rewritten",
            returns ? `, ${times(returns)} back to earlier words` : null,
          ),
        actionPress(h, "word", "lf-place-show", undefined, {}, (press) =>
          press.on("click", Message.Went({ to: part.live })).children("Show on page"),
        ),
        h.ol.children(
          told.map((one, i) =>
            h.li.children(
              i && DAY.format(told[i - 1]!.at) === DAY.format(one.at)
                ? null
                : h.p.class("lf-place-date").children(DAY.format(one.at)),
              toldView(h, one),
            ),
          ),
        ),
      )
  );
};

const summaryOf = ({ revisions, read, moments, parts, whole }: Place) => {
  if (!whole) return `Read ${read} of ${counted(revisions, "revision")}`;
  const since = `${counted(revisions, "revision")} since ${DAY.format(moments[0])}`;
  if (!parts.length) return `This page has nothing to show. ${since}`;
  if (parts.length === 1) return `This page is one part, so it has no map. ${since}`;
  const rewritten = parts.filter(({ writings }) => writings.length > 1).length;
  return `${rewritten || "None"} of ${parts.length} parts rewritten, in ${since}`;
};

/** The part whose story shows: the one the user picked, or where there is none, the most
 *  worked over once the history is whole. */
const shownPart = ({ parts, whole }: Place, picked: string | null) => {
  const wear = ({ writings, said }: PlacePart) => writings.length * 2 + said.length;
  const most = Math.max(...parts.map(wear));
  return (
    parts.find(({ key }) => key === picked) ??
    (whole ? parts.find((part) => wear(part) === most) : null) ??
    null
  );
};

const ReadSize = Mount.makeStream("PagePlace.size", {}, (node: Element) =>
  observeSize(node).pipe(
    // Hidden behind another view, the map keeps what it drew, and so its scroll.
    Stream.filter(() => node.clientWidth > 0),
    Stream.map(() =>
      Message.Sized({ width: node.clientWidth, height: node.clientHeight - HEAD }),
    ),
  ),
);

const KEYS: KeyScope = {
  scope: "page-place",
  title: "In the page’s map",
  stands: "around",
  rows: walkStepRows("page-place", "part of the page").map(
    ({ id: command, ...row }) => ({
      ...row,
      command,
      does: "runs",
    }),
  ),
};

export const PagePlace = Html.component({
  name: "PagePlace",
  props: Schema.Struct({}),
  model: Schema.Struct({
    width: Schema.Number,
    height: Schema.Number,
    /** The picked part's key. */
    picked: Schema.NullOr(Schema.String),
  }),
  message: Message,
  events: ViewEvents,
  reads: { place: { provider: PlaceReading } },
}).make({
  init: () => ({ width: 0, height: 0, picked: null }),
  update: {
    Sized: ($, { width, height }) => $.evolve({ width, height }),
    Picked: ($, { key }) => $.evolve({ picked: key }),
    Pressed: ($, { binding }) => {
      const place = Option.getOrNull(AsyncResult.value($.reads.place));
      if (!place?.parts.length || !binding) return $.model;
      const shown = shownPart(place, $.model.picked);
      const at = shown ? place.parts.indexOf(shown) : 0;
      const last = place.parts.length - 1;
      const to = ListNavigation.target(binding, { at, last, loop: "none" }) ?? at;
      const { key } = place.parts[to]!;
      return $.evolve({ picked: key }).run(HtmlCommand.focus(PartRef.at(key), noop));
    },
    Went: ($, { to }) => $.emit(ViewEvents.Left({ to })),
  },
  view: (h, { width, height, picked }) => {
    const place = Option.getOrNull(AsyncResult.value(h.reads.place));
    const shown = place && shownPart(place, picked);
    return h.div.class("lf-place").children(
      KeyScopeRows(h, {
        key: "keys",
        props: { scope: KEYS },
        onEmit: { Pressed: ({ binding }) => Message.Pressed({ binding }) },
      }),
      h.p
        .class("lf-place-quiet")
        .children(
          place
            ? summaryOf(place)
            : AsyncResult.isFailure(h.reads.place)
              ? "The page’s history could not be read."
              : "Drawing the page",
        ),
      place && !place.picture
        ? null
        : h.div
            .key("map")
            .class("lf-place-map")
            .attr(KEY_SCOPE, KEYS.scope)
            .onMount(ReadSize({}))
            .children(
              place && width
                ? mapOf(h, place, { width, height }, shown, shown?.key === picked)
                : null,
            ),
      shown ? storyView(h, shown) : null,
    );
  },
});
