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
 * onto `OpenThread` (widget-services.js), which chooses the thread's inline destination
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
 * Tab memory keeps the drawn presentation through a fresh document: the feed draws it
 * until the first ready reading, which `HeldReading` then compares with it. This never
 * folds events or records a decision. */
import {
  Command,
  Component,
  Effect,
  Html,
  HtmlSubscription,
  Mount,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  HeldReading,
  holdFocus,
  keptInTab,
  anchorLabel,
  elementById,
  nameOf,
  readThreads,
  readHistory,
} from "/runtime/widget-api.js";
import { KeepInTab, OpenThread } from "/runtime/widget-services.js";
import { defineWidget, widgetProps } from "/runtime/effect-widget.js";
import { pressAttributes } from "/runtime/lib/controls.js";
import { addressableWord } from "/runtime/lib/element-word.js";
import { loadMarkdown, markdownReady, markdownWords } from "/runtime/lib/markdown.js";
import { excerptWords } from "/runtime/lib/words.js";

const NAME = 60;

// Where something happened, as the chrome names it, else its word.
/** @param {string | null | undefined} id */
function nameById(id) {
  const element = id ? elementById(id) : null;
  if (!element) return id || "the page";
  return excerptWords(nameOf(element), NAME) || `the ${addressableWord(element)}`;
}

// A comment's place: a passage, a drawing's part, a datum, or a design subject as
// Threads names it; a whole element by where it is.
/** @param {import("../../../browser/types/contract.js").CompleteUnion<NonNullable<import("../../../browser/types/contract.js").ServedHistoryRow["anchor"]>> | null | undefined} anchor
 * @param {import("../../../browser/types/contract.js").ServedHistoryRow["about"]} about */
function placeName(anchor, about) {
  // A bare quote is cut inside its marks, so a long one still reads as a quote.
  if (anchor?.quote && !anchor.datum && about !== "design")
    return quoted(excerptWords(anchor.quote, NAME));
  if (anchor?.visual || anchor?.datum || about === "design")
    return excerptWords(anchorLabel(anchor, about), NAME);
  return nameById(anchor?.section ?? null);
}

/** @param {import("../../../browser/types/contract.js").ServedHistoryRow} row */
const actorOf = (row) =>
  row.author === "user"
    ? "Me"
    : row.author === "page"
      ? "Page"
      : (row.agent ?? row.author);

/** @param {unknown} words */
const quoted = (words) => `“${words}”`;
/** @param {string} words */
const named = (words) => quoted(excerptWords(words, NAME));

// The thread's name in words (`nameOf`), read from the thread as
// it stands now, as every way there is.
/** @param {import("../../../browser/types/contract.js").ServedHistoryRow["thread"]} served */
const topicOf = (served) => {
  const thread = served && readThreads().threads.find(({ id }) => id === served.id);
  return thread ? excerptWords(nameOf(thread), 48) : "a thread";
};

// What a widget gesture did, as the words before its widget and any after it.
/** @param {import("../../../browser/types/contract.js").ServedGesture} gesture
 * @returns {{what: string, after?: string}} */
function gesturePhrase(gesture) {
  switch (gesture.form) {
    case "choice":
      return { what: `chose ${gesture.chosen.map(named).join(", ") || "nothing"} in` };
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
/** @param {import("../../../browser/types/contract.js").ServedHistoryRow} row
 * @returns {{what: string, after?: string, widget?: string | null, thread?: string | undefined, label?: string}} */
function describe(row) {
  const thread = (
    /** @type {string} */ what,
    /** @type {string | undefined} */ label = undefined,
  ) => ({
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
/** @typedef {typeof ActivityRow.Type} ActivityRowType */
const Rows = Schema.Array(ActivityRow);

const ActivityProps = Schema.Struct({
  ...widgetProps,
  ready: Schema.Boolean,
  host: Schema.instanceOf(HTMLElement),
  // The history as the server serves it, and the rows the tab kept from the last
  // presentation, which the feed draws on screen until that history is ready.
  current: Rows,
  initialRows: Schema.NullOr(Rows),
  // The fragments of the rows' widgets that stand in this document.
  targets: Schema.Array(Schema.String),
  initialOpen: Schema.Boolean,
  initialLabel: Schema.optional(Schema.String),
});
/** @typedef {typeof ActivityProps.Type} ActivityPropsType */

const ActivityModel = Schema.Struct({
  open: Schema.Boolean,
  shown: Schema.NullOr(Rows),
  // Whether the page is being printed, which shows the history as served, open or
  // not; null until the browser has said, so no presentation is kept before then.
  printing: Schema.NullOr(Schema.Boolean),
});
/** @typedef {typeof ActivityModel.Type} ActivityModelType */

const ActivityMessage = UiSchema.TaggedEnum({
  ChangedPrinting: { printing: Schema.Boolean },
  ShowCurrent: {},
  ClickedNotice: {},
  ClickedThread: { id: Schema.String },
});

const sameRows = Schema.toEquivalence(Rows);

// What the feed draws from its Model and props: its rows, the notice's words, and
// whether the rows differ from the authoritative reading.
/** @param {ActivityModelType} model @param {ActivityPropsType} props */
function reading(model, props) {
  const latest =
    props.ready || model.printing ? props.current : (props.initialRows ?? []);
  const rows = model.printing ? latest : (model.shown ?? latest);
  const news = props.ready && !sameRows(rows, latest);
  const known = new Set(rows.map(({ id }) => id));
  const arrived = latest.filter(({ id }) => !known.has(id)).length;
  const label = !props.ready
    ? (props.initialLabel ?? (model.open ? "Hide activity" : "Show activity"))
    : !model.open
      ? `Show activity${arrived ? ` · ${arrived} new` : ""}`
      : news
        ? arrived
          ? `Show ${arrived} new`
          : "Activity changed"
        : "Hide activity";
  return { rows, news, label };
}

// While newer rows are pending, wait until drawing them would leave the reader's
// place alone. The result admits whatever history is current at that point.
const HoldRows = Mount.makeStream(
  "HoldActivityRows",
  { args: { host: ActivityProps.fields.host, current: Rows, shown: Rows } },
  (/** @type {HTMLElement} */ node, { host }, changes) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const wakes = yield* Queue.sliding(1);
        /** @type {HeldReading<readonly ActivityRowType[]>} */
        const held = yield* Effect.acquireRelease(
          Effect.sync(
            () =>
              new HeldReading(
                host,
                () => [
                  ...node.querySelectorAll(".lf-activity-list, .lf-activity-empty"),
                ],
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

// Keep the drawn presentation in the tab (`KeepInTab`), for the fresh document that
// follows. What it keeps moves with the props as well as the Model, so a mount follows
// it rather than an update.
const RememberReading = Mount.make(
  "RememberReading",
  { args: { saved: Schema.String } },
  (/** @type {HTMLElement} */ _node, _args, changes) =>
    Effect.gen(function* () {
      const keep = yield* KeepInTab;
      yield* Stream.runForEach(changes, ({ saved }) =>
        keep({ name: "reading", value: saved }),
      );
      return Component.noop;
    }),
);

// Paper hides the feed's controls, as it hides every control, and the browser drops
// the focus one held. Where the user's place was in the feed, they stand on the feed
// instead, as Leaf puts them where a draw it starts takes their place.
const KeepPlace = Command.make(
  "KeepActivityPlace",
  { args: { host: ActivityProps.fields.host } },
  ({ host }) =>
    Effect.sync(() => {
      holdFocus(host)?.(host);
      return Component.noop;
    }),
);

// What a row's target previews: when its row happened, as the age at the row's end
// previews it to a pointer, since the keyboard reaches the target and not the age.
/** @this {Element} @param {"pointer" | "focus" | "hold"} route */
function rowTime(route) {
  const age = this.closest(".lf-activity-line")?.querySelector("lf-age");
  const said = /** @type {any} */ (age)?.lfPreview?.(route);
  return said && said.name ? { detail: [said.name] } : null;
}

export const Activity = Html.component({
  name: "Activity",
  props: ActivityProps,
  model: ActivityModel,
  message: ActivityMessage,
}).make({
  init: ({ props }) => ({
    open: props.initialOpen,
    shown: props.initialRows ?? (props.ready ? props.current : null),
    printing: null,
  }),
  subscriptions: () => [
    HtmlSubscription.onMediaQuery("print", (printing) =>
      ActivityMessage.ChangedPrinting({ printing }),
    ),
  ],
  update: {
    ChangedPrinting: ($, { printing }) =>
      $.evolve({ printing }).run(KeepPlace.make({ host: $.props.host })),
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
    const live = new Set(targets);
    /** @param {ActivityRowType} row */
    const target = (row) => {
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
    const screen = ready && printing === false;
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
      (screen
        ? h.button.onMount(
            RememberReading({
              saved: JSON.stringify({ open: model.open, shown: rows, label }),
            }),
          )
        : h.button
      )
        .attrs(pressAttributes("inline", "lf-activity-news"))
        .attr("data-lf-carry", "notice")
        .attr("aria-expanded", model.open ? "true" : "false")
        .attr("data-lf-news", news ? "" : undefined)
        .on("click", ActivityMessage.ClickedNotice())
        .children(label),
      h.ol
        .class("lf-activity-list")
        .attr("data-lf-scroll", "")
        .attr("data-lf-gen", "1")
        .attr("hidden", hidden ? "" : undefined)
        .children(
          ...rows.map((row) =>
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
    );
  },
});

defineWidget("lf-activity", Activity, {
  inputs: (element, reread, signal) => {
    // What the tab kept last: a feed drawn again after it left the page opens as the
    // reader left it.
    const stored = keptInTab(element, "reading");
    /** @type {{open: boolean, shown: ActivityRowType[], label: string} | null} */
    const kept = stored ? JSON.parse(stored) : null;
    const history = readHistory();
    const ready = history.phase === "ready";
    // A failed parser import can retry on the next reading, including a return.
    if (!markdownReady())
      loadMarkdown().then((loaded) => {
        if (loaded && !signal.aborted) reread();
      });
    /** @type {ActivityRowType[]} */
    const current = history.events.map((served) => {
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
    // The widgets the rows of the history the feed draws from name: the served history
    // once ready, and before then the kept rows on screen and the served ones on paper.
    const targets = (ready ? current : [...current, ...(kept?.shown ?? [])])
      .map(({ widget }) => (widget ? `#${encodeURIComponent(widget)}` : null))
      .filter((fragment) => fragment !== null)
      .filter((fragment) => elementById(fragment));
    return {
      ready,
      host: element,
      current,
      initialRows: kept?.shown ?? null,
      targets: [...new Set(targets)],
      initialOpen: kept?.open ?? false,
      ...(kept && { initialLabel: kept.label }),
    };
  },
});
