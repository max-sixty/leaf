/* lf-correspondence: a morning's letters, one open at a time under the line of everything
 * that has passed between its writer and the reader.
 *
 * What the letters say is worked out in ../post.js, and what the reader settles is
 * recorded by verb, so every drawing here follows from the data, the recorded state and
 * the reader's edits not yet recorded. Three things show one point: its sentences under
 * the line, where they were written, its words in the letter, and its paragraph in the
 * reply. They share a numeral, and pointing at one lights the others.
 *
 * Two inks say who wrote: the reader's is violet and stands above the line, the other's
 * is black and stands below it. Red is on the one point of the morning to answer with
 * most care, until a letter that puts it right is handed over, and on nothing else.
 *
 * The reply is one text field over a copy of its words that draws the numerals beside
 * them, since a field can't. Each paragraph keeps its own edits (`edited`), so a point
 * can leave the reply and come back as the reader left it. They are kept in the tab at
 * each key and recorded as the field is left. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  HtmlCommand,
  Mount,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { OpenThread, readThreads } from "/runtime/threads.js";
import {
  Announce,
  asReadingRegion,
  itemMarks,
  defineWidget,
  renderHost,
  renderSource,
  InputReading,
  Kept,
  Leaf,
  RecordAction,
  Focus,
  UndoAction,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";
import { afterPresentation } from "/runtime/widget-api.js";
import { listenEvents, noop } from "/runtime/lib/effect-helpers.js";
import { nextFrame, nextRender, sizeObserver } from "/runtime/lib/frame-pass.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import {
  answered,
  answerOf,
  alsoOf,
  asDay,
  asWhen,
  byDate,
  carried,
  clock,
  counted,
  dayAndMonth,
  detailOf,
  diaryOf,
  doubt,
  doubtsOf,
  factOf,
  fill,
  heightOf,
  inDanger,
  isWhen,
  keepFacts,
  leftBehind,
  levels,
  likeSides,
  longDate,
  mailId,
  open,
  owingOf,
  planOf,
  pointKey,
  prepare,
  replyOf,
  replyText,
  retyped,
  rewritten,
  sayPlan,
  stretch,
  ticks,
  time,
  unsaid,
  warningsOf,
  watchOf,
  weekday,
} from "../post.js";

const Text = Schema.String;
const Maybe = Schema.NullOr(Text);

const Msg = UiSchema.TaggedEnum({
  Arrived: { fine: Schema.Boolean },
  Went: { to: Text },
  Moved: { by: Schema.Number },
  Listed: {},
  Sized: { width: Schema.Number },
  Pointed: { id: Maybe },
  Read: { id: Maybe },
  Stepped: { by: Schema.Number },
  Lit: { point: Maybe },
  Answered: { point: Text, is: Text },
  Raised: { point: Text },
  RaisedAt: { at: Schema.Number },
  Correcting: { fact: Text },
  Worded: { value: Text },
  Corrected: { fact: Text, words: Text },
  Left: { fact: Text, words: Text },
  Entered: {},
  Typed: { value: Text },
  LeftReply: {},
  Hidden: {},
  Presented: {},
  Skipped: { sentence: Text },
  Finding: {},
  Sought: { value: Text },
  FoundNext: { by: Schema.Number },
  Wrote: {},
  Writing: {},
  LeaveWriting: {},
  Handed: { how: Text },
  Restored: {},
  PutBack: { sentence: Text },
  TypedAlso: { value: Text },
  Landed: {},
  Stood: {},
  WentOn: { to: Text, hand: Schema.Boolean },
  TookBack: {},
  Kept: {},
  Brought: { mail: Text },
  OpenedThread: { thread: Text },
  Travelled: { id: Schema.Number, key: Text },
});

const Model = Schema.Struct({
  // A message of the past open in place of today's letter.
  reading: Maybe,
  pointed: Maybe,
  lit: Maybe,
  fact: Maybe,
  words: Text,
  // What the reader looks for in the letters of whoever is open.
  find: Text,
  width: Schema.Number,
  listed: Schema.Boolean,
  // A letter was just handed over, and the reader goes on from the press drawn for it.
  landing: Schema.Boolean,
  // The press for the next letter stands where Send stood, so for a moment it does
  // nothing, or the second press of a double-click would leave the letter just sent.
  fresh: Schema.Boolean,
  shown: Schema.NullOr(Schema.Struct({ id: Schema.Number, at: Maybe })),
});

// ---- Reading the props ---------------------------------------------------------------

const HANDED = "handed";
const LEFT = "left";
const HOW = { now: "Goes now", thursday: "Goes Thursday", none: "No reply" };
const viewsOf = (post) => [HANDED, LEFT, ...post.yesterday.map(({ id }) => id)];

const prepared = new WeakMap();
const postOf = (props) => {
  const value = props.post?.value;
  if (!value) return null;
  let post = prepared.get(value);
  if (!post) prepared.set(value, (post = prepare(value)));
  return post;
};
function atOf(props, reads) {
  const post = postOf(props);
  const saved = reads.at;
  if (!post) return typeof saved === "string" ? saved : "";
  if (
    typeof saved === "string" &&
    (post.byId.has(saved) || viewsOf(post).includes(saved))
  )
    return saved;
  return onward(post, props.state, "");
}
const letterAt = ($) => postOf($.props)?.byId.get(atOf($.props, $.reads));
const handOf = (state, letter) => detailOf(state, "hand", letter.id);
const pointOf = (letter, id) => letter.points.find((point) => point.id === id);
const replyIn = (letter, edits, state) =>
  replyOf(letter, state, edits[letter.id] ?? null);

// The messages that hold what the reader looks for, or null while they look for nothing.
const foundIn = (letter, find) => {
  const sought = find.trim().toLowerCase().replaceAll("'", "’");
  if (!sought) return null;
  return new Set(
    letter.messages
      .filter(({ subject, body }) =>
        `${subject}\n${body}`.toLowerCase().includes(sought),
      )
      .map(({ id }) => id),
  );
};

const mailKey = (name, subject) => `mail:${mailId(name, subject)}`;
const leftMailById = (post, key) => {
  for (const [, rows] of post.left)
    for (const row of rows) if (mailKey(row[0], row[1]) === key) return row;
  return null;
};

// ---- Commands ------------------------------------------------------------------------

const record = (verb, detail, says) =>
  RecordAction.make({ verb, detail, summary: says }).pipe(Command.asNoop);
const CORRESPONDENCE_KEPT = {
  at: Kept.atom({
    key: "at",
    schema: Schema.UndefinedOr(Schema.String),
    defaultValue: () => undefined,
  }),
  edits: Kept.atom({
    key: "edits",
    schema: Schema.Record(Schema.String, Schema.Any),
    defaultValue: () => ({}),
  }),
};

const keep = ($, name, value) => CORRESPONDENCE_KEPT[name].set($.props, value);

const Row = Html.ref("lf-correspondence/Row", "button");
const Field = Html.ref("lf-correspondence/Field", "textarea");
const FactField = Html.ref("lf-correspondence/FactField", "input");
const FactPress = Html.ref("lf-correspondence/FactPress", "button");
const Find = Html.ref("lf-correspondence/Find", "input");
const Onward = Html.ref("lf-correspondence/Onward", "button");
const Letter = Html.ref("lf-correspondence/Letter", "article");
const Main = Html.ref("lf-correspondence/Main", "div");

const Stand = Command.make("lf-correspondence/Stand", {}, () =>
  Effect.as(Effect.sleep("400 millis"), Msg.Stood()),
);

// The page opens with the letters' keys at work, which needs no ring.
const TakeKeys = Command.make("lf-correspondence/TakeKeys", {}, () =>
  Effect.sync(() => {
    document
      .querySelector("lf-correspondence .desk")
      ?.focus({ preventScroll: true, focusVisible: false });
    return Component.noop;
  }),
);

// A letter opens at its writer's name, wherever the last one had been scrolled to.
const FromTheTop = Command.make("lf-correspondence/FromTheTop", {}, () =>
  Effect.sync(() => {
    const top = document.querySelector("lf-correspondence");
    if (top && top.getBoundingClientRect().top < 0)
      scrollTo({ top: 0, behavior: "instant" });
    return Component.noop;
  }),
);

// One under another, the letter stands above the points whose dates open it.
const BringLetter = Command.make("lf-correspondence/BringLetter", {}, () =>
  Effect.sync(() => {
    const letter = document.querySelector("lf-correspondence .cols-1 .letter");
    if (letter && letter.getBoundingClientRect().bottom < 120)
      scrollTo({
        top: letter.getBoundingClientRect().top + scrollY - 60,
        behavior: "instant",
      });
    return Component.noop;
  }),
);

let pressing = null;
/* What a field left behind waits until the press that left it has landed, since setting it
 * down can move what is under the pointer. */
const AfterPress = Command.make(
  "lf-correspondence/AfterPress",
  { args: { fact: Text, words: Text } },
  ({ fact, words }) =>
    Effect.promise(async () => {
      await pressing;
      return Msg.Corrected({ fact, words });
    }),
);

// The reply scrolls in a box of its own beside the letter, so that a paragraph a point has
// just changed can come into view while the point stays under the pointer.
const ShowPart = Command.make(
  "lf-correspondence/ShowPart",
  { args: { point: Text } },
  ({ point }) =>
    Effect.promise(async () => {
      // What the press drew, such as something to look at again, takes its room first.
      await new Promise((drawn) => nextFrame(drawn));
      const pane = document.querySelector("lf-correspondence .cols-3 .pane");
      const part = pane?.querySelector(`[data-part="${point}"]`);
      if (part) {
        const box = pane.getBoundingClientRect();
        const { top, bottom } = part.getBoundingClientRect();
        const by =
          top < box.top
            ? top - box.top - 12
            : bottom > box.bottom
              ? bottom - box.bottom + 12
              : 0;
        if (by)
          pane.scrollBy({ top: Math.min(by, top - box.top - 12), behavior: "instant" });
      }
      return Component.noop;
    }),
);

const Arrive = Mount.makeStream("lf-correspondence/Arrive", {}, (host) =>
  listenEvents((send, signal) => {
    // Undo pressed away from the reply is Leaf's. With nothing left to undo there, the
    // browser would take back typing in a field the reader has left.
    host.addEventListener(
      "beforeinput",
      (event) => {
        if (
          event.inputType.startsWith("history") &&
          event.target !== document.activeElement
        )
          event.preventDefault();
      },
      { signal, capture: true },
    );
    document.addEventListener(
      "pointerdown",
      () => {
        const { promise, resolve } = Promise.withResolvers();
        pressing = promise;
        const ends = () => setTimeout(() => ((pressing = null), resolve()), 0);
        for (const type of ["pointerup", "pointercancel"])
          document.addEventListener(type, ends, { once: true, signal, capture: true });
      },
      { signal, capture: true },
    );
    document.addEventListener(
      "visibilitychange",
      () => document.hidden && send(Msg.Hidden()),
      { signal },
    );
    // Leaf lets go of a control that was scrolled out of sight, or that Escape left, and a
    // pressed control may go away. The letters' keys go on from the desk.
    for (const type of ["focusout", "click"])
      host.addEventListener(
        type,
        () =>
          nextFrame(() => {
            const desk = host.querySelector(".desk");
            if (desk && document.activeElement === document.body)
              Focus.to(desk, "press");
          }),
        { signal },
      );
    // Words that a reload cut short of being recorded.
    afterPresentation(() => send(Msg.Presented()));
    const idle = document.activeElement === document.body || !document.activeElement;
    send(Msg.Arrived({ fine: idle && matchMedia("(pointer: fine)").matches }));
  }),
);

/* The pointer on the line shows the message nearest it, and a press or a drag opens it,
 * so the letters turn as the hand moves. Up and down scrolls the page under a finger. */
const Line = Mount.makeStream("lf-correspondence/Line", {}, (host) =>
  listenEvents((send, signal) => {
    let drag = false;
    let last = null;
    const on = (type, act) => host.addEventListener(type, act, { signal });
    const nearest = (event) => {
      const box = host.getBoundingClientRect();
      const x = event.clientX - box.left;
      const above = event.clientY - box.top < Number(host.dataset.base);
      let best = null;
      let least = 40;
      for (const mark of host.querySelectorAll("[data-message]")) {
        const side = mark.dataset.side;
        const off =
          Math.abs(Number(mark.dataset.x) - x) +
          (side && (side === "you") !== above ? 3 : 0);
        if (off < least) {
          least = off;
          best = mark.dataset.message;
        }
      }
      return best;
    };
    on("selectstart", (event) => event.preventDefault());
    on("pointerdown", (event) => {
      if (event.button !== 0) return;
      last = nearest(event);
      if (event.pointerType !== "touch") {
        drag = true;
        host.setPointerCapture(event.pointerId);
        if (last) send(Msg.Read({ id: last }));
      } else drag = true;
    });
    on("pointermove", (event) => {
      if (!drag && event.pointerType === "touch") return;
      const id = nearest(event);
      if (id === last) return;
      last = id;
      send(drag && id ? Msg.Read({ id }) : Msg.Pointed({ id }));
    });
    on("pointerup", (event) => {
      if (drag && event.pointerType === "touch" && last) send(Msg.Read({ id: last }));
      drag = false;
    });
    on("pointercancel", () => (drag = false));
    on("pointerleave", () => {
      last = null;
      if (!drag) send(Msg.Pointed({ id: null }));
    });
  }),
);

const Sizes = Mount.makeStream("lf-correspondence/Sizes", {}, (host) =>
  listenEvents((send) => {
    const measure = () => {
      const width = Math.round(host.getBoundingClientRect().width);
      if (width) send(Msg.Sized({ width }));
    };
    // The letters are laid out again for a new width, which a size's delivery may not do.
    const sizes = sizeObserver(() => nextRender(measure));
    sizes.observe(host);
    measure();
    return () => sizes.disconnect();
  }),
);

// ---- The widget ----------------------------------------------------------------------

const shut = {
  reading: null,
  pointed: null,
  lit: null,
  fact: null,
  find: "",
  listed: false,
  landing: false,
  fresh: false,
};

// What the reader typed is recorded once they leave the field, as one act to undo.
function written($, letter) {
  if (!$.reads.edits[letter.id]) return $;
  const { parts, acts } = pendingOf($, letter);
  const { [letter.id]: _, ...edits } = $.reads.edits;
  return $.run(
    keep($, "edits", edits),
    record(
      "write",
      { letter: letter.id, ...parts },
      `Edited the reply to ${letter.name}`,
    ),
    ...acts,
  );
}

function pendingOf($, letter) {
  const { state } = $.props;
  const shown = replyIn(letter, $.reads.edits, state);
  // A date they put in the place of the draft's is that date from now on, everywhere.
  const moved = Object.entries(retyped(letter, state, shown).over).filter(
    ([, now]) => now,
  );
  const parts = { ...$.reads.edits[letter.id] };
  for (const { key, source, text, edited, sep } of shown)
    if (edited)
      for (const [fact, now] of moved)
        if (source?.includes(`{${fact}}`))
          parts[key] = {
            ...parts[key],
            sep,
            text: (parts[key]?.text ?? text).replace(now, `{${fact}}`),
          };
  return {
    parts: { parts, reply: replyText(shown) },
    acts: moved.map(([fact, now]) => correction(letter, state, fact, asWhen(now))),
  };
}

// A date belongs to what is due on it, and any other fact to the person.
function correction(letter, state, fact, value) {
  const first = letter.facts[fact];
  const due = [...letter.points.map((point) => point.cal?.owed), letter.calendar].find(
    (entry) => entry?.on === `{${fact}}`,
  );
  const not = value === first ? "" : `, not ${first}`;
  // Any other fact is said in the words it stands in.
  const where = [letter.now, ...letter.points.map(({ head }) => head)]
    .flatMap((words) => (words ?? "").split(/(?<=\.) /))
    .find((words) => words.includes(`{${fact}}`));
  const said = due
    ? `${due.what}: ${asWhen(value)}${not}`
    : `${letter.name}. ${where ? `${fill(letter, state, where, { [fact]: value }).replace(/\.$/, "")}${not}` : `${value}${not}`}`;
  return record(
    "correct",
    { fact: `${letter.id}/${fact}`, value, was: first, said },
    said,
  );
}

// Everything typed that no act has recorded yet, as after a reload in the middle of a word.
const allWritten = ($) => {
  const ids = Object.keys($.reads.edits);
  if (!ids.length) return $;
  return ids.reduce(
    (next, id) => {
      const letter = postOf($.props)?.byId.get(id);
      if (!letter) return next;
      const { parts, acts } = pendingOf($, letter);
      return next.run(
        record("write", { letter: id, ...parts }, `Edited the reply to ${letter.name}`),
        ...acts,
      );
    },
    $.run(keep($, "edits", {})),
  );
};

function went($, to, focus = true) {
  const next = allWritten($)
    .evolve(shut)
    .run(keep($, "at", to), FromTheTop.make({}));
  return focus
    ? next.run(HtmlCommand.focus(Main, noop, { preventScroll: true }))
    : next;
}

const orderOf = (post) => post.letters.map(({ id }) => id);
// The next letter still open, after the one shown and then from the top.
function onward(post, state, from) {
  const order = orderOf(post);
  const at = order.indexOf(from);
  return (
    [...order.slice(at + 1), ...order.slice(0, Math.max(0, at))].find(
      (id) => !detailOf(state, "hand", id),
    ) ?? HANDED
  );
}

const partsOf = ($, letter) =>
  $.reads.edits[letter.id] ?? detailOf($.props.state, "write", letter.id)?.parts ?? {};
// Keep an edit the page made for the reader, as when their words go along with an answer.
function rewrite($, letter, changed) {
  const parts = Object.fromEntries(
    Object.entries({ ...partsOf($, letter), ...changed }).filter(([, part]) => part),
  );
  return $.run(keep($, "edits", { ...$.reads.edits, [letter.id]: parts }));
}

// What the two of them settled on, which is the point's answer from now on.
function agree($, point, typed) {
  const letter = letterAt($);
  const sides = point.answers
    .filter(([is]) => is !== "settled")
    .map(([, label]) => label);
  const value = likeSides(sides, typed);
  const said = `${saidOf(letter, $.props.state, point, "settled")}: ${value}`;
  return $.run(
    record(
      "answer",
      { point: pointKey(letter, point), is: "settled", value, said },
      said,
    ),
    ShowPart.make({ point: point.id }),
  );
}

const plainWords = (text) =>
  String(text ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/[*_`#]+/g, "")
    .replace(/\s+/g, " ")
    .trim();

const brief = (text, max) => {
  if (!text || text.length <= max) return text;
  const cut = text.slice(0, max);
  const end = Math.max(
    cut.lastIndexOf(". "),
    cut.lastIndexOf("? "),
    cut.lastIndexOf("! "),
  );
  if (end >= max * 0.5) return cut.slice(0, end + 1);
  return `${cut.replace(/\s+\S*$/, "").replace(/[.,;:]+$/, "")}…`;
};

const Threads = UiAtom.share(
  Atom.make((get) => {
    return readThreads(get)
      .threads.filter((thread) => !thread.resolved)
      .map((thread) => {
        const userMsg =
          thread.msgs.find((message) => message.author === "user") ?? thread.msgs[0];
        const agentMsg =
          thread.msgs.findLast((message) => message.author === "agent") ?? null;
        return {
          id: thread.id,
          item: thread.anchor?.item ?? "",
          asking: thread.leading?.next_actor === "user",
          unread: Object.keys(thread.unread ?? {}).length > 0,
          count: thread.msgs.length,
          userTs: userMsg?.ts ?? "",
          userText: plainWords(userMsg?.plainText ?? userMsg?.text ?? ""),
          agentName: agentMsg?.agent ?? "Assistant",
          agentText: plainWords(agentMsg?.plainText ?? agentMsg?.text ?? ""),
        };
      });
  }),
  { name: "Correspondence.threads" },
);

const threadsForLetter = (threads, letter) =>
  (threads ?? []).filter(
    ({ item }) =>
      item === letter.id || item.startsWith(`${letter.id}/`) || letter.byId.has(item),
  );

const Correspondence = Html.component({
  name: "lf-correspondence",
  props: Schema.Struct({
    ...widgetProps,
    post: Schema.optional(InputReading()),
  }),
  model: Model,
  message: Msg,
  reads: {
    at: { provider: CORRESPONDENCE_KEPT.at, select: (_model, props) => props },
    edits: { provider: CORRESPONDENCE_KEPT.edits, select: (_model, props) => props },
    threads: Threads,
    leaf: {
      provider: Leaf,
      optional: true,
      onChange: (ask) =>
        ask?._tag === "Show" ? Msg.Travelled({ id: ask.id, key: ask.key }) : undefined,
      report: (model) => ({ shown: model.shown }),
    },
  },
}).make({
  init: () => ({
    ...shut,
    words: "",
    width: 0,
    shown: null,
  }),
  onPropsChange: (props, previous) => {
    const hands = (state) => Object.keys(state?.hand?.units ?? {}).length;
    return hands(props.state) > hands(previous.state) ? Msg.Landed() : undefined;
  },
  update: {
    Landed: ($) =>
      $.model.landing
        ? $.evolve({ landing: false, fresh: true }).run(
            Stand.make({}),
            HtmlCommand.scrollIntoView(Onward, noop, { block: "nearest" }),
            HtmlCommand.focus(Onward, noop, { preventScroll: true }),
          )
        : $,
    Stood: ($) => $.evolve({ fresh: false }),
    // Enter from the keyboard goes on at once.
    WentOn: ($, { to, hand }) => (hand && $.model.fresh ? $ : went($, to)),
    Arrived: ($, { fine }) => (fine ? $.run(TakeKeys.make({})) : $),
    Went: ($, { to }) => went($, to),
    Moved: ($, { by }) => {
      const current = atOf($.props, $.reads);
      const order = [...orderOf(postOf($.props)), HANDED];
      const at = order.indexOf(current);
      const to = order[Math.min(order.length - 1, Math.max(0, at + by))];
      return to === current ? $ : went($, to);
    },
    Listed: ($) => $.evolve({ listed: !$.model.listed }).run(FromTheTop.make({})),
    Sized: ($, { width }) => (width === $.model.width ? $ : $.evolve({ width })),
    Pointed: ($, { id }) => (id === $.model.pointed ? $ : $.evolve({ pointed: id })),
    Read: ($, { id }) => {
      const letter = letterAt($);
      const reading = id === letter?.today.id ? null : id;
      return $.evolve({ reading, pointed: null }).run(BringLetter.make({}));
    },
    Stepped: ($, { by }) => {
      const letter = letterAt($);
      if (!letter) return $;
      const { messages } = letter;
      const now = messages.findIndex(
        ({ id }) => id === ($.model.reading ?? letter.today.id),
      );
      const to = messages[Math.min(messages.length - 1, Math.max(0, now + by))].id;
      return $.evolve({ reading: to === letter.today.id ? null : to, pointed: null });
    },
    Lit: ($, { point }) => (point === $.model.lit ? $ : $.evolve({ lit: point })),
    Answered: ($, { point: id, is }) => {
      const letter = letterAt($);
      const { state } = $.props;
      const point = pointOf(letter, id);
      const said = saidOf(letter, state, point, is);
      const along = carried(letter, state, partsOf($, letter), point, is);
      const part = replyIn(letter, $.reads.edits, state).find(
        (each) => each.point === point,
      );
      // A point the reader cleared from the reply stays out of it, whatever its answer.
      const now = part.wanted && !part.on ? { text: "", sep: "" } : along;
      const next = (now ? rewrite($, letter, { [`${id}:${is}`]: now }) : $).run(
        record("answer", { point: pointKey(letter, point), is, said }, said),
        ShowPart.make({ point: id }),
      );
      return is === "settled" && point.ask
        ? next.evolve({ fact: id, words: "" }).run(HtmlCommand.focus(FactField, noop))
        : next;
    },
    Raised: ($, { point: id }) => raise($, pointOf(letterAt($), id)),
    RaisedAt: ($, { at }) => {
      const point = letterAt($)?.points[at];
      return point ? raise($, point).evolve({ lit: point.id }) : $;
    },
    Correcting: ($, { fact }) =>
      $.evolve({ fact, words: factOf(letterAt($), $.props.state, fact) }).run(
        HtmlCommand.focus(FactField, noop),
        HtmlCommand.select(FactField, noop),
      ),
    Worded: ($, { value }) => $.evolve({ words: value }),
    // The field was left by a press or a key. A press lands before the page moves.
    Left: ($, { fact, words }) => $.run(AfterPress.make({ fact, words })),
    Corrected: ($, { fact, words }) => {
      const letter = letterAt($);
      const { state } = $.props;
      if (!letter) return $;
      const typed = words.trim();
      const open = $.model.fact === fact;
      const done = open ? $.evolve({ fact: null }) : $;
      if (!typed || typed === factOf(letter, $.props.state, fact)) return done;
      if (pointOf(letter, fact))
        return agree($, pointOf(letter, fact), typed).evolve(
          open ? { fact: null } : {},
        );
      const value = isWhen(letter.facts[fact]) ? asWhen(typed) : typed;
      return done.run(correction(letter, state, fact, value));
    },
    Entered: ($) => {
      const { fact, words } = $.model;
      if (fact === null) return $;
      return $.evolve({ fact: null }).run(
        Command.make("lf-correspondence/Enter", {}, () =>
          Effect.succeed(Msg.Corrected({ fact, words })),
        ).make({}),
        HtmlCommand.focus(FactPress.at(fact), noop, { preventScroll: true }),
      );
    },
    Typed: ($, { value }) => {
      const letter = letterAt($);
      const { state } = $.props;
      const reply = replyIn(letter, $.reads.edits, state);
      if (value === replyText(reply)) return $;
      const mine = rewritten(letter, state, reply, partsOf($, letter), value);
      return $.run(keep($, "edits", { ...$.reads.edits, [letter.id]: mine }));
    },
    TypedAlso: ($, { value }) => {
      const letter = letterAt($);
      const { state } = $.props;
      const { source } = alsoOf(
        letter,
        state,
        partsOf($, letter),
        replyIn(letter, $.reads.edits, state),
      );
      const text = keepFacts(letter, state, source, value);
      return rewrite($, letter, { also: { text, sep: "", from: source } });
    },
    PutBack: ($, { sentence }) => {
      const letter = letterAt($);
      const reply = replyIn(letter, $.reads.edits, $.props.state).filter(
        ({ on }) => on,
      );
      const last = reply.at(-2) ?? reply.at(-1);
      if (!last) return $;
      const { key, source, sep, text } = last;
      return rewrite($, letter, {
        [key]: {
          text: keepFacts(letter, $.props.state, source, `${text} ${sentence}`),
          sep,
        },
      });
    },
    LeftReply: ($) => {
      const letter = letterAt($);
      return letter ? written($, letter) : $;
    },
    // The tab may not come back, so what is still being typed is recorded as it stands, in
    // one act for each letter, since a page on its way out may get no further than that.
    Hidden: ($) =>
      $.run(
        ...Object.entries($.reads.edits).flatMap(([id, parts]) => {
          const letter = postOf($.props)?.byId.get(id);
          if (!letter) return [];
          const reply = replyText(replyIn(letter, $.reads.edits, $.props.state));
          return [
            record(
              "write",
              { letter: id, parts, reply },
              `Edited the reply to ${letter.name}`,
            ),
          ];
        }),
      ),
    Presented: ($) => allWritten($),
    Skipped: ($, { sentence }) => {
      const letter = letterAt($);
      const list = partsOf($, letter).skip?.list ?? [];
      return rewrite($, letter, { skip: { list: [...list, sentence] } });
    },
    Finding: ($) => $.run(HtmlCommand.focus(Find, noop)),
    Sought: ($, { value }) => {
      const letter = letterAt($);
      const found = letter ? foundIn(letter, value) : null;
      const current = $.model.reading ?? letter?.today.id;
      if (found?.size && !found.has(current)) {
        const hit = letter.messages.findLast(({ id }) => found.has(id));
        if (hit)
          return $.evolve({
            find: value,
            reading: hit.id === letter.today.id ? null : hit.id,
            pointed: null,
          });
      }
      return $.evolve({ find: value });
    },
    FoundNext: ($, { by }) => {
      const letter = letterAt($);
      const found = letter ? foundIn(letter, $.model.find) : null;
      if (!found?.size) return $;
      const list = letter.messages.filter(({ id }) => found.has(id));
      const all = letter.messages;
      const now = all.findIndex(
        ({ id }) => id === ($.model.reading ?? letter.today.id),
      );
      const to =
        by > 0
          ? (list.find((each) => all.indexOf(each) > now) ?? list[0])
          : (list.findLast((each) => all.indexOf(each) < now) ?? list.at(-1));
      return $.evolve({
        reading: to.id === letter.today.id ? null : to.id,
        pointed: null,
      });
    },
    Writing: ($) => $.run(HtmlCommand.focus(Field, noop)),
    LeaveWriting: ($) => $.run(HtmlCommand.focus(Main, noop, { preventScroll: true })),
    Handed: ($, { how }) => {
      const letter = letterAt($);
      const { state } = $.props;
      if (!letter || handOf(state, letter)) return $;
      const reply = replyIn(letter, $.reads.edits, state);
      const text = replyText(reply);
      if (how !== "none" && !text.trim()) return $;
      const sends = how !== "none";
      const also = alsoOf(letter, state, partsOf($, letter), reply);
      const said = {
        now: `Send the reply to ${letter.name} now`,
        thursday: `Send the reply to ${letter.name} on Thursday 17 December`,
        none: `No reply to ${letter.name}`,
      }[how];
      return written($, letter)
        .evolve({ reading: null, pointed: null, lit: null, landing: true })
        .run(
          ...($.reads.at === letter.id ? [] : [keep($, "at", letter.id)]),
          record(
            "hand",
            {
              letter: letter.id,
              how,
              said,
              ...(how !== "none" && {
                to: letter.address ?? letter.name,
                text,
                ...(also?.text.trim() && {
                  also: { to: letter.also.address, text: also.text },
                }),
              }),
              calendar: planOf(letter, state, reply, sends).map(
                ({ date, on, at, what }) => ({
                  date,
                  on,
                  at,
                  what,
                }),
              ),
              owing: owingOf(letter, state, reply, sends),
              watch: watchOf(letter, state, reply, sends),
              look: doubtsOf(letter, state, reply, also, sends),
            },
            said,
          ),
          Announce.make({ words: `${said}. Handed over.` }).pipe(Command.asNoop),
        );
    },
    Restored: ($) => {
      const letter = letterAt($);
      const { [letter.id]: _, ...edits } = $.reads.edits;
      const reply = replyText(replyOf(letter, $.props.state, {}));
      return $.run(
        keep($, "edits", edits),
        record(
          "write",
          { letter: letter.id, parts: {}, reply },
          `Went back to the first draft to ${letter.name}`,
        ),
      );
    },
    TookBack: ($) =>
      $.run(
        UndoAction.make({ verb: "hand", unit: atOf($.props, $.reads) }).pipe(
          Command.asNoop,
        ),
        HtmlCommand.focus(Main, noop, { preventScroll: true }),
      ),
    Kept: ($) => {
      const letter = letterAt($);
      const on = !detailOf($.props.state, "keep", letter.id)?.on;
      const said = on
        ? `Keep up with ${letter.name}`
        : `Stop keeping up with ${letter.name}`;
      return $.run(record("keep", { person: letter.id, on, said }, said));
    },
    Brought: ($, { mail }) => {
      const on = !detailOf($.props.state, "bring", mail)?.on;
      const found = leftMailById(postOf($.props), mail);
      if (!found) return $;
      const [name, subject] = found;
      const said = `${on ? "Find our history and add to the letters:" : "Leave in the mailbox:"} “${subject}” from ${name}`;
      return $.run(record("bring", { mail, on, said }, said));
    },
    OpenedThread: ($, { thread }) =>
      $.run(OpenThread.make({ thread }).pipe(Command.asNoop)),
    Travelled: ($, { id, key }) => {
      const post = postOf($.props);
      const letter =
        post?.byId.get(key.split("/")[0]) ??
        post?.letters.find(({ byId }) => byId.has(key));
      if (!letter) return $.evolve({ shown: () => ({ id, at: null }) });
      return went($, letter.id, false).evolve({
        reading: letter.byId.has(key) && key !== letter.today.id ? key : null,
        shown: () => ({ id, at: key }),
      });
    },
  },
  view: (h, model) => {
    const post = postOf(h.props);
    if (!post)
      return renderHost(h, (root) =>
        root.children(
          (h.props.children ?? []).map((child) =>
            child.tag === "lf-icon" ? null : renderSource(h, child),
          ),
        ),
      );
    const at = atOf(h.props, h.reads);
    const letter = post.byId.get(at) ?? null;
    return renderHost(h, (root) =>
      root.onMount(Arrive()).children(
        withKeys(
          h,
          { title: "Letters", rows: rowsOf(h.props.state, model, letter), at: "host" },
          (keys) =>
            h.div
              .ref(Main)
              .class(model.listed ? "desk listed" : "desk")
              // Takes the focus of a press on bare paper, so the letters' keys go on working.
              .attr("tabindex", "-1")
              .children(
                list(h, at, post),
                h.div
                  .key("main")
                  .class("sheet")
                  .children(
                    bar(h, model, post, letter),
                    letter
                      ? person(h, model, letter, post)
                      : at === LEFT
                        ? mailbox(h, post)
                        : at === HANDED
                          ? handedOver(h, post)
                          : yesterdays(h, post, at),
                  ),
              ),
        ),
      ),
    );
  },
});

function raise($, point) {
  const letter = letterAt($);
  if (!point || !letter || handOf($.props.state, letter)) return $;
  const part = replyIn(letter, $.reads.edits, $.props.state).find(
    (each) => each.point === point,
  );
  if (!part.available) return $;
  const on = !part.on;
  const title = fill(letter, $.props.state, point.head);
  const said = on
    ? `Raise with ${letter.name}: ${title}`
    : `Don’t raise with ${letter.name}: ${title}`;
  // One the reader had cleared from the reply comes back as it was.
  const others = replyIn(letter, $.reads.edits, $.props.state).some((each) => each.on);
  const back =
    part.was || !others
      ? { text: part.was ?? part.source, sep: others ? "\n\n" : "" }
      : null;
  const next = on && part.wanted ? rewrite($, letter, { [part.key]: back }) : $;
  return next.run(
    record("mention", { point: pointKey(letter, point), in: on, said }, said),
    ShowPart.make({ point: point.id }),
  );
}

function saidOf(letter, state, point, is) {
  const title = fill(letter, state, point.head);
  const label = point.answers.find(([key]) => key === is)[1];
  const who = `${letter.name}. ${title}:`;
  if (is === "settled") return `${who} settled between the two of you`;
  return `${who} ${label.toLowerCase().replaceAll("kn", "kN")}`;
}

function rowsOf(state, model, letter) {
  const row = (id, title, keys, message, more = {}) => ({
    id: `letters.${id}`,
    title,
    keys,
    message,
    ...more,
  });
  const waiting = Boolean(letter) && !handOf(state, letter);
  return [
    row("next", "Next letter", ["j"], Msg.Moved({ by: 1 }), { travels: true }),
    row("previous", "Previous letter", ["k"], Msg.Moved({ by: -1 }), { travels: true }),
    ...[1, 2, 3].map((n) =>
      row(
        `raise-${n}`,
        `Raise point ${n} in the reply, or leave it out`,
        [String(n)],
        Msg.RaisedAt({ at: n - 1 }),
        {
          when: waiting && Boolean(letter.points[n - 1]),
        },
      ),
    ),
    row("write", "Write in the reply", ["r"], Msg.Writing(), { when: waiting }),
    row("find", "Find in these letters", ["f"], Msg.Finding(), {
      when: Boolean(letter),
    }),
    row("send", "Send the reply now", ["Mod+Enter"], Msg.Handed({ how: "now" }), {
      when: waiting,
    }),
    row(
      "thursday",
      "Send the reply on Thursday",
      ["Mod+Shift+Enter"],
      Msg.Handed({ how: "thursday" }),
      {
        when: waiting,
      },
    ),
    row("back", "Take it back", ["Backspace"], Msg.TookBack(), {
      when: Boolean(letter) && !waiting,
    }),
    row("none", "No reply needed", ["e"], Msg.Handed({ how: "none" }), {
      when: waiting,
    }),
    row("today", "Back to today’s letter", ["Escape"], Msg.Read({ id: null }), {
      when: model.reading !== null,
    }),
  ];
}

// ---- The list ------------------------------------------------------------------------

const settledAll = (post, state) =>
  post.letters.filter((letter) => !handOf(state, letter)).length;

// The page seats Leaf's own button in the list, or in the bar on a phone, off the letters.
const seat = (h, name) => {
  const node = (h.props.children ?? []).find((each) => each.attrs?.class === name);
  return node ? renderSource(h, node) : null;
};

function list(h, at, post) {
  const { state } = h.props;
  const waiting = settledAll(post, state);
  const left = post.left.reduce((sum, [, rows]) => sum + rows.length, 0);
  const row = (to, cls, ...children) =>
    h.button
      .key(to)
      .ref(Row.at(to))
      .class(cls)
      .attr("type", "button")
      .attr("aria-current", at === to ? "true" : undefined)
      .on("click", Msg.Went({ to }))
      .children(children);
  return h.nav
    .key("list")
    .class("list")
    .attr("aria-label", "This morning’s letters")
    .children(
      h.h1
        .key("day")
        .class("day")
        .children(`${weekday(post.today)} ${dayAndMonth(post.today)}`),
      h.p
        .key("lede")
        .class("lede")
        .attr("aria-live", "polite")
        .children(
          waiting === 0
            ? "All handed over"
            : waiting === post.letters.length
              ? `${waiting} letters with a past`
              : `${counted(waiting, "letter")} to go`,
        ),
      seat(h, "list-seat"),
      h.div
        .key("letters")
        .class("letters")
        .children(post.letters.map((letter) => letterRow(h, post, letter, row))),
      h.div
        .key("rest")
        .class("rest")
        .children(
          row(
            HANDED,
            "plain",
            "Handed over",
            h.span.class("n").children(String(post.letters.length - waiting)),
          ),
          row(
            LEFT,
            "plain",
            "Left in the mailbox",
            h.span.class("n").children(String(left)),
          ),
        ),
      post.yesterday.length > 0 &&
        h.section
          .key("yesterday")
          .class("yesterday")
          .children(
            h.h2.children("From yesterday"),
            post.yesterday.map((each) =>
              each.letter
                ? h.button
                    .key(each.id)
                    .class("plain two")
                    .attr("type", "button")
                    .on("click", Msg.Went({ to: each.letter }))
                    .children(
                      h.span.children(each.name),
                      h.span.class("why").children(stateWords[each.state]),
                    )
                : row(
                    each.id,
                    "plain two",
                    h.span.children(each.name),
                    h.span.class("why").children(stateWords[each.state]),
                  ),
            ),
          ),
    );
}
const stateWords = {
  answered: "answered",
  waiting: "no answer yet",
  calendar: "in your calendar",
};

function letterRow(h, post, letter, row) {
  const { state } = h.props;
  const hand = handOf(state, letter);
  const threads = threadsForLetter(h.reads.threads, letter);
  const over = ["done", "dropped", "settled", "wrong"];
  const point = letter.weighed
    .filter(
      (each) =>
        each.short &&
        (inDanger(letter, state, each) ||
          unsaid(letter, state, each) ||
          !over.includes(answerOf(letter, state, each))),
    )
    .sort(
      (a, b) =>
        Boolean(b.careful) - Boolean(a.careful) ||
        Boolean(b.answers.length) - Boolean(a.answers.length),
    )[0];
  const danger = point && inDanger(letter, state, point);
  const asking = threads.some((each) => each.asking);
  const why = hand
    ? `${HOW[hand.how]}${danger ? `. ${point.short}` : ""}`
    : (point?.short ?? "All settled.");
  return row(
    letter.id,
    hand ? "row handed" : "row",
    h.span
      .class("who")
      .children(
        letter.name,
        threads.length
          ? h.i.class(asking ? "spoke asking" : "spoke").attr("aria-hidden", "true")
          : null,
      ),
    strand(h, post, letter, hand),
    h.span
      .class(danger ? "why careful" : "why")
      .children(
        hand && hand.how !== "none" ? symbolSvg(h, "check", "tick") : null,
        fill(letter, state, why ?? ""),
      ),
  );
}

// The whole of a correspondence, small, on the scale every row shares.
function strand(h, post, letter) {
  const width = 50;
  const x = (at) => (((at - post.since) / (post.now - post.since)) * width).toFixed(1);
  const marks = (who, sign) =>
    letter.messages
      .filter(({ kind }) => kind === who)
      .map(
        ({ at, body }) =>
          `M${x(time(at))} 9v${(sign * (1.5 + heightOf(body) * 6)).toFixed(1)}`,
      )
      .join("");
  return h.svg
    .class("strand")
    .attrs({
      viewBox: `0 0 ${width} 18`,
      width: String(width),
      height: "18",
      "aria-hidden": "true",
    })
    .children(
      h.path.class("base").attr("d", `M${x(time(letter.messages[0].at))} 9H${width}`),
      h.path.class("you").attr("d", marks("you", -1)),
      h.path.class("them").attr("d", marks("them", 1)),
    );
}

// On a phone, where the list stands behind the letter.
function bar(h, model, post, letter) {
  const at = letter ? post.letters.indexOf(letter) : -1;
  const turn = (by, name, icon) =>
    h.button
      .key(name)
      .class("turn")
      .attr("type", "button")
      .attr("aria-label", name)
      .prop("disabled", letter ? at + by < 0 : by > 0)
      .on("click", Msg.Moved({ by }))
      .children(symbolSvg(h, icon, "icon"));
  return h.div
    .key("bar")
    .class("bar")
    .children(
      h.button
        .key("all")
        .class("all")
        .attr("type", "button")
        .attr("aria-expanded", String(model.listed))
        .on("click", Msg.Listed())
        .children("All letters"),
      h.span
        .key("place")
        .class("place")
        .children(letter ? `${at + 1} of ${post.letters.length}` : ""),
      turn(-1, "Previous letter", "previous"),
      turn(1, "Next letter", "next"),
      seat(h, "bar-seat"),
    );
}

// ---- The writer ----------------------------------------------------------------------

function person(h, model, letter, post) {
  const { state } = h.props;
  const on = Boolean(detailOf(state, "keep", letter.id)?.on);
  const hand = handOf(state, letter);
  const diary = diaryOf(post, state, (each) => replyIn(each, h.reads.edits, state));
  return h.div
    .key(`person-${letter.id}`)
    .class(hand ? "person handed" : "person")
    .children(
      h.header
        .key("head")
        .class("head")
        .attrs(
          itemMarks(letter.id, null, {
            identity: letter.id,
            label: `About ${letter.name}`,
          }),
        )
        .children(
          h.h2.key("name").children(letter.name),
          h.p
            .key("now")
            .class("now")
            .children(facts(h, model, letter, letter.now ?? "")),
          h.div
            .key("ways")
            .class("ways")
            .children(
              h.p.children(waysOf(letter)),
              h.label
                .class("check")
                .children(
                  h.input.attr("type", "checkbox").checked(on).on("change", Msg.Kept()),
                  "Keep up with",
                ),
            ),
        ),
      past(h, model, letter, post),
      h.div
        .key("letters")
        .class(
          `side-by-side cols-${shapeOf(model).columns}${letter.points.length ? "" : " unmarked"}`,
        )
        .style({ "--mid": `${shapeOf(model).mid}px` })
        .children(
          theirs(h, model, letter, post),
          points(h, model, letter, diary, post),
          yours(h, model, letter, post, diary),
        ),
    );
}

function waysOf({ habits, short, messages, counts, they }) {
  const many = they[0] === "they";
  const he = they[0][0].toUpperCase() + they[0].slice(1);
  const said = [];
  if (habits.greets)
    said.push(
      `${he} ${many ? "write" : "writes"} “${habits.greets}”, usually about ${habits.words} words.`,
    );
  if (habits.unanswered > 2)
    said.push(
      `${he} ${many ? "have" : "has"} written ${habits.unanswered} times since you last did.`,
    );
  else if (habits.theirs && habits.yours)
    said.push(
      habits.theirs === habits.yours
        ? `You both answer in ${habits.theirs}.`.replace(
            "in the same day",
            "the same day",
          )
        : `${he} ${many ? "answer" : "answers"} in ${habits.theirs}, you in ${habits.yours}.`.replaceAll(
            "in the same day",
            "the same day",
          ),
    );
  else if (!habits.theirs) {
    const years = (time(messages.at(-1).at) - time(messages[0].at)) / 31557600000;
    if (Math.round(counts.them / years) === 2)
      said.push(`Two letters a year, June and December.`);
  }
  return said.join(" ");
}

// A field exactly as wide as what it says, so it pushes its neighbours along.
const factField = (h, model, key, label, sides) =>
  h.span
    .key(`f${key}`)
    .class("fact-edit")
    .children(
      h.span
        .attr("aria-hidden", "true")
        .attr("data-lf-gen", "")
        .children(model.words || " "),
      h.input
        .ref(FactField)
        .attrs({
          type: "text",
          name: `fact-${key}`,
          "aria-label": label,
          autocomplete: "off",
          spellcheck: "false",
          list: sides ? h.id("sides") : undefined,
        })
        .value(model.words)
        .on("input", ({ value: words }) => Msg.Worded({ value: words }))
        .on("blur", Msg.Left({ fact: key, words: model.words }))
        .on(
          "keydown",
          ({ key: pressed, composing }) =>
            !composing && (pressed === "Enter" || pressed === "Escape")
              ? Msg.Entered()
              : undefined,
          { preventDefault: true },
        ),
      sides
        ? h.datalist
            .attr("id", h.id("sides"))
            .children(sides.map((side) => h.option.attr("value", side)))
        : null,
    );

/* Words with their facts as presses. A press turns the fact into a field that says what
 * it says, and what the reader makes of it goes wherever the fact stands. */
function facts(h, model, letter, text, over = {}) {
  const { state } = h.props;
  return text
    .split(/(\{\w+\})/)
    .filter(Boolean)
    .map((piece, at) => {
      const key = piece.match(/^\{(\w+)\}$/)?.[1];
      if (!key) return h.span.key(`w${at}`).children(piece);
      const value = over[key] ? asWhen(over[key]) : factOf(letter, state, key);
      if (model.fact === key) return factField(h, model, key, `Correct “${value}”`);
      const was = detailOf(state, "correct", `${letter.id}/${key}`);
      return h.button
        .key(`f${key}`)
        .ref(FactPress.at(key))
        .class(was ? "fact corrected" : "fact")
        .attr("type", "button")
        .attr("data-lf-said", "")
        .attr("aria-label", `${value}. Correct it`)
        .prop("disabled", Boolean(handOf(state, letter)))
        .on("click", Msg.Correcting({ fact: key }))
        .children(
          value,
          isWhen(letter.facts[key]) && doubt(value).length
            ? h.b.children(` (${doubt(value)[0]})`)
            : null,
        );
    });
}

// ---- The line ------------------------------------------------------------------------

const BASE = 64;
const REACH = 38;
const GUTTER = 56;
// Between the letters, and the margin beside the points where their threads run down.
const GAP = 22;
const LANES = 40;
const LANE = 8;
const NUMERAL = 13;

/* The letter, what bears on it and the reply stand side by side where there is room for
 * all three, then with the reply below, then one under another. */
function shapeOf(model) {
  const width = Math.max(300, model.width || 1120);
  if (width < 620) return { width, columns: 1, mid: width, from: 0 };
  if (width < 960) {
    const mid = (width - GAP) / 2;
    return { width, columns: 2, mid, from: mid + GAP };
  }
  const mid = Math.round(Math.min(440, width * 0.32));
  return { width, columns: 3, mid, from: (width - mid) / 2 };
}

// The sentences a thread leads to, down the points: each older than today's letter.
function hung(letter) {
  return letter.points.flatMap((point) => {
    const items = point.lines?.length
      ? point.lines
          .filter(({ message }) => message !== letter.today.id)
          .map((line) => ({ point, line, extra: null }))
      : [{ point, line: null, extra: null }];
    return point.extra ? [...items, { point, line: null, extra: point.extra }] : items;
  });
}
const laneOf = (all, at) => 5 + (all - 1 - at) * LANE;

const whoSaid = (letter, message) =>
  ({ you: "you", them: letter.short, call: "call", met: "meeting" })[message.kind];
const naming = (letter, message) =>
  ({
    you: `You to ${letter.short}`,
    them: letter.name,
    call: "Call",
    met: "Meeting",
  })[message.kind];

// Numerals that would touch share one row clear of their marks, side by side.
function apart(marks, width, crowded) {
  for (const mark of marks)
    if (mark.news) mark.top = BASE - (crowded(mark.x) ? 28 : 10);
  for (const above of [true, false]) {
    const side = marks
      .filter(({ up, news }) => Boolean(up || news) === above)
      .sort((a, b) => a.x - b.x);
    for (let at = 0; at < side.length;) {
      let end = at + 1;
      while (end < side.length && side[end].x - side[end - 1].x < NUMERAL) end++;
      const row = side.slice(at, end);
      const top = (above ? Math.min : Math.max)(...row.map((mark) => mark.top));
      const middle = (row[0].x + row.at(-1).x) / 2;
      const first = Math.min(
        middle - ((row.length - 1) * NUMERAL) / 2,
        width - 8 - (row.length - 1) * NUMERAL,
      );
      row.forEach((mark, place) => {
        mark.top = top;
        mark.at = row.length === 1 ? mark.x : first + place * NUMERAL;
        if (!above) mark.foot = Math.max(mark.foot, top + 5);
      });
      at = end;
    }
  }
}

function past(h, model, letter) {
  const { state } = h.props;
  const { messages } = letter;
  const { width, columns, from: beside } = shapeOf(model);
  const wide = columns > 1;
  const gutter = wide
    ? Math.max(GUTTER, letter.short.length * 8.4 + 10)
    : Math.max(34, letter.short.length * 8 + 12);
  // Room for the last mark's numeral.
  const end = wide ? 6 : 14;
  const from = time(messages[0].at);
  const to = time(letter.today.at);
  const x = (at) =>
    gutter +
    6 +
    (to > from ? (at - from) / (to - from) : 1) * (width - gutter - 6 - end);
  const all = hung(letter);
  const bar = 6 + heightOf(letter.today.body) * REACH;
  const marks = all.map(({ point, line, extra }, at) => {
    const same = {
      point,
      n: letter.points.indexOf(point) + 1,
      red: isCareful(letter, state, point),
      faint: isSettled(letter, state, point) && !isCareful(letter, state, point),
      to: beside + laneOf(all.length, at),
    };
    if (!line)
      return {
        ...same,
        x: x(Math.min(to, time(extra ? extra.when : point.when))),
        news: true,
        foot: BASE + 5,
      };
    const message = letter.byId.get(line.message);
    const reach = 6 + heightOf(message.body) * REACH;
    const up = message.kind === "you";
    return {
      ...same,
      x: x(time(message.at)),
      up,
      top: up
        ? BASE - reach - 5
        : BASE +
          Math.max(reach, wide || x(to) - x(time(message.at)) > 10 ? 0 : bar) +
          13,
      foot: up ? BASE : BASE + reach + 17,
    };
  });
  // On a phone the reader's own strokes, or the words of a silence, may stand where the
  // numeral over a piece of news would.
  apart(
    marks,
    width,
    (at) =>
      !wide &&
      (messages.some(
        ({ kind, at: day }) => kind === "you" && Math.abs(x(time(day)) - at) < 8,
      ) ||
        letter.silences.some((silence) => {
          const half = roomFor(silence, x);
          return (
            silence.whose === "you" &&
            half &&
            Math.abs((x(silence.from) + x(silence.to)) / 2 - at) < half / 2 + 8
          );
        })),
  );
  const turns = levels(marks);
  const floor = BASE + REACH + 24;
  const height = wide ? floor + marks.length * LANE + 4 : BASE + REACH + 20;
  const thread = ({ x: at, to: column, foot }, turn) => {
    const y = floor + turn * LANE;
    const by = Math.min(5, Math.abs(column - at) / 2);
    const way = column < at ? -1 : 1;
    return by < 1
      ? `M${at} ${foot}V${height}`
      : `M${at} ${foot}V${y - by}q0 ${by} ${way * by} ${by}H${column - way * by}q${way * by} 0 ${way * by} ${by}V${height}`;
  };
  const now = model.pointed ?? model.reading;
  const about = now ? letter.byId.get(now) : null;
  const pressed = model.reading ?? letter.today.id;
  const step = (id, title, key, by, more) => ({
    id: `line.${id}`,
    title,
    keys: [key],
    repeat: true,
    message: Msg.Stepped({ by }),
    ...more,
  });
  const n = messages.length;
  const found = foundIn(letter, model.find);
  return h.section
    .key("past")
    .class("past")
    .attr("aria-label", `Everything between you and ${letter.name}`)
    .children(
      h.div
        .key("over")
        .class("over")
        .children(
          h.p
            .key("caption")
            .class("caption")
            .attr("aria-live", "polite")
            .children(
              found ? `Found in ${found.size} of ${n}${about ? ". " : ""}` : null,
              about
                ? [
                    h.b.children(longDate(about.at)),
                    `, ${whoSaid(letter, about)}. `,
                    h.i.children(about.subject),
                    about.kind === "you" || about.kind === "them"
                      ? null
                      : `. ${about.body}`,
                  ]
                : found
                  ? null
                  : tallyOf(letter),
            ),
          h.input
            .key("find")
            .ref(Find)
            .class("find")
            .attrs({
              type: "search",
              name: "find",
              placeholder: "Find in these letters",
              "aria-label": `Find in the letters with ${letter.name}`,
              autocomplete: "off",
              spellcheck: "false",
            })
            .value(model.find)
            .on("input", ({ value }) => Msg.Sought({ value }))
            .on(
              "keydown",
              ({ key, shift, composing }) =>
                composing
                  ? undefined
                  : key === "Enter"
                    ? Msg.FoundNext({ by: shift ? 1 : -1 })
                    : key === "Escape"
                      ? Msg.LeaveWriting()
                      : undefined,
              { preventDefault: true },
            ),
        ),
      withKeys(
        h,
        {
          title: "On the line",
          rows: [
            step("earlier", "Earlier letter", "ArrowLeft", -1),
            step("later", "Later letter", "ArrowRight", 1),
            step("first", "First letter", "Home", -n),
            step("last", "Today’s letter", "End", n),
          ],
        },
        (keys) =>
          keys
            .scope(h.div)
            .key("line")
            .class("line")
            .attrs({
              tabindex: "0",
              role: "slider",
              "aria-label": `Letters, calls and meetings with ${letter.name}`,
              "aria-valuemin": "1",
              "aria-valuemax": String(n),
              "aria-valuenow": String(
                messages.findIndex(({ id }) => id === pressed) + 1,
              ),
              "aria-valuetext": spoken(letter, letter.byId.get(pressed)),
              "data-base": String(BASE),
            })
            .style({ height: `${height}px` })
            .onMount(Line())
            .children(
              h.svg
                .onMount(Sizes())
                .attrs({ width: "100%", height: String(height), "aria-hidden": "true" })
                .children(
                  ticks(from, to)
                    .map(({ at, words, year }) => [
                      h.path
                        .key(`t${at}`)
                        .class("year")
                        .attr("d", `M${x(at).toFixed(1)} 18V${BASE + REACH + 4}`),
                      h.svgText
                        .key(`y${at}`)
                        .class(year ? "when" : "when month")
                        .attrs({
                          x: x(at).toFixed(1),
                          y: "13",
                          "text-anchor": x(at) < 24 ? "start" : "middle",
                        })
                        .children(words),
                    ])
                    .flat(),
                  [
                    h.svgText
                      .key("you")
                      .class("side you")
                      .attrs({ x: "0", y: String(BASE - 12) })
                      .children("You"),
                    h.svgText
                      .key("them")
                      .class("side")
                      .attrs({ x: "0", y: String(BASE + 22) })
                      .children(letter.short),
                  ],
                  h.path
                    .key("base")
                    .class("base")
                    .attr("d", `M${gutter} ${BASE}H${width}`),
                  letter.silences.map((silence) => quiet(h, silence, x)),
                  wide
                    ? marks.map((mark, at) =>
                        h.path
                          .key(`thread${at}`)
                          .class(
                            `thread${mark.red ? " careful" : ""}${mark.faint ? " faint" : ""}${model.lit === mark.point.id ? " lit" : ""}`,
                          )
                          .attr("d", thread(mark, turns[at])),
                      )
                    : null,
                  messages.map((message) =>
                    stroke(
                      h,
                      message,
                      x(time(message.at)),
                      message.id === pressed,
                      message.id === model.pointed,
                      found && !found.has(message.id),
                    ),
                  ),
                  marks.map((mark, at) =>
                    mark.news
                      ? h.path
                          .key(`news${at}`)
                          .class(mark.red ? "news careful" : "news")
                          .attr("d", `M${mark.x} ${BASE - 5}l5 5l-5 5l-5 -5z`)
                      : null,
                  ),
                  marks.map((mark, at) =>
                    h.svgText
                      .key(`n${at}`)
                      .class(mark.red ? "numeral careful" : "numeral")
                      .attrs({
                        x: String(mark.at),
                        y: String(mark.top),
                        "text-anchor": "middle",
                      })
                      .children(String(mark.n)),
                  ),
                ),
            ),
      ),
    );
}

function tallyOf({ counts, short, messages }) {
  const said = [
    `${counts.them} from ${short}, ${counts.you} from you`,
    counts.call ? counted(counts.call, "call") : null,
    counts.met ? counted(counts.met, "meeting") : null,
  ].filter(Boolean);
  const date = new Date(time(messages[0].at));
  const month = longDate(messages[0].at).split(" ")[1];
  return `${said.join(", ")}, since ${month} ${date.getUTCFullYear()}`;
}

const spoken = (letter, message) =>
  `${longDate(message.at)}, ${naming(letter, message)}: ${message.subject}`;

// How long nobody wrote, on the side of whoever it was that didn't.
function quiet(h, { from, to, whose }, x) {
  if (!roomFor({ from, to }, x)) return null;
  return h.svgText
    .key(`q${from}`)
    .class(`quiet ${whose}`)
    .attrs({
      x: ((x(from) + x(to)) / 2).toFixed(1),
      y: String(whose === "you" ? BASE - 9 : BASE + 17),
      "text-anchor": "middle",
    })
    .children(stretch(to - from));
}
// The width a silence is written in, or 0 where the line has no room for it.
function roomFor({ from, to }, x) {
  const words = stretch(to - from).length * 6.6;
  return x(to) - x(from) < words + 6 ? 0 : words;
}

function stroke(h, { id, kind, body }, at, pressed, pointed, missed) {
  const cls = `${kind}${pressed ? " pressed" : ""}${pointed ? " pointed" : ""}${missed ? " missed" : ""}`;
  const data = { "data-message": id, "data-x": at.toFixed(1) };
  if (kind === "call" || kind === "met")
    return h.circle
      .key(id)
      .class(cls)
      .attrs({
        ...data,
        cx: at.toFixed(1),
        cy: String(BASE),
        r: kind === "met" ? "4.5" : "3.5",
      });
  const reach = 6 + heightOf(body) * REACH;
  return h.path
    .key(id)
    .class(cls)
    .attrs({
      ...data,
      "data-side": kind,
      d: `M${at.toFixed(1)} ${BASE}v${(kind === "you" ? -reach : reach).toFixed(1)}`,
    });
}

// ---- The points ----------------------------------------------------------------------

function points(h, model, letter, diary, post) {
  return h.section
    .key("points")
    .class("points")
    .attr("aria-label", "What bears on today’s letter")
    .children(
      letter.points.map((point, at) =>
        pointView(h, model, letter, point, at + 1, diary, post),
      ),
    );
}

const isSettled = (letter, state, point) =>
  !open(letter, state, point) &&
  (answered(letter, state, point) || Boolean(handOf(state, letter)));
// One point in a morning's letters may be marked as the one to answer with most care.
const isCareful = inDanger;

function exchanges(h, threads, datum, todayIso = "") {
  const list = (threads ?? []).filter((each) => each.item === datum);
  if (!list.length) return null;
  const sameDayAsPost = (ts) =>
    Boolean(ts && todayIso && ts.slice(0, 10) === todayIso.slice(0, 10));
  return h.div
    .key(`exchanges-${datum}`)
    .class("exchanges")
    .children(
      list.map((thread) =>
        h.button
          .key(thread.id)
          .class(thread.asking ? "exchange asking" : "exchange")
          .attr("type", "button")
          .on("click", Msg.OpenedThread({ thread: thread.id }))
          .children(
            thread.userText
              ? h.span
                  .class("who-said")
                  .children(
                    sameDayAsPost(thread.userTs)
                      ? `You, ${clock(thread.userTs)}`
                      : "You",
                  )
              : null,
            thread.userText
              ? h.span.class("you-said").children(`“${brief(thread.userText, 120)}”`)
              : null,
            h.span
              .class("agent-did")
              .children(
                thread.agentText
                  ? h.b.key("agent").children(`${thread.agentName}: `)
                  : null,
                thread.agentText ? brief(thread.agentText, 130) : "Waiting for reply",
                " ",
                h.span.class("more").children(thread.asking ? "Reply ›" : "Read ›"),
              ),
          ),
      ),
    );
}

function pointView(h, model, letter, point, n, diary, post) {
  const { state } = h.props;
  const key = pointKey(letter, point);
  const now = answerOf(letter, state, point);
  const said = answered(letter, state, point);
  const hand = handOf(state, letter);
  const part = replyIn(letter, h.reads.edits, state).find(
    (each) => each.point === point,
  );
  const title = fill(letter, state, point.head);
  const wide = shapeOf(model).columns > 1;
  const all = hung(letter);
  const cls = [
    "point",
    isCareful(letter, state, point) && "careful",
    isSettled(letter, state, point) && "settled",
    model.lit === point.id && "lit",
  ];
  const lane = (line, extra = null) => {
    const at = all.findIndex(
      (each) => each.point === point && each.line === line && each.extra === extra,
    );
    return wide && at >= 0
      ? h.i.class("lane").style({ "--lane": `${LANES - laneOf(all.length, at)}px` })
      : null;
  };
  // Beside today's letter, its own sentence is there to read under the same numeral.
  const lines = (point.lines ?? []).filter(
    ({ message }) => !wide || message !== letter.today.id,
  );
  const able = !hand && part.available;
  const dueShown =
    point.due && Boolean(point.cal?.[now]?.on?.includes(`{${point.due}}`));
  return h.article
    .key(point.id)
    .class(cls.filter(Boolean).join(" "))
    .attrs(itemMarks(key, null, { identity: key, label: `${letter.name}: ${title}` }))
    .on("pointerenter", Msg.Lit({ point: point.id }))
    .on("pointerleave", Msg.Lit({ point: null }))
    .children(
      lines.map((line) => {
        const message = letter.byId.get(line.message);
        const side = "abc"[point.lines.indexOf(line)];
        const crossed =
          point.kind === "clash" && said && now !== side && now !== "settled";
        return h.figure
          .key(line.quote)
          .class(`line-said ${message.kind}${crossed ? " crossed" : ""}`)
          .children(
            lane(line),
            h.figcaption.children(
              h.button
                .class("when")
                .attr("type", "button")
                .attr(
                  "aria-pressed",
                  String((model.reading ?? letter.today.id) === message.id),
                )
                .on("click", Msg.Read({ id: message.id }))
                .children(
                  message === letter.today ? "Today" : longDate(message.at),
                  h.span.children(`, ${whoSaid(letter, message)}`),
                ),
            ),
            h.blockquote.children(`“${line.quote}”`),
          );
      }),
      point.extra
        ? h.figure
            .key("extra")
            .class("line-said notice")
            .children(
              lane(null, point.extra),
              h.figcaption.children(h.span.class("when").children(point.extra.source)),
              h.blockquote.children(point.extra.words),
            )
        : null,
      point.lines?.length
        ? null
        : h.figure
            .key("notice")
            .class("line-said notice")
            .children(
              lane(null),
              h.figcaption.children(h.span.class("when").children(point.source)),
              h.blockquote.children(point.words),
            ),
      // Only the numeral toggles the point, so drag-selecting the heading or pressing a
      // fact inside it never raises or lowers the point by accident.
      h.div
        .key("title")
        .class("title still")
        .children(
          h.button
            .class(part.on ? "numeral raised" : "numeral")
            .attr("type", "button")
            .attr("aria-pressed", String(part.on))
            .attr("aria-label", `${n}. Raise in the reply: ${title}`)
            .attr(
              "title",
              part.on ? "Leave it out of the reply" : "Raise it in the reply",
            )
            .prop("disabled", !able)
            .on("click", Msg.Raised({ point: point.id }))
            .children(String(n)),
          h.div
            .class("title-words")
            .children(
              point.was ? h.del.key("was").class("was").children(point.was) : null,
              h.h3.children(facts(h, model, letter, point.head)),
            ),
        ),
      h.p
        .key("aside")
        .class(point.due && !dueShown ? "aside gone" : "aside")
        .children(asideOf(h, model, letter, point, now, diary)),
      point.answers.length
        ? h.div
            .key("answers")
            .class("answers")
            .attr("role", "group")
            .attr("aria-label", title)
            .children(
              point.answers.map(([is, words]) =>
                h.button
                  .key(is)
                  .class(is === now ? (said ? "answer on" : "answer leans") : "answer")
                  .attr("type", "button")
                  .attr("aria-pressed", String(is === now))
                  .prop("disabled", Boolean(hand))
                  .on("click", Msg.Answered({ point: point.id, is }))
                  .children(words),
              ),
            )
        : null,
      point.ask && now === "settled"
        ? settledOn(h, model, letter, point, Boolean(hand))
        : null,
      exchanges(h, h.reads.threads, key, post.today),
    );
}

/* What the two of them settled on: asked for as soon as the reader says that they have,
 * with the sides to choose from in the field's own list. */
function settledOn(h, model, letter, point, still) {
  const value = factOf(letter, h.props.state, point.id);
  return h.div
    .key("settled-on")
    .class("settled-on")
    .children(
      h.p.key("on").children(
        value || model.fact === point.id ? "Agreed: " : null,
        model.fact === point.id
          ? factField(
              h,
              model,
              point.id,
              "What did you settle on?",
              point.answers.filter(([is]) => is !== "settled").map(([, side]) => side),
            )
          : h.button
              .key("press")
              .ref(FactPress.at(point.id))
              .class(value ? "fact corrected" : "fact")
              .attr("type", "button")
              .prop("disabled", still)
              .on("click", Msg.Correcting({ fact: point.id }))
              .children(value || "On what?"),
      ),
    );
}

const SURE = { certain: "Certain.", likely: "Likely.", unsure: "Not sure." };

// What else a day holds, wherever a promise for that day stands.
function sameDay(diary, letter, on, what = null) {
  const others = diary.filter(
    (entry) =>
      entry.date &&
      entry.on === on &&
      !(entry.letter === letter.id && (what === null || entry.what === what)),
  );
  return others.length
    ? ` Also that day: ${others.map((entry) => entry.what).join("; ")}.`
    : "";
}

// What the reader needs beside a point's title: how sure it is, or the count behind it.
function asideOf(h, model, letter, point, now, diary) {
  if (point.sure) return `${SURE[point.sure]} ${point.why}`;
  if (point.kind === "pattern") {
    const { slips } = letter;
    const late = slips.map((slip) => slip.late);
    return `${letter.they[2][0].toUpperCase()}${letter.they[2].slice(1)} last ${late.length} dates on site each came in ${late[0]} days late.`;
  }
  if (point.note) return point.note;
  if (point.due) {
    const typed = retyped(
      letter,
      h.props.state,
      replyIn(letter, h.reads.edits, h.props.state),
    ).over;
    if (typed[point.due] === null) return "";
    const day = asDay(typed[point.due] ?? factOf(letter, h.props.state, point.due));
    const wasDate =
      !typed[point.due] &&
      !detailOf(h.props.state, "correct", `${letter.id}/${point.due}`) &&
      letter.wasFacts?.[point.due];
    const prompt = point.dueSay ?? "Promise it for {due}.";
    return [
      wasDate
        ? h.span
            .key("was-due")
            .children("Promise it for ", h.del.class("was").children(wasDate), " ")
        : null,
      ...facts(h, model, letter, wasDate ? "{due}." : prompt, typed),
      h.span.key("same-day").children(sameDay(diary, letter, day)),
    ];
  }
  return "";
}

// ---- The two letters -----------------------------------------------------------------

// Whether the reader has said that another sentence stands in this one's place.
function strikes(letter, state, point, message, quote) {
  if (point.kind !== "clash" || !answered(letter, state, point)) return false;
  const at = point.lines.findIndex(
    (line) => line.message === message.id && line.quote === quote,
  );
  const now = answerOf(letter, state, point);
  return at >= 0 && now !== "settled" && now !== "abc"[at];
}

/* A letter's paragraphs, with the sentences a point quotes underlined and numbered. */
function body(h, model, letter, message) {
  const marks = letter.points.flatMap((point, at) =>
    [...(point.lines ?? []), ...(point.today ? [point.today] : [])]
      .filter((line) => line.message === message.id)
      .map(({ quote }) => ({ quote, point, n: at + 1 })),
  );
  const sought = model.find.trim().replaceAll("'", "’");
  const lit = (text) => {
    if (!sought) return [text];
    const pieces = [];
    let place = 0;
    for (let at; (at = text.toLowerCase().indexOf(sought.toLowerCase(), place)) >= 0;) {
      pieces.push(
        text.slice(place, at),
        h.mark
          .key(`found-${at}`)
          .class("found")
          .children(text.slice(at, at + sought.length)),
      );
      place = at + sought.length;
    }
    return [...pieces, text.slice(place)];
  };
  const within = (text) => {
    const found = marks
      .map((mark) => ({ ...mark, at: text.indexOf(mark.quote) }))
      .filter(({ at }) => at >= 0)
      .sort((a, b) => a.at - b.at);
    if (!found.length) return lit(text).filter((piece) => piece !== "");
    const pieces = [];
    let place = 0;
    for (const { quote, point, n, at } of found) {
      if (at < place) continue;
      pieces.push(
        text.slice(place, at),
        h.mark
          .key(`${point.id}-${at}`)
          .class(
            `${isCareful(letter, h.props.state, point) ? "careful" : ""}${model.lit === point.id ? " lit" : ""}${strikes(letter, h.props.state, point, message, quote) ? " crossed" : ""}`,
          )
          .on("pointerenter", Msg.Lit({ point: point.id }))
          .on("pointerleave", Msg.Lit({ point: null }))
          .children(
            // The numeral keeps the last word with it at the end of a line.
            quote.slice(0, quote.lastIndexOf(" ") + 1),
            h.span
              .class("last")
              .children(
                quote.slice(quote.lastIndexOf(" ") + 1),
                h.span.class("numeral").attr("data-lf-gen", "").children(String(n)),
              ),
          ),
      );
      place = at + quote.length;
    }
    pieces.push(text.slice(place));
    return pieces.filter((piece) => piece !== "");
  };
  return message.body
    .split("\n\n")
    .map((paragraph, at) => h.p.key(`${message.id}-${at}`).children(within(paragraph)));
}

function theirs(h, model, letter, post) {
  const message = letter.byId.get(model.reading) ?? letter.today;
  const today = message === letter.today;
  const at = letter.messages.indexOf(message);
  const turn = (by, name, icon) =>
    h.button
      .key(name)
      .class("turn")
      .attr("type", "button")
      .attr("aria-label", name)
      .prop("disabled", at + by < 0 || at + by >= letter.messages.length)
      .on("click", Msg.Stepped({ by }))
      .children(symbolSvg(h, icon, "icon"));
  const kind = { you: "yours", them: "his", call: "note", met: "note" }[message.kind];
  return h.article
    .key("theirs")
    .ref(Letter)
    .class(`letter ${kind}`)
    .attrs(
      itemMarks(message.id, null, {
        identity: message.id,
        label: spoken(letter, message),
      }),
    )
    .children(
      h.header.key("top").children(
        h.p
          .class("post")
          .children(
            today
              ? `${weekday(message.at)} ${dayAndMonth(message.at)}, ${clock(message.at)}`
              : longDate(message.at),
            message.kind === "you"
              ? h.span.children(message.agent ? ", sent for you" : ", from you")
              : null,
          ),
        h.div.class("turns").children(
          today
            ? null
            : h.button
                .key("back")
                .class("quiet-press")
                .attr("type", "button")
                .on("click", Msg.Read({ id: null }))
                .children("Back to today’s"),
          turn(-1, "Earlier letter", "previous"),
          turn(1, "Later letter", "next"),
        ),
      ),
      h.h3.key("subject").children(message.subject),
      h.div
        .key(`body-${message.id}`)
        .class("body")
        .children(body(h, model, letter, message)),
      exchanges(h, h.reads.threads, message.id, post.today),
    );
}

function yours(h, model, letter, post, diary) {
  const { state } = h.props;
  const hand = handOf(state, letter);
  const reply = replyIn(letter, h.reads.edits, state);
  const text = replyText(reply);
  const parts =
    h.reads.edits[letter.id] ?? detailOf(state, "write", letter.id)?.parts ?? {};
  const changed = Object.keys(parts).length > 0;
  const also = alsoOf(letter, state, parts, reply);
  const look = doubtsOf(letter, state, reply, also);
  const behind = leftBehind(letter, state, parts, reply);
  const { over: typed } = retyped(letter, state, reply);
  const key = `${letter.id}/reply`;
  const marks = itemMarks(key, null, {
    identity: key,
    label: `Your reply to ${letter.name}`,
  });
  if (hand) return handed(h, letter, hand, post, marks);
  const press = (how, cls, words) =>
    h.button
      .key(how)
      .class(cls)
      .attr("type", "button")
      .prop("disabled", how !== "none" && !text.trim())
      .on("click", Msg.Handed({ how }))
      .children(words);
  return h.article
    .key("yours")
    .class("letter yours reply")
    .attrs(marks)
    .children(
      h.header
        .key("top")
        .children(
          h.p
            .class("post")
            .children(
              `To ${letter.address ?? letter.name}`,
              also ? ` and ${letter.also.address}` : null,
            ),
        ),
      h.div
        .key("acts")
        .class("acts")
        .children(
          press("now", "press main", also ? "Send both" : "Send now"),
          press("thursday", "press", "Send Thursday"),
          press("none", "quiet-press", "No reply"),
        ),
      h.div
        .key("pane")
        .class("pane")
        .pipe(asReadingRegion({ name: "reply" }))
        .children(
          writing(h, {
            key: "field",
            ref: Field,
            text,
            label: `Your reply to ${letter.name}`,
            typed: (value) => Msg.Typed({ value }),
            copy: reply
              .filter((part) => part.on)
              .map((part) =>
                h.span
                  .key(part.key)
                  .class(
                    part.point && model.lit === part.point.id ? "part lit" : "part",
                  )
                  .attr("data-part", part.point?.id)
                  .children(
                    part.sep,
                    part.point
                      ? h.i
                          .class(
                            isCareful(letter, state, part.point)
                              ? "numeral careful"
                              : "numeral",
                          )
                          .children(String(letter.points.indexOf(part.point) + 1))
                      : null,
                    h.span.children(part.text),
                  ),
              ),
          }),
          also === null
            ? null
            : h.section
                .key("also")
                .class("also")
                .children(
                  h.p.class("post").children(`And to ${letter.also.address}`),
                  writing(h, {
                    key: "also-field",
                    text: also.text,
                    label: `Your letter to ${letter.also.name}`,
                    typed: (value) => Msg.TypedAlso({ value }),
                    copy: also.text,
                  }),
                ),
          h.div
            .key("after")
            .class("after")
            .children(
              behind.length
                ? h.section
                    .key("behind")
                    .class("order")
                    .children(
                      h.h4.children("You had also written"),
                      h.ul.children(
                        behind.map((sentence) =>
                          h.li
                            .key(sentence)
                            .children(
                              h.span.class("said").children(sentence),
                              " ",
                              h.button
                                .class("quiet-press")
                                .attr("type", "button")
                                .on("click", Msg.PutBack({ sentence }))
                                .children("Put it back"),
                            ),
                        ),
                      ),
                    )
                : null,
              exchanges(h, h.reads.threads, key, post.today),
              lines(
                h,
                "For your calendar",
                byDate(planOf(letter, state, reply))
                  // One sentence that offers two days is said once.
                  .filter(
                    ({ what }, at, all) =>
                      all.findIndex((one) => one.what === what) === at,
                  )
                  .map((plan) => {
                    const words = sayPlan(plan);
                    const own = words.endsWith("”");
                    const editable =
                      !own && plan.fact && letter.facts[plan.fact] !== undefined;
                    const wasDate =
                      editable &&
                      !typed[plan.fact] &&
                      !detailOf(state, "correct", `${letter.id}/${plan.fact}`) &&
                      letter.wasFacts?.[plan.fact];
                    return h.span.children(
                      editable
                        ? h.span
                            .key(`plan-${plan.fact}`)
                            .children(
                              `${plan.what}: `,
                              wasDate
                                ? h.del.key("was").class("was").children(wasDate)
                                : null,
                              wasDate ? " " : null,
                              h.span
                                .key("fact")
                                .children(
                                  facts(h, model, letter, `{${plan.fact}}`, typed),
                                ),
                              ".",
                            )
                        : own
                          ? words
                          : `${words}.`,
                      sameDay(diary, letter, plan.on, plan.what),
                      own ? " " : null,
                      own
                        ? h.button
                            .key("leave-out")
                            .class("quiet-press")
                            .attr("type", "button")
                            .on(
                              "click",
                              Msg.Skipped({
                                sentence: words.slice(words.indexOf("“") + 1, -1),
                              }),
                            )
                            .children("Leave it out")
                        : null,
                    );
                  }),
              ),
              lines(h, "Still owed, with no date", owingOf(letter, state, reply)),
              lines(h, "To watch for", watchOf(letter, state, reply)),
              changed
                ? h.button
                    .key("first")
                    .class("quiet-press")
                    .attr("type", "button")
                    .on("click", Msg.Restored())
                    .children("Back to the first draft")
                : null,
            ),
        ),
      // Beside the presses that send, however long the reply is.
      h.div
        .key("look")
        .class("look")
        .children(lookAgain(h, look, warningsOf(letter, state, reply))),
    );
}

/* A text field over a copy of its words, which gives it its height and draws what stands
 * beside them. */
const writing = (h, { key, ref, text, label, typed, copy }) => {
  const field = ref ? h.textarea.ref(ref) : h.textarea;
  return h.div
    .key(key)
    .class("field")
    .children(
      h.div
        .class("copy")
        .attr("aria-hidden", "true")
        .attr("data-lf-gen", "")
        .children(copy, " "),
      field
        .attrs({
          name: key === "field" ? "reply" : key,
          "aria-label": label,
          spellcheck: "true",
        })
        .value(text)
        .on("input", ({ value }) => typed(value))
        .on("blur", Msg.LeftReply())
        .on(
          "keydown",
          ({ key: pressed, ctrl, meta, shift }) =>
            pressed === "Escape"
              ? Msg.LeaveWriting()
              : pressed === "Enter" && (ctrl || meta)
                ? Msg.Handed({ how: shift ? "thursday" : "now" })
                : undefined,
          { preventDefault: true },
        ),
    );
};

const lookAgain = (h, look, warnings) =>
  look?.length
    ? h.section
        .key("look-again")
        .class("order")
        .children(
          h.h4.children("Look again"),
          h.ul.children(
            [...new Set(look)].map((words) =>
              h.li
                .key(words)
                .class(warnings.some((each) => words.endsWith(each)) ? "careful" : "")
                .children(words),
            ),
          ),
        )
    : null;

const lines = (h, title, rows) =>
  rows?.length
    ? h.section
        .key(title)
        .class("order")
        .children(
          h.h4.children(title),
          h.ul.children(
            [...new Set(rows)].map((row, at) => h.li.key(String(at)).children(row)),
          ),
        )
    : null;

const GOES = {
  now: "Handed over to go now. Not sent yet.",
  thursday: "Handed over to go on Thursday 17 December",
  none: "No reply",
};

function handed(h, letter, hand, post, marks) {
  const next = onward(post, { ...h.props.state }, letter.id);
  return h.article
    .key("handed")
    .class("letter yours handed-over")
    .attrs(marks)
    .children(
      h.header.key("top").children(h.p.class("post stands").children(GOES[hand.how])),
      h.div
        .key("acts")
        .class("acts")
        .children(
          h.button
            .key("next")
            .ref(Onward)
            .class("press main")
            .attr("type", "button")
            .on("click", ({ x, y }) =>
              Msg.WentOn({ to: next, hand: x !== 0 || y !== 0 }),
            )
            .children(
              next === HANDED
                ? "See the morning’s work"
                : `Next: ${post.byId.get(next).name}`,
            ),
          h.button
            .key("back")
            .class("quiet-press")
            .attr("type", "button")
            .on("click", Msg.TookBack())
            .children("Take it back"),
        ),
      hand.text ? h.div.key("text").class("body sent").children(hand.text) : null,
      hand.also
        ? h.section
            .key("also")
            .class("also")
            .children(
              h.p.class("post").children(`And to ${hand.also.to}`),
              h.div.class("body sent").children(hand.also.text),
            )
        : null,
      lookAgain(h, hand.look, warningsOf(letter, h.props.state, [], false)),
      exchanges(h, h.reads.threads, `${letter.id}/reply`, post.today),
      lines(h, "For your calendar", hand.calendar.map(sayPlan)),
      lines(h, "Still owed, with no date", hand.owing),
      lines(h, "To watch for", hand.watch),
    );
}

// ---- The other pages -----------------------------------------------------------------

function handedOver(h, post) {
  const { state } = h.props;
  const hands = post.letters
    .map((letter) => ({ letter, hand: handOf(state, letter) }))
    .filter(({ hand }) => hand);
  const waiting = post.letters.length - hands.length;
  const goes = (how) =>
    hands
      .filter(({ hand }) => hand.how === how)
      .map(({ letter, hand }) =>
        hand.also ? `${letter.name}, and ${letter.also.name}` : letter.name,
      );
  const all = (field) => hands.flatMap(({ hand }) => hand[field] ?? []);
  // What was settled or put right, but for the dates, which the calendar shows,
  // and mail requests the agent has already pulled out of Left in the mailbox.
  const learnt = ["answer", "correct", "keep", "bring"].flatMap((verb) =>
    Object.values(state?.[verb]?.units ?? {})
      .map(({ detail }) => detail)
      .filter(({ on, value, mail }) =>
        verb === "answer" || verb === "correct"
          ? value && !isWhen(asWhen(value))
          : verb === "bring"
            ? on && Boolean(leftMailById(post, mail))
            : on,
      )
      .map(({ said }) => said),
  );
  return h.section
    .key(HANDED)
    .class("page")
    .children(
      h.h2.children(
        waiting
          ? hands.length
            ? "Handed over so far"
            : "Nothing handed over yet"
          : "That’s the morning’s letters",
      ),
      h.div.class("orders").children(
        h.div.children(
          lines(h, "To go now, not sent yet", goes("now")),
          lines(h, "To go on Thursday 17 December", goes("thursday")),
          lines(h, "No reply", goes("none")),
          lines(h, "To watch for", all("watch")),
        ),
        h.div.children(
          lookAgain(
            h,

            hands.flatMap(({ letter, hand }) =>
              (hand.look ?? []).map((words) =>
                words.startsWith(letter.short) ? words : `${letter.name}. ${words}`,
              ),
            ),
            hands.flatMap(({ letter }) => warningsOf(letter, state, [], false)),
          ),
          days(h, post, all("calendar")),
          lines(h, "Still owed, with no date", all("owing")),
          lines(h, "To remember", learnt),
        ),
      ),
      waiting
        ? h.button
            .key("on")
            .class("press main")
            .attr("type", "button")
            .on("click", Msg.Went({ to: onward(post, state, HANDED) }))
            .children(`${counted(waiting, "letter")} to go`)
        : null,
    );
}

// The days the letters put something in, each with whatever it held already.
function days(h, post, plans) {
  const entries = byDate([...plans, ...diaryOf({ ...post, letters: [] }, null)]);
  const on = [...new Set(entries.map((entry) => entry.on))];
  if (!plans.length) return null;
  return h.section
    .key("days")
    .class("order days")
    .children(
      h.h4.children("For your calendar"),
      h.dl.children(
        on.flatMap((day) => [
          h.dt.key(`on ${day}`).children(day || "Soon"),
          h.dd.key(day).children(
            entries
              .filter((entry) => entry.on === day)
              .map(({ at, what, was }) =>
                h.p
                  .key(what)
                  .class(was ? "was" : "")
                  .children(
                    at ? `${at[0].toUpperCase()}${at.slice(1)}: ${what}` : what,
                  ),
              ),
          ),
        ]),
      ),
    );
}

function mailbox(h, post) {
  const { state } = h.props;
  return h.section
    .key(LEFT)
    .class("page")
    .children(
      h.h2.children(
        `${post.left.reduce((sum, [, rows]) => sum + rows.length, 0)} left in the mailbox`,
      ),
      h.div.class("boxes").children(
        post.left.map(([reason, rows, offer], group) =>
          h.section.key(reason).children(
            h.h3.children(reason, h.span.class("n").children(String(rows.length))),
            h.ul.children(
              rows.map(([name, subject, body]) => {
                const mail = mailKey(name, subject);
                const on = Boolean(detailOf(state, "bring", mail)?.on);
                return h.li
                  .key(mail)
                  .attrs(
                    itemMarks(mail, null, {
                      identity: mail,
                      label: `${name}: ${subject}`,
                    }),
                  )
                  .children(
                    h.span.class("from").children(name),
                    h.details
                      .class("subject")
                      .attr("data-lf-open-key", mail)
                      .children(h.summary.children(subject), h.p.children(body)),
                    !offer
                      ? null
                      : h.button
                          .class(on ? "bring on" : "bring")
                          .attr("type", "button")
                          .attr("aria-pressed", String(on))
                          .attr(
                            "aria-label",
                            `Find our history with ${name}: ${subject}`,
                          )
                          .on("click", Msg.Brought({ mail }))
                          .children(on ? "Asked for" : "Find our history"),
                  );
              }),
            ),
          ),
        ),
      ),
    );
}

function yesterdays(h, post, id) {
  const each = post.yesterday.find((one) => one.id === id);
  if (!each)
    return h.section.key("none").class("page").children(h.h2.children("Nothing here"));
  return h.section
    .key(id)
    .class("page")
    .children(
      h.h2.children(each.name),
      h.p.class("result").children(each.result),
      h.article
        .class("letter yours")
        .attrs(
          itemMarks(id, null, {
            identity: id,
            label: `Yesterday’s letter to ${each.name}`,
          }),
        )
        .children(
          h.header.children(
            h.p
              .class("post")
              .children(
                `${weekday(each.sent)} ${longDate(each.sent)}, ${clock(each.sent)}, sent for you`,
              ),
          ),
          h.h3.children(each.asked),
          h.div.class("body sent").children(each.body ?? ""),
        ),
      each.answer
        ? h.article
            .class("letter")
            .children(
              h.header.children(
                h.p
                  .class("post")
                  .children(
                    `${weekday(each.answer.at)} ${longDate(each.answer.at)}, ${clock(each.answer.at)}`,
                  ),
              ),
              h.div.class("body sent").children(each.answer.body),
            )
        : null,
    );
}

export default defineWidget("lf-correspondence", Correspondence);
