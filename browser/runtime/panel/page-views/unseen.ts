/* Unseen: the whole page in miniature, with what has never been on the user's screen.
 *
 * The page's own picture, the one Place draws, stands in columns small enough to take in
 * at once. A passage that has never been on the user's screen is ringed in one color, and
 * one rewritten after it was, in another. Every other has a strip beside its column, darker
 * the longer it was there, and one that nothing was recorded of has neither
 * (unseen-history.ts).
 *
 * Pointing at a passage reads it, a rewrite as what changed since the words the user had
 * on screen, and pressing it holds it there. Pressed again, or by Show on page, it takes
 * the user to the passage. The up and down keys walk what is new alone, so a user can read
 * only that, and left and right walk every passage. */
import {
  AsyncResult,
  Html,
  HtmlCommand,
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
import { counted, excerptWords } from "../../shared/text-format.js";
import { Destination, ViewEvents } from "./dialog.js";
import { dayOf, lasted } from "./time-history.js";
import { type Mark, type Unseen, unseenAtom } from "./unseen-history.js";

const UnseenReading = UiAtom.share(unseenAtom, { name: "PageUnseen.reading" });
const MarkRef = Html.ref("PageUnseen.mark", "button");

const STEPS = [
  ["ArrowUp", "previous", "Previous passage that is new", "fresh", -1],
  ["ArrowDown", "next", "Next passage that is new", "fresh", 1],
  ["Home", "first", "First passage that is new", "fresh", -Infinity],
  ["End", "last", "Last passage that is new", "fresh", Infinity],
  ["ArrowLeft", "before", "Passage before", "every", -1],
  ["ArrowRight", "after", "Passage after", "every", 1],
] as const;
const KEYS: KeyScope = {
  scope: "page-unseen",
  title: "In Unseen",
  stands: "around",
  rows: STEPS.map(([key, step, title]) => ({
    command: `page-unseen.${step}`,
    title,
    keys: [key],
    does: "runs",
    repeat: key.startsWith("Arrow"),
  })),
};

const Message = UiSchema.TaggedEnum({
  Sized: { width: Schema.Number, height: Schema.Number },
  Pointed: { key: Schema.NullOr(Schema.String) },
  Pressed: { key: Schema.String },
  /** Steps `by` marks, among those that are new or among all. */
  Stepped: { among: Schema.Literals(["fresh", "every"]), by: Schema.Number },
  Went: { to: Destination },
});
type H = Html.H<typeof Message.Type>;

const LANE = 14;
const GAP = 24;
/** A column narrower than `column` px, or a page drawn smaller than `scale`, leaves its
 *  lines too thin to point at, and one drawn larger than `most` is no map. */
const LEAST = { column: 190, scale: 0.2 };
const MOST = 0.62;
type Column = { from: number; to: number };

/** The page cut into columns between its passages, at the largest scale at which they
 *  all stand in the room. A page too long for that has as many as fit, and scrolls. */
export function layOut(
  { area, bands }: Pick<Unseen, "area" | "bands">,
  width: number,
  height: number,
) {
  const cut = (tallest: number) => {
    const columns: Column[] = [{ from: area.y, to: area.y }];
    for (const [i, { from, to, heading }] of bands.entries()) {
      const column = columns.at(-1)!;
      // A heading stays with what it heads.
      const last = (heading && bands[i + 1]?.to) || to;
      if (column.to > column.from && last - column.from > tallest)
        columns.push({ from: Math.max(column.to, from - 8), to: to + 4 });
      else column.to = Math.max(column.to, to + 4);
    }
    return columns;
  };
  const scaleOf = (count: number) =>
    Math.min(MOST, ((width + GAP) / count - GAP - LANE) / area.width);
  const least = Math.max(LEAST.scale, LEAST.column / area.width);
  for (let scale = MOST; scale >= least; scale *= 0.97) {
    const columns = cut(height / scale);
    const stands = columns.every(({ from, to }) => to - from <= height / scale + 1);
    if (stands && scale <= scaleOf(columns.length)) return { scale, columns };
  }
  const count = Math.max(
    1,
    Math.floor((width + GAP) / (least * area.width + LANE + GAP)),
  );
  let tallest = (bands.at(-1)!.to - area.y) / count;
  let columns = cut(tallest);
  while (columns.length > count) columns = cut((tallest *= 1.03));
  return { scale: scaleOf(columns.length), columns };
}

const SAYS = {
  new: () => "Never on your screen",
  changed: (ms: number) =>
    `Rewritten since. Its earlier words were on your screen for ${lasted(ms)}`,
  seen: (ms: number) => `On your screen for ${lasted(ms)}`,
};
const nameOf = ({ kind, passages, ms }: Mark) => {
  const words = passages.map((passage) => passage.words).join(" ");
  return `${excerptWords(words, 80)} (${SAYS[kind](ms)})`;
};

// A ring stands clear of the words in it, by this much of the page's px.
const CLEAR = { x: 6, y: 2 };
const clear = ({ x, y, width, height }: Mark["box"]) => ({
  x: x - CLEAR.x,
  y: y - CLEAR.y,
  width: width + 2 * CLEAR.x,
  height: height + 2 * CLEAR.y,
});

const mapOf = (
  h: H,
  { picture, area, below, marks, bands }: Unseen,
  room: { width: number; height: number },
  held: Mark | null,
) => {
  const { scale, columns } = layOut({ area, bands }, room.width, room.height);
  const px = (length: number) => `${length * scale}px`;
  // The darkest is what nine in ten were on screen no longer than, so that one left open
  // all night doesn't pale the rest.
  const times = marks.map(({ ms }) => ms).filter(Boolean);
  const long = times.toSorted((a, b) => a - b)[Math.floor(times.length * 0.9)]!;
  const stop = held ?? marks.find(({ kind }) => kind !== "seen") ?? marks[0];
  const inColumn = <One extends Pick<Mark, "box">>(all: readonly One[], i: number) =>
    all.filter(({ box: { y } }) => {
      const at = columns.findLastIndex(({ from }) => from <= y + 1);
      return Math.max(0, at) === i;
    });
  return columns.map((column, i) => {
    const stand = ({ x, y, width, height }: Mark["box"]) => ({
      top: px(y - column.from),
      left: LANE + (x - area.x) * scale,
      width: px(width),
      height: px(height),
    });
    const placed = (box: Mark["box"]) => {
      const { left, ...rest } = stand(box);
      return { ...rest, left: `${left}px` };
    };
    const here = inColumn(marks, i);
    const lane = Math.min(...here.map(({ box }) => stand(box).left)) - LANE;
    return h.div
      .key(String(column.from))
      .class("lf-unseen-column")
      .style({
        width: `${LANE + area.width * scale}px`,
        height: px(column.to - column.from),
        backgroundImage: `url(${picture})`,
        backgroundSize: px(area.width),
        backgroundPosition: `${LANE}px ${px(area.y - column.from)}`,
      })
      .children(
        inColumn(below, i).map(({ key, box, name }) =>
          h.span
            .key(`below:${key}`)
            .class("lf-unseen-below")
            .attr("aria-hidden", "true")
            .style({ ...placed(box), fontSize: `min(1em, ${px(box.height * 0.8)})` })
            .children(excerptWords(name, 80)),
        ),
        // Passages side by side share a stretch of the lane, where the longest shows.
        here
          .filter(({ kind }) => kind === "seen")
          .toSorted((a, b) => a.ms - b.ms)
          .map(({ key, box, ms }) => {
            const { top, height } = stand(box);
            const wear = 12 + 78 * Math.min(1, Math.sqrt(ms / long));
            return h.span
              .key(`strip:${key}`)
              .class("lf-unseen-strip")
              .style({
                top,
                height,
                left: `${lane}px`,
                "--lf-unseen-wear": `${wear}%`,
              });
          }),
        here.map((mark) =>
          h.button
            .attrs(buttonAttributes("inline", "lf-unseen-mark"))
            .key(mark.key)
            .ref(MarkRef.at(mark.key))
            .attrs({
              "data-lf-bare": "",
              "data-kind": mark.kind,
              tabindex: mark === stop ? "0" : "-1",
              "aria-pressed": `${mark === held}`,
              "aria-label": nameOf(mark),
            })
            .style(placed(mark.kind === "seen" ? mark.box : clear(mark.box)))
            .on("pointerenter", Message.Pointed({ key: mark.key }))
            .on("click", Message.Pressed({ key: mark.key })),
        ),
      );
  });
};

// A disclosure can hold a whole log, and its first words say what it is.
const MOST_TOLD = 40;
/** A mark's words, each run of one standing with what the screen had of it. */
const readingOf = (h: H, { passages, hidden }: Mark) =>
  [...Map.groupBy(passages, ({ kind }) => kind)].flatMap(([kind, all]) => [
    ...all
      .slice(0, MOST_TOLD)
      .map(({ words, runs }) =>
        h.p
          .class("lf-redline")
          .children(
            runs.length
              ? runs.map(({ kind: did, text }) =>
                  did === "same"
                    ? text
                    : (did === "delete" ? h.del : h.ins).children(text),
                )
              : words,
          ),
      ),
    h.p
      .class("lf-unseen-quiet")
      .children(
        all.length > MOST_TOLD ? `And ${all.length - MOST_TOLD} more. ` : null,
        SAYS[kind](Math.max(...all.map(({ ms }) => ms))),
        hidden && kind === "new" ? ", and out of sight on the page" : null,
      ),
  ]);

/** What each look means, of those the map wears. */
const keyView = (h: H, marks: readonly Mark[]) =>
  h.ul.class("lf-unseen-key").children(
    (
      [
        ["new", "Never on your screen"],
        ["changed", "Rewritten since it was"],
        ["seen", "Darker the longer it was"],
      ] as const
    )
      .filter(([kind]) => marks.some((mark) => mark.kind === kind))
      .map(([kind, words]) => h.li.children(h.span.attr("data-kind", kind), words)),
  );

/** The walk of what is new, for a pointer or a finger, and the way to the passage shown. */
const headView = (
  h: H,
  marks: readonly Mark[],
  held: Mark | null,
  shown: Mark | null,
) => {
  const fresh = marks.filter(({ kind }) => kind !== "seen");
  const at = held ? fresh.indexOf(held) : -1;
  const step = (action: "previous-match" | "next-match", label: string, by: -1 | 1) =>
    actionPress(h, "symbol", "", label, { action, key: action }, (press) =>
      press.on("click", Message.Stepped({ among: "fresh", by })),
    );
  return h.p
    .key("head")
    .class("lf-unseen-head")
    .children(
      fresh.length
        ? [
            step("previous-match", "Previous passage that is new", -1),
            step("next-match", "Next passage that is new", 1),
            h.span.children(
              at < 0 ? counted(fresh.length, "passage") : `${at + 1}/${fresh.length}`,
            ),
          ]
        : null,
      shown
        ? actionPress(
            h,
            "word",
            "lf-unseen-show",
            undefined,
            { key: "show" },
            (press) =>
              press
                .on("click", Message.Went({ to: shown.live }))
                .children("Show on page"),
          )
        : null,
    );
};

const about = (words: number) =>
  Number(words < 100 ? words : words.toPrecision(2)).toLocaleString();
const summaryOf = ({ marks, fresh, rewritten, began, unknown }: Unseen) => {
  if (!marks.length) return "This page has nothing to show.";
  if (fresh)
    return `About ${about(fresh)} words here have never been on your screen${rewritten ? `, and ${about(rewritten)} were rewritten after they had been` : ""}.`;
  if (rewritten)
    return `About ${about(rewritten)} words here were rewritten after they had been on your screen.`;
  return unknown
    ? `Nothing here is new to your screen since ${dayOf(began)}.`
    : "Everything here has been on your screen.";
};

const ReadSize = Mount.makeStream("PageUnseen.size", {}, (node: Element) =>
  observeSize(node).pipe(
    // Hidden behind another view, the map keeps what it drew, and so its scroll.
    Stream.filter(() => node.clientWidth > 0),
    Stream.map(() =>
      Message.Sized({ width: node.clientWidth, height: node.clientHeight }),
    ),
  ),
);

const marksIn = (reading: AsyncResult.AsyncResult<Unseen | null, unknown>) =>
  Option.getOrNull(AsyncResult.value(reading))?.marks ?? [];

export const PageUnseen = Html.component({
  name: "PageUnseen",
  props: Schema.Struct({}),
  model: Schema.Struct({
    width: Schema.Number,
    height: Schema.Number,
    /** The keys of the passage pressed, and of the one the pointer reads meanwhile. */
    held: Schema.NullOr(Schema.String),
    pointed: Schema.NullOr(Schema.String),
  }),
  message: Message,
  events: ViewEvents,
  reads: { unseen: { provider: UnseenReading } },
}).make({
  init: () => ({ width: 0, height: 0, held: null, pointed: null }),
  update: {
    Sized: ($, { width, height }) => $.evolve({ width, height }),
    Pointed: ($, { key }) => $.evolve({ pointed: key }),
    Pressed: ($, { key }) => {
      const mark = marksIn($.reads.unseen).find((one) => one.key === key);
      return mark && key === $.model.held
        ? $.emit(ViewEvents.Left({ to: mark.live }))
        : $.evolve({ held: key });
    },
    Stepped: ($, { among, by }) => {
      const marks = marksIn($.reads.unseen);
      const at = marks.findIndex(({ key }) => key === $.model.held);
      const open = marks.flatMap(({ kind, key }, i) =>
        among === "every" || kind !== "seen" ? [{ i, key }] : [],
      );
      const to =
        by === -Infinity
          ? open[0]
          : by === Infinity
            ? open.at(-1)
            : by < 0
              ? open.findLast(({ i }) => i < at)
              : open.find(({ i }) => i > at);
      if (!to) return $.model;
      return $.evolve({ held: to.key, pointed: null }).run(
        HtmlCommand.focus(MarkRef.at(to.key), noop),
        HtmlCommand.scrollIntoView(MarkRef.at(to.key), noop, { block: "nearest" }),
      );
    },
    Went: ($, { to }) => $.emit(ViewEvents.Left({ to })),
  },
  view: (h, { width, height, held, pointed }) => {
    const unseen = Option.getOrUndefined(AsyncResult.value(h.reads.unseen));
    const says = (words: string) => h.p.class("lf-unseen-quiet").children(words);
    if (unseen === null)
      return says("Nothing was recorded of what was on your screen.");
    if (!unseen && AsyncResult.isFailure(h.reads.unseen))
      return says("The page’s history could not be read.");
    const find = (key: string | null) =>
      unseen?.marks.find((mark) => mark.key === key) ?? null;
    const shown = find(pointed) ?? find(held);
    return h.div
      .class("lf-unseen")
      .attr(KEY_SCOPE, KEYS.scope)
      .children(
        KeyScopeRows(h, {
          key: "keys",
          props: { scope: KEYS },
          onEmit: {
            Pressed: ({ command }) => {
              const [, , , among, by] = STEPS.find(
                ([, step]) => command === `page-unseen.${step}`,
              )!;
              return Message.Stepped({ among, by });
            },
          },
        }),
        h.p
          .class("lf-unseen-quiet")
          .children(unseen ? summaryOf(unseen) : "Drawing the page"),
        unseen && !unseen.marks.length
          ? null
          : h.div
              .key("map")
              .class("lf-unseen-map")
              .onMount(ReadSize({}))
              .on("pointerleave", Message.Pointed({ key: null }))
              .children(
                unseen && width
                  ? mapOf(h, unseen, { width, height }, find(held))
                  : null,
              ),
        unseen?.marks.length
          ? h.section
              .class("lf-unseen-reading")
              .attr("aria-label", "The passage")
              .children(
                headView(h, unseen.marks, find(held), shown),
                h.div
                  // Another passage starts at its top.
                  .key(`reading:${shown?.key}`)
                  .class("lf-unseen-words")
                  .children(shown ? readingOf(h, shown) : keyView(h, unseen.marks)),
              )
          : null,
      );
  },
});
