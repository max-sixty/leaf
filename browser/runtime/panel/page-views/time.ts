/* Time: the page's life as a history of work between two parties.
 *
 * The page is a line, and time runs along it. Above it stands what the user said; under
 * it, what the agent had in hand, pale while it waited; and on it, a notch for each time
 * the page changed. So a wait is a length and a pile-up is a depth.
 *
 * A line is a sitting: the user's acts, the agent's answers and the time somebody was at
 * the page, with no gap over `PAUSE`. A long sitting takes several lines, and a minute is
 * as wide on each. What the agent did between sittings is one row of words, however long
 * it took.
 *
 * What the page's private trace adds is drawn by taking away. The line breaks where the
 * page was on no screen, and a wait thins to a hair while the agent could not be at work
 * on it, green where it waited for the user. So a page with no trace is drawn whole, and
 * claims neither.
 *
 * The user points at a strand or presses it (time-history.ts), and beside the lines reads
 * its story and sees the page as it was then, at the place it is about. The log is read
 * again as it grows, and the moment they are on stays. */
import {
  AsyncResult,
  Atom,
  AtomRegistry,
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
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import type { KeyScope } from "../../dom/keyboard/key-reading.js";
import { KeyScopeRows } from "../../dom/keyboard/key-scopes.js";
import { authoredDocument } from "../../features/version.js";
import { actionClass } from "../../shared/control-faces.js";
import { buttonAttributes, controlAttributes } from "../../lib/controls.js";
import {
  listenEvents,
  noop,
  objectRef,
  observeSize,
} from "../../lib/effect-helpers.js";
import { axisMarks, drawAxisMarks } from "../../lib/time-axis.js";
import { capitalized, counted } from "../../shared/text-format.js";
import { elementById } from "../../readings/passages.js";
import { timeOfDay } from "../../state/clock.js";
import { pageUrl, readDocumentConfig, runtimeAtoms } from "../../state/context.js";
import { pageSourceDrawn } from "../../state/page-source.js";
import { ViewEvents, pageServerAtom } from "./dialog.js";
import { pageLogAtom } from "./page-history.js";
import { DAY } from "./story.js";
import {
  type History,
  type Line,
  type Moment,
  type Strand,
  byUser,
  lasted,
  readHistory,
  sum,
} from "./time-history.js";
import { inside } from "./trace-reading.js";

const { interactionLog } = readDocumentConfig();
/** The rows of the page's private trace, with when they were read, or null where it has
 *  none or can't be read, as a snapshot of a page keeps none. The server unzips the whole
 *  trace for it, so it is read as the view opens and as the user comes back to it, and
 *  until then a wait that starts is drawn without its reason. */
const traceAtom = Atom.make((get) =>
  interactionLog
    ? get(pageServerAtom)!
        .requestJson("GET /api/trace", { what: "the page’s trace" })
        .pipe(
          Effect.map((rows) => ({ rows, at: Date.now() })),
          Effect.orElseSucceed(() => null),
        )
    : Effect.succeed(null),
);
class ReadTrace extends Command.Service<ReadTrace>()("PageTime.trace", { args: {} }) {}
const traceLayer = ReadTrace.toLayer(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    return () => Effect.sync(() => registry.refresh(traceAtom));
  }),
);
const agentAtom = Atom.make((get) => get(runtimeAtoms.state)?.agent || "The agent");

/** `standing`: the elements its strands are about that the page still has. */
type Shown = History & { readonly standing: ReadonlySet<string> };
const timeAtom = Atom.make((get): AsyncResult.AsyncResult<Shown, unknown> => {
  const agent = get(agentAtom);
  const trace = get(traceAtom);
  const log = get(pageLogAtom);
  get(pageSourceDrawn.atom);
  const known = AsyncResult.value(trace);
  if (Option.isNone(known)) return AsyncResult.initial(true);
  return AsyncResult.map(log, (read) => {
    const history = readHistory(read, agent, known.value);
    const ids = history.strands.flatMap(({ element }) => element ?? []);
    return { ...history, standing: new Set(ids.filter((id) => elementById(id))) };
  });
});
const TimeReading = UiAtom.share(timeAtom, { name: "PageTime.reading" });

/** Where on the lines the pointer is: how far along which of them, both in px, and the
 *  strand whose bar is there or the moment whose words are. */
const Spot = Schema.Struct({
  line: Schema.Number,
  x: Schema.Number,
  width: Schema.Number,
  bar: Schema.NullOr(Schema.Number),
  words: Schema.NullOr(Schema.String),
});
const TimeMessage = UiSchema.TaggedEnum({
  /** The user came back to it from another view. */
  Returned: {},
  Sized: { of: Schema.Literals(["ruler", "picture"]), width: Schema.Number },
  Pointed: { at: Schema.NullOr(Spot) },
  Pressed: { at: Schema.NullOr(Spot) },
  Picked: { key: Schema.String },
  Stepped: { strand: Schema.Number, moment: Schema.Number },
  Travelled: {},
  Found: { to: Schema.NullOr(objectRef<Element>()) },
  Drew: { blank: Schema.Boolean },
});
type H = Html.H<(typeof TimeMessage)["Type"]>;

/** Finds the element the user is going to, which the page may have lost meanwhile. */
const FindOnPage = Command.make(
  "PageTime.find",
  { args: { element: Schema.String } },
  ({ element }) =>
    Effect.sync(() => TimeMessage.Found({ to: elementById(element) ?? null })),
);

/** The moments at `spot`, the nearest first: the one whose words are there, else of the
 *  strand whose bar is, else each the user made there, since their marks cover one
 *  another, else any. */
function momentsAt(history: History, spot: typeof Spot.Type | null): readonly Moment[] {
  const line = spot && history.lines[spot.line];
  if (!line) return [];
  const said = history.byKey.get(spot.words ?? "");
  if (said) return [said];
  const pointed = line.from + (spot.x / spot.width) * line.span;
  const off = ({ at, until = at }: Moment) => {
    const near = Math.min(until, Math.max(at, pointed));
    return (Math.abs(near - pointed) / line.span) * spot.width;
  };
  const bar = spot.bar === null ? undefined : history.strands[spot.bar];
  const cluster = line.marks.filter((one) => byUser(one) && off(one) <= 4);
  if (!bar && cluster.length) return cluster;
  return (bar?.moments ?? line.marks).toSorted((a, b) => off(a) - off(b)).slice(0, 1);
}

const PointAt = Mount.makeStream("PageTime.pointAt", {}, (node: HTMLElement) =>
  listenEvents<(typeof TimeMessage)["Type"]>((send, signal) => {
    const spot = ({ target, clientX }: MouseEvent) => {
      const over = (name: string) => (target as Element).closest<HTMLElement>(name);
      const track = over("[data-lf-time-line]");
      if (!track) return null;
      const { left, width } = track.getBoundingClientRect();
      const bar = over("[data-lf-time-bar]")?.dataset["lfTimeBar"];
      return {
        ...{ line: Number(track.dataset["lfTimeLine"]), x: clientX - left, width },
        bar: bar === undefined ? null : Number(bar),
        words: over("[data-lf-time-words]")?.dataset["lfTimeWords"] ?? null,
      };
    };
    // A finger that moves here scrolls.
    const point = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      const at = event.type === "pointerleave" ? null : spot(event);
      send(TimeMessage.Pointed({ at }));
    };
    node.addEventListener("pointermove", point, { signal });
    node.addEventListener("pointerleave", point, { signal });
    node.addEventListener(
      "click",
      (event) => send(TimeMessage.Pressed({ at: spot(event) })),
      { signal },
    );
  }),
);
const ReadWidth = Mount.makeStream(
  "PageTime.width",
  { args: { of: Schema.Literals(["ruler", "picture"]) } },
  (node: HTMLElement, { of }) =>
    observeSize(node).pipe(
      Stream.map(() => node.clientWidth),
      // Hidden behind another view, it keeps what it drew.
      Stream.mapAccum(
        () => false,
        (hidden, width) => [
          width === 0,
          width === 0
            ? []
            : [
                ...(hidden && of === "ruler" ? [TimeMessage.Returned()] : []),
                TimeMessage.Sized({ of, width }),
              ],
        ],
      ),
    ),
);

// What a revision's document holds that the frame runs or loads for nothing.
const DROPPED = 'script, link[rel="modulepreload"]';
/** Draws a revision in the frame as its author wrote it, with no script, at the element
 *  named. It says whether there is nothing to see in it, as where widgets draw the whole
 *  page. A pointer crossing the lines asks for many revisions, so it waits until one
 *  stands, and another place in the one drawn moves the frame there alone. */
const ShowRevision = Mount.makeStream(
  "PageTime.revision",
  {
    args: { name: Schema.String, element: Schema.NullOr(Schema.String) },
  },
  (frame: HTMLIFrameElement, _args, changes) => {
    let head: string | null = null;
    let standing = "";
    let marked: HTMLElement | null = null;
    let loaded: Promise<unknown> = Promise.resolve();
    const draw = (name: string, body: HTMLElement) => {
      standing = name;
      const page = body.ownerDocument.documentElement;
      for (const part of [page, body])
        for (const script of part.querySelectorAll(DROPPED)) script.remove();
      // Where the page's own element and styles are the same the frame stays, and only
      // its body changes.
      const root = page.cloneNode() as Element;
      const sheets = [root, ...page.querySelectorAll("link, style")]
        .map((part) => part.outerHTML)
        .join("");
      if (sheets === head) {
        frame.contentDocument!.body.replaceWith(body);
        return;
      }
      head = sheets;
      loaded = new Promise((done) =>
        frame.addEventListener("load", done, { once: true }),
      );
      root.append(...page.childNodes, body);
      frame.srcdoc = `<!doctype html>${root.outerHTML}`;
    };
    const show = async (
      name: string,
      body: HTMLElement | null,
      element: string | null,
    ) => {
      await loaded;
      if (body) draw(name, body);
      await loaded;
      // The view closed while it loaded.
      if (!frame.contentDocument) return false;
      const about = frame.contentDocument.getElementById(element ?? "");
      if (about !== marked) {
        marked?.style.removeProperty("outline");
        marked = about;
        if (marked) marked.style.outline = "4px solid var(--lf-mark-ink)";
      }
      const drawn = frame.contentDocument;
      const view = frame.contentWindow!;
      const at = marked?.getBoundingClientRect();
      const most = drawn.documentElement.scrollHeight - view.innerHeight;
      const centred = at
        ? view.scrollY + at.top + (at.height - view.innerHeight) / 2
        : 0;
      const top = Math.round(Math.max(0, Math.min(centred, most)));
      if (top !== Math.round(view.scrollY)) view.scrollTo({ top, behavior: "instant" });
      return (
        !drawn.body.innerText.trim() &&
        !drawn.body.querySelector("img, svg, picture, video, canvas")
      );
    };
    return changes.pipe(
      Stream.debounce("90 millis"),
      Stream.switchMap(({ name, element }) =>
        Stream.fromEffect(
          Effect.gen(function* () {
            const body =
              name === standing
                ? null
                : yield* Effect.orDie(authoredDocument(`/revisions/${name}.html`));
            return yield* Effect.promise(() => show(name, body, element));
          }),
        ),
      ),
    );
  },
);

const StoryRef = Html.ref("PageTime.story", "button");
const LineRef = Html.ref("PageTime.line", "li");
/** Brings a moment's row of the story into view, and with `line` its line. */
const reach = ({ lines }: History, moment: Moment, line = true) => {
  const at = lines.findIndex(({ marks }) => marks.includes(moment));
  const row = StoryRef.at(moment.key);
  const nearest = { block: "nearest" } as const;
  return [
    HtmlCommand.scrollIntoView(row, noop, nearest),
    ...(line
      ? [HtmlCommand.scrollIntoView(LineRef.at(String(at)), noop, nearest)]
      : []),
  ];
};
const percent = (part: number) => `${(part * 100).toFixed(2)}%`;

/** A box that stands at a part of the line's width, from 0 to 1. */
const boxAt = (h: H, name: string, left: number, width = 0, more = "") =>
  h.div
    .class(`lf-time-${name}`)
    .attr(
      "style",
      `left: ${percent(left)}; ${width ? `width: ${percent(width)}; ` : ""}${more}`,
    );

const lineView = (h: H, history: History, line: Line, index: number, shown: Moment) => {
  const { began, carried, marks, labels, alone } = line;
  const before = history.lines[index - 1];
  const newDay = !before || DAY.format(before.from) !== DAY.format(line.from);
  const at = (ms: number) =>
    (Math.min(line.to, Math.max(line.from, ms)) - line.from) / line.span;
  const isShown = (strand: Strand) => (strand === shown.strand ? "" : undefined);
  // A bar's own colour is the wait, and over it is the work. One carried from an earlier
  // line is a hair of the first, until it is the one shown.
  const barView = (strand: Strand, lane: number, thin = false) => {
    const [left, right] = [at(strand.from), at(strand.to)];
    // Firefox blurs the edges of a wash that runs far past its box.
    const part = (ms: number) =>
      Math.min(1, Math.max(0, (at(ms) - left) / (right - left || 1)));
    const work = strand.work.map(
      ({ from, to }) =>
        `linear-gradient(90deg, #0000 ${percent(part(from))}, var(--lf-time-work) 0 ${percent(part(to))}, #0000 0)`,
    );
    const ground = [...work, "var(--lf-time-wait)"].join(", ");
    const more = `--lf-time-lane: ${lane}; background: ${ground}`;
    return boxAt(h, "bar", left, right - left, more)
      .key(`bar:${strand.moments[0]!.key}`)
      .attrs({
        "data-lf-time-bar": String(history.strands.indexOf(strand)),
        "data-lf-time-carried": thin ? "" : undefined,
        "data-lf-time-shown": isShown(strand),
      })
      .children(
        inside(strand.halts, line).map(({ from, to, why }) =>
          boxAt(h, "halt", part(from), part(to) - part(from)).attr(
            "data-lf-time-why",
            why,
          ),
        ),
      );
  };
  const changed = marks.filter(({ revision }) => revision).length;
  const did = [
    marks.length > changed && counted(marks.length - changed, "status line"),
    changed && counted(changed, "page change"),
  ]
    .filter(Boolean)
    .join(" and ");
  return h.li
    .key(String(line.from))
    .class("lf-time-line")
    .ref(LineRef.at(String(index)))
    .attr(
      "style",
      `--lf-time-lanes: ${began.length}; --lf-time-carried: ${carried.length}`,
    )
    .children(
      h.span
        .class("lf-time-when")
        .children(
          newDay ? h.b.children(DAY.format(line.from)) : null,
          `${line.continues ? "… " : ""}${timeOfDay(line.from)}`,
        ),
      h.div
        .class("lf-time-track")
        .attr("data-lf-time-line", String(index))
        .children(
          alone
            ? h.span
                .class("lf-time-alone")
                .attr("data-lf-time-shown", marks.includes(shown) ? "" : undefined)
                .children(
                  `${history.agent} alone, ${did}${line.to > line.from ? ` over ${lasted(line.to - line.from)}` : ""}`,
                )
            : boxAt(h, "page", 0, at(line.to)).children(
                inside(history.away, line).map(({ from, to }) =>
                  boxAt(
                    h,
                    "away",
                    at(from) / at(line.to),
                    (at(to) - at(from)) / at(line.to),
                  ),
                ),
              ),
          marks.flatMap(({ at: ms, revision }) =>
            revision && !alone ? [boxAt(h, "notch", at(ms)).key(revision)] : [],
          ),
          began.flatMap((lane, row) => lane.map((strand) => barView(strand, row))),
          carried.map((strand, row) => barView(strand, row, true)),
          marks.filter(byUser).map((moment) => {
            const width = labels.get(moment);
            const wait = history.slow.get(moment.strand);
            return boxAt(h, "word", at(moment.at), width)
              .key(`word:${moment.key}`)
              .attrs({
                "data-lf-time-mark": moment.mark,
                "data-lf-time-shown": isShown(moment.strand),
              })
              .children(
                width
                  ? h.span
                      .attr("data-lf-time-words", moment.key)
                      .children(
                        wait ? h.b.children(`${waitWords(wait)} `) : null,
                        moment.words,
                      )
                  : null,
              );
          }),
          !alone && marks.includes(shown) ? boxAt(h, "now", at(shown.at)) : null,
        ),
    );
};

const HALTED = {
  asked: "waiting for you",
  quota: "out of quota",
  failed: "after a failed turn",
  stopped: "stopped",
  gone: "with no agent",
};
/** How long a wait took and what halted the agent, such as "1 h 5 min, out of quota". */
const waitWords = ({ took, why }: NonNullable<ReturnType<History["slow"]["get"]>>) => {
  const words = [took && lasted(took), why && HALTED[why]].filter(Boolean).join(", ");
  return capitalized(words);
};

const headView = (h: H, { waits, usual, sittings, agent }: History) => {
  if (!sittings[0]) return null;
  const together = lasted(sum(sittings.map(({ from, to }) => to - from)));
  const longest = waits.length > 1 ? waits.at(-1) : undefined;
  return h.p.class("lf-time-head").children(
    `${together} in ${counted(sittings.length, "sitting")} since ${DAY.format(sittings[0].from)}. `,
    longest
      ? [
          `${agent} usually answers in ${lasted(usual)}. The longest wait was `,
          h.button
            .attrs(buttonAttributes("inline"))
            .on("click", TimeMessage.Picked({ key: longest.strand.moments[0]!.key }))
            .children(lasted(longest.took)),
          ` from ${DAY.format(longest.strand.from)}, ${timeOfDay(longest.strand.from)}`,
          longest.why ? `, mostly ${HALTED[longest.why]}.` : ".",
        ]
      : null,
  );
};

/** Whether there is a place on the page to go to from `strand`. */
const goes = ({ standing }: Shown, { thread, element }: Strand) =>
  thread !== null || standing.has(element ?? "");

const PAGE_WIDTH = 1000;
const storyView = (
  h: H,
  history: Shown,
  shown: Moment,
  blank: boolean,
  width: number,
) => {
  const { strand } = shown;
  const { revisions } = history;
  const live = revisions.findLastIndex(({ at }) => at <= shown.at);
  const name = revisions[Math.max(0, live)]?.revision;
  const scale = width / PAGE_WIDTH;
  const row = (moment: Moment, index: number) =>
    h.li.key(moment.key).children(
      h.button
        .ref(StoryRef.at(moment.key))
        .attrs(buttonAttributes("row"))
        .attrs({
          "data-lf-time-mark": moment.mark,
          "data-lf-pill": "",
          tabindex: "-1",
          "aria-current": moment === shown ? "true" : undefined,
        })
        .on("click", TimeMessage.Picked({ key: moment.key }))
        .children(
          h.span.class("lf-row-lead").children(
            // A story over several days says each as it comes.
            index && DAY.format(moment.at) !== DAY.format(strand.moments[index - 1]!.at)
              ? h.b.children(DAY.format(moment.at))
              : null,
            timeOfDay(moment.at),
          ),
          h.span.class("lf-row-main").children(moment.words),
        ),
    );
  return h.aside.class("lf-time-story").children(
    h.p.class("lf-time-caption").children(
      `${DAY.format(shown.at)}, ${timeOfDay(shown.at)}`,
      name
        ? h.a
            .attr("href", pageUrl(`revisions/${name}.html?pin`))
            .attrs(controlAttributes("a", actionClass("inline")))
            .children(`Open r${/\d+/.exec(name)}`)
        : null,
    ),
    // What the story is about stays in view as the rest scrolls.
    h.ol.class("lf-time-first").children(row(strand.moments[0]!, 0)),
    h.ol
      .class("lf-time-moments")
      .attr("start", "2")
      .children(strand.moments.slice(1).map((moment, index) => row(moment, index + 1))),
    name
      ? h.div
          .class("lf-time-frame")
          .attr("data-lf-time-blank", blank ? "" : undefined)
          .attr("style", `--lf-time-scale: ${scale}`)
          .onMount(ReadWidth({ of: "picture" }))
          .children(
            h.iframe
              .attrs({
                title: "The page as it was",
                sandbox: "allow-same-origin",
                tabindex: "-1",
                width: String(PAGE_WIDTH),
              })
              .onMount(
                ShowRevision({ name, element: strand.element }).pipe(
                  Mount.map((drewBlank) => TimeMessage.Drew({ blank: drewBlank })),
                ),
              ),
          )
      : null,
    goes(history, strand)
      ? h.button
          .attrs(buttonAttributes("word"))
          .on("click", TimeMessage.Travelled())
          .children("Show on page")
      : null,
  );
};

const step = (strand: number, moment: number) =>
  TimeMessage.Stepped({ strand, moment });
const KEYS = [
  ["earlier", "the one before", "ArrowLeft", step(-1, 0)],
  ["later", "the one after", "ArrowRight", step(1, 0)],
  ["back", "its moment before", "ArrowUp", step(0, -1)],
  ["on", "its next moment", "ArrowDown", step(0, 1)],
  ["show", "show on page", "Enter", TimeMessage.Travelled()],
] as const;
const keysOf = (rows: readonly (typeof KEYS)[number][]): KeyScope => ({
  scope: "page-time",
  title: "In Time",
  stands: "around",
  rows: rows.map(([name, title, key]) => ({
    command: `page-time.${name}`,
    title,
    keys: [key],
    does: "runs",
    repeat: name !== "show",
  })),
});
const TIME_KEYS = keysOf(KEYS);
// On a story with nowhere on the page to go to.
const STORY_KEYS = keysOf(KEYS.filter(([name]) => name !== "show"));

const readingOf = (reading: AsyncResult.AsyncResult<Shown, unknown>) =>
  Option.getOrNull(AsyncResult.value(reading));
/** The moment the user is on, or where they have picked none the page still has, the
 *  newest thing they asked for. */
const standsAt = ({ byKey, strands }: History, picked: string | null) =>
  byKey.get(picked ?? "") ??
  (strands.findLast(({ asked }) => asked) ?? strands.at(-1))?.moments[0];

const TimeView = Html.component({
  name: "PageTime",
  props: Schema.Struct({}),
  model: Schema.Struct({
    /** The keys of the moment pressed, and of the one the pointer reads meanwhile. */
    picked: Schema.NullOr(Schema.String),
    pointed: Schema.NullOr(Schema.String),
    /** Whether the page then has nothing to show without its scripts. */
    blank: Schema.Boolean,
    /** How wide the ruler and the picture are. */
    ruler: Schema.Number,
    picture: Schema.Number,
  }),
  message: TimeMessage,
  events: ViewEvents,
  reads: { time: { provider: TimeReading } },
}).make({
  init: () => ({ picked: null, pointed: null, blank: false, ruler: 0, picture: 0 }),
  update: {
    Returned: ($) => $.run(ReadTrace.make({})),
    Sized: ($, { of, width }) => {
      const { picked } = $.model;
      const history = readingOf($.reads.time);
      const moment = history && standsAt(history, picked);
      // The lines are drawn for the first time, so the user starts on the newest.
      return moment && of === "ruler" && picked === null
        ? $.evolve({ ruler: width, picked: moment.key }).run(...reach(history, moment))
        : $.evolve({ [of]: width });
    },
    Pointed: ($, { at }) => {
      const history = readingOf($.reads.time);
      const { picked, pointed } = $.model;
      const near = history ? momentsAt(history, at) : [];
      const moment = near.find(({ key }) => key === picked) ?? near[0] ?? null;
      if (!history || (moment?.key ?? null) === pointed) return $.model;
      const shown = moment ?? standsAt(history, picked);
      return $.evolve({ pointed: moment?.key ?? null }).run(
        ...(shown ? reach(history, shown, false) : []),
      );
    },
    Pressed: ($, { at }) => {
      const history = readingOf($.reads.time);
      const near = history ? momentsAt(history, at) : [];
      // A press where marks cover one another goes on to the next of them.
      const on = near.findIndex(({ key }) => key === $.model.picked);
      const next = near[(on + 1) % near.length];
      if (!history || !next) return $.model;
      return $.evolve({ picked: next.key, pointed: null }).run(...reach(history, next));
    },
    Picked: ($, { key }) => {
      const history = readingOf($.reads.time);
      const moment = history?.byKey.get(key);
      if (!history || !moment) return $.model;
      return $.evolve({ picked: key, pointed: null }).run(...reach(history, moment));
    },
    Stepped: ($, { strand, moment }) => {
      const history = readingOf($.reads.time);
      const on = history && standsAt(history, $.model.picked);
      if (!on) return $.model;
      const { strands } = history;
      const next = strand
        ? strands[strands.indexOf(on.strand) + strand]?.moments[0]
        : on.strand.moments[on.strand.moments.indexOf(on) + moment];
      if (!next) return $.model;
      return $.evolve({ picked: next.key, pointed: null }).run(...reach(history, next));
    },
    Travelled: ($) => {
      const history = readingOf($.reads.time);
      const on = history && standsAt(history, $.model.picked);
      if (!on || !goes(history, on.strand)) return $.model;
      const { thread, element } = on.strand;
      return thread !== null
        ? $.emit(ViewEvents.Left({ to: thread }))
        : $.run(FindOnPage.make({ element: element! }));
    },
    Found: ($, { to }) => (to ? $.emit(ViewEvents.Left({ to })) : $.model),
    Drew: ($, { blank }) => $.evolve({ blank }),
  },
  view: (h, { picked, pointed, blank, ruler, picture }) => {
    const history = readingOf(h.reads.time);
    if (!history)
      return h.p.children(
        AsyncResult.isFailure(h.reads.time)
          ? "The page’s history could not be read."
          : "",
      );
    const on = standsAt(history, picked);
    if (!on) return h.p.children("Nothing has happened here yet.");
    const shown = history.byKey.get(pointed ?? "") ?? on;
    const { span } = history;
    const ticks = ruler ? axisMarks(0, span, span, ruler / span).ruler : [];
    return h.div
      .class("lf-time")
      .attr(KEY_SCOPE, TIME_KEYS.scope)
      .children(
        KeyScopeRows(h, {
          key: "keys",
          props: { scope: goes(history, on.strand) ? TIME_KEYS : STORY_KEYS },
          onEmit: {
            Pressed: ({ command }) =>
              KEYS.find(([name]) => command === `page-time.${name}`)![3],
          },
        }),
        headView(h, history),
        h.div
          .class("lf-time-chart")
          .attrs({ tabindex: "0", role: "group", "aria-label": "The page’s history" })
          .onMount(PointAt({}))
          .children(
            h.div
              .class("lf-time-ruler")
              .onMount(ReadWidth({ of: "ruler" }))
              .children(
                drawAxisMarks(
                  h,
                  ticks.filter(({ major, at }) => major && at !== "0"),
                  0,
                ),
              ),
            h.ol.children(
              history.lines.map((line, index) =>
                lineView(h, history, line, index, shown),
              ),
            ),
          ),
        storyView(h, history, shown, blank, picture),
      );
  },
});
export const PageTime = Component.provide(TimeView, [traceLayer]);
