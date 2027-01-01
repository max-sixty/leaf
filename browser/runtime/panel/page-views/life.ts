/* Life: every passage of the page through all its revisions, at once.
 *
 * A column stands for each revision, oldest at the left, and in it a stripe for each
 * passage in reading order, as tall as its words are many. A passage keeps one shade for
 * as long as it lasts, paler where it was cut later. Its words are bright for their first
 * few columns, so a passage that lasted is a long band, and a rewrite is a flash in the
 * band over just the sentences it changed. What the user said stands where they said it.
 *
 * Pointing says what stands there, and a press holds it and adds each of its wordings and
 * the ways on: to the passage on the page, the thread or the revision. The keyboard's
 * place is a button over the stripe it is at, whose name says what pointing there would,
 * so a screen reader hears each step. */
import {
  AsyncResult,
  Command,
  Component,
  Effect,
  Html,
  HtmlCommand,
  Mount,
  Option,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { darkPreference } from "../../base/color-scheme.js";
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import type { KeyScope } from "../../dom/keyboard/key-reading.js";
import { KeyScopeRows } from "../../dom/keyboard/key-scopes.js";
import { queryAllUnder } from "../../dom/shadow.js";
import { canvas2D } from "../../lib/canvas.js";
import { actionPress, buttonAttributes, buttonFace } from "../../lib/controls.js";
import {
  listenEvents,
  noop,
  objectRef,
  observeSize,
  registered,
} from "../../lib/effect-helpers.js";
import { tooltip } from "../../lib/tooltip.js";
import { elementById, inPage, says } from "../../readings/passages.js";
import { messageLink } from "../../records/thread/address.js";
import { alignInlineText, type TextRun } from "../../shared/text-alignment.js";
import { excerptWords } from "../../shared/text-format.js";
import { pageUrl } from "../../state/context.js";
import { TEXT_BLOCK } from "../../state/kernel-facts.js";
import { Destination, ViewEvents } from "./dialog.js";
import {
  lifeAtom,
  type Mark,
  type PageLife,
  type PassageLife,
} from "./life-history.js";

const LifeReading = UiAtom.share(lifeAtom, { name: "PageLife.reading" });

// What is pointed at or held: a passage in one revision's column, or one of the user's
// marks, by its number.
const Spot = Schema.Struct({
  column: Schema.Number,
  passage: Schema.NullOr(Schema.Number),
  mark: Schema.NullOr(Schema.Number),
});
type Spot = typeof Spot.Type;
const Size = Schema.Struct({ width: Schema.Number, height: Schema.Number });
type Size = typeof Size.Type;

const Message = UiSchema.TaggedEnum({
  Sized: { size: Size },
  Pointed: { x: Schema.Number, y: Schema.Number },
  PointedAway: {},
  Pressed: { x: Schema.Number, y: Schema.Number },
  Focused: {},
  Toggled: {},
  Walked: { binding: Schema.NullOr(Schema.String) },
  AskedForPage: { passage: Schema.Number },
  Went: { to: Destination },
});
type H = Html.H<typeof Message.Type>;
const CursorRef = Html.ref("PageLife.cursor", "button");

// ---------------------------------------------------------------------------
// Where things stand
// ---------------------------------------------------------------------------

// Above the columns, what the user said of the whole page; below them, the days.
const HEAD = 14;
const FOOT = 22;
// The widest column, past which a page of few revisions reads as slabs.
const COLUMN = 120;
// How far from a mark's middle it is still pointed at.
const REACH = 9;

const columnWidth = ({ due }: PageLife, { width }: Size) =>
  Math.min(COLUMN, width / due);
/** Where a passage's stripe stands in a column, or null where the column has none. */
function stripeOf(
  { columns, most }: PageLife,
  height: number,
  { column, passage }: Spot,
) {
  const { passages, tops } = columns[column]!;
  const i = passage === null ? -1 : passages.indexOf(passage);
  if (i < 0) return null;
  const word = height / most;
  return { top: tops[i]! * word, height: (tops[i + 1]! - tops[i]!) * word };
}
/** The passage of a column that the word `at` of it stands in. */
function passageAt({ columns }: PageLife, column: number, at: number) {
  const { passages, tops } = columns[column]!;
  return at < 0 || at >= tops.at(-1)!
    ? null
    : passages[tops.findIndex((top) => top > at) - 1]!;
}

// A mark's half width, and how far apart those that share a place stand, in a row toward
// the middle of the chart.
const MARK = 4;
const APART = 10;
const markPlace = (life: PageLife, size: Size, mark: Mark) => {
  const { column, passage, depth, beside } = mark;
  const stripe = stripeOf(life, size.height, { column, passage, mark: null });
  const middle = (column + 0.5) * columnWidth(life, size);
  const along = middle + beside * (middle < size.width / 2 ? APART : -APART);
  return {
    x: Math.min(size.width - MARK - 1, Math.max(MARK + 1, along)),
    y: stripe ? stripe.top + stripe.height * depth : -HEAD / 2,
  };
};

/** What stands at a point of the chart. */
function spotAt(life: PageLife, size: Size, x: number, y: number): Spot | null {
  const near = life.marks
    .map((mark, i) => {
      const at = markPlace(life, size, mark);
      return { i, mark, far: Math.hypot(at.x - x, at.y - y) };
    })
    .filter(({ far }) => far <= REACH)
    .sort((a, b) => a.far - b.far)[0];
  if (near)
    return { column: near.mark.column, passage: near.mark.passage, mark: near.i };
  const column = Math.floor(x / columnWidth(life, size));
  if (column < 0 || column >= life.revisions.length) return null;
  const passage = passageAt(life, column, (y / size.height) * life.most);
  return passage === null ? null : { column, passage, mark: null };
}

// How far each key walks along the revisions, as a share of all of them where a single
// step would take a long history an age to cross.
const ALONG: Record<string, (due: number) => number> = {
  ArrowLeft: () => -1,
  ArrowRight: () => 1,
  PageUp: (due) => -Math.ceil(due / 10),
  PageDown: (due) => Math.ceil(due / 10),
  Home: () => -Infinity,
  End: () => Infinity,
};
/** Where a key takes the user from `from`. Along the revisions they stay on the passage
 *  they are at, or where it isn't on the page, on the one that stands at its height. */
function walked(life: PageLife, from: Spot, binding: string): Spot {
  const { columns } = life;
  const { passages, tops } = columns[from.column]!;
  const at = Math.max(0, from.passage === null ? 0 : passages.indexOf(from.passage));
  const down = { ArrowUp: -1, ArrowDown: 1 }[binding];
  if (down) {
    const to = Math.min(passages.length - 1, Math.max(0, at + down));
    return { column: from.column, passage: passages[to] ?? null, mark: null };
  }
  const last = columns.length - 1;
  const to = from.column + (ALONG[binding]?.(columns.length) ?? 0);
  const column = Math.min(last, Math.max(0, to));
  const there = columns[column]!;
  const passage =
    from.passage !== null && there.passages.includes(from.passage)
      ? from.passage
      : (passageAt(life, column, tops[at]!) ?? there.passages.at(-1) ?? null);
  return { column, passage, mark: null };
}

// ---------------------------------------------------------------------------
// The chart
// ---------------------------------------------------------------------------

type Rectangle = { x: number; y: number; width: number; height: number };
// How many pixels of columns new words stay bright for.
const FLASH = 8;
/** Paints the stripes, in the colors the stylesheet gives the canvas: `fill` for a passage
 *  on the page today, `stroke` for one cut later and `color` for new words. It is a Mount
 *  rather than a `Canvas` view, which would hold a shape for each passage of each revision,
 *  a million on a long history. Where columns are finer than a pixel, each pixel shows
 *  one of them. */
const Paint = Mount.make(
  "PageLife.paint",
  { args: { life: objectRef<PageLife>(), size: Size } },
  (canvas: HTMLCanvasElement, first, changes) =>
    Effect.gen(function* () {
      let { life, size } = first;
      const paint = () => {
        const { width, height } = size;
        const ratio = window.devicePixelRatio;
        const across = Math.round(width * ratio);
        const down = Math.round(height * ratio);
        if (canvas.width !== across) canvas.width = across;
        if (canvas.height !== down) canvas.height = down;
        const ink = canvas2D(canvas);
        ink.setTransform(ratio, 0, 0, ratio, 0, 0);
        ink.globalAlpha = 1;
        ink.clearRect(0, 0, width, height);
        const { fill: kept, stroke: cut, color: fresh } = getComputedStyle(canvas);
        const wide = columnWidth(life, size);
        const { columns, lives, most } = life;
        const end = columns.length - 1;
        const word = height / most;
        // Painted a color at a time, since setting a context's color costs more than
        // filling with it.
        const lasting: Rectangle[] = [];
        const leaving: Rectangle[] = [];
        const news: (Rectangle & { age: number })[] = [];
        let x = 0;
        while (x < width) {
          const column = Math.floor(x / wide + 1e-6);
          if (column > end) break;
          const next = Math.max(x + 1, Math.round((column + 1) * wide * ratio) / ratio);
          let run = {
            into: null as Rectangle[] | null,
            box: { x, y: 0, width: 0, height: 0 },
          };
          const { passages, tops, opens } = columns[column]!;
          for (const [i, passage] of passages.entries()) {
            const { last, wordings } = lives.get(passage)!;
            const top = tops[i]! * word;
            const tall = tops[i + 1]! * word - top;
            const from = top + (opens[i] ? Math.min(1.5, tall / 2) : 0);
            const to = top + tall - (tall > 2.5 ? 0.5 : 0);
            const into = last === end ? lasting : leaving;
            // Stripes of one color that touch are one box, as most are on a long page.
            if (run.into === into && run.box.y + run.box.height === from)
              run.box.height = to - run.box.y;
            else {
              run = { into, box: { x, y: from, width: next - x, height: to - from } };
              into.push(run.box);
            }
            const wording = wordings.findLast((one) => one.from <= column)!;
            const age = ((column - wording.from) * wide) / FLASH;
            if (!wording.from || age >= 1) continue;
            for (const [start, stop] of wording.fresh)
              news.push({
                x,
                y: from + start * (to - from),
                width: next - x,
                height: (stop - start) * (to - from),
                age,
              });
          }
          x = next;
        }
        const fill = (box: Rectangle) =>
          ink.fillRect(box.x, box.y, box.width, box.height);
        ink.fillStyle = kept;
        lasting.forEach(fill);
        ink.fillStyle = cut;
        leaving.forEach(fill);
        ink.fillStyle = fresh;
        for (const box of news) {
          ink.globalAlpha = 1 - box.age;
          fill(box);
        }
      };
      yield* registered(() => {
        darkPreference.addEventListener("change", paint);
        return () => darkPreference.removeEventListener("change", paint);
      });
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          ({ life, size } = next);
          paint();
        }),
      );
      return Component.noop;
    }),
);

/** Reports the chart's size, and where on it the user points and presses. */
const Reach = Mount.makeStream("PageLife.reach", {}, (chart: Element) =>
  Stream.merge(
    observeSize(chart).pipe(
      Stream.map(() =>
        Message.Sized({
          size: {
            width: chart.clientWidth,
            height: Math.max(0, chart.clientHeight - HEAD - FOOT),
          },
        }),
      ),
    ),
    listenEvents<typeof Message.Type>((send, signal) => {
      const at = ({ clientX, clientY }: MouseEvent) => {
        const { left, top } = chart.getBoundingClientRect();
        return { x: clientX - left, y: clientY - top - HEAD };
      };
      chart.addEventListener(
        "pointermove",
        (event) => send(Message.Pointed(at(event as PointerEvent))),
        { signal },
      );
      chart.addEventListener(
        "click",
        (event) => {
          // A key's click on the cursor is the cursor's own.
          if (event.target === chart) send(Message.Pressed(at(event as MouseEvent)));
        },
        { signal },
      );
    }),
  ),
);

// Kept, since making a format costs far more than using one.
const DAY = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
});
const MOMENT = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});

// The room a day's name takes.
const DAY_ROOM = 72;
const daysOf = (h: H, life: PageLife, size: Size) => {
  let free = 0;
  return life.days.flatMap((column) => {
    const x = column * columnWidth(life, size);
    if (x < free || x > size.width - DAY_ROOM) return [];
    free = x + DAY_ROOM;
    return h.svgText
      .key(`day ${column}`)
      .attrs({ x: `${x}`, y: `${size.height + 16}` })
      .children(DAY.format(life.revisions[column]!.at));
  });
};

/** A passage's stripe in every column, as one shape, and its new words, as another. */
const bandOf = (life: PageLife, size: Size, one: PassageLife) => {
  const { passage, born, last, wordings } = one;
  const wide = columnWidth(life, size);
  const box = (x: number, y: number, width: number, height: number) =>
    `M${x} ${y}h${width}v${Math.max(1, height)}h${-width}z`;
  let band = "";
  let news = "";
  for (let column = born; column <= last; column++) {
    const stripe = stripeOf(life, size.height, { column, passage, mark: null });
    if (!stripe) continue;
    const { top, height } = stripe;
    band += box(column * wide, top, wide, height);
    const wording = column && wordings.find(({ from }) => from === column);
    for (const [from, to] of wording ? wording.fresh : [])
      news += box(
        column * wide,
        top + from * height,
        Math.max(3, wide),
        (to - from) * height,
      );
  }
  return { band, news };
};

const marksOf = (h: H, life: PageLife, size: Size, shown: Spot | null) =>
  life.marks.map((mark, i) => {
    const { x, y } = markPlace(life, size, mark);
    const r = i === shown?.mark ? MARK + 2 : MARK;
    const shape = mark.thread
      ? h.circle.attrs({ class: "lf-life-said", cx: `${x}`, cy: `${y}`, r: `${r}` })
      : h.rect.attrs({
          class: "lf-life-chose",
          x: `${x - r}`,
          y: `${y - r}`,
          width: `${2 * r}`,
          height: `${2 * r}`,
        });
    return shape.key(`mark ${i}`);
  });

const chartOf = (h: H, life: PageLife, size: Size, shown: Spot | null, at: Spot) => {
  const passage = shown?.passage == null ? undefined : life.lives.get(shown.passage);
  const band = passage && bandOf(life, size, passage);
  const wide = columnWidth(life, size);
  const middle = shown && (shown.column + 0.5) * wide;
  const stripe = stripeOf(life, size.height, at);
  return [
    h.canvas
      .key("stripes")
      .class("lf-life-stripes")
      .attrs({ "aria-hidden": "true", "data-lf-dimmed": passage ? "" : undefined })
      .style({ top: `${HEAD}px`, width: `${size.width}px`, height: `${size.height}px` })
      .onMount(Paint({ life, size })),
    h.svg
      .key("marks")
      .attrs({ class: "lf-life-marks", "aria-hidden": "true" })
      .style({ top: `${HEAD}px` })
      .children(
        band
          ? [
              h.path.key("band").attrs({ class: "lf-life-band", d: band.band }),
              h.path.key("news").attrs({ class: "lf-life-news", d: band.news }),
            ]
          : null,
        middle === null
          ? null
          : h.path
              .key("column")
              .attrs({ class: "lf-life-column", d: `M${middle} 0V${size.height}` }),
        marksOf(h, life, size, shown),
        daysOf(h, life, size),
      ),
    stripe
      ? h.button
          .attrs(buttonAttributes("inline", "lf-life-cursor"))
          .key(`${at.column} ${at.passage}`)
          .ref(CursorRef)
          .attrs({
            "data-lf-bare": "",
            "aria-pressed": `${shown === at}`,
            "aria-label": spoken(life, at),
          })
          .style({
            left: `${at.column * wide}px`,
            top: `${HEAD + stripe.top}px`,
            width: `${wide}px`,
            height: `${stripe.height}px`,
          })
          .on("focus", Message.Focused())
          .on("click", Message.Toggled())
      : null,
  ];
};

// ---------------------------------------------------------------------------
// What it says
// ---------------------------------------------------------------------------

const revisionsOf = (count: number) =>
  count === 1 ? "1 revision" : `${count.toLocaleString()} revisions`;
const times = (count: number) =>
  count === 1 ? "once" : count === 2 ? "twice" : `${count} times`;
/** When a passage was written and cut, how long it lasted and how often it changed. */
function lifeWords({ revisions, whole }: PageLife, life: PassageLife) {
  const { born, last, wordings } = life;
  const when = (column: number) => MOMENT.format(revisions[column]!.at);
  const written = born ? `Written ${when(born)}` : "There from the start";
  const cut =
    last < revisions.length - 1 ? `cut ${when(last + 1)}` : "still on the page";
  const rewrites = wordings.length - 1;
  return [
    `${written}, ${whole || last < revisions.length - 1 ? cut : "not cut so far"}.`,
    `Lasted ${(last - born + 1).toLocaleString()} of ${revisionsOf(revisions.length)}${
      rewrites ? `, rewritten ${times(rewrites)}` : ""
    }.`,
  ].join(" ");
}
const wordsAt = ({ lives }: PageLife, { column, passage }: Spot) =>
  (passage !== null &&
    lives.get(passage)?.wordings.findLast(({ from }) => from <= column)?.words) ||
  "";
const saidOf = ({ marks }: PageLife, passage: number | null) =>
  marks.filter((mark) => mark.passage === passage);

/** What pointing at `at` shows, as a listener hears it. */
const spoken = (life: PageLife, at: Spot) => {
  const passage = at.passage === null ? undefined : life.lives.get(at.passage);
  const { revision } = life.revisions[at.column]!;
  return [
    `Revision ${revision}: ${excerptWords(wordsAt(life, at), 200)}`,
    passage ? lifeWords(life, passage) : "",
    ...saidOf(life, at.passage).map(
      ({ words, thread }) =>
        `You ${thread ? "said" : "chose"} “${excerptWords(words, 90)}”`,
    ),
  ]
    .filter(Boolean)
    .join("\n");
};

const summaryOf = ({ revisions, due, whole, ever, now }: PageLife) => {
  if (!whole) return `Read ${revisions.length.toLocaleString()} of ${revisionsOf(due)}`;
  return ever === now
    ? `${revisionsOf(due)}, ${now.toLocaleString()} words`
    : `${revisionsOf(due)}. The agent wrote ${ever.toLocaleString()} words to end with ${now.toLocaleString()}.`;
};

const KEY = [
  ["fresh", "New words"],
  ["kept", "On the page today"],
  ["cut", "Cut later"],
  ["said", "You commented"],
  ["chose", "You chose"],
] as const;
const keyOf = (h: H, { marks }: PageLife) =>
  h.ul
    .class("lf-life-key")
    .children(
      KEY.filter(
        ([kind]) =>
          (kind !== "said" || marks.some(({ thread }) => thread)) &&
          (kind !== "chose" || marks.some(({ thread }) => !thread)),
      ).map(([kind, name]) => h.li.key(kind).class(`lf-life-${kind}`).children(name)),
    );

/** A rewrite's unchanged stretches cut to the words beside what changed. */
const KEPT = 36;
const trimmed = (runs: readonly TextRun[]) =>
  runs.map((run, i) => {
    if (run.kind !== "same" || run.text.length < KEPT * 2) return run;
    const head = i ? run.text.slice(0, KEPT).replace(/\S*$/, "") : "";
    const tail = i < runs.length - 1 ? run.text.slice(-KEPT).replace(/^\S*/, "") : "";
    return { ...run, text: `${head}…${tail}` };
  });

const revisionUrl = ({ revisions }: PageLife, column: number) =>
  pageUrl(`revisions/${revisions[column]!.activation}.html?pin`);
const revisionLink = (h: H, life: PageLife, column: number) =>
  tooltip(
    h,
    h.a
      .class("lf-place-time")
      .attr("href", revisionUrl(life, column))
      .children(MOMENT.format(life.revisions[column]!.at)),
    { key: `revision ${column}`, name: "Open the page as it was" },
  );
const threadLink = (h: H, { words, thread }: Mark) =>
  thread
    ? h.a
        .attr("href", messageLink(thread))
        .on("click", Message.Went({ to: thread }), { preventDefault: "always" })
        .children(`“${excerptWords(words, 90)}”`)
    : `Chose ${excerptWords(words, 90)}`;

/** Each wording a passage has had and what the user said of it, newest first. */
const pastOf = (h: H, life: PageLife, { passage, wordings }: PassageLife) =>
  h.ol.children(
    [
      ...wordings.map((wording) => ({
        at: life.revisions[wording.from]!.at,
        line: [
          revisionLink(h, life, wording.from),
          h.p
            .class("lf-redline")
            .children(
              wording.was
                ? trimmed(alignInlineText(wording.was, wording.words)).map(
                    ({ kind, text }) =>
                      kind === "same"
                        ? text
                        : (kind === "delete" ? h.del : h.ins).children(text),
                  )
                : "Written",
            ),
        ],
      })),
      ...saidOf(life, passage).map((mark) => ({
        at: mark.at,
        line: [
          h.span.class("lf-place-time").children(MOMENT.format(mark.at)),
          h.p.children(threadLink(h, mark)),
        ],
      })),
    ]
      .sort((a, b) => b.at - a.at)
      .map(({ line }) => h.li.children(line)),
  );

const storyView = (h: H, life: PageLife, shown: Spot, held: boolean) => {
  const passage = shown.passage === null ? undefined : life.lives.get(shown.passage);
  const mark = shown.mark === null ? undefined : life.marks[shown.mark];
  const press = (label: string, message: typeof Message.Type) =>
    actionPress(h, "word", "lf-place-show", undefined, {}, (button) =>
      button.key(label).on("click", message).children(label),
    );
  return [
    mark ? h.p.class("lf-place-name").children(mark.words || "A choice") : null,
    h.p
      .class("lf-place-quiet")
      .children(
        mark
          ? `You ${mark.thread ? "said" : "chose"} this ${MOMENT.format(mark.at)}`
          : passage
            ? lifeWords(life, passage)
            : null,
      ),
    held
      ? h.div
          .class("lf-life-ways")
          .children(
            mark?.thread
              ? press("Show thread", Message.Went({ to: mark.thread }))
              : null,
            passage && life.whole && passage.last === life.revisions.length - 1
              ? press(
                  "Show on page",
                  Message.AskedForPage({ passage: passage.passage }),
                )
              : null,
            h.a
              .class(buttonFace("word", "lf-place-show"))
              .attr("href", revisionUrl(life, shown.column))
              .children(`Open revision ${life.revisions[shown.column]!.revision}`),
          )
      : null,
    h.p.class("lf-life-words").children(wordsAt(life, shown)),
    held && passage ? pastOf(h, life, passage) : null,
  ];
};

// ---------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------

/** Finds a passage on the page: the block that says its words, or else the element its id
 *  names, as where the user has edited them since. */
const FindOnPage = Command.make(
  "PageLife.find",
  {
    args: {
      id: Schema.NullOr(Schema.String),
      words: Schema.String,
      // Which of the page's passages with those words it is.
      nth: Schema.Number,
    },
  },
  ({ id, words, nth }) =>
    Effect.sync(() => {
      const named = id === null ? null : elementById(id);
      const saying = queryAllUnder(named ?? document, TEXT_BLOCK).filter(
        (block) => inPage(block) && says(block) === words,
      );
      const to = saying[nth] ?? saying[0] ?? named ?? document.body;
      return Message.Went({ to });
    }),
);

const KEYS: KeyScope = {
  scope: "page-life",
  title: "In the life of the page",
  stands: "around",
  rows: [
    { command: "previous", keys: ["ArrowUp"], title: "Previous passage", repeat: true },
    { command: "next", keys: ["ArrowDown"], title: "Next passage", repeat: true },
    { command: "back", keys: ["ArrowLeft"], title: "Revision before", repeat: true },
    { command: "on", keys: ["ArrowRight"], title: "Revision after", repeat: true },
    { command: "far-back", keys: ["PageUp"], title: "A tenth back", repeat: true },
    { command: "far-on", keys: ["PageDown"], title: "A tenth on", repeat: true },
    { command: "first", keys: ["Home"], title: "First revision" },
    { command: "last", keys: ["End"], title: "Last revision" },
  ].map(({ command, ...row }) => ({
    ...row,
    command: `page-life.${command}`,
    does: "runs",
  })),
};

/** Where the keyboard starts: the top of the page as it is now. */
const startOf = (life: PageLife): Spot =>
  walked(life, { column: life.revisions.length - 1, passage: null, mark: null }, "End");
const sameSpot = Schema.toEquivalence(Schema.NullOr(Spot));

export const PageLifeView = Html.component({
  name: "PageLife",
  props: Schema.Struct({}),
  model: Schema.Struct({
    size: Size,
    pointed: Schema.NullOr(Spot),
    // Where the user last pressed or walked, and whether it stays shown.
    at: Schema.NullOr(Spot),
    held: Schema.Boolean,
  }),
  message: Message,
  events: ViewEvents,
  reads: { life: { provider: LifeReading } },
}).make({
  init: () => ({ size: { width: 0, height: 0 }, pointed: null, at: null, held: false }),
  update: {
    Sized: ($, { size }) => $.evolve({ size }),
    Pointed: ($, { x, y }) => {
      const life = Option.getOrNull(AsyncResult.value($.reads.life));
      const pointed = life && spotAt(life, $.model.size, x, y);
      return sameSpot(pointed, $.model.pointed) ? $.model : $.evolve({ pointed });
    },
    PointedAway: ($) => $.evolve({ pointed: null }),
    Pressed: ($, { x, y }) => {
      const life = Option.getOrNull(AsyncResult.value($.reads.life));
      const at = life && spotAt(life, $.model.size, x, y);
      if (!at || ($.model.held && sameSpot(at, $.model.at)))
        return $.evolve({ held: false });
      return $.evolve({ at, held: true }).run(HtmlCommand.focus(CursorRef, noop));
    },
    Focused: ($) => {
      const life = Option.getOrNull(AsyncResult.value($.reads.life));
      return life?.revisions.length
        ? $.evolve({ at: $.model.at ?? startOf(life), held: true })
        : $.model;
    },
    Toggled: ($) => $.evolve({ held: !$.model.held }),
    Walked: ($, { binding }) => {
      const life = Option.getOrNull(AsyncResult.value($.reads.life));
      if (!life?.revisions.length || !binding) return $.model;
      const at = walked(life, $.model.at ?? startOf(life), binding);
      return $.evolve({ at, held: true }).run(HtmlCommand.focus(CursorRef, noop));
    },
    AskedForPage: ($, { passage }) => {
      const life = Option.getOrNull(AsyncResult.value($.reads.life));
      const now = life?.revisions.at(-1)?.passages ?? [];
      const one = now.find((other) => other.passage === passage);
      if (!one) return $.model;
      const words = one.says ?? one.words;
      const same = now.filter(
        (other) => other.id === one.id && (other.says ?? other.words) === words,
      );
      return $.run(FindOnPage.make({ id: one.id, words, nth: same.indexOf(one) }));
    },
    Went: ($, { to }) => $.emit(ViewEvents.Left({ to })),
  },
  view: (h, { size, pointed, at, held }) => {
    const life = Option.getOrNull(AsyncResult.value(h.reads.life));
    const drawn = life?.revisions.length && size.width ? life : null;
    const cursor = drawn && (at ?? startOf(drawn));
    const shown = held ? cursor : pointed;
    return h.div.class("lf-place lf-life").children(
      KeyScopeRows(h, {
        key: "keys",
        props: { scope: KEYS },
        onEmit: { Pressed: ({ binding }) => Message.Walked({ binding }) },
      }),
      h.p
        .class("lf-place-quiet")
        .children(
          life
            ? summaryOf(life)
            : AsyncResult.isFailure(h.reads.life)
              ? "The page’s history could not be read."
              : "Reading the page’s history",
        ),
      h.div
        .key("chart")
        .class("lf-place-map lf-life-chart")
        .attr(KEY_SCOPE, KEYS.scope)
        .on("pointerleave", Message.PointedAway())
        .onMount(Reach({}))
        .children(drawn && cursor ? chartOf(h, drawn, size, shown, cursor) : null),
      life
        ? h.section
            .class("lf-place-story")
            .attr("aria-label", "What stands there")
            .children(
              drawn && shown ? storyView(h, drawn, shown, held) : keyOf(h, life),
            )
        : null,
    );
  },
});
