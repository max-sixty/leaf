/* lf-activity: the page's history as a feed, newest first.
 *
 * The server's history reading is the only semantic input: every reading of `readHistory`
 * restates the whole feed through `ActivityHistory` (`UiAtom.share`). A row says who
 * acted (Me for the user, Page for what the page did by itself, and otherwise the name
 * the server serves the row under), what they did, the thing they did it to, and how long
 * ago.
 *
 * Single-tree Effect UI: `Activity` reads `widgetProps` (`id`, `kept`, `scope`), reacts
 * to `readHistory` via `ActivityHistory`, reacts to live destination existence via
 * `Standing`, holds back unread arrivals via `HoldReading` on `<lf-activity>`, and
 * persists its tab-scoped presentation via `Kept.set` (`kept: ["presentation"]`) on
 * user and arrival transitions. */
import {
  Atom,
  Component,
  Equal,
  Html,
  HtmlSubscription,
  Mount,
  Option,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  anchorLabel,
  drawnFrom,
  elementById,
  nameOf,
  readHistory,
  sourceById,
  type readAtom,
} from "/runtime/widget-api.js";
import {
  asReadingRegion,
  defineWidget,
  drawRoot,
  HoldReading,
  Kept,
  type SourceElement,
  widgetProps,
} from "/runtime/effect-widget.js";
import { OpenThread, readThreads } from "/runtime/threads.js";
import { addressableWord } from "/runtime/lib/element-word.js";
import {
  drawInline,
  excerptInline,
  inlineFromHtml,
  InlineSchema,
  joinInline,
  quotedInline,
  type Inline,
} from "/runtime/lib/inline.js";
import { renderMarkdown } from "/runtime/lib/markdown.js";
import { excerptWords } from "/runtime/lib/words.js";
import { actionPress } from "/runtime/lib/controls.js";
import { tooltip } from "/runtime/lib/tooltip.js";
import { clockTime } from "/runtime/lib/clock-time.js";
import type {
  CompleteUnion,
  ServedGesture,
  ServedHistoryRow,
} from "../../../browser/types/contract.js";

const NAME = 60;

// Where something happened, as the chrome names it, else its word: by the element its
// Source holds, which a revision replaces and the reading follows, else by one only the
// page draws, as it stands.
function nameById(get: typeof readAtom, id: string | null | undefined): Inline {
  const named = id
    ? ((sourceById(get, id) as SourceElement | undefined) ?? elementById(get, id))
    : null;
  if (!named) return id || "the page";
  return excerptInline(nameOf(get, named), NAME) || `the ${addressableWord(named)}`;
}

// A comment's place: a passage, a drawing's part, a datum, or a design subject as
// Threads names it; a whole element by where it is.
function placeName(
  get: typeof readAtom,
  anchor: CompleteUnion<NonNullable<ServedHistoryRow["anchor"]>> | null | undefined,
  about: ServedHistoryRow["about"],
): Inline {
  if (anchor?.quote && !anchor.datum && about !== "design")
    return quotedInline(anchor.quote, NAME);
  if (anchor?.visual || anchor?.datum || about === "design")
    return excerptInline(anchorLabel(get, anchor, about), NAME);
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

// The thread's name (`nameOf`), read from the thread as
// it stands now, as every way there is.
const topicOf = (get: typeof readAtom, served: ServedHistoryRow["thread"]): Inline => {
  const thread = served && readThreads(get).threads.find(({ id }) => id === served.id);
  return thread ? excerptInline(nameOf(get, thread), 48) : "a thread";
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
  label?: Inline;
} {
  const thread = (what: string, label: Inline | undefined = undefined) => ({
    what,
    thread: row.thread?.id,
    label: label ?? joinInline(["“", topicOf(get, row.thread), "”"], ""),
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
  label: Schema.optional(InlineSchema),
  widget: Schema.optional(Schema.NullOr(Schema.String)),
  thread: Schema.optional(Schema.String),
  excerpt: Schema.NullOr(InlineSchema),
  undone: Schema.Boolean,
});
type ActivityRow = typeof ActivityRow.Type;
const Rows = Schema.Array(ActivityRow);

const ActivityProps = Schema.Struct(widgetProps);
type ActivityProps = typeof ActivityProps.Type;

// The feed's presentation as the tab keeps it (`kept: ["presentation"]`): whether it
// stood open and the rows it drew. The feed draws it on screen until the history is
// ready.
const Presentation = Schema.Struct({
  open: Schema.Boolean,
  shown: Rows,
});
type Presentation = typeof Presentation.Type;
const decodePresentation = Schema.decodeUnknownOption(Presentation);
const keptPresentation = (props: ActivityProps) =>
  Option.getOrUndefined(decodePresentation(props.kept?.presentation));

const keepPresentation = (
  props: ActivityProps,
  open: boolean,
  shown: readonly ActivityRow[],
) =>
  Kept.set(
    { id: props.id ?? "", name: "presentation", scope: props.scope },
    { open, shown },
  );

const ActivityModel = Schema.Struct({
  open: Schema.Boolean,
  shown: Schema.NullOr(Rows),
  // Whether the page is being printed, which shows the history as served, open or not.
  printing: Schema.Boolean,
});
type ActivityModel = typeof ActivityModel.Type;

const ActivityMessage = UiSchema.TaggedEnum({
  ChangedPrinting: { printing: Schema.Boolean },
  ShowCurrent: { current: Rows },
  ClickedNotice: { ready: Schema.Boolean, current: Rows },
  ClickedThread: { id: Schema.String },
});

const sameRows = Schema.toEquivalence(Rows);

type HistoryReading = {
  readonly ready: boolean;
  readonly current: readonly ActivityRow[];
};

// Reactive history feed derived from `readHistory(get)`.
export const ActivityHistory = UiAtom.share(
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
          ? excerptInline(inlineFromHtml(renderMarkdown(served.excerpt, {})), 140)
          : null,
        id: served.id,
        ts: served.ts,
        actor: actorOf(served),
        undone: served.undone,
      };
    });
    return { ready, current };
  }).pipe(Atom.withEquality(Equal.equals)),
  { name: "ActivityHistory" },
);

// What the feed draws from its Model and live history: its rows, the notice's words,
// and whether the rows differ from the authoritative reading.
function reading(model: ActivityModel, history: HistoryReading) {
  const latest = history.ready || model.printing ? history.current : [];
  const rows = model.printing ? latest : (model.shown ?? latest);
  const news = history.ready && !sameRows(rows, latest);
  const known = new Set(rows.map(({ id }) => id));
  const arrived = latest.filter(({ id }) => !known.has(id)).length;
  const label = !history.ready
    ? model.open
      ? "Hide activity"
      : "Show activity"
    : !model.open
      ? `Show activity${arrived ? ` · ${arrived} new` : ""}`
      : news
        ? arrived
          ? `Show ${arrived} new`
          : "Activity changed"
        : "Hide activity";
  return { rows, news, label };
}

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
  try {
    const id = decodeURIComponent(fragment.slice(1));
    if (id && sourceById(get, id) !== undefined) return true;
  } catch {
    // An address no id spells may still name what the page draws.
  }
  // The Source answers for what it drew: an element drawn from a Source that no longer
  // holds the id is leaving with the draw a revision brings, which this reading may run
  // ahead of, and nothing tells the reading when the draw removes it.
  const element = elementById(get, fragment);
  return element !== null && drawnFrom(element) === null;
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

export const Activity = Html.component({
  name: "Activity",
  props: ActivityProps,
  model: ActivityModel,
  message: ActivityMessage,
  reads: {
    history: ActivityHistory,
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
      printing: false,
    };
  },
  subscriptions: () => [
    HtmlSubscription.onMediaQuery("print", (printing) =>
      ActivityMessage.ChangedPrinting({ printing }),
    ),
  ],
  update: {
    ChangedPrinting: ($, { printing }) => $.evolve({ printing }),
    ShowCurrent: ($, { current }) => {
      const next = $.evolve({ shown: current });
      return $.model.printing
        ? next
        : next.run(keepPresentation($.props, $.model.open, current));
    },
    // A notice announcing news opens the feed onto it; otherwise it opens or closes the
    // feed. Either way the reader asked to see what the feed holds back.
    ClickedNotice: ($, { ready, current }) => {
      const { news } = reading($.model, { ready, current });
      const open = news || !$.model.open;
      const shown = ready ? current : $.model.shown;
      const next = $.evolve({ open, shown });
      return shown !== null && !$.model.printing
        ? next.run(keepPresentation($.props, open, shown))
        : next;
    },
    ClickedThread: ($, { id }) =>
      $.run(OpenThread.make({ thread: id, part: "thread" })),
  },
  view: (h, model) => {
    const history = h.reads.history;
    const { ready, current } = history;
    const { printing } = model;
    const { rows, news, label } = reading(model, history);
    const hidden = !model.open && !printing;
    const live = new Set(h.reads.standing);
    const target = (row: ActivityRow) => {
      // When the row happened, as the age at its end says it to a pointer, since the
      // keyboard reaches the target and not the age.
      const when = clockTime(row.ts);
      const { thread } = row;
      if (thread)
        return actionPress(
          h,
          "inline",
          "lf-activity-target",
          undefined,
          { key: `target:${row.id}`, detail: [when] },
          (press) =>
            press
              .attr("data-lf-echo", "")
              .attr("data-lf-carry", `row-${row.id}`)
              .on("click", ActivityMessage.ClickedThread({ id: thread }))
              .children(drawInline(h, row.label)),
        );
      if (!row.widget && !row.label) return null;
      if (!row.widget)
        return h.span.class("lf-activity-target").children(drawInline(h, row.label));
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
      return tooltip(
        h,
        h.a
          .class("lf-activity-target")
          .attr("data-lf-carry", `row-${row.id}`)
          .attr("tabindex", href ? "0" : "-1")
          .attr("href", href)
          .children(drawInline(h, row.label)),
        { key: `target:${row.id}`, detail: [when] },
      );
    };
    const hold =
      ready && !printing && (model.shown === null || (model.open && news))
        ? HoldRows({
            current,
            shown: model.shown,
          }).pipe(
            Mount.map(({ pending }) =>
              pending ? Component.noop : ActivityMessage.ShowCurrent({ current }),
            ),
          )
        : null;
    return drawRoot(h, (root) =>
      (hold ? root.onMount(hold) : root).children(
        actionPress(
          h,
          "inline",
          "lf-activity-news",
          undefined,
          { key: "news" },
          (press) =>
            press
              .attr("data-lf-carry", "notice")
              .attr("aria-expanded", model.open ? "true" : "false")
              .attr("data-lf-news", news ? "" : undefined)
              .on("click", ActivityMessage.ClickedNotice({ ready, current }))
              .children(label),
        ),
        // A bounded feed marks its list `data-lf-bound-box` so the toggle stays in view
        // and its focus ring is not clipped by the host.
        h.ol
          .class("lf-activity-list")
          .attr("data-lf-bound-box", "")
          .pipe(asReadingRegion({ name: "" }))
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
                    ? h.p
                        .class("lf-activity-excerpt")
                        .children(drawInline(h, row.excerpt))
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
