/* lf-activity: the page's history as a feed, newest first.
 *
 * The server's history reading is the only semantic input: every
 * reading of `readHistory` restates the whole feed. A row says who acted (Me for the
 * user, Page for what the page did by itself, and otherwise the name the server serves
 * the row under), what they did, the thing they did it to, and how long ago.
 *
 * What a row's event was is the server's: the thread it belongs to,
 * whether a later undo took it back, and for a widget gesture the words its ids had in
 * the document it was made in, under that document's declaration of the widget. A
 * version that rewords or removes an option therefore leaves the row as the user made
 * it. This module words those facts and names the places on the page it links to; a
 * thread goes by its name in words (`nameOf`).
 *
 * A place is named on the page the user is reading, since that is where the row leads,
 * and as the rest of the chrome names it (`nameOf`), else by its word. A
 * quoted passage is named as Threads names its anchor (`anchorLabel`).
 *
 * The thing is the row's way there: a widget or section is an ordinary fragment link,
 * so the browser owns that travel as it does for lf-toc, and a thread is a button
 * onto `OpenThread` (threads.js), which chooses the thread's inline destination
 * or Threads the same way a mark and t/T do. Links and buttons are the keyboard route:
 * each is a Tab stop and a go-to target. A row keeps its nodes, and so its focus, as
 * rows arrive around it.
 *
 * An excerpt is the words its Markdown renders, never the source.
 *
 * History has no authored size. Its fixed disclosure stands from first paint; rows
 * appear only when the reader opens it. An Effect UI component (runtime/effect-widget.js)
 * draws it. Its Model keeps whether the feed is open and the rows last shown on screen.
 * Its props carry the current history. While the open feed is being read, its notice
 * offers new rows until the reader asks to see them or leaves the feed out of sight.
 * When closed, the notice counts arrivals since the reader closed it, or since the
 * feed's first reading.
 * Targets stay live: a held row keeps its historical words, but its fragment link
 * follows only a destination in the current document, and a departed destination
 * leaves historical text in the same node, without an active link. Paper shows the
 * complete current history, open or not. A held row keeps its words, and links only
 * where a row of the history the feed draws from names its widget, until the reader
 * shows the latest.
 *
 * The tab keeps the drawn presentation (the `presentation` member) through a fresh
 * document: the feed draws it, its rows linked as they were when the tab kept them,
 * until the first ready reading, which `HeldReading` then compares with it. This never
 * folds events or records a decision. */
import {
  Effect,
  Html,
  HtmlSubscription,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  HeldReading,
  anchorLabel,
  elementById,
  nameOf,
  readHistory,
} from "/runtime/widget-api.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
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
import { strictRef } from "/runtime/lib/effect-helpers.js";
import { isHTML } from "/runtime/lib/shadow-tree.js";

const NAME = 60;

// Where something happened, as the chrome names it, else its word.
function nameById(id: string | null | undefined) {
  const element = id ? elementById(id) : null;
  if (!element) return id || "the page";
  return excerptWords(nameOf(element), NAME) || `the ${addressableWord(element)}`;
}

// A comment's place: a passage, a drawing's part, a datum, or a design subject as
// Threads names it; a whole element by where it is.
function placeName(
  anchor: CompleteUnion<NonNullable<ServedHistoryRow["anchor"]>> | null | undefined,
  about: ServedHistoryRow["about"],
) {
  // A bare quote is cut inside its marks, so a long one still reads as a quote.
  if (anchor?.quote && !anchor.datum && about !== "design")
    return quoted(excerptWords(anchor.quote, NAME));
  if (anchor?.visual || anchor?.datum || about === "design")
    return excerptWords(anchorLabel(anchor, about), NAME);
  return nameById(anchor?.section ?? null);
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
const topicOf = (served: ServedHistoryRow["thread"]) => {
  const thread = served && readThreads().threads.find(({ id }) => id === served.id);
  return thread ? excerptWords(nameOf(thread), 48) : "a thread";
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
function describe(row: ServedHistoryRow): {
  what: string;
  after?: string;
  widget?: string | null;
  thread?: string | undefined;
  label?: string;
} {
  const thread = (what: string, label: string | undefined = undefined) => ({
    what,
    thread: row.thread?.id,
    label: label ?? quoted(topicOf(row.thread)),
  });
  switch (row.kind) {
    case "comment":
      if (row.emoji)
        return thread(`reacted ${row.emoji} on`, placeName(row.anchor, row.about));
      if (row.holds) return thread("paused", nameById(row.holds));
      return thread(
        row.drawing && !row.excerpt ? "drew on" : "commented on",
        placeName(row.anchor, row.about),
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

const ActivityProps = Schema.Struct({
  ...widgetProps,
  ready: Schema.Boolean,
  host: strictRef(isHTML),
  // The history as the server serves it.
  current: Rows,
  // The fragments of its rows' widgets that stand in this document.
  targets: Schema.Array(Schema.String),
});
type ActivityProps = typeof ActivityProps.Type;

// The feed's presentation as the tab keeps it (`members`): whether it stood open, the
// rows it drew, its notice's words and the fragments its rows linked to. The feed
// draws it on screen until the history is ready.
const Presentation = Schema.Struct({
  open: Schema.Boolean,
  shown: Rows,
  label: Schema.String,
  targets: Schema.Array(Schema.String),
});
const decodePresentation = Schema.decodeUnknownOption(Presentation);
const keptPresentation = (props: ActivityProps) =>
  Option.getOrUndefined(decodePresentation(props.kept?.presentation));

const ActivityModel = Schema.Struct({
  open: Schema.Boolean,
  shown: Schema.NullOr(Rows),
  // Whether the page is being printed, which shows the history as served, open or
  // not; null until the browser has said, so no presentation is kept before then.
  printing: Schema.NullOr(Schema.Boolean),
});
type ActivityModel = typeof ActivityModel.Type;

const ActivityMessage = UiSchema.TaggedEnum({
  ChangedPrinting: { printing: Schema.Boolean },
  ShowCurrent: {},
  ClickedNotice: {},
  ClickedThread: { id: Schema.String },
});

const sameRows = Schema.toEquivalence(Rows);

// What the feed draws from its Model and props: its rows, the notice's words, and
// whether the rows differ from the authoritative reading. Until the history is ready,
// the rows it shows on screen are those the tab kept, under the words it kept.
function reading(model: ActivityModel, props: ActivityProps) {
  const latest = props.ready || model.printing ? props.current : [];
  const rows = model.printing ? latest : (model.shown ?? latest);
  const news = props.ready && !sameRows(rows, latest);
  const known = new Set(rows.map(({ id }) => id));
  const arrived = latest.filter(({ id }) => !known.has(id)).length;
  const label = !props.ready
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
export const presentationOf = (model: ActivityModel, props: ActivityProps) => {
  if (!props.ready || model.printing !== false) return undefined;
  const { rows, label } = reading(model, props);
  return { open: model.open, shown: rows, label, targets: props.targets };
};

const ListRef = Html.ref("Activity.list", "ol");
const EmptyRef = Html.ref("Activity.empty", "p");

// While newer rows are pending, wait until drawing them would leave the reader's
// place alone. The result admits whatever history is current at that point.
const HoldRows = Mount.makeStream(
  "HoldActivityRows",
  { args: { host: ActivityProps.fields.host, current: Rows, shown: Rows } },
  (_node: HTMLElement, { host }, changes) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const refs = yield* Renderer.Refs;
        const regions = [
          Option.getOrNull(yield* refs.lookup(ListRef)),
          Option.getOrNull(yield* refs.lookup(EmptyRef)),
        ].filter((el) => el !== null);
        const wakes = yield* Queue.sliding<undefined>(1);
        const held: HeldReading<readonly ActivityRow[]> = yield* Effect.acquireRelease(
          Effect.sync(
            () =>
              new HeldReading<readonly ActivityRow[]>(
                host,
                () => regions,
                () => Queue.offerUnsafe(wakes, undefined),
              ),
          ),
          (reading) => Effect.sync(reading.dispose),
        );
        return Stream.zipLatestWith(
          changes,
          Stream.fromQueue(wakes).pipe(Stream.prepend([undefined])),
          ({ current, shown }) => held.hold(current, shown) === current,
        ).pipe(Stream.filter(Boolean), Stream.as(ActivityMessage.ShowCurrent()));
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
}).make({
  // A feed drawn again after it left the page, or in a fresh document, opens as the
  // reader left it.
  init: ({ props }) => {
    const kept = keptPresentation(props);
    return {
      open: kept?.open ?? false,
      shown: kept?.shown ?? (props.ready ? props.current : null),
      printing: null,
    };
  },
  subscriptions: () => [
    HtmlSubscription.onMediaQuery("print", (printing) =>
      ActivityMessage.ChangedPrinting({ printing }),
    ),
  ],
  update: {
    ChangedPrinting: ($, { printing }) => $.evolve({ printing }),
    ShowCurrent: ($) => $.evolve({ shown: $.props.current }),
    // A notice announcing news opens the feed onto it; otherwise it opens or closes the
    // feed. Either way the reader asked to see what the feed holds back.
    ClickedNotice: ($) => {
      const { news } = reading($.model, $.props);
      const open = news || !$.model.open;
      return $.evolve({
        open,
        shown: $.props.ready ? $.props.current : $.model.shown,
      });
    },
    ClickedThread: ($, { id }) =>
      $.run(OpenThread.make({ thread: id, part: "thread" })),
  },
  view: (h, model) => {
    const { ready, targets } = h.props;
    const { printing } = model;
    const { rows, news, label } = reading(model, h.props);
    const hidden = !model.open && !printing;
    // Until the history is ready, the rows the tab kept link where they did as it kept
    // them.
    const live = new Set(
      ready ? targets : [...targets, ...(keptPresentation(h.props)?.targets ?? [])],
    );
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
      // A departed destination leaves historical text, never a Tab offer, in the same
      // node. The node keeps a tabindex either way, since Chromium blurs a node at once
      // when it loses its tabindex with no href, and Effect UI removes attributes
      // before it sets them.
      return h.a
        .class("lf-activity-target")
        .attr("data-lf-carry", `row-${row.id}`)
        .attr("tabindex", href ? "0" : "-1")
        .attr("href", href)
        .prop("lfPreview", rowTime)
        .children(row.label ?? "");
    };
    // A view has one root: a plain block around the notice, the list and the empty line.
    const feed =
      ready && (model.shown === null || (model.open && news))
        ? h.div.onMount(
            HoldRows({
              host: h.props.host,
              current: h.props.current,
              shown: model.shown ?? rows,
            }),
          )
        : h.div;
    return feed.children(
      h.button
        .attrs(pressAttributes("inline", "lf-activity-news"))
        .attr("data-lf-carry", "notice")
        .attr("aria-expanded", model.open ? "true" : "false")
        .attr("data-lf-news", news ? "" : undefined)
        .on("click", ActivityMessage.ClickedNotice())
        .children(label),
      h.ol
        .ref(ListRef)
        .class("lf-activity-list")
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
        .ref(EmptyRef)
        .class("lf-activity-empty")
        .attr("data-lf-gen", "1")
        .attr("hidden", hidden || rows.length > 0 ? "" : undefined)
        .children("Nothing shown yet."),
    );
  },
});

defineWidget("lf-activity", Activity, {
  members: { presentation: { get: presentationOf, kept: true } },
  inputs: (element, reread, signal) => {
    const history = readHistory();
    const ready = history.phase === "ready";
    // A failed parser import can retry on the next reading, including a return.
    if (!markdownReady())
      loadMarkdown().then((loaded) => {
        if (loaded && !signal.aborted) reread();
      });
    const current: ActivityRow[] = history.events.map((served) => {
      const row = describe(served);
      return {
        ...row,
        ...((row.widget || row.label) && {
          label: row.label ?? nameById(row.widget),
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
    // The served rows' widgets that stand in this document.
    const targets = current
      .map(({ widget }) => (widget ? `#${encodeURIComponent(widget)}` : null))
      .filter((fragment): fragment is string => fragment !== null)
      .filter((fragment) => elementById(fragment));
    return {
      ready,
      host: element,
      current,
      targets: [...new Set(targets)],
    };
  },
});
