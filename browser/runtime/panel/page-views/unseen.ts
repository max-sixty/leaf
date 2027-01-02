/* Unseen: the whole page in miniature, with what has never been on the user's screen.
 *
 * The page's own picture, the one Place draws, stands in columns small enough to take in
 * at once. A passage that has never been on the user's screen is ringed in one color, and
 * one rewritten after it was, in another. Every other has a strip beside its column, which
 * stands out more the longer it was there, and one that nothing was recorded of has
 * neither (unseen-history.ts).
 *
 * Pointing at a passage reads it, or reaching it with Tab, a rewrite as what changed since
 * the words the user had on screen, and pressing it holds it there. Pressed again, or by
 * Show on page, it takes the user to the passage. On the map, the up and down keys walk
 * what is new alone, so a user can read only that, and left and right walk every passage. */
import {
  AsyncResult,
  Html,
  HtmlCommand,
  ListNavigation,
  Mount,
  Option,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import type { KeyScope } from "../../dom/keyboard/key-reading.js";
import { KeyScopeRows } from "../../dom/keyboard/key-scopes.js";
import { actionPress, buttonAttributes } from "../../lib/controls.js";
import { noop } from "../../lib/effect-helpers.js";
import { walkStepRows } from "../../shared/keys.js";
import { counted, excerptWords } from "../../shared/text-format.js";
import { Destination, ViewEvents } from "./dialog.js";
import { type Room, ReadRoom, layOut } from "./map.js";
import { DAY, redline } from "./story.js";
import { lasted } from "./time-history.js";
import { type Mark, type Unseen, unseenAtom } from "./unseen-history.js";

const UnseenReading = UiAtom.share(unseenAtom, { name: "PageUnseen.reading" });
const MarkRef = Html.ref("PageUnseen.mark", "button");

const row = { does: "runs", repeat: true } as const;
const KEYS: KeyScope = {
  scope: "page-unseen",
  title: "In Unseen’s map",
  stands: "around",
  rows: [
    ...walkStepRows("page-unseen", "passage that is new").map(
      ({ id: command, ...step }) => ({ ...step, command, does: "runs" as const }),
    ),
    {
      ...row,
      command: "page-unseen.before",
      title: "Previous passage",
      keys: ["ArrowLeft"],
    },
    {
      ...row,
      command: "page-unseen.after",
      title: "Next passage",
      keys: ["ArrowRight"],
    },
  ],
};

const Message = UiSchema.TaggedEnum({
  Sized: { width: Schema.Number, height: Schema.Number },
  Pointed: { key: Schema.NullOr(Schema.String) },
  Focused: { key: Schema.String },
  Pressed: { key: Schema.String },
  /** A key of the map's. */
  Walked: { binding: Schema.NullOr(Schema.String) },
  /** A press of the walk's own controls, which keeps the user on them. */
  Stepped: { binding: Schema.Literals(["ArrowUp", "ArrowDown"]) },
  Went: { to: Destination },
});
type H = Html.H<typeof Message.Type>;

const LANE = { least: 14, most: 14 };
/** A page drawn smaller than `scale`, or a column of it narrower than `column` px, leaves
 *  its lines too thin to point at. */
const LEAST = { scale: 0.2, column: 190 };

const SAYS = {
  new: () => "Never on your screen",
  changed: (ms: number) =>
    `Rewritten since. Its earlier words were on your screen for ${lasted(ms)}`,
  seen: (ms: number) => `On your screen for ${lasted(ms)}`,
};
const isNew = ({ kind }: Mark) => kind !== "seen";
const nameOf = ({ kind, passages, ms }: Mark) => {
  const words = passages.map((passage) => passage.words).join(" ");
  return `${excerptWords(words, 80)} (${SAYS[kind](ms)})`;
};

/** The mark the map is entered at: the one held, or else the first that is new. */
const stopOf = (marks: readonly Mark[], held: Mark | null) =>
  held ?? marks.find(isNew) ?? marks[0];

/** Where a key leads from the mark at `at`, -1 for none: up and down among those that are
 *  new, and left and right among all. */
function stepFrom(marks: readonly Mark[], at: number, binding: string) {
  const sideways = binding === "ArrowLeft" || binding === "ArrowRight";
  const open = marks.flatMap((mark, i) => (sideways || isNew(mark) ? [i] : []));
  const back = binding === "ArrowUp" || binding === "ArrowLeft";
  // From a mark that isn't among them, the nearest before it leads on, and after it back.
  const before = open.filter((i) => i < at).length;
  const to = ListNavigation.target(binding, {
    at: open.includes(at) || back ? before : before - 1,
    last: open.length - 1,
    loop: "none",
    orientation: sideways ? "horizontal" : "vertical",
  });
  return to === undefined ? undefined : marks[open[to]!];
}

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
  { picture, area, marks, others }: Unseen,
  room: Room,
  held: Mark | null,
) => {
  const least = Math.max(LEAST.scale, LEAST.column / area.width);
  const { scale, columns } = layOut(area, [...marks, ...others], room, least, LANE);
  const px = (length: number) => `${length * scale}px`;
  // The strongest is what nine in ten were on screen no longer than, so that one the user
  // stayed at doesn't pale the rest.
  const times = marks.flatMap((mark) => (isNew(mark) ? [] : mark.ms));
  const long = times.toSorted((a, b) => a - b)[Math.floor(times.length * 0.9)]!;
  const stop = stopOf(marks, held);
  return columns.map(({ from, to, parts }) => {
    const here = parts.flatMap((i) => marks[i] ?? []);
    const left = (x: number) => LANE.least + (x - area.x) * scale;
    const stands = ({ y, height }: Mark["box"]) => ({
      top: px(y - from),
      height: px(height),
    });
    const lane = Math.min(...here.map(({ box }) => left(box.x))) - LANE.least;
    return h.div
      .key(String(from))
      .class("lf-page-view-column")
      .style({
        width: `${LANE.least + area.width * scale}px`,
        height: px(to - from),
        backgroundImage: `url(${picture})`,
        backgroundSize: px(area.width),
        backgroundPosition: `${LANE.least}px ${px(area.y - from)}`,
      })
      .children(
        // Passages side by side share a stretch of the lane, where the longest shows.
        here
          .filter((mark) => !isNew(mark))
          .toSorted((a, b) => a.ms - b.ms)
          .map(({ key, box, ms }) =>
            h.span
              .key(`strip:${key}`)
              .class("lf-unseen-strip")
              .style({
                ...stands(box),
                left: `${lane}px`,
                "--lf-unseen-wear": `${12 + 78 * Math.min(1, Math.sqrt(ms / long))}%`,
              }),
          ),
        here.map((mark) => {
          const { key, kind } = mark;
          const box = isNew(mark) ? clear(mark.box) : mark.box;
          return h.button
            .attrs(buttonAttributes("inline", "lf-page-view-part"))
            .key(key)
            .ref(MarkRef.at(key))
            .attrs({
              "data-lf-bare": "",
              tabindex: mark === stop ? "0" : "-1",
              "aria-pressed": `${mark === held}`,
              "aria-label": nameOf(mark),
            })
            .style({ ...stands(box), left: `${left(box.x)}px`, width: px(box.width) })
            .on("pointerenter", Message.Pointed({ key }))
            .on("focus", Message.Focused({ key }))
            .on("click", Message.Pressed({ key }))
            .children(h.span.class("lf-page-view-wash").attr("data-lf-standing", kind));
        }),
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
      .map(({ words, was }) =>
        h.p.class("lf-redline").children(was === null ? words : redline(h, was, words)),
      ),
    h.p
      .class("lf-page-view-quiet")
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
        ["seen", "On your screen, short to long"],
      ] as const
    )
      .filter(([kind]) => marks.some((mark) => mark.kind === kind))
      .map(([kind, words]) =>
        h.li.children(h.span.attr("data-lf-standing", kind), words),
      ),
  );

/** The walk of what is new, for a pointer or a finger, and the way to the passage shown. */
const headView = (
  h: H,
  marks: readonly Mark[],
  held: Mark | null,
  shown: Mark | null,
) => {
  const fresh = marks.filter(isNew);
  const at = held ? fresh.indexOf(held) : -1;
  const step = (
    action: "previous-match" | "next-match",
    label: string,
    binding: "ArrowUp" | "ArrowDown",
  ) =>
    actionPress(h, "symbol", "", label, { action, key: action }, (press) =>
      press.on("click", Message.Stepped({ binding })),
    );
  return h.p
    .key("head")
    .class("lf-unseen-head")
    .children(
      fresh.length
        ? [
            step("previous-match", "Previous passage that is new", "ArrowUp"),
            step("next-match", "Next passage that is new", "ArrowDown"),
            h.span.children(
              at < 0 ? counted(fresh.length, "passage") : `${at + 1}/${fresh.length}`,
            ),
          ]
        : null,
      shown
        ? actionPress(
            h,
            "word",
            "lf-page-view-show",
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
    ? `Nothing here is new to your screen since ${DAY.format(began)}.`
    : "Everything here has been on your screen.";
};

const marksIn = (reading: AsyncResult.AsyncResult<Unseen | null, unknown>) =>
  Option.getOrNull(AsyncResult.value(reading))?.marks ?? [];

export const PageUnseen = Html.component({
  name: "PageUnseen",
  props: Schema.Struct({}),
  model: Schema.Struct({
    width: Schema.Number,
    height: Schema.Number,
    /** The keys of the passage pressed or walked to, of the one the pointer reads
     *  meanwhile, and of the one that last had focus, which stays as the user goes on
     *  from it to what stands beside it. */
    held: Schema.NullOr(Schema.String),
    pointed: Schema.NullOr(Schema.String),
    focused: Schema.NullOr(Schema.String),
  }),
  message: Message,
  events: ViewEvents,
  reads: { unseen: { provider: UnseenReading } },
}).make({
  init: () => ({ width: 0, height: 0, held: null, pointed: null, focused: null }),
  update: {
    Sized: ($, { width, height }) => $.evolve({ width, height }),
    Pointed: ($, { key }) => $.evolve({ pointed: key }),
    Focused: ($, { key }) => $.evolve({ focused: key }),
    Pressed: ($, { key }) => {
      const mark = marksIn($.reads.unseen).find((one) => one.key === key);
      return mark && key === $.model.held
        ? $.emit(ViewEvents.Left({ to: mark.live }))
        : $.evolve({ held: key });
    },
    Walked: ($, { binding }) => {
      const marks = marksIn($.reads.unseen);
      const held = marks.find(({ key }) => key === $.model.held) ?? null;
      const stop = stopOf(marks, held);
      const to = stop && binding && stepFrom(marks, marks.indexOf(stop), binding);
      if (!to) return $.model;
      return $.evolve({ held: to.key, pointed: null }).run(
        HtmlCommand.focus(MarkRef.at(to.key), noop),
      );
    },
    Stepped: ($, { binding }) => {
      const marks = marksIn($.reads.unseen);
      const at = marks.findIndex(({ key }) => key === $.model.held);
      const to = stepFrom(marks, at, binding);
      if (!to) return $.model;
      return $.evolve({ held: to.key, pointed: null }).run(
        HtmlCommand.scrollIntoView(MarkRef.at(to.key), noop, { block: "nearest" }),
      );
    },
    Went: ($, { to }) => $.emit(ViewEvents.Left({ to })),
  },
  view: (h, { width, height, held, pointed, focused }) => {
    const unseen = Option.getOrUndefined(AsyncResult.value(h.reads.unseen));
    const says = (words: string) => h.p.class("lf-page-view-quiet").children(words);
    if (unseen === null)
      return says("Nothing was recorded of what was on your screen.");
    if (!unseen && AsyncResult.isFailure(h.reads.unseen))
      return says("The page’s history could not be read.");
    const find = (key: string | null) =>
      unseen?.marks.find((mark) => mark.key === key) ?? null;
    const shown = find(pointed) ?? find(held) ?? find(focused);
    return h.div.class("lf-page-view lf-unseen").children(
      KeyScopeRows(h, {
        key: "keys",
        props: { scope: KEYS },
        onEmit: { Pressed: ({ binding }) => Message.Walked({ binding }) },
      }),
      says(unseen ? summaryOf(unseen) : "Drawing the page"),
      unseen && !unseen.marks.length
        ? null
        : h.div
            .key("map")
            .class("lf-page-view-picture lf-page-view-map")
            .attr(KEY_SCOPE, KEYS.scope)
            .onMount(ReadRoom({}).pipe(Mount.map((room) => Message.Sized(room))))
            .on("pointerleave", Message.Pointed({ key: null }))
            .children(
              unseen && width ? mapOf(h, unseen, { width, height }, find(held)) : null,
            ),
      unseen?.marks.length
        ? h.section
            .class("lf-page-view-story lf-unseen-story")
            .attr("aria-label", "The passage")
            .children(
              headView(h, unseen.marks, find(held), shown),
              h.div
                // Another passage starts at its top.
                .key(`reading:${shown?.key}`)
                .class("lf-unseen-words")
                // So that the arrows scroll a long one in every engine.
                .attr("tabindex", "0")
                .children(shown ? readingOf(h, shown) : keyView(h, unseen.marks)),
            )
        : null,
    );
  },
});
