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
 * its story and sees the page as it was then, at the place it is about. Everything is
 * read once, as the view opens. */
import {
  Command,
  Component,
  Effect,
  Html,
  HtmlCommand,
  HttpClientResponse,
  Mount,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import type { ApiContracts, ServedState } from "../../../types/contract.js";
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";
import type { KeyScope } from "../../dom/keyboard/key-reading.js";
import { KeyScopeRows } from "../../dom/keyboard/key-scopes.js";
import { authoredDocument } from "../../features/version.js";
import { actionClass } from "../../shared/control-faces.js";
import { buttonAttributes, offerAttributes } from "../../lib/controls.js";
import { listenEvents, noop, objectRef } from "../../lib/effect-helpers.js";
import { axisMarks, drawAxisMarks } from "../../lib/time-axis.js";
import { capitalized, counted } from "../../shared/text-format.js";
import { elementById } from "../../readings/passages.js";
import { timeOfDay } from "../../state/clock.js";
import { DocumentConfig, pageUrl } from "../../state/context.js";
import { ServerClient } from "../../transport/server-client.js";
import { ViewEvents } from "./dialog.js";
import {
  type History,
  type Line,
  type Moment,
  type Strand,
  byUser,
  dayOf,
  lasted,
  readHistory,
  sum,
} from "./time-history.js";
import { inside } from "./trace-reading.js";

// About how wide a line is, for the ruler's ticks.
const TRACK = 700;

const MomentRef = objectRef<Moment>();
/** `standing`: the elements its strands are about that the page still has. */
type Shown = ReturnType<typeof withStanding>;
const withStanding = (history: History) => {
  const ids = history.strands.flatMap(({ element }) => element ?? []);
  return { ...history, standing: new Set(ids.filter((id) => elementById(id))) };
};
const HistoryRef = objectRef<Shown>();
// The moments under a pointer, the nearest first.
const Near = Schema.Array(MomentRef);
const TimeMessage = UiSchema.TaggedEnum({
  Loaded: { history: Schema.NullOr(HistoryRef) },
  Pointed: { near: Near },
  Picked: { near: Near },
  Stepped: { strand: Schema.Number, moment: Schema.Number },
  Travelled: {},
  Found: { to: Schema.NullOr(objectRef<Element>()) },
  Drew: { blank: Schema.Boolean },
});
type H = Html.H<(typeof TimeMessage)["Type"]>;

/** Reads the page's history, or null where its server doesn't answer. */
class ReadPage extends Command.Service<ReadPage>()("PageTime.read", {
  args: {},
  success: Schema.NullOr(HistoryRef),
}) {}
/** Finds the element the user is going to, which the page may have lost meanwhile. */
const FindOnPage = Command.make(
  "PageTime.find",
  { args: { element: Schema.String } },
  ({ element }) =>
    Effect.sync(() => TimeMessage.Found({ to: elementById(element) ?? null })),
);
const readLayer = ReadPage.toLayer(
  Effect.gen(function* () {
    const { http } = yield* ServerClient;
    const { interactionLog, pageUrl } = yield* DocumentConfig;
    const answerAt = <Path extends "events" | "state" | "trace">(path: Path) =>
      Effect.scoped(
        http.get(pageUrl(`api/${path}`)).pipe(
          Effect.flatMap(HttpClientResponse.filterStatusOk),
          Effect.flatMap(({ json }) => json),
          Effect.map(
            (answer) => answer as ApiContracts[`GET /api/${Path}`]["response"],
          ),
        ),
      );
    return () =>
      Effect.all(
        [
          answerAt("events"),
          answerAt("state"),
          // A snapshot keeps no trace.
          interactionLog ? answerAt("trace") : Effect.succeed(null),
        ],
        { concurrency: "unbounded" },
      ).pipe(
        Effect.map(([events, state, rows]) =>
          withStanding(readHistory(events, state as ServedState, rows)),
        ),
        Effect.catchTag("HttpClientError", () => Effect.succeed(null)),
      );
  }),
);

/** The moments under the pointer, the nearest first: of the strand whose bar is there,
 *  else each the user made there, since their marks cover one another, else any. */
const PointAt = Mount.makeStream(
  "PageTime.pointAt",
  { args: { history: HistoryRef } },
  (node: HTMLElement, { history }) =>
    listenEvents<(typeof TimeMessage)["Type"]>((send, signal) => {
      const under = ({ type, target, clientX }: MouseEvent) => {
        const over = (name: string) => (target as Element).closest<HTMLElement>(name);
        const track = over("[data-line]");
        const line = history.lines[Number(track?.dataset["line"])];
        if (!track || !line || type === "pointerleave") return [];
        const { left, width } = track.getBoundingClientRect();
        const off = ({ at, until = at }: Moment) => {
          const pointed = line.from + ((clientX - left) / width) * line.span;
          const near = Math.min(until, Math.max(at, pointed));
          return (Math.abs(near - pointed) / line.span) * width;
        };
        const bar = history.strands[Number(over("[data-bar]")?.dataset["bar"])];
        const cluster = line.marks.filter((one) => byUser(one) && off(one) <= 4);
        if (!bar && cluster.length) return cluster;
        return (bar?.moments ?? line.marks)
          .toSorted((a, b) => off(a) - off(b))
          .slice(0, 1);
      };
      const point = (event: MouseEvent) =>
        send(TimeMessage.Pointed({ near: under(event) }));
      const pick = (event: MouseEvent) =>
        send(TimeMessage.Picked({ near: under(event) }));
      node.addEventListener("pointermove", point, { signal });
      node.addEventListener("pointerleave", point, { signal });
      node.addEventListener("click", pick, { signal });
    }),
);

// What a revision's document holds that the frame runs or loads for nothing.
const DROPPED = 'script, link[rel="modulepreload"], body style';
/** Draws a revision in the frame as its author wrote it, with no script, at the element
 *  named. It says whether the words fill too little of it to show, as where widgets draw
 *  the page. A pointer crossing the lines asks for many revisions, so it waits until one
 *  stands, and another place in the one drawn moves the frame there alone. */
const ShowRevision = Mount.makeStream(
  "PageTime.revision",
  {
    args: { name: Schema.String, element: Schema.NullOr(Schema.String) },
  },
  (frame: HTMLIFrameElement, _args, changes) => {
    let head = "";
    let standing = "";
    let marked: HTMLElement | null = null;
    let loaded: Promise<unknown> = Promise.resolve();
    const draw = (name: string, page: Document) => {
      standing = name;
      for (const script of page.querySelectorAll(DROPPED)) script.remove();
      // Where the styles are the same the frame stays, and only what it holds changes.
      const sheets = [...page.head.querySelectorAll("link, style")]
        .map((sheet) => sheet.outerHTML)
        .join("");
      if (sheets === head) {
        frame.contentDocument!.body.replaceWith(page.body);
        return;
      }
      head = sheets;
      loaded = new Promise((done) =>
        frame.addEventListener("load", done, { once: true }),
      );
      frame.srcdoc = `<!doctype html>${page.documentElement.outerHTML}`;
    };
    const show = async (
      name: string,
      page: Document | null,
      element: string | null,
    ) => {
      await loaded;
      if (page) draw(name, page);
      await loaded;
      const about = frame.contentDocument!.getElementById(element ?? "");
      if (about !== marked) {
        marked?.style.removeProperty("outline");
        marked = about;
        if (marked) marked.style.outline = "4px solid var(--lf-mark-ink)";
      }
      const drawn = frame.contentDocument!;
      const view = frame.contentWindow!;
      const at = marked?.getBoundingClientRect();
      const most = drawn.documentElement.scrollHeight - view.innerHeight;
      const centred = at
        ? view.scrollY + at.top + (at.height - view.innerHeight) / 2
        : 0;
      const top = Math.round(Math.max(0, Math.min(centred, most)));
      if (top !== Math.round(view.scrollY)) view.scrollTo({ top, behavior: "instant" });
      const words = drawn.createRange();
      const feet = [...drawn.body.querySelectorAll("*")]
        .filter((one) => !one.firstElementChild && one.textContent.trim())
        .map((one) => {
          words.selectNodeContents(one);
          return words.getBoundingClientRect().bottom + view.scrollY;
        });
      return Math.max(0, ...feet) < frame.clientHeight / 2;
    };
    return changes.pipe(
      Stream.debounce("90 millis"),
      Stream.switchMap(({ name, element }) =>
        Stream.fromEffect(
          (name === standing
            ? Effect.succeed<Document | null>(null)
            : authoredDocument(`/revisions/${name}.html`).pipe(
                Effect.orDie,
                Effect.map((page): Document | null => page),
              )
          ).pipe(
            Effect.flatMap((page) => Effect.promise(() => show(name, page, element))),
          ),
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
  const row = StoryRef.at(String(moment.strand.moments.indexOf(moment)));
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
  const newDay = !before || dayOf(before.from) !== dayOf(line.from);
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
      .key(`bar:${strand.id}`)
      .attrs({
        "data-bar": String(strand.id),
        "data-carried": thin ? "" : undefined,
        "data-shown": isShown(strand),
      })
      .children(
        inside(strand.halts, line).map(({ from, to, why }) =>
          boxAt(h, "halt", part(from), part(to) - part(from)).attr("data-why", why),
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
          newDay ? h.b.children(dayOf(line.from)) : null,
          `${line.continues ? "… " : ""}${timeOfDay(line.from)}`,
        ),
      h.div
        .class("lf-time-track")
        .attr("data-line", String(index))
        .children(
          alone
            ? h.span
                .class("lf-time-alone")
                .attr("data-shown", marks.includes(shown) ? "" : undefined)
                .children(
                  `${history.agent} alone, ${did} over ${lasted(line.to - line.from)}`,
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
          marks.filter(byUser).map((moment, order) => {
            const width = labels.get(moment);
            const wait = history.slow.get(moment.strand);
            return boxAt(h, "word", at(moment.at), width)
              .key(`word:${order}`)
              .attrs({ "data-mark": moment.mark, "data-shown": isShown(moment.strand) })
              .children(
                width
                  ? h.span.children(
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

const headView = (h: H, { waits, usual, sittings, slow, agent }: History) => {
  if (!sittings[0]) return null;
  const together = lasted(sum(sittings.map(({ from, to }) => to - from)));
  const longest = waits.length > 1 ? waits.at(-1) : undefined;
  const why = longest && slow.get(longest[0])?.why;
  return h.p.class("lf-time-head").children(
    `${together} in ${counted(sittings.length, "sitting")} since ${dayOf(sittings[0].from)}. `,
    longest
      ? [
          `${agent} usually answers in ${lasted(usual)}; the longest took `,
          h.button
            .attrs(buttonAttributes("inline"))
            .on("click", TimeMessage.Picked({ near: longest[0].moments.slice(0, 1) }))
            .children(lasted(longest[1])),
          why ? `, ${HALTED[why]}.` : ".",
        ]
      : null,
  );
};

const storyView = (h: H, history: Shown, shown: Moment, blank: boolean) => {
  const { strand } = shown;
  const { revisions } = history;
  const live = revisions.findLastIndex(({ at }) => at <= shown.at);
  const name = revisions[Math.max(0, live)]?.revision;
  return h.aside.class("lf-time-story").children(
    h.p.class("lf-time-caption").children(
      `${dayOf(shown.at)}, ${timeOfDay(shown.at)}`,
      name
        ? h.a
            .attr("href", pageUrl(`revisions/${name}.html?pin`))
            .attrs(offerAttributes("a", actionClass("inline")))
            .children(`Open r${/\d+/.exec(name)}`)
        : null,
    ),
    h.ol.class("lf-time-moments").children(
      strand.moments.map((moment, index) =>
        h.li.key(String(index)).children(
          h.button
            .ref(StoryRef.at(String(index)))
            .attrs(buttonAttributes("row"))
            .attrs({
              "data-mark": moment.mark,
              "data-lf-pill": "",
              tabindex: "-1",
              "aria-current": moment === shown ? "true" : undefined,
            })
            .on("click", TimeMessage.Picked({ near: [moment] }))
            .children(
              h.span.children(
                // A story over several days says each as it comes.
                index && dayOf(moment.at) !== dayOf(strand.moments[index - 1]!.at)
                  ? h.b.children(dayOf(moment.at))
                  : null,
                timeOfDay(moment.at),
              ),
              h.span.children(moment.words || "Changed something on the page"),
            ),
        ),
      ),
    ),
    name
      ? h.div
          .class("lf-time-frame")
          .attr("data-blank", blank ? "" : undefined)
          .children(
            h.iframe
              .attrs({
                title: "The page as it was",
                sandbox: "allow-same-origin",
                tabindex: "-1",
                width: "1000",
              })
              .onMount(
                ShowRevision({ name, element: strand.element }).pipe(
                  Mount.map((drewBlank) => TimeMessage.Drew({ blank: drewBlank })),
                ),
              ),
          )
      : null,
    strand.thread || history.standing.has(strand.element ?? "")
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
const TIME_KEYS: KeyScope = {
  scope: "page-time",
  title: "In Time",
  stands: "around",
  rows: KEYS.map(([name, title, key]) => ({
    command: `page-time.${name}`,
    title,
    keys: [key],
    does: "runs",
    repeat: name !== "show",
  })),
};

const TimeView = Html.component({
  name: "PageTime",
  props: Schema.Struct({}),
  model: Schema.Struct({
    history: Schema.NullOr(HistoryRef),
    /** Whether the page's server answered. */
    answered: Schema.Boolean,
    /** The moment pressed, and the one the pointer reads meanwhile. */
    picked: Schema.NullOr(MomentRef),
    pointed: Schema.NullOr(MomentRef),
    /** Whether the page then has little to show without its scripts. */
    blank: Schema.Boolean,
  }),
  message: TimeMessage,
  events: ViewEvents,
}).make({
  init: ($) =>
    $.set({
      history: null,
      answered: true,
      picked: null,
      pointed: null,
      blank: false,
    }).run(
      ReadPage.make({}).pipe(Command.map((history) => TimeMessage.Loaded({ history }))),
    ),
  update: {
    Loaded: ($, { history }) => {
      if (!history) return $.evolve({ answered: false });
      const newest = history.strands.findLast(({ asked }) => asked);
      const picked = (newest ?? history.strands.at(-1))?.moments[0] ?? null;
      return $.evolve({ history, picked }).run(
        ...(picked ? reach(history, picked) : []),
      );
    },
    Pointed: ($, { near }) => {
      const { history, picked, pointed } = $.model;
      const moment = near.find((one) => one === picked) ?? near[0] ?? null;
      if (!history || !picked || moment === pointed) return $.model;
      return $.evolve({ pointed: moment }).run(
        ...reach(history, moment ?? picked, false),
      );
    },
    Picked: ($, { near }) => {
      const { history, picked } = $.model;
      // A press where marks cover one another goes on to the next of them.
      const next = near[(near.findIndex((one) => one === picked) + 1) % near.length];
      if (!history || !next) return $.model;
      return $.evolve({ picked: next, pointed: null }).run(...reach(history, next));
    },
    Stepped: ($, { strand, moment }) => {
      const { history, picked } = $.model;
      if (!history || !picked) return $.model;
      const { strands } = history;
      const within = picked.strand.moments;
      const next = strand
        ? strands[picked.strand.id + strand]?.moments[0]
        : within[within.indexOf(picked) + moment];
      if (!next) return $.model;
      return $.evolve({ picked: next, pointed: null }).run(...reach(history, next));
    },
    Travelled: ($) => {
      const strand = $.model.picked?.strand;
      if (strand?.thread) return $.emit(ViewEvents.Left({ to: strand.thread }));
      return strand?.element
        ? $.run(FindOnPage.make({ element: strand.element }))
        : $.model;
    },
    Found: ($, { to }) => (to ? $.emit(ViewEvents.Left({ to })) : $.model),
    Drew: ($, { blank }) => $.evolve({ blank }),
  },
  view: (h, { history, answered, picked, pointed, blank }) => {
    if (!answered) return h.p.children("The page’s server didn’t answer.");
    if (!history) return h.div;
    const shown = pointed ?? picked;
    const { span } = history;
    if (!shown) return h.p.children("Nothing has happened here yet.");
    const ticks = axisMarks(0, span, span, TRACK / span).ruler;
    return h.div
      .class("lf-time")
      .attr(KEY_SCOPE, TIME_KEYS.scope)
      .children(
        KeyScopeRows(h, {
          key: "keys",
          props: { scope: TIME_KEYS },
          onEmit: {
            Pressed: ({ command }) =>
              KEYS.find(([name]) => command === `page-time.${name}`)![3],
          },
        }),
        headView(h, history),
        h.div
          .class("lf-time-chart")
          .attrs({ tabindex: "0", role: "group", "aria-label": "The page’s history" })
          .onMount(PointAt({ history }))
          .children(
            h.div.class("lf-time-ruler").children(
              drawAxisMarks(
                h,
                ticks.filter(({ major, at }) => major && at !== "0"),
              ),
            ),
            h.ol.children(
              history.lines.map((line, index) =>
                lineView(h, history, line, index, shown),
              ),
            ),
          ),
        storyView(h, history, shown, blank),
      );
  },
});
export const PageTime = Component.provide(TimeView, [readLayer]);
