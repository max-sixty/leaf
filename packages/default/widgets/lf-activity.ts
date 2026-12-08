/* lf-activity: the page's history as a feed, newest first.
 *
 * The server's history reading is the only semantic input: every reading of `readHistory`
 * restates the whole feed through `ActivityHistory` (`UiAtom.family`). A row says who
 * acted (Me for the user, Page for what the page did by itself, and otherwise the name
 * the server serves the row under), what they did, the thing they did it to, and how long
 * ago.
 *
 * Single-tree Effect UI: `Activity` reads `widgetProps` (`id`, `kept`, `scope`), reacts
 * to `readHistory` via `ActivityHistory`, reacts to live destination existence via
 * `Standing`, holds back unread arrivals via `HoldReading`, and persists its tab-scoped
 * presentation via `Kept.set` (`kept: ["presentation"]`). */
import {
  Atom,
  Component,
  Effect,
  Equal,
  Html,
  HtmlSubscription,
  Mount,
  Option,
  Queue,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  anchorLabel,
  elementById,
  nameOf,
  readHistory,
  sourceById,
  type readAtom,
} from "/runtime/widget-api.js";
import {
  defineWidget,
  HoldReading,
  Kept,
  widgetProps,
} from "/runtime/effect-widget.js";
import { OpenThread, readThreads } from "/runtime/threads.js";
import { pressAttributes } from "/runtime/lib/controls.js";
import { addressableWord } from "/runtime/lib/element-word.js";
import { loadMarkdown, markdownReady, markdownWords } from "/runtime/lib/markdown.js";
import { excerptWords } from "/runtime/lib/words.js";
import type {
  CompleteUnion,
  ServedGesture,
  ServedHistoryRow,
} from "../../../browser/types/contract.js";

const NAME = 60;

// Where something happened, as the chrome names it, else its word.
function nameById(get: typeof readAtom, id: string | null | undefined) {
  const element = id ? elementById(get, id) : null;
  if (!element) return id || "the page";
  return excerptWords(nameOf(get, element), NAME) || `the ${addressableWord(element)}`;
}

// A comment's place: a passage, a drawing's part, a datum, or a design subject as
// Threads names it; a whole element by where it is.
function placeName(
  get: typeof readAtom,
  anchor: CompleteUnion<NonNullable<ServedHistoryRow["anchor"]>> | null | undefined,
  about: ServedHistoryRow["about"],
) {
  if (anchor?.quote && !anchor.datum && about !== "design")
    return quoted(excerptWords(anchor.quote, NAME));
  if (anchor?.visual || anchor?.datum || about === "design")
    return excerptWords(anchorLabel(get, anchor, about), NAME);
  return nameById(get, anchor?.section ?? null);
}

const actorOf = (row: ServedHistoryRow) =>
  row.author === "user"
    ? "Me"
    : row.author === "page"
      ? "Page"
      : (row.agent ?? row.author);

const quoted = (words: unknown) => `“${words}”`;
const named = (words: string) => quoted(excerptWords(words, NAME));

// The thread's name in words (`nameOf`), read from the thread as
// it stands now, as every way there is.
const topicOf = (get: typeof readAtom, served: ServedHistoryRow["thread"]) => {
  const thread = served && readThreads(get).threads.find(({ id }) => id === served.id);
  return thread ? excerptWords(nameOf(get, thread), 48) : "a thread";
};

// What a widget gesture did, as the words before its widget and any after it.
function gesturePhrase(gesture: ServedGesture): {
  what: string;
  after?: string;
} {
  switch (gesture.form) {
    case "choice":
      return {
        what: `chose ${gesture.chosen.map(named).join(", ") || "nothing"} in`,
      };
    case "move":
      return {
        what: `moved ${named(gesture.unit)}${gesture.to ? ` to ${named(gesture.to)}` : ""} in`,
      };
    case "edit":
      return { what: "edited" };
    case "add":
      return { what: `added ${named(gesture.words)} to` };
    case "set": {
      const value = excerptWords(gesture.value, NAME);
      return value
        ? { what: "set", after: `to ${quoted(value)}` }
        : { what: "cleared" };
    }
    case "answer": {
      const chosen = gesture.chosen.map(named).join(", ");
      return chosen
        ? { what: "answered", after: `with ${chosen}` }
        : { what: "answered" };
    }
    default:
      return { what: `recorded ${quoted(gesture.verb)} on` };
  }
}

// One served row as the words and the way there it is drawn with.
function describe(
  get: typeof readAtom,
  row: ServedHistoryRow,
): {
  what: string;
  after?: string;
  widget?: string | null;
  thread?: string | undefined;
  label?: string;
} {
  const thread = (what: string, label: string | undefined = undefined) => ({
    what,
    thread: row.thread?.id,
    label: label ?? quoted(topicOf(get, row.thread)),
  });
  switch (row.kind) {
    case "comment":
      if (row.emoji)
        return thread(`reacted ${row.emoji} on`, placeName(get, row.anchor, row.about));
      if (row.holds) return thread("paused", nameById(get, row.holds));
      return thread(
        row.drawing && !row.excerpt ? "drew on" : "commented on",
        placeName(get, row.anchor, row.about),
      );
    case "reply":
      return thread(row.emoji ? `reacted ${row.emoji} in` : "replied in");
    case "edit":
      return thread("edited a message in");
    case "resolve":
      return thread("resolved");
    case "unresolve":
      return thread("reopened");
    case "action":
      return { ...gesturePhrase(row.gesture), widget: row.widget };
    case "report":
      return { what: `reported ${quoted(row.value)} on`, widget: row.widget };
    case "note":
      return { what: `published v${row.version}` };
  }
}

const ActivityRow = Schema.Struct({
  id: Schema.String,
  ts: Schema.String,
  actor: Schema.String,
  what: Schema.String,
  after: Schema.optional(Schema.String),
  label: Schema.optional(Schema.String),
  widget: Schema.optional(Schema.NullOr(Schema.String)),
  thread: Schema.optional(Schema.String),
  excerpt: Schema.NullOr(Schema.String),
  undone: Schema.Boolean,
});
type ActivityRow = typeof ActivityRow.Type;
const Rows = Schema.Array(ActivityRow);

const ActivityProps = Schema.Struct(widgetProps);
type ActivityProps = typeof ActivityProps.Type;

// The feed's presentation as the tab keeps it (`kept: ["presentation"]`): whether it
// stood open, the rows it drew and its notice's words. The feed draws it on screen until
// the history is ready.
const Presentation = Schema.Struct({
  open: Schema.Boolean,
  shown: Rows,
  label: Schema.String,
});
type Presentation = typeof Presentation.Type;
const decodePresentation = Schema.decodeUnknownOption(Presentation);
const keptPresentation = (props: ActivityProps) =>
  Option.getOrUndefined(decodePresentation(props.kept?.presentation));

const ActivityModel = Schema.Struct({
  open: Schema.Boolean,
  shown: Schema.NullOr(Rows),
  // Whether the page is being printed, which shows the history as served, open or
  // not; null until the browser has said, so no presentation is kept before then.
  printing: Schema.NullOr(Schema.Boolean),
  markdown: Schema.Boolean,
});
type ActivityModel = typeof ActivityModel.Type;

const ActivityMessage = UiSchema.TaggedEnum({
  ChangedPrinting: { printing: Schema.Boolean },
  LoadedMarkdown: {},
  ShowCurrent: { current: Rows },
  ClickedNotice: { ready: Schema.Boolean, current: Rows },
  ClickedThread: { id: Schema.String },
  PersistPresentation: { presentation: Presentation },
});

const sameRows = Schema.toEquivalence(Rows);
const samePresentation = Schema.toEquivalence(Presentation);

type HistoryReading = {
  readonly ready: boolean;
  readonly current: readonly ActivityRow[];
};

// Reactive history feed derived from `readHistory(get)` and keyed by whether the
// Markdown parser has finished loading so excerpts re-render cleanly once ready.
export const ActivityHistory = UiAtom.family(
  Atom.family((markdown: boolean) =>
    Atom.make((get): HistoryReading => {
      const history = readHistory(get);
      const ready = history.phase === "ready";
      const current: ActivityRow[] = history.events.map((served) => {
        const row = describe(get, served);
        return {
          ...row,
          ...((row.widget || row.label) && {
            label: row.label ?? nameById(get, row.widget),
          }),
          excerpt: served.excerpt
            ? excerptWords(markdownWords(served.excerpt), 140)
            : null,
          id: served.id,
          ts: served.ts,
          actor: actorOf(served),
          undone: served.undone,
        };
      });
      void markdown;
      return { ready, current };
    }).pipe(Atom.withEquality(Equal.equals)),
  ),
  { name: "ActivityHistory" },
);

// What the feed draws from its Model, props, and live history: its rows, the notice's
// words, and whether the rows differ from the authoritative reading.
function reading(model: ActivityModel, props: ActivityProps, history: HistoryReading) {
  const latest = history.ready || model.printing ? history.current : [];
  const rows = model.printing ? latest : (model.shown ?? latest);
  const news = history.ready && !sameRows(rows, latest);
  const known = new Set(rows.map(({ id }) => id));
  const arrived = latest.filter(({ id }) => !known.has(id)).length;
  const label = !history.ready
    ? (keptPresentation(props)?.label ??
      (model.open ? "Hide activity" : "Show activity"))
    : !model.open
      ? `Show activity${arrived ? ` · ${arrived} new` : ""}`
      : news
        ? arrived
          ? `Show ${arrived} new`
          : "Activity changed"
        : "Hide activity";
  return { rows, news, label };
}

/** The feed's presentation as it is drawn, which the tab keeps for the fresh document
 *  that follows. It gives none until the history is ready and the browser has said the
 *  page is on screen, so the tab keeps the one it holds. */
export const presentationOf = (
  model: ActivityModel,
  props: ActivityProps,
  history: HistoryReading,
): Presentation | undefined => {
  if (!history.ready || model.printing !== false) return undefined;
  const { rows, label } = reading(model, props, history);
  return { open: model.open, shown: rows, label };
};

// The fragment links the rows of a history can have, as one space-separated string,
// the key `Standing` reads them by.
const fragmentsOf = (rows: readonly ActivityRow[]) =>
  [
    ...new Set(
      rows.flatMap(({ widget }) => (widget ? [`#${encodeURIComponent(widget)}`] : [])),
    ),
  ].join(" ");

const fragmentExists = (get: typeof readAtom, fragment: string): boolean => {
  if (!fragment) return false;
  if (elementById(get, fragment) !== null) return true;
  try {
    const id = decodeURIComponent(fragment.slice(1));
    return Boolean(id) && sourceById(get, id) !== undefined;
  } catch {
    return false;
  }
};

// Which of those fragments name an element standing in the document as it is now, read
// reactively so the reading follows each revision and covers both held rows and live
// history from the first frame.
export const Standing = UiAtom.family(
  Atom.family((heldFragments: string) =>
    Atom.make((get) => {
      const history = readHistory(get);
      const candidates = new Set<string>();
      if (history.phase === "ready") {
        for (const served of history.events) {
          if ((served.kind === "action" || served.kind === "report") && served.widget)
            candidates.add(`#${encodeURIComponent(served.widget)}`);
        }
      } else {
        for (const fragment of heldFragments.split(" "))
          if (fragment) candidates.add(fragment);
      }
      return [...candidates].filter((fragment) => fragmentExists(get, fragment));
    }).pipe(Atom.withEquality(Equal.equals)),
  ),
  { name: "ActivityStanding" },
);

// While newer rows are pending, wait until drawing them would leave the reader's
// place alone. The result admits whatever history is current at that point.
const HoldRows = HoldReading(
  { current: Rows, shown: Schema.NullOr(Rows) },
  {
    current: ({ current }) => current,
    shown: ({ shown }) => shown,
    regions: (mount) => [
      ...mount.querySelectorAll(
        ":scope > .lf-activity-list, :scope > .lf-activity-empty",
      ),
    ],
    moves: (shown, current) => !sameRows(shown, current),
  },
);

// Loads Markdown excerpts lazily when needed and keeps tab-scoped `presentation` in sync
// with the rendered screen state.
const SyncActivity = Mount.makeStream(
  "SyncActivity",
  {
    args: {
      markdown: Schema.Boolean,
      presentation: Schema.NullOr(Presentation),
    },
  },
  (_node: Element, initial, changes) =>
    Stream.callback<typeof ActivityMessage.Type>((queue) =>
      Effect.gen(function* () {
        let active = true;
        let lastSaved: Presentation | null = null;
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            active = false;
          }),
        );
        const sync = ({
          markdown,
          presentation,
        }: {
          markdown: boolean;
          presentation: Presentation | null;
        }) => {
          if (!markdown && !markdownReady()) {
            void loadMarkdown().then((loaded) => {
              if (loaded && active)
                Queue.offerUnsafe(queue, ActivityMessage.LoadedMarkdown());
            });
          } else if (!markdown && markdownReady()) {
            Queue.offerUnsafe(queue, ActivityMessage.LoadedMarkdown());
          }
          if (
            presentation !== null &&
            (lastSaved === null || !samePresentation(lastSaved, presentation))
          ) {
            lastSaved = presentation;
            Queue.offerUnsafe(
              queue,
              ActivityMessage.PersistPresentation({ presentation }),
            );
          }
        };
        sync(initial);
        yield* Stream.runForEach(Stream.drop(changes, 1), (next) =>
          Effect.sync(() => sync(next)),
        );
      }),
    ),
);

// What a row's target previews: when its row happened, as the age at the row's end
// previews it to a pointer, since the keyboard reaches the target and not the age.
function rowTime(this: Element, route: "pointer" | "focus" | "hold") {
  const age = this.closest(".lf-activity-line")?.querySelector("lf-age");
  const said = age?.lfPreview?.(route);
  return said && said.name ? { detail: [said.name] } : null;
}

export const Activity = Html.component({
  name: "Activity",
  props: ActivityProps,
  model: ActivityModel,
  message: ActivityMessage,
  reads: {
    history: {
      provider: ActivityHistory,
      select: (model) => model.markdown,
    },
    standing: {
      provider: Standing,
      select: (model, props) => {
        const kept = keptPresentation(props);
        const rows = model.shown ?? kept?.shown ?? [];
        return fragmentsOf(rows);
      },
    },
  },
}).make({
  // A feed drawn again after it left the page, or in a fresh document, opens as the
  // reader left it.
  init: ({ props }) => {
    const kept = keptPresentation(props);
    return {
      open: kept?.open ?? false,
      shown: kept?.shown ?? null,
      printing: null,
      markdown: markdownReady(),
    };
  },
  subscriptions: () => [
    HtmlSubscription.onMediaQuery("print", (printing) =>
      ActivityMessage.ChangedPrinting({ printing }),
    ),
  ],
  update: {
    ChangedPrinting: ($, { printing }) => $.evolve({ printing }),
    LoadedMarkdown: ($) => ($.model.markdown ? $ : $.evolve({ markdown: true })),
    ShowCurrent: ($, { current }) => $.evolve({ shown: current }),
    // A notice announcing news opens the feed onto it; otherwise it opens or closes the
    // feed. Either way the reader asked to see what the feed holds back.
    ClickedNotice: ($, { ready, current }) => {
      const { news } = reading($.model, $.props, { ready, current });
      const open = news || !$.model.open;
      return $.evolve({
        open,
        shown: ready ? current : $.model.shown,
      });
    },
    ClickedThread: ($, { id }) =>
      $.run(OpenThread.make({ thread: id, part: "thread" })),
    PersistPresentation: ($, { presentation }) =>
      $.run(
        Kept.set(
          { id: $.props.id ?? "", name: "presentation", scope: $.props.scope },
          presentation,
        ),
      ),
  },
  view: (h, model) => {
    const history = h.reads.history;
    const { ready, current } = history;
    const { printing } = model;
    const { rows, news, label } = reading(model, h.props, history);
    const hidden = !model.open && !printing;
    const live = new Set(h.reads.standing);
    const presentation = presentationOf(model, h.props, history) ?? null;
    const target = (row: ActivityRow) => {
      if (row.thread)
        return h.button
          .attrs(pressAttributes("inline", "lf-activity-target"))
          .attr("data-lf-echo", "")
          .attr("data-lf-carry", `row-${row.id}`)
          .prop("lfPreview", rowTime)
          .on("click", ActivityMessage.ClickedThread({ id: row.thread }))
          .children(row.label ?? "");
      if (!row.widget && !row.label) return null;
      if (!row.widget)
        return h.span.class("lf-activity-target").children(row.label ?? "");
      const fragment = `#${encodeURIComponent(row.widget)}`;
      const href = live.has(fragment) ? fragment : undefined;
      // Works around Effect: Effect UI removes dropped attributes before setting others.
      // A focused row keeps focus as its widget goes or returns, and a link without
      // `href` takes focus only through `tabindex`. Effect UI's `patchAttrs` removes
      // each attribute a draw drops before it writes the new ones, whatever order the
      // `.attr` calls take, and Chromium blurs a focused element whose `tabindex` goes
      // before its `href` arrives. So a linked row keeps `tabindex="0"`. Removed by
      // `patchAttrs` setting new attributes first (Effect-TS/effect#11443, closed
      // because it described the reverse change, `href` to `tabindex`, which keeps focus).
      return h.a
        .class("lf-activity-target")
        .attr("data-lf-carry", `row-${row.id}`)
        .attr("tabindex", href ? "0" : "-1")
        .attr("href", href)
        .prop("lfPreview", rowTime)
        .children(row.label ?? "");
    };
    const sync = SyncActivity({ markdown: model.markdown, presentation });
    const feed =
      ready && (model.shown === null || (model.open && news))
        ? h.div.onMount(
            HoldRows({
              current,
              shown: model.shown,
            }).pipe(
              Mount.map(({ pending }) =>
                pending ? Component.noop : ActivityMessage.ShowCurrent({ current }),
              ),
            ),
          )
        : h.div;
    return h.div
      .attr("data-lf-gen", "1")
      .style({ display: "contents" })
      .onMount(sync)
      .children(
        feed.children(
          h.button
            .attrs(pressAttributes("inline", "lf-activity-news"))
            .attr("data-lf-carry", "notice")
            .attr("aria-expanded", model.open ? "true" : "false")
            .attr("data-lf-news", news ? "" : undefined)
            .on("click", ActivityMessage.ClickedNotice({ ready, current }))
            .children(label),
          // A bounded feed marks its list `data-lf-bound-box` so the toggle stays in view
          // and its focus ring is not clipped by the host.
          h.ol
            .class("lf-activity-list")
            .attr("data-lf-bound-box", "")
            .attr("data-lf-scroll", "")
            .attr("data-lf-gen", "1")
            .attr("hidden", hidden ? "" : undefined)
            .children(
              rows.map((row) =>
                h.li
                  .key(row.id)
                  .class("lf-activity-row")
                  .attr("data-lf-undone", row.undone ? "" : undefined)
                  .children(
                    h.p
                      .class("lf-activity-line")
                      .children(
                        h.strong.class("lf-activity-actor").children(row.actor),
                        " ",
                        h.span.class("lf-activity-what").children(row.what),
                        " ",
                        target(row),
                        row.after ? " " : null,
                        row.after
                          ? h.span.class("lf-activity-what").children(row.after)
                          : null,
                        " ",
                        h
                          .el("lf-age")
                          .attr("class", "lf-activity-time")
                          .attr("datetime", row.ts),
                        row.undone ? " " : null,
                        row.undone
                          ? h.span.class("lf-activity-undone").children("undone")
                          : null,
                      ),
                    row.excerpt
                      ? h.p.class("lf-activity-excerpt").children(row.excerpt)
                      : null,
                  ),
              ),
            ),
          h.p
            .class("lf-activity-empty")
            .attr("data-lf-gen", "1")
            .attr("hidden", hidden || rows.length > 0 ? "" : undefined)
            .children("Nothing shown yet."),
        ),
      );
  },
});

export default defineWidget("lf-activity", Activity, { kept: ["presentation"] });
