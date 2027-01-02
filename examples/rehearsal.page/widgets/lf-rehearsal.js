/* lf-rehearsal: the evening on one page. The engraved scores carry the conductor's
 * pencil; a stretch of bars chosen on them can be heard, given minutes tonight, sent
 * home or written on; the choir list and the evening's strip say what each choice asks
 * of the people who are coming.
 *
 * The engravings are fetched for the width the scores have (`Sized`), and stand as one
 * drawing each under an overlay of the same proportions, which holds the bars the
 * pointer finds and the pencil's lines. The handwriting is ordinary buttons over both,
 * placed so that none covers another. While the choir sings, the player marks the notes
 * in the engraving itself, outside the view, which never redraws it.
 *
 * What the conductor settles is recorded whole each time (`plan`, `home`) or for each
 * mark and singer, with a sentence for the agent. A drag draws a trial of the plan or of
 * a mark, recorded once as it ends. Which bars are chosen, what is heard and what is
 * open are this tab's. */
import {
  Atom,
  AtomRegistry,
  Command,
  Component,
  Effect,
  Html,
  HtmlCommand,
  Mount,
  Queue,
  Schema,
  Stream,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  itemMarks,
  Draft,
  renderHost,
  renderSource,
  InputReading,
  Kept,
  Leaf,
  RecordAction,
  Tell,
  UndoAction,
  widgetProps,
  withKeys,
  ComposeThread,
  OpenThread,
  readThreads,
  scrollIntoView,
} from "/runtime/leaf.js";
import { listenEvents, noop, strictRef } from "/runtime/lib/effect-helpers.js";
import { nextFrame, nextRender, sizeObserver } from "/runtime/lib/frame-pass.js";
import { PRESS } from "/runtime/lib/keys.js";
import { scrollMoves } from "/runtime/lib/scroll-range.js";
import { counted } from "/runtime/lib/text-format.js";
import { holdRevisions } from "/runtime/lib/widget-events.js";
import {
  barWords,
  better,
  capital,
  choirOf,
  clock,
  covers,
  dayMonth,
  few,
  firstBar,
  firstNotes,
  homeWords,
  inWords,
  lacks,
  lastBar,
  letters,
  listed,
  longDay,
  planChanges,
  planWords,
  shortDay,
  sings,
  span,
  standing,
  timed,
  totalOf,
  VOICE,
  voiceAt,
  VOICES,
  wants,
  weekday,
} from "../evening.js";
import { brackets, inked, lasso, over, settle, stretches } from "../pencil.js";
import { give, play, stop } from "../player.js";

const Loose = strictRef((value) => value !== undefined);
const Stretch = Schema.Struct({
  piece: Schema.String,
  from: Schema.Number,
  to: Schema.Number,
});

const Msg = UiSchema.TaggedEnum({
  Read: { book: Loose },
  Drew: { layout: Schema.String, drawings: Loose },
  Sized: { width: Schema.Number, room: Schema.Number, narrow: Schema.Boolean },
  Covered: { foot: Schema.Number },
  Chose: {
    stretch: Stretch,
    show: Schema.Boolean,
    bring: Schema.optional(Schema.Boolean),
    heard: Schema.optional(Schema.String),
    speed: Schema.optional(Schema.Number),
  },
  Stepped: { by: Schema.Number, widen: Schema.Boolean },
  Lined: { by: Schema.Number },
  OpenedMark: {
    id: Schema.String,
    show: Schema.Boolean,
    other: Schema.optional(Schema.Boolean),
  },
  LetGo: {},
  Nudged: { id: Schema.String, by: Schema.Number },
  Repeated: {},
  Mored: {},
  Commented: {},
  Belongs: { voice: Schema.String },
  Moving: { id: Schema.String, piece: Schema.String, from: Schema.Number },
  Placed: {},
  PickedBars: { id: Schema.String, other: Schema.Boolean },
  OpenedThread: { thread: Schema.String },
  Rubbed: { id: Schema.String, rubbed: Schema.Boolean },
  Voiced: { id: Schema.String, voice: Schema.String },
  Typed: { value: Schema.String },
  Recalled: { words: Schema.String },
  Left: {},
  Called: {},
  Resumed: { stretch: Stretch },
  Writing: { on: Schema.Boolean },
  Wrote: {},
  Heard: {},
  Gave: {},
  Stopped: {},
  Fell: { take: Schema.Number },
  Toggled: { voice: Schema.String },
  Paced: { speed: Schema.Number },
  Put: {},
  ChoseItem: { id: Schema.String, show: Schema.Boolean },
  Lengthened: { by: Schema.Number },
  Stretching: { id: Schema.String, minutes: Schema.Number },
  Shifting: { id: Schema.String, minute: Schema.Number },
  Dropped: {},
  Shifted: { by: Schema.Number },
  Removed: {},
  Emptied: {},
  Shut: {},
  Took: {},
  Untook: { at: Schema.Number, voice: Schema.String },
  Turned: { side: Schema.String },
  Raised: { sheet: Schema.String },
  Paged: { by: Schema.Number },
  Asked: { singer: Schema.String },
  Answered: {
    singer: Schema.String,
    reads: Schema.String,
    minute: Schema.optional(Schema.Number),
  },
  Went: { week: Schema.Number },
  Opened: { on: Schema.Boolean },
  Edited: { to: Schema.String, value: Schema.String },
  LetterSettled: { to: Schema.String },
  Afresh: { to: Schema.String },
  TookBack: {},
  HandedOver: {},
  Travelled: { id: Schema.Number, key: Schema.String },
});

const Model = Schema.Struct({
  book: Schema.NullOr(Loose),
  drawings: Schema.Record(Schema.String, Loose),
  width: Schema.Number,
  // How much of the music the window shows between the programme and the desk.
  room: Schema.Number,
  foot: Schema.Number,
  narrow: Schema.Boolean,
  chosen: Stretch,
  anchor: Schema.Number,
  item: Schema.NullOr(Schema.String),
  minutes: Schema.NullOr(Schema.Number),
  mark: Schema.NullOr(Schema.String),
  trial: Schema.NullOr(Loose),
  moving: Schema.NullOr(Loose),
  writing: Schema.Boolean,
  // What she has typed and not yet put down, by the bars or the letter it is for.
  notes: Schema.Record(Schema.String, Schema.String),
  singing: Schema.NullOr(Schema.String),
  pitched: Schema.Boolean,
  // Which sounding this is, so that the end of one it replaced isn't taken for its own.
  take: Schema.Number,
  // What has been recorded from the letters since they were opened, the last at the end.
  turns: Schema.Array(Loose),
  heard: Schema.String,
  whose: Schema.String,
  again: Schema.Boolean,
  more: Schema.Boolean,
  speed: Schema.Number,
  side: Schema.String,
  sheet: Schema.String,
  singer: Schema.NullOr(Schema.String),
  week: Schema.NullOr(Schema.Number),
  letters: Schema.Boolean,
  tapped: Schema.Boolean,
  shown: Schema.NullOr(
    Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Schema.String) }),
  ),
});

/* What the page's threads are about, as the keys of the data they stand on, plus compact
 * summaries of open exchanges so the page can show the person's own words one press away
 * from opening the full thread. */
const stripMd = (text) =>
  (text ?? "")
    .replace(/<lf-options[\s\S]*$/i, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
const firstPara = (text) =>
  (text ?? "").replace(/<lf-options[\s\S]*$/i, "").split(/\n\s*\n/)[0] ?? "";
const compactLine = (text, limit = 116) => {
  const clean = stripMd(firstPara(text));
  if (clean.length <= limit) return clean;
  const cut = clean.slice(0, limit);
  const stop = cut.lastIndexOf(" ");
  return `${(stop > limit * 0.5 ? cut.slice(0, stop) : cut).replace(/[.,;:—–-]+$/, "")}…`;
};
const questionLine = (text, limit = 136) => {
  const raw = (text ?? "").replace(/<lf-options[\s\S]*$/i, "");
  const paras = raw
    .split(/\n\s*\n/)
    .map(stripMd)
    .filter(Boolean);
  const ask = paras.findLast((p) => p.includes("?"));
  return compactLine(ask ?? raw, limit);
};
const Spoken = UiAtom.family(
  Atom.family(() =>
    Atom.make((get) =>
      JSON.stringify(
        readThreads(get)
          .threads.filter((thread) => !thread.resolved && thread.anchor?.item)
          .map((thread) => {
            const msgs = thread.msgs ?? [];
            const firstUser = msgs.find((m) => m.author === "user" && m.text);
            const lastAgent = msgs.findLast((m) => m.author === "agent" && m.text);
            const lastMsg = msgs.findLast((m) => m.text);
            const asksUser = thread.leading?.next_actor === "user";
            return {
              id: thread.id,
              item: thread.anchor.item,
              title: thread.title ?? "",
              agent: lastAgent?.agent ?? "",
              said: compactLine(firstUser?.text ?? lastMsg?.text ?? "", 110),
              reply: lastAgent
                ? asksUser
                  ? questionLine(lastAgent.text, 136)
                  : compactLine(lastAgent.text, 118)
                : "",
              asksUser,
              unread: Object.keys(thread.unread ?? {}).length > 0,
              count: msgs.length,
            };
          }),
      ),
    ),
  ),
  { name: "Rehearsal.spoken" },
);

// ---- What is read --------------------------------------------------------------------

// A site holds many pages, each under a path of its own, so a file of this one is named
// from this module. An exported page has no such address, and Leaf answers `/page/…` there.
const fetched = (file, as) =>
  fetch(
    import.meta.url.startsWith("http")
      ? new URL(`../${file}`, import.meta.url).href
      : `/page/${file}`,
  ).then((answer) => {
    if (!answer.ok) throw new Error(`${file} answered ${answer.status}`);
    return answer[as]();
  });
const ReadBook = Command.make("lf-rehearsal/ReadBook", {}, () =>
  Effect.promise(() => fetched("scores.json", "json")).pipe(
    Effect.map((book) => Msg.Read({ book })),
  ),
);
const Draw = Command.make(
  "lf-rehearsal/Draw",
  { args: { layout: Schema.String, pieces: Schema.Array(Schema.String) } },
  ({ layout, pieces }) =>
    Effect.promise(async () => {
      const drawn = await Promise.all(
        pieces.map(async (piece) => [
          piece,
          await fetched(`scores/${piece}-${layout}.svg`, "text"),
        ]),
      );
      return Object.fromEntries(drawn);
    }).pipe(Effect.map((drawings) => Msg.Drew({ layout, drawings }))),
);

const dataOf = (props) => props.evening?.value ?? null;
// Which engraving suits the width the scores have, so that the staves stay readable.
const layoutOf = ({ width }) =>
  width < 600 ? "narrow" : width < 1000 ? "middle" : "wide";
const pieceOf = (data, id) => data.pieces.find((piece) => piece.id === id);

// What a verb with a state for each member holds now: each member's last detail.
const eachOf = (verb) =>
  Object.fromEntries(
    Object.entries(verb?.units ?? {}).flatMap(([id, { detail }]) =>
      detail ? [[id, detail]] : [],
    ),
  );

// The marks as the actions in force leave them: the data's, changed or rubbed out, and
// the conductor's own.
function marksOf(data, state, model) {
  const done = eachOf(state?.mark);
  const known = data.marks.map((mark) => {
    const act = done[mark.id];
    if (!act) return mark;
    const { piece, from, to, voices, words, rubbed } = act;
    const { gone, unsure: _, ...rest } = mark;
    return {
      ...rest,
      piece,
      from,
      to,
      voices,
      words,
      ...(rubbed && { gone: gone ?? data.rehearsal.date }),
    };
  });
  const own = Object.entries(done)
    .filter(([id]) => !data.marks.some((mark) => mark.id === id))
    .map(([id, act]) => ({
      ...act,
      id,
      own: true,
      came: [{ on: data.rehearsal.date, said: null }],
      ...(act.rubbed && { gone: data.rehearsal.date }),
    }));
  const day = model.week === null ? null : data.evenings[model.week].date;
  const all = standing([...known, ...own], day);
  const { moving } = model;
  return moving
    ? all.map((mark) => (mark.id === moving.id ? { ...mark, ...moving } : mark))
    : all;
}

const pendingOf = ({ notes }) =>
  Object.entries(notes).flatMap(([key, text]) =>
    key.startsWith("letter ") ? [[key.slice(7), text]] : [],
  );
const itemsOf = (data, state, model) =>
  model.trial ?? state?.plan?.detail?.items ?? data.plan;
const sentOf = (state) =>
  state?.handover?.detail?.letters ? state.handover.detail : null;
const homeOf = (state) => state?.home?.detail?.items ?? [];

// Everything the view and the updates work from, read once for each pair of props and
// model.
let held = {};
function readingOf(props, model) {
  if (held.state === props.state && held.data === dataOf(props) && held.model === model)
    return held.reading;
  const data = dataOf(props);
  const { state } = props;
  const items = itemsOf(data, state, model);
  const reading = {
    data,
    state,
    book: model.book,
    marks: marksOf(data, state, model),
    choir: choirOf(data, eachOf(state?.singer)),
    items: timed(items),
    home: homeOf(state),
  };
  reading.letters = model.book ? lettersOf(reading, eachOf(state?.letter), model) : [];
  held = { state: props.state, data, model, reading };
  return reading;
}

/* The letters as they would go: written from the evening, or in her own words where she
 * has changed one. `stale` says that what hers was written from has changed since. */
function lettersOf(reading, edits, model) {
  const typing = Object.fromEntries(pendingOf(model));
  return letters(reading.data, reading.book, reading).map((letter) => {
    const edit = edits[letter.to];
    const own = edit && edit.text !== edit.from ? edit : null;
    const text = typing[letter.to] ?? own?.text ?? letter.text;
    return {
      ...letter,
      text,
      // What stands without what she is typing.
      kept: own?.text ?? letter.text,
      from: own?.from ?? letter.text,
      now: letter.text,
      stale: Boolean(own && own.from !== letter.text),
    };
  });
}
const outgoing = (all) =>
  all.map(({ to, text, with: track }) => ({ to, ...(track && { with: track }), text }));

// ---- What is recorded ----------------------------------------------------------------

const record = (verb, detail, brief, attempt) =>
  RecordAction.make({ verb, detail, summary: brief, attempt });

const bare = ({ start: _, end: __, why: ___, ...item }) => item;
function planned($, items) {
  const { data, book } = readingOf($.props, $.model);
  const plain = items.map(bare);
  return $.evolve({ trial: null, minutes: null }).run(
    record(
      "plan",
      { says: planWords(data, book, plain), items: plain },
      "a change to the order",
    ),
  );
}
// Records each letter she has typed in and not yet left.
const putDown = ($, only) => {
  const { letters: all } = readingOf($.props, $.model);
  return pendingOf($.model).flatMap(([to, text]) => {
    const letter = all.find((one) => one.to === to);
    return letter && (!only || only === to)
      ? [
          letterRecord(
            letter,
            ...(text.trim() ? [text, letter.from] : [letter.now, letter.now]),
          ),
        ]
      : [];
  });
};
const letterRecord = ({ to, now }, text, from) =>
  record(
    "letter",
    {
      to,
      says:
        text === now
          ? `The letter to ${to} goes as written`
          : `Rewrote the letter to ${to}`,
      text,
      from,
    },
    `the letter to ${to}`,
  );
const turned = ($, ...letters) => [
  ...$.model.turns,
  ...letters.map((unit) => ({ verb: "letter", unit })),
];
const withoutLetters = ({ notes }) =>
  Object.fromEntries(
    Object.entries(notes).filter(([key]) => !key.startsWith("letter ")),
  );
const takenHome = ($, items) => {
  const { data, book } = readingOf($.props, $.model);
  return $.run(
    record(
      "home",
      { says: homeWords(data, book, items), items },
      "a change to what goes home",
    ),
  );
};
function markSaid({ data, book }, mark) {
  const who =
    mark.voices.length > 2 && mark.voices.length === book[mark.piece].voices.length
      ? "everyone"
      : listed([...mark.voices].map((voice) => VOICE[voice]));
  return `${pieceOf(data, mark.piece).title}, ${barWords(book[mark.piece], mark.from, mark.to)}, ${who}: “${mark.words}”`;
}
function markRecord(reading, mark, does, attempt) {
  const { id, piece, from, to, voices, words, rubbed } = mark;
  return record(
    "mark",
    {
      mark: id,
      says: `${does}: ${markSaid(reading, mark)}`,
      piece,
      from,
      to,
      voices,
      words,
      rubbed,
    },
    `“${words}”, ${does.toLowerCase()}`,
    attempt,
  );
}

// The shortest slot, which still shows on the strip.
const LEAST = 2;

// ---- Hands ---------------------------------------------------------------------------

const atPoint = (x, y, wanted) =>
  document.elementsFromPoint(x, y).find((node) => node.matches?.(wanted));
const barAt = (event, piece) => {
  const found = atPoint(event.clientX, event.clientY, "[data-bar]");
  return found && (!piece || found.dataset.piece === piece)
    ? { piece: found.dataset.piece, bar: Number(found.dataset.bar) }
    : null;
};
const middleOf = (node) => {
  const box = node.getBoundingClientRect();
  return { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
};
// The bar nearest a place, on the sheet the pointer is over.
const barNear = (event, { x, y }) => {
  const sheet = atPoint(event.clientX, event.clientY, ".sheet");
  let best = null;
  for (const bar of sheet?.querySelectorAll("[data-bar]") ?? []) {
    const box = bar.getBoundingClientRect();
    const off = Math.hypot(
      Math.max(box.left - x, 0, x - box.right),
      1.5 * Math.max(box.top - y, 0, y - box.bottom),
    );
    const own = Math.abs((box.top + box.bottom) / 2 - y) / 1000;
    if (!best || off + own < best.off) best = { off: off + own, bar };
  }
  return best && { piece: sheet.dataset.sheet, bar: Number(best.bar.dataset.bar) };
};

/* Every drag on the page. Across bars it draws the bracket, from a bracket's end it
 * moves that end, and a mark goes with the hand to another bar. On the evening's strip a
 * block's edge gives it more or fewer minutes and its middle takes it earlier or later.
 *
 * A finger is there to scroll first. It draws a bracket only by moving along the line, and
 * never moves a mark, which has buttons for that in its card. A drag the browser takes
 * over, as it does for a scroll, is let go: nothing is recorded that no hand put down. */
const Hands = Mount.makeStream("lf-rehearsal/Hands", {}, (host) =>
  listenEvents((send, signal) => {
    let drag = null;
    const on = (type, act) => host.addEventListener(type, act, { signal });
    const over = () => {
      host.toggleAttribute("data-dragging", false);
      drag?.release?.();
      drag = null;
    };
    on("selectstart", (event) => {
      if (event.target.closest?.(".sheet, .strip")) event.preventDefault();
    });
    on("pointerdown", (event) => {
      if (event.button !== 0 || event.altKey) return;
      const { target } = event;
      const start = { x: event.clientX, y: event.clientY, id: event.pointerId };
      const end = target.closest("[data-end]");
      const word = target.closest("[data-mark]");
      const block = target.closest("[data-item]");
      if (end) {
        event.preventDefault();
        drag = {
          ...start,
          kind: "bars",
          end: true,
          piece: end.dataset.piece,
          anchor: Number(end.dataset.end),
        };
      } else if (word) {
        if (event.pointerType === "touch") return;
        const { mark, piece, from } = word.dataset;
        const own = host.querySelector(`[data-piece="${piece}"][data-bar="${from}"]`);
        const at = middleOf(own);
        drag = { ...start, kind: "mark", mark, dx: at.x - start.x, dy: at.y - start.y };
      } else if (block) {
        const box = block.getBoundingClientRect();
        const reach = event.pointerType === "touch" ? 22 : 9;
        const edge =
          box.right - event.clientX <= reach || target.closest("[data-edge]");
        drag = {
          ...start,
          kind: edge ? "edge" : "block",
          item: block.dataset.item,
          minutes: Number(block.dataset.minutes),
          middle: (Number(block.dataset.start) + Number(block.dataset.close)) / 2,
          each: Number(block.dataset.each) || box.width / Number(block.dataset.minutes),
        };
      } else if (target.closest(".sheet")) {
        const bar = barAt(event);
        if (bar)
          drag = {
            ...start,
            kind: "bars",
            piece: bar.piece,
            anchor: bar.bar,
            fresh: true,
          };
      }
    });
    on("pointermove", (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      if (!drag.moved) {
        const [dx, dy] = [event.clientX - drag.x, event.clientY - drag.y];
        if (Math.hypot(dx, dy) < (event.pointerType === "touch" ? 12 : 5)) return;
        if (event.pointerType === "touch" && Math.abs(dy) > Math.abs(dx) && !drag.end) {
          over();
          return;
        }
        drag.moved = true;
        drag.release = holdRevisions(host);
        host.toggleAttribute("data-dragging", true);
        host.setPointerCapture(event.pointerId);
      }
      if (drag.kind === "bars") {
        const bar = barAt(event, drag.piece)?.bar;
        if (bar === undefined || bar === drag.last) return;
        drag.last = bar;
        const [from, to] = [Math.min(drag.anchor, bar), Math.max(drag.anchor, bar)];
        send(Msg.Chose({ stretch: { piece: drag.piece, from, to }, show: false }));
      } else if (drag.kind === "mark") {
        const at = barNear(event, {
          x: event.clientX + drag.dx,
          y: event.clientY + drag.dy,
        });
        if (!at || (at.bar === drag.last && at.piece === drag.on)) return;
        drag.last = at.bar;
        drag.on = at.piece;
        send(Msg.Moving({ id: drag.mark, piece: at.piece, from: at.bar }));
      } else {
        const by = (event.clientX - drag.x) / drag.each;
        if (drag.kind === "edge") {
          const minutes = Math.max(LEAST, Math.round(drag.minutes + by));
          if (minutes === drag.last) return;
          drag.last = minutes;
          send(Msg.Stretching({ id: drag.item, minutes }));
        } else send(Msg.Shifting({ id: drag.item, minute: drag.middle + by }));
      }
    });
    on("pointerup", (event) => {
      if (!drag || event.pointerId !== drag.id) return;
      const { kind, moved, fresh, piece, anchor } = drag;
      if (moved && kind === "mark") send(Msg.Placed());
      else if (moved && kind !== "bars") send(Msg.Dropped());
      else if (!moved && fresh)
        send(
          event.shiftKey
            ? Msg.Stepped({ by: anchor, widen: true })
            : Msg.Chose({ stretch: { piece, from: anchor, to: anchor }, show: false }),
        );
      if (moved) {
        // The press that ends a drag isn't also a click on what it started from.
        const eat = (click) => {
          click.stopPropagation();
          click.preventDefault();
        };
        host.addEventListener("click", eat, { capture: true, once: true });
        setTimeout(() => host.removeEventListener("click", eat, { capture: true }), 0);
      }
      over();
    });
    on("pointercancel", () => {
      if (drag?.moved) send(Msg.LetGo());
      over();
    });
    return over;
  }),
);

// Where the page is worked in one hand, as its stylesheet has it.
const podium = matchMedia("(width < 68.75rem)");
const Measure = Mount.makeStream("lf-rehearsal/Measure", {}, (host) =>
  listenEvents((send) => {
    const size = () => {
      const { paddingLeft, paddingRight } = getComputedStyle(host);
      const inner =
        host.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight);
      const width = Math.round(inner);
      const room = Math.round(
        document.querySelector("lf-rehearsal .desk").getBoundingClientRect().top -
          document.querySelector("lf-rehearsal .programme").offsetHeight,
      );
      if (width) send(Msg.Sized({ width, room, narrow: podium.matches }));
    };
    // The scores are laid out again for a new width, which a size's delivery may not do.
    const sizes = sizeObserver(() => nextRender(size));
    sizes.observe(host);
    size();
    addEventListener("resize", size);
    return () => {
      sizes.disconnect();
      removeEventListener("resize", size);
    };
  }),
);

// The window's clear part, between the concert along its top and what stands at its foot.
function clearing() {
  const box = (part) =>
    document.querySelector(`lf-rehearsal ${part}`)?.getBoundingClientRect();
  const fixed = [".side", ".dock"]
    .filter((part) => {
      const node = document.querySelector(`lf-rehearsal ${part}`);
      return node && ["fixed", "absolute"].includes(getComputedStyle(node).position);
    })
    .map((part) => box(part))
    .filter(({ height }) => height)
    .map(({ top }) => top);
  return { head: box(".programme").bottom, foot: Math.min(box(".desk").top, ...fixed) };
}

// How much of the window the desk, and the dock or sheet over it, take from the music.
// The dock comes and goes with the bars chosen on a phone (`docked`).
const Cover = Mount.makeStream(
  "lf-rehearsal/Cover",
  { args: { docked: Schema.Boolean } },
  (desk, _first, changes) =>
    changes.pipe(
      Stream.switchMap(() =>
        listenEvents((send) => {
          const sizes = sizeObserver(() =>
            send(Msg.Covered({ foot: Math.round(innerHeight - clearing().foot) })),
          );
          sizes.observe(desk);
          for (const part of desk.parentElement.querySelectorAll(".dock, .side"))
            sizes.observe(part);
          return () => sizes.disconnect();
        }),
      ),
    ),
);

const dockStands = ({ tapped, narrow }) => tapped || !narrow;

/* Ties the field to the words Leaf keeps for it, so that they come back after a reload, in
 * another tab, and where the user asks to go on writing. */
const FieldDraft = Mount.makeStream(
  "lf-rehearsal/FieldDraft",
  { args: { id: Schema.String } },
  (input, { id }) =>
    Stream.callback((queue) =>
      Effect.gen(function* () {
        const registry = yield* AtomRegistry.AtomRegistry;
        const key = { id, verb: "mark" };
        yield* Draft.register(key, { input });
        const stop = registry.subscribe(Draft.family(key), (next) => {
          if (next?.text !== undefined)
            Queue.offerUnsafe(queue, Msg.Recalled({ words: next.text }));
        });
        yield* Effect.addFinalizer(() => Effect.sync(stop));
      }),
    ),
);

/* Where Leaf brings back a note with no box open for it, as Undo does with one she left:
 * the box opens again on the bars it was for. */
const NoteAgain = Mount.makeStream(
  "lf-rehearsal/NoteAgain",
  { args: { id: Schema.String } },
  (header, { id }) =>
    Stream.callback((queue) =>
      Draft.register(
        { id, verb: "mark" },
        {
          resume: () => ({
            where: header,
            input: () => header.parentElement.querySelector(".write input"),
            open: () => {
              Queue.offerUnsafe(queue, Msg.Called());
            },
          }),
        },
      ),
    ),
);

// ---- Sound ---------------------------------------------------------------------------

const quiet = matchMedia("(prefers-reduced-motion: reduce)");

/* Follows the singing in the engraving: the notes being sung take the pencil's blue, and
 * a line stands at the place. Both are set on the drawing itself at each frame. */
function follower(root, piece, score, layout) {
  const sheet = root?.querySelector(`[data-sheet="${piece}"]`);
  const line = sheet?.querySelector(".playhead");
  const drawn = layout.bars.flatMap(([, system, , right, spots], i) => {
    const [, onset, length] = score.bars[i];
    return [
      ...spots.map(([at, x]) => ({ at, x, system })),
      { at: onset + length - 0.001, x: right, system },
    ];
  });
  const notes = score.notes.map(([, , at, length, , ids]) => ({
    at,
    end: at + length,
    ids,
  }));
  let lit = new Set();
  let bar = null;
  // The bar being sung is tinted, and brought into sight as the music reaches a new line.
  const into = (next) => {
    if (next === bar) return;
    const box = (number) => sheet.querySelector(`rect[data-bar="${number}"]`);
    if (bar !== null) box(bar)?.classList.remove("now");
    if (next !== null) {
      const place = box(next);
      place.classList.add("now");
      line.dataset.bar = next || "";
      const { top, bottom } = place.getBoundingClientRect();
      const { head, foot } = clearing();
      if (top < head - 20 || bottom > foot + 20)
        scrollBy({
          top: top - head - 24,
          behavior: quiet.matches ? "instant" : "smooth",
        });
    }
    bar = next;
  };
  return (now, heard, count = null) => {
    if (!sheet) return;
    const next = new Set();
    if (now !== null && count === null)
      notes.forEach((note, i) => {
        if (
          note.at <= now + 0.02 &&
          note.end > now + 0.05 &&
          heard.includes(score.notes[i][0])
        )
          for (const id of note.ids) next.add(id);
      });
    for (const id of lit)
      if (!next.has(id))
        sheet.querySelector(`[data-n="${id}"]`)?.classList.remove("sung");
    for (const id of next)
      if (!lit.has(id)) sheet.querySelector(`[data-n="${id}"]`)?.classList.add("sung");
    lit = next;
    if (now === null) {
      into(null);
      line.style.display = "none";
      return;
    }
    const at = drawn.findLastIndex((spot) => spot.at <= now + 0.001);
    const here = drawn[Math.max(0, at)];
    const then = drawn[at + 1];
    const along =
      then?.system === here.system ? (now - here.at) / (then.at - here.at || 1) : 0;
    const x =
      here.x + (quiet.matches ? 0 : along * ((then?.x ?? here.x) - here.x)) + 100;
    into(
      score.bars.findLast(([, onset]) => onset <= now + 0.001)?.[0] ?? score.bars[0][0],
    );
    line.dataset.count = count ?? "";
    const [top, bottom] = layout.systems[here.system];
    const [wide, high] = layout.size;
    line.style.display = "block";
    line.style.left = `${(x / wide) * 100}%`;
    line.style.top = `${((top - 180) / high) * 100}%`;
    line.style.height = `${((bottom - top + 360) / high) * 100}%`;
  };
}

// Whether the bars come round again, asked as each time through ends, so that Repeat can be
// pressed while they are sung.
let again = false;
const SayAgain = Command.make(
  "lf-rehearsal/SayAgain",
  { args: { again: Schema.Boolean } },
  (now) =>
    Effect.sync(() => {
      again = now.again;
      return Component.noop;
    }),
);

const Sing = Command.make(
  "lf-rehearsal/Sing",
  {
    args: {
      id: Schema.String,
      piece: Schema.String,
      score: Loose,
      layout: Schema.String,
      from: Schema.Number,
      to: Schema.Number,
      tempo: Schema.Number,
      heard: Schema.String,
      pulse: Schema.Number,
      hold: Schema.Number,
      take: Schema.Number,
    },
  },
  ({ take, id, piece, score, layout, from, to, tempo, heard, pulse, hold: held }) =>
    Effect.promise(
      () =>
        new Promise((resolve) => {
          const root = document.getElementById(id);
          const follow = follower(root, piece, score, score.layouts[layout]);
          const [start, end] = span(score, from, to);
          const sing = () =>
            play({
              notes: score.notes,
              bars: score.bars,
              holds: score.holds.map(([at, till]) => [at, till, held]),
              pulse,
              start,
              end,
              tempo,
              heard,
              frame: (now, count) => follow(now, heard, count),
              ended: (whole) => (whole && again ? sing() : resolve()),
            });
          sing();
        }),
    ).pipe(Effect.as(Msg.Fell({ take }))),
);
const Give = Command.make(
  "lf-rehearsal/Give",
  { args: { notes: Loose, take: Schema.Number } },
  ({ notes, take }) =>
    Effect.promise(() => new Promise((resolve) => give(notes, resolve))).pipe(
      Effect.as(Msg.Fell({ take })),
    ),
);
const Hush = Command.make("lf-rehearsal/Hush", {}, () =>
  Effect.sync(() => {
    stop();
    return Component.noop;
  }),
);

const ShowLetter = Command.make(
  "lf-rehearsal/ShowLetter",
  { args: { to: Schema.String } },
  ({ to }) =>
    Effect.sync(() => {
      nextFrame(() =>
        scrollIntoView(document.getElementsByName(letterKey(to))[0]?.parentElement, {
          block: "nearest",
        }),
      );
      return Component.noop;
    }),
);

// ---- Places --------------------------------------------------------------------------

const barId = (piece, bar) => `bar-${piece}-${bar}`;
/* Brings a place into the clear between the programme and the desk, and leaves the page
 * where it is if the place is there already. */
const Show = Command.make(
  "lf-rehearsal/Show",
  {
    args: {
      id: Schema.String,
      whole: Schema.optional(Schema.Boolean),
      opening: Schema.optional(Schema.Boolean),
    },
  },
  ({ id, whole, opening }) =>
    Effect.sync(() => {
      nextFrame(() => {
        const place = document.getElementById(id);
        if (!place || (opening && scrollY)) return;
        const strip = document.querySelector("lf-rehearsal .pieces");
        const tab = strip.querySelector(".on");
        const left = tab.offsetLeft - (strip.clientWidth - tab.offsetWidth) / 2;
        if (scrollMoves(strip, { left })) strip.scrollTo({ left, behavior: "instant" });
        const box = place.getBoundingClientRect();
        const { head: top, foot } = clearing();
        const inSight = !whole && box.top > top + 30 && box.bottom < foot - 20;
        const by = inSight
          ? 0
          : whole
            ? box.top - top - 8
            : box.top - (top + foot - box.height) / 2;
        if (!by) return;
        const still = opening || quiet.matches;
        scrollBy({ top: by, behavior: still ? "instant" : "smooth" });
      });
      return Component.noop;
    }),
);
const ShowCard = Command.make("lf-rehearsal/ShowCard", {}, () =>
  Effect.sync(() => {
    nextFrame(() =>
      scrollIntoView(document.querySelector("lf-rehearsal .side .card"), {
        block: "nearest",
      }),
    );
    return Component.noop;
  }),
);
/* Words under way are kept for this tab with the bars they are for, and Leaf keeps the
 * latest as the mark's draft, which outlives the tab. */
const noteKey = ({ piece, from, to }) => `${piece} ${from} ${to}`;
const letterKey = (to) => `letter ${to}`;
const draftFor = (now, key) => (now?.text && now.payload?.at === key ? now : null);
const keepWords = ($, at, text) => {
  const key = { id: $.props.id ?? "", verb: "mark" };
  if (text) return [Draft.set(key, { text, payload: { at } })];
  return draftFor($.reads.markDraft, at) ? [Draft.set(key, null)] : [];
};
const dropWords = ($, at) =>
  draftFor($.reads.markDraft, at)
    ? [Draft.discard({ id: $.props.id ?? "", verb: "mark" })]
    : [];

const Field = Html.ref("lf-rehearsal/Field", "input");
const Sheet = Html.ref("lf-rehearsal/Sheet", "div");
const WriteButton = Html.ref("lf-rehearsal/WriteButton", "button");
const HandButton = Html.ref("lf-rehearsal/HandButton", "button");
const BlockRef = Html.ref("lf-rehearsal/Block", "button");

const REHEARSAL_KEPT = {
  chosen: Kept.atom({
    key: "chosen",
    schema: Schema.UndefinedOr(Stretch),
    defaultValue: () => undefined,
  }),
  notes: Kept.atom({
    key: "notes",
    schema: Schema.UndefinedOr(
      Schema.Struct({
        notes: Schema.Record(Schema.String, Schema.String),
        writing: Schema.Boolean,
      }),
    ),
    defaultValue: () => undefined,
  }),
};

const keep = ($, name, value) => REHEARSAL_KEPT[name].set($.props, value);

const barsSing = ({ singing }) => Boolean(singing) && singing !== "notes";
const noted = ({ notes }, key, text) => {
  const { [key]: _, ...rest } = notes;
  return text ? { ...rest, [key]: text } : rest;
};
const wordsOf = ({ notes, chosen }) => notes[noteKey(chosen)] ?? "";
const keepNotes = ($, notes, writing) => keep($, "notes", { notes, writing });

// ---- The component -------------------------------------------------------------------

const within = (score, bar) => Math.min(lastBar(score), Math.max(firstBar(score), bar));
const matching = (items, { piece, from, to }) =>
  items.find((item) => item.piece === piece && item.from === from && item.to === to);
const SPEEDS = [50, 60, 70, 80, 90, 100];

const chooseBars = ($, stretch, rest = {}) => {
  const { items } = readingOf($.props, $.model);
  // What she was listening to belongs to the piece she heard it in.
  const anew = stretch.piece !== $.model.chosen.piece;
  return $.evolve({
    ...(anew && { heard: "SATB", speed: 100 }),
    whose: "SATB",
    chosen: stretch,
    anchor: stretch.from,
    item: matching(items, stretch)?.id ?? null,
    minutes: null,
    writing: false,
    pitched: false,
    tapped: true,
    ...rest,
  }).run(keep($, "chosen", stretch), keepNotes($, $.model.notes, false));
};
const chooseMark = ($, id, show, other = false) => {
  const mark = readingOf($.props, $.model).marks.find((one) => one.id === id);
  if (!mark) return $;
  const { piece } = mark;
  const [from, to] = other && mark.unsure ? mark.unsure.other : [mark.from, mark.to];
  const next = chooseBars(
    $,
    { piece, from, to },
    { mark: id, side: "memo", ...($.model.narrow && { sheet: "memo" }) },
  ).run(ShowCard.make());
  return show || $.model.narrow
    ? next.run(Show.make({ id: barId(piece, from) }))
    : next;
};
const chooseItem = ($, id, show) => {
  const item = readingOf($.props, $.model).items.find((one) => one.id === id);
  if (!item) return $;
  if (!item.piece) return $.evolve({ item: id, minutes: null, tapped: true });
  const { piece, from, to } = item;
  const next = chooseBars($, { piece, from, to }, { item: id, mark: null, sheet: "" });
  return show ? next.run(Show.make({ id: barId(piece, from) })) : next;
};
const theMark = ($, id) =>
  readingOf($.props, $.model).marks.find((mark) => mark.id === id);
// Where new music goes: after the rest of the music, before the evening's last words.
const placeForNew = (items) =>
  items.findLastIndex((item) => item.piece) + 1 || Math.min(1, items.length);

const Rehearsal = Html.component({
  name: "lf-rehearsal",
  props: Schema.Struct({
    ...widgetProps,
    evening: Schema.optional(InputReading()),
  }),
  model: Model,
  message: Msg,
  reads: {
    chosen: { provider: REHEARSAL_KEPT.chosen, select: (_model, props) => props },
    notes: { provider: REHEARSAL_KEPT.notes, select: (_model, props) => props },
    spoken: { provider: Spoken, select: () => "page" },
    markDraft: {
      provider: Draft,
      select: (_model, props) => ({ id: props.id ?? "", verb: "mark" }),
    },
    leaf: {
      provider: Leaf,
      optional: true,
      onChange: (ask) =>
        ask?._tag === "Show" ? Msg.Travelled({ id: ask.id, key: ask.key }) : undefined,
      report: (model) => ({ shown: model.shown }),
    },
  },
}).make({
  init: ($) =>
    $.set({
      book: null,
      drawings: {},
      width: 0,
      room: 0,
      foot: 0,
      take: 0,
      turns: [],
      narrow: false,
      chosen: { piece: "lift", from: 23, to: 24 },
      anchor: 23,
      item: null,
      minutes: null,
      mark: null,
      trial: null,
      moving: null,
      writing: false,
      notes: {},
      singing: null,
      pitched: false,
      heard: "SATB",
      whose: "SATB",
      again: false,
      more: false,
      speed: 100,
      side: "choir",
      sheet: "",
      singer: null,
      week: null,
      letters: false,
      tapped: false,
      shown: null,
    }).run(ReadBook.make()),
  update: {
    Read: ($, { book }) => {
      const kept = $.reads.chosen ?? $.model.chosen;
      // Words she hadn't finished are still with the bars she was writing on, and the box is
      // open if she had it open.
      const { notes: held = {}, writing = false } = $.reads.notes ?? {};
      const drafted = $.reads.markDraft;
      const notes =
        drafted?.text && drafted.payload?.at
          ? { [drafted.payload.at]: drafted.text, ...held }
          : held;
      const known = book[kept.piece] && kept.to <= lastBar(book[kept.piece]);
      const chosen = known ? kept : { piece: Object.keys(book)[0], from: 1, to: 1 };
      const next = $.evolve({
        book: () => book,
        chosen,
        anchor: chosen.from,
        item: known
          ? (matching(readingOf($.props, $.model).items, kept)?.id ?? null)
          : null,
        notes: () => notes,
        writing: known && writing,
        tapped: (known && writing) || $.model.tapped,
      });
      return $.model.width
        ? next.run(Draw.make({ layout: layoutOf($.model), pieces: Object.keys(book) }))
        : next;
    },
    Drew: ($, { layout, drawings }) => {
      const next = $.evolve({ drawings: { ...$.model.drawings, [layout]: drawings } });
      const { narrow, chosen } = $.model;
      const opening = !Object.keys($.model.drawings).length && !$.reads.chosen;
      // A phone shows a few bars at a time, so it opens on the ones that went wrong.
      return narrow && opening
        ? next.run(Show.make({ id: barId(chosen.piece, chosen.from), opening }))
        : next;
    },
    Sized: ($, { width, room, narrow }) => {
      const next = $.evolve({ width, room, narrow });
      const layout = layoutOf({ width });
      return $.model.book && !$.model.drawings[layout]
        ? next.run(Draw.make({ layout, pieces: Object.keys($.model.book) }))
        : next;
    },
    Covered: ($, { foot }) => $.evolve({ foot }),
    Chose: ($, { stretch, show, bring, heard, speed }) => {
      const same = $.model.chosen;
      if (
        same.piece === stretch.piece &&
        same.from === stretch.from &&
        same.to === stretch.to &&
        !show &&
        !bring
      )
        return $;
      const next = chooseBars($, stretch, {
        mark: null,
        sheet: "",
        ...(heard && { heard, speed }),
      });
      return show
        ? next.run(Show.make({ id: `piece-${stretch.piece}`, whole: true }))
        : bring
          ? next.run(Show.make({ id: barId(stretch.piece, stretch.from) }))
          : next;
    },
    Stepped: ($, { by, widen }) => {
      const { chosen, anchor, book } = $.model;
      const score = book[chosen.piece];
      // A press with Shift names the bar itself; the arrows step from the moving end.
      const moving = chosen.from === anchor ? chosen.to : chosen.from;
      const bar = within(score, widen && Math.abs(by) > 1 ? by : moving + by);
      const [from, to] = widen
        ? [Math.min(anchor, bar), Math.max(anchor, bar)]
        : [bar, bar];
      return chooseBars($, { piece: chosen.piece, from, to }, { mark: null })
        .evolve({ anchor: widen ? anchor : bar })
        .run(Show.make({ id: barId(chosen.piece, bar) }));
    },
    Lined: ($, { by }) => {
      const { chosen, book } = $.model;
      const layout = book[chosen.piece].layouts[layoutOf($.model)];
      const at = layout.bars.find(([bar]) => bar === chosen.from);
      const middle = (at[2] + at[3]) / 2;
      const line = layout.bars.filter(([, system]) => system === at[1] + by);
      if (!line.length) return $;
      const bar = line.toSorted(
        (a, b) =>
          Math.abs((a[2] + a[3]) / 2 - middle) - Math.abs((b[2] + b[3]) / 2 - middle),
      )[0][0];
      return chooseBars(
        $,
        { piece: chosen.piece, from: bar, to: bar },
        { mark: null },
      ).run(Show.make({ id: barId(chosen.piece, bar) }));
    },
    OpenedMark: ($, { id, show, other }) => chooseMark($, id, show, other),
    Commented: ($) =>
      $.run(
        ComposeThread.make({
          item: `bar:${$.model.chosen.piece}-${$.model.chosen.from}`,
        }),
      ),
    LetGo: ($) => $.evolve({ trial: null, moving: null }),
    // A mark one bar earlier or later, as a finger or the keyboard moves it.
    Nudged: ($, { id, by }) => {
      const mark = theMark($, id);
      const score = $.model.book[mark.piece];
      const [from, to] = [mark.from + by, mark.to + by];
      if (from < firstBar(score) || to > lastBar(score)) return $;
      return $.evolve({ chosen: { piece: mark.piece, from, to }, item: null }).run(
        markRecord(readingOf($.props, $.model), { ...mark, from, to }, "Moved a mark"),
        Show.make({ id: barId(mark.piece, from) }),
      );
    },
    Repeated: ($) => {
      const again = !$.model.again;
      return $.evolve({ again }).run(SayAgain.make({ again }));
    },
    Mored: ($) => $.evolve({ more: !$.model.more }),
    Belongs: ($, { voice }) =>
      $.evolve({
        whose:
          VOICES.filter((v) =>
            v === voice ? !$.model.whose.includes(v) : $.model.whose.includes(v),
          ).join("") || $.model.whose,
      }),
    Moving: ($, { id, piece, from }) => {
      const mark = theMark($, id);
      if (!mark || $.model.week !== null) return $;
      const score = $.model.book[piece];
      const long = mark.to - mark.from;
      const start = Math.min(lastBar(score) - long, within(score, from));
      const voices = [...mark.voices].filter((v) => score.voices.includes(v)).join("");
      if (start < firstBar(score) || !voices) return $;
      return $.evolve({
        moving: () => ({ id, piece, from: start, to: start + long, voices }),
      });
    },
    Placed: ($) => {
      const { moving } = $.model;
      if (!moving) return $;
      const reading = readingOf($.props, $.model);
      const mark = theMark($, moving.id);
      const before = marksOf(reading.data, reading.state, {
        ...$.model,
        moving: null,
      }).find(({ id }) => id === moving.id);
      if (before.piece === mark.piece && before.from === mark.from)
        return $.evolve({ moving: null });
      return chooseMark($, moving.id, false)
        .evolve({ moving: null })
        .run(markRecord(reading, mark, "Moved a mark"));
    },
    PickedBars: ($, { id, other }) => {
      const reading = readingOf($.props, $.model);
      const mark = theMark($, id);
      const [from, to] = other ? mark.unsure.other : [mark.from, mark.to];
      return $.evolve({ chosen: { piece: mark.piece, from, to }, mark: id }).run(
        markRecord(reading, { ...mark, from, to }, "Said which bars a mark belongs to"),
        Show.make({ id: barId(mark.piece, from) }),
      );
    },
    OpenedThread: ($, { thread }) => $.run(OpenThread.make({ thread })),
    Rubbed: ($, { id, rubbed }) =>
      $.run(
        markRecord(
          readingOf($.props, $.model),
          { ...theMark($, id), rubbed },
          rubbed ? "Rubbed out, mended" : "Put a mark back",
        ),
      ),
    Voiced: ($, { id, voice }) => {
      const mark = theMark($, id);
      const voices = VOICES.filter((v) =>
        v === voice ? !mark.voices.includes(v) : mark.voices.includes(v),
      ).join("");
      return voices
        ? $.run(
            markRecord(
              readingOf($.props, $.model),
              { ...mark, voices },
              "Changed whose mark it is",
            ),
          )
        : $;
    },
    Typed: ($, { value }) => {
      const at = noteKey($.model.chosen);
      const notes = noted($.model, at, value);
      return $.evolve({ notes: () => notes }).run(
        keepNotes($, notes, true),
        ...keepWords($, at, value),
      );
    },
    Recalled: ($, { words }) => {
      const at = noteKey($.model.chosen);
      return words === wordsOf($.model) || !draftFor($.reads.markDraft, at)
        ? $
        : $.evolve({ notes: () => noted($.model, at, words) });
    },
    Writing: ($, { on }) => {
      const at = noteKey($.model.chosen);
      // A note thrown away and called back by Undo is Leaf's to give.
      const words =
        wordsOf($.model) || (on ? draftFor($.reads.markDraft, at)?.text : "");
      const notes = noted($.model, at, words);
      return $.evolve({ writing: on, notes: () => notes }).run(
        keepNotes($, notes, on),
        HtmlCommand.focus(on ? Field : WriteButton, noop, { preventScroll: true }),
      );
    },
    Called: ($) => {
      const now = $.reads.markDraft;
      const [piece, from, to] = (now?.payload?.at ?? "").split(" ");
      if (!now?.text || !$.model.book?.[piece]) return $;
      const stretch = { piece, from: Number(from), to: Number(to) };
      const notes = noted($.model, noteKey(stretch), now.text);
      return chooseBars($, stretch, {
        mark: null,
        sheet: "",
        writing: true,
        notes: () => notes,
      }).run(
        keepNotes($, notes, true),
        Show.make({ id: barId(piece, from) }),
        HtmlCommand.focus(Field, noop, { preventScroll: true }),
      );
    },
    Resumed: ($, { stretch }) =>
      chooseBars($, stretch, { mark: null, sheet: "", writing: true }).run(
        keepNotes($, $.model.notes, true),
        HtmlCommand.focus(Field, noop, { preventScroll: true }),
      ),
    Left: ($) => {
      const at = noteKey($.model.chosen);
      const notes = noted($.model, at, "");
      return $.evolve({ writing: false, notes: () => notes }).run(
        keepNotes($, notes, false),
        ...dropWords($, at),
        HtmlCommand.focus(WriteButton, noop, { preventScroll: true }),
      );
    },
    Wrote: ($) => {
      const at = noteKey($.model.chosen);
      const words = wordsOf($.model).trim();
      if (!words) return $;
      const { chosen, whose, book } = $.model;
      const reading = readingOf($.props, $.model);
      // Past the largest number among marks in force: their count drops after an Undo.
      const serial =
        1 +
        Math.max(
          0,
          ...Object.keys($.props.state?.mark?.units ?? {}).map((id) =>
            Number(/-own(\d+)$/.exec(id)?.[1] ?? 0),
          ),
        );
      const voices = [...book[chosen.piece].voices]
        .filter((v) => whose.includes(v))
        .join("");
      const mark = {
        id: `${chosen.piece}-${chosen.from}-own${serial}`,
        ...chosen,
        voices: voices || book[chosen.piece].voices,
        words,
        rubbed: false,
      };
      const notes = noted($.model, at, "");
      return $.evolve({
        writing: false,
        notes: () => notes,
        mark: mark.id,
        side: "memo",
      }).run(
        keepNotes($, notes, false),
        markRecord(
          reading,
          mark,
          "Wrote on the score",
          draftFor($.reads.markDraft, at)?.attempt,
        ),
        HtmlCommand.focus(WriteButton, noop, { preventScroll: true }),
      );
    },
    Heard: ($) => {
      const { chosen, book, speed, heard } = $.model;
      if (barsSing($.model)) return $.evolve({ singing: null }).run(Hush.make());
      const score = book[chosen.piece];
      const piece = pieceOf(dataOf($.props), chosen.piece);
      const take = $.model.take + 1;
      return $.evolve({ singing: chosen.piece, take }).run(
        Sing.make({
          take,
          id: $.props.id,
          ...chosen,
          score,
          layout: layoutOf($.model),
          tempo: (piece.tempo * speed) / 100,
          heard,
          pulse: piece.pulse,
          hold: piece.hold ?? 1,
        }),
      );
    },
    Gave: ($) => {
      if ($.model.singing === "notes")
        return $.evolve({ singing: null }).run(Hush.make());
      const { piece, from, to } = $.model.chosen;
      const take = $.model.take + 1;
      return $.evolve({ singing: "notes", pitched: true, take }).run(
        Give.make({ take, notes: firstNotes($.model.book[piece], from, to) }),
      );
    },
    Stopped: ($) => $.evolve({ singing: null, pitched: false }).run(Hush.make()),
    Fell: ($, { take }) => (take === $.model.take ? $.evolve({ singing: null }) : $),
    // From everybody, a press is for that voice alone; after that it adds or takes away.
    Toggled: ($, { voice }) => {
      const { heard, chosen, book } = $.model;
      const all = [...book[chosen.piece].voices];
      const now = all.filter((v) => heard.includes(v));
      const next =
        now.length === all.length
          ? [voice]
          : all.filter((v) => (v === voice ? !now.includes(v) : now.includes(v)));
      return $.evolve({
        heard: next.length && next.length < all.length ? next.join("") : "SATB",
        singing: null,
        pitched: false,
      }).run(Hush.make());
    },
    Paced: ($, { speed }) => $.evolve({ speed, singing: null }).run(Hush.make()),
    Put: ($) => {
      const { items, book, data } = readingOf($.props, $.model);
      const { chosen, minutes } = $.model;
      const already = matching(items, chosen);
      if (already) return $.evolve({ item: already.id });
      const piece = pieceOf(data, chosen.piece);
      const serial =
        1 +
        Math.max(0, ...items.map(({ id }) => Number(/^put-(\d+)$/.exec(id)?.[1] ?? 0)));
      const item = {
        id: `put-${serial}`,
        ...chosen,
        minutes: minutes ?? wants(piece, book[chosen.piece], chosen.from, chosen.to),
      };
      return planned($, items.toSpliced(placeForNew(items), 0, item)).evolve({
        item: item.id,
      });
    },
    ChoseItem: ($, { id, show }) => chooseItem($, id, show),
    Lengthened: ($, { by }) => {
      const { items, book, data } = readingOf($.props, $.model);
      const { item, chosen, minutes } = $.model;
      if (item && items.find(({ id }) => id === item).minutes + by < LEAST) return $;
      if (item)
        return planned(
          $,
          items.map((one) =>
            one.id === item ? { ...one, minutes: one.minutes + by } : one,
          ),
        );
      const now =
        minutes ??
        wants(pieceOf(data, chosen.piece), book[chosen.piece], chosen.from, chosen.to);
      return $.evolve({ minutes: Math.max(LEAST, now + by) });
    },
    Stretching: ($, { id, minutes }) => {
      const { items } = readingOf($.props, $.model);
      return $.evolve({
        trial: () =>
          items.map(bare).map((one) => (one.id === id ? { ...one, minutes } : one)),
      });
    },
    Shifting: ($, { id, minute }) => {
      const { items } = readingOf($.props, $.model);
      const moved = items.find((one) => one.id === id);
      if (!moved) return $;
      const others = timed(items.filter((one) => one.id !== id));
      const at = others.findIndex(
        (one) => minute < (one.start + one.end) / 2 + moved.minutes / 2,
      );
      const next = others.toSpliced(at < 0 ? others.length : at, 0, moved).map(bare);
      return next.every((one, i) => one.id === items[i].id)
        ? $
        : $.evolve({ trial: () => next });
    },
    Dropped: ($) => {
      const { trial } = $.model;
      if (!trial) return $;
      const { data, state } = readingOf($.props, $.model);
      const before = itemsOf(data, state, { trial: null });
      const same =
        trial.length === before.length &&
        trial.every(
          (item, i) => item.id === before[i].id && item.minutes === before[i].minutes,
        );
      return same ? $.evolve({ trial: null }) : planned($, trial);
    },
    Shifted: ($, { by }) => {
      const { items } = readingOf($.props, $.model);
      const at = items.findIndex(({ id }) => id === $.model.item);
      const to = at + by;
      if (at < 0 || to < 0 || to >= items.length) return $;
      return planned($, items.toSpliced(at, 1).toSpliced(to, 0, items[at]));
    },
    Removed: ($) => {
      const { items } = readingOf($.props, $.model);
      const at = items.findIndex(({ id }) => id === $.model.item);
      if (at < 0) return $;
      const rest = items.toSpliced(at, 1);
      const next = rest[Math.min(at, rest.length - 1)];
      const taken = planned($, rest).evolve({ item: null });
      return next
        ? taken.run(
            HtmlCommand.focus(BlockRef.at(next.id), noop, { preventScroll: true }),
          )
        : taken;
    },
    Emptied: ($) => {
      const { items } = readingOf($.props, $.model);
      return planned(
        $,
        items.filter((item) => !item.piece),
      ).evolve({ item: null });
    },
    Shut: ($) => $.evolve({ tapped: false, writing: false }),
    Took: ($) => {
      const { chosen, heard, speed, book } = $.model;
      const { home } = readingOf($.props, $.model);
      const voices = [...book[chosen.piece].voices]
        .filter((v) => heard.includes(v))
        .join("");
      if (!voices) return $;
      const rest = home.filter(
        (item) => !(matching([item], chosen) && item.voices === voices),
      );
      return takenHome(
        $,
        goesHome($.model, home) ? rest : [...rest, { ...chosen, voices, speed }],
      );
    },
    Untook: ($, { at, voice }) => {
      const { home } = readingOf($.props, $.model);
      return takenHome(
        $,
        home.flatMap((item, i) => {
          if (i !== at) return [item];
          const voices = item.voices.replace(voice, "");
          return voices ? [{ ...item, voices }] : [];
        }),
      );
    },
    Turned: ($, { side }) =>
      $.evolve({
        side: side === "all" ? "memo" : side,
        mark: side === "memo" ? $.model.mark : null,
      }),
    Raised: ($, { sheet }) => {
      const next = $.model.sheet === sheet ? "" : sheet;
      return $.evolve({ mark: null, sheet: next, side: next || $.model.side });
    },
    Paged: ($, { by }) => {
      const music = readingOf($.props, $.model).items.filter((item) => item.piece);
      if (!music.length) return $;
      const at = music.findIndex(({ id }) => id === $.model.item);
      const next = at < 0 ? 0 : Math.min(music.length - 1, Math.max(0, at + by));
      return chooseItem($, music[next].id, true).evolve({ sheet: "" });
    },
    Asked: ($, { singer }) =>
      $.evolve({ singer: $.model.singer === singer ? null : singer }).run(
        ShowCard.make(),
      ),
    Answered: ($, { singer, reads, minute }) => {
      const { data, choir } = readingOf($.props, $.model);
      const who = choir.find(({ id }) => id === singer);
      const at = minute === undefined ? "" : clock(data.rehearsal.start, minute);
      const words = {
        here: "is coming",
        late: `is coming at ${at}`,
        leaves: `is leaving at ${at}`,
        listens: "is coming to listen, not to sing",
        away: "isn’t coming",
      }[reads];
      return $.run(
        record(
          "singer",
          {
            singer,
            says: `${who.full} ${words}`,
            reads,
            ...(reads === "late" && { from: minute }),
            ...(reads === "leaves" && { until: minute }),
          },
          `${who.name} ${words}`,
        ),
      );
    },
    Went: ($, { week }) => {
      const { data } = readingOf($.props, $.model);
      const last = data.evenings.length;
      const next = Math.min(last, Math.max(0, week));
      return $.evolve({ week: next === last ? null : next });
    },
    Opened: ($, { on }) => {
      const next = $.evolve({
        letters: on,
        turns: [],
        notes: () => withoutLetters($.model),
      });
      return on
        ? next
        : next.run(
            ...putDown($),
            keepNotes($, withoutLetters($.model), $.model.writing),
            HtmlCommand.focus(HandButton, noop, { preventScroll: true }),
          );
    },
    Edited: ($, { to, value }) => {
      // An emptied box stays empty while she types; left empty, the page's letter returns.
      const { kept } = readingOf($.props, $.model).letters.find((one) => one.to === to);
      const { [letterKey(to)]: _, ...rest } = $.model.notes;
      const notes = value === kept ? rest : { ...rest, [letterKey(to)]: value };
      return $.evolve({ notes: () => notes }).run(keepNotes($, notes, $.model.writing));
    },
    LetterSettled: ($, { to }) => {
      if (!(letterKey(to) in $.model.notes)) return $;
      const notes = noted($.model, letterKey(to), "");
      return $.evolve({ notes: () => notes, turns: turned($, to) }).run(
        ...putDown($, to),
        keepNotes($, notes, $.model.writing),
      );
    },
    Afresh: ($, { to }) => {
      const letter = readingOf($.props, $.model).letters.find((one) => one.to === to);
      const notes = noted($.model, letterKey(to), "");
      return $.evolve({ notes: () => notes, turns: turned($, to) }).run(
        letterRecord(letter, letter.now, letter.now),
        keepNotes($, notes, $.model.writing),
      );
    },
    TookBack: ($) => {
      const last = $.model.turns.at(-1);
      if (!last) return $;
      return $.evolve({ turns: $.model.turns.slice(0, -1) }).run(
        UndoAction.make(last),
        ShowLetter.make({ to: last.unit ?? "" }),
      );
    },
    HandedOver: ($) => {
      const reading = readingOf($.props, $.model);
      const all = outgoing(reading.letters);
      const now = new Date();
      const sent = sentOf($.props.state)?.letters;
      const changed = all.filter(
        ({ to, text }) => !sent?.some((old) => old.to === to && old.text === text),
      );
      const gone = (sent ?? []).filter((old) => !all.some(({ to }) => to === old.to));
      const names = (some) => some.map(({ to }) => to).join(", ");
      const what = sent
        ? `Handed over again. Changed: ${names(changed) || "nothing"}.${gone.length ? ` No longer wanted: ${names(gone)}.` : ""}`
        : `Handed over ${all.length} letters: ${names(all)}.`;
      const notes = withoutLetters($.model);
      // The button it was opened from says what was handed over, and what the agent
      // answers shows on the page, which the open window would cover.
      return $.evolve({ letters: false, notes: () => notes, turns: [] }).run(
        ...putDown($),
        keepNotes($, notes, $.model.writing),
        record(
          "handover",
          {
            says: `${what} The order: ${planWords(reading.data, reading.book, reading.items)}`,
            at: `${now.getHours() % 12 || 12}.${String(now.getMinutes()).padStart(2, "0")}`,
            letters: all,
          },
          "the handover",
        ),
        HtmlCommand.focus(HandButton, noop, { preventScroll: true }),
      );
    },
    Travelled: ($, { id, key }) => {
      const [kind, ...rest] = key.split(":");
      const name = rest.join(":");
      const { data, items } = readingOf($.props, $.model);
      const there = (next) => next.evolve({ shown: () => ({ id, at: key }) });
      const nowhere = $.evolve({ shown: () => ({ id, at: null }) });
      if (!$.model.book) return nowhere;
      if (kind === "bar") {
        const [, piece, bar] = /^(.+)-(\d+)$/.exec(name) ?? [];
        const score = $.model.book[piece];
        if (!score?.bars.some(([one]) => one === Number(bar))) return nowhere;
        const stretch = { piece, from: Number(bar), to: Number(bar) };
        return there(chooseBars($, stretch, { mark: null })).run(
          Show.make({ id: barId(piece, bar) }),
        );
      }
      if (kind === "mark")
        return theMark($, name) ? there(chooseMark($, name, true)) : nowhere;
      if (kind === "item")
        return items.some((item) => item.id === name)
          ? there(chooseItem($, name, false)).evolve({ side: "order", sheet: "order" })
          : nowhere;
      if (kind === "singer")
        return data.singers.some((singer) => singer.id === name)
          ? there($.evolve({ side: "choir", sheet: "choir", singer: name }))
          : nowhere;
      if (kind === "line") return there($.evolve({ side: "memo", sheet: "memo" }));
      return nowhere;
    },
  },
  view: (h, model) => {
    const data = dataOf(h.props);
    if (!data || !model.book)
      return renderHost(h, (root) =>
        root.children(
          h.div
            .key("scores")
            .class("scores")
            .children(Tell(h, { props: { busy: true } })),
        ),
      );
    const reading = readingOf(h.props, model);
    return withKeys(
      h,
      { title: "While they sing", at: "host", rows: stopKeys(model) },
      () =>
        renderHost(h, (root) =>
          root
            .class(
              `${model.tapped ? "tapped " : ""}${model.sheet ? `raised raised-${model.sheet}` : ""}${model.week === null ? "" : " past"}`,
            )
            .onMount(Hands())
            .children(
              programme(h, model, reading),
              h.div
                .key("scores")
                .class("scores")
                .style({ "--lf-bottom": `${model.foot}px` })
                .onMount(Measure())
                .children(
                  model.drawings[layoutOf(model)]
                    ? null
                    : Tell(h, { props: { busy: true } }),
                  data.pieces.map((piece) => sheet(h, model, reading, piece)),
                ),
              side(h, model, reading),
              desk(h, model, reading),
              post(h, model, reading),
            ),
        ),
    );
  },
});

let spokenRaw = "";
let spokenList = [];
function exchangesOf(h) {
  const raw = h.reads.spoken ?? "";
  if (raw !== spokenRaw) {
    spokenRaw = raw;
    try {
      spokenList = raw ? JSON.parse(raw) : [];
    } catch {
      spokenList = [];
    }
  }
  return spokenList;
}
const talked = (h, datum) =>
  exchangesOf(h).some((ex) => ex.item === datum) ? " talked" : "";
const exchangeFor = (h, datum) =>
  exchangesOf(h).find((ex) => ex.item === datum) ?? null;

function exchangeSlip(h, ex, { key, heading, person } = {}) {
  if (!ex) return null;
  const who = ex.agent || "Assistant";
  return h.button
    .key(key ?? `ex-${ex.id}`)
    .attr("type", "button")
    .class(`exchange${ex.asksUser ? " asks-user" : ""}`)
    .on("click", Msg.OpenedThread({ thread: ex.id }))
    .children(
      heading ? h.span.class("about").children(heading) : null,
      h.span
        .class("quote")
        .children(person ? h.b.children(`${person}: `) : null, `“${ex.said}”`),
      ex.reply
        ? h.span
            .class("answer")
            .children(
              h.b.children(ex.asksUser ? `${who} asks: ` : `${who}: `),
              ex.reply,
            )
        : null,
    );
}
// Leaf's own icon, at the desk's top corner, so that its notices rise clear of the desk, or
// among the tabs on the podium.
const leaf = (h, seat) =>
  h.div
    .key("leaf")
    .class("leaf")
    .children(
      (h.props.children ?? [])
        .filter((child) => child.attrs?.class === seat)
        .map((child) => renderSource(h, child)),
    );
const press = (h, words, message) =>
  h.button.attr("type", "button").on("click", message).children(words);

// ---- The concert, along the top ------------------------------------------------------

function programme(h, model, { data, book, marks, items }) {
  const { rehearsal, evenings } = data;
  const week = model.week ?? evenings.length;
  const as = model.week === null ? null : evenings[model.week];
  return h.header
    .key("programme")
    .class("programme")
    .onMount(NoteAgain({ id: h.props.id }))
    .children(
      h.h1.children(
        `Choir, ${weekday(rehearsal.date)} ${clock(rehearsal.start, 0)}`,
        h.small.children(
          `${dayMonth(rehearsal.date)}. Concert ${shortDay(rehearsal.concert)}, ${inWords(rehearsal.left.length)} rehearsals after this`,
        ),
      ),
      h.nav
        .class("pieces")
        .attr("aria-label", "The concert, in order")
        .children(
          data.pieces.map((piece) => {
            const score = book[piece.id];
            const bars = lastBar(score) + 1;
            const at = (bar) => `${(bar / bars) * 100}%`;
            const own = marks.filter((mark) => mark.piece === piece.id && !mark.rubbed);
            const wrong = own.filter((mark) => !mark.good).length;
            const firstItem = items.find((item) => item.piece === piece.id);
            return h.button
              .key(piece.id)
              .attr("type", "button")
              .class(model.chosen.piece === piece.id ? "piece on" : "piece")
              .style({ "--bars": String(bars) })
              .attr(
                "aria-label",
                `${piece.title}, ${wrong ? `${wrong} ${wrong === 1 ? "mark" : "marks"}` : "nothing marked wrong"}`,
              )
              .on(
                "click",
                model.chosen.piece !== piece.id && firstItem
                  ? Msg.ChoseItem({ id: firstItem.id, show: true })
                  : Msg.Chose({
                      stretch:
                        model.chosen.piece === piece.id
                          ? model.chosen
                          : {
                              piece: piece.id,
                              from: firstBar(score),
                              to: firstBar(score),
                            },
                      show: true,
                    }),
              )
              .children(
                h.span.class("name").children(piece.short),
                h.span.class("line").children(
                  items
                    .filter((item) => item.piece === piece.id)
                    .map((item) =>
                      h.i
                        .key(item.id)
                        .class("tonight")
                        .style({
                          left: at(item.from),
                          width: at(item.to + 1 - item.from),
                        }),
                    ),
                  own
                    .filter((mark) => !mark.good)
                    .map((mark) =>
                      h.i
                        .key(mark.id)
                        .class("wrong")
                        .style({
                          left: at(mark.from),
                          width: at(mark.to + 1 - mark.from),
                          height: `${3 + mark.count * 3}px`,
                        }),
                    ),
                ),
              );
          }),
        ),
      h.div
        .class("weeks")
        .attr("role", "group")
        .attr("aria-label", "Marks, week by week")
        .children(
          press(h, "‹", Msg.Went({ week: week - 1 }))
            .attr("aria-label", "The rehearsal before")
            .attr("disabled", week === 0 ? "" : undefined),
          h.span
            .attr("aria-live", "polite")
            .children(as ? `after ${shortDay(as.date)}` : "marks tonight"),
          press(h, "›", Msg.Went({ week: week + 1 }))
            .attr("aria-label", "The rehearsal after")
            .attr("disabled", as ? undefined : ""),
        ),
    );
}

// ---- A piece -------------------------------------------------------------------------

const stopKeys = (model) => [
  {
    id: "rehearsal.stop",
    title: "Stop",
    keys: ["Escape"],
    when: Boolean(model.singing),
    message: Msg.Stopped(),
  },
];
const barKeys = (model) => [
  {
    id: "rehearsal.bar-back",
    title: "Bar before",
    keys: ["ArrowLeft"],
    repeat: true,
    message: Msg.Stepped({ by: -1, widen: false }),
  },
  {
    id: "rehearsal.bar-on",
    title: "Bar after",
    keys: ["ArrowRight"],
    repeat: true,
    message: Msg.Stepped({ by: 1, widen: false }),
  },
  {
    id: "rehearsal.line-up",
    title: "Line above",
    keys: ["ArrowUp"],
    repeat: true,
    message: Msg.Lined({ by: -1 }),
  },
  {
    id: "rehearsal.line-down",
    title: "Line below",
    keys: ["ArrowDown"],
    repeat: true,
    message: Msg.Lined({ by: 1 }),
  },
  {
    id: "rehearsal.widen-back",
    title: "Bracket one bar back",
    keys: ["Shift+ArrowLeft"],
    repeat: true,
    message: Msg.Stepped({ by: -1, widen: true }),
  },
  {
    id: "rehearsal.widen-on",
    title: "Bracket one bar on",
    keys: ["Shift+ArrowRight"],
    repeat: true,
    message: Msg.Stepped({ by: 1, widen: true }),
  },
  {
    id: "rehearsal.hear",
    title: barsSing(model) ? "Stop" : "Hear the bars",
    keys: PRESS,
    message: Msg.Heard(),
  },
  {
    id: "rehearsal.comment",
    title: "Comment on the bars",
    keys: ["c"],
    message: Msg.Commented(),
  },
  {
    id: "rehearsal.write",
    title: "Write on the bars",
    keys: ["Insert"],
    message: Msg.Writing({ on: true }),
  },
];

const WORD = { wide: 25, middle: 24, narrow: 23 };
const wideOf = (words, size) => Math.ceil(words.length * size * 0.37) + 14;

/* Air over the first piece, so that the opening view ends between two lines of music: as
 * much as takes the line the desk would cut out of sight, where less than half of a line
 * is lost by it. */
const TITLE = 52;
function airOver({ systems }, { room, narrow }, scale, size) {
  if (narrow || !room || systems.length < 2) return 0;
  const foot = room - TITLE;
  const line = (systems[1][0] - systems[0][0]) * scale;
  for (const [top, bottom] of systems.slice(1)) {
    const air = foot - ((top - 300) * scale - size);
    if (air > 0 && bottom * scale > foot) return air < line / 2 ? Math.ceil(air) : 0;
  }
  return 0;
}

function sheet(h, model, reading, piece) {
  const { data, book, marks, items, choir } = reading;
  const score = book[piece.id];
  const layout = layoutOf(model);
  const places = score.layouts[layout];
  const [wide, high] = places.size;
  const drawing = model.drawings[layout]?.[piece.id];
  const chosen = model.chosen.piece === piece.id ? model.chosen : null;
  const own = marks.filter((mark) => mark.piece === piece.id);
  const tonight =
    model.week === null ? items.filter((item) => item.piece === piece.id) : [];
  const scale = (model.width || 1080) / wide;
  const size = WORD[layout];
  const at = tonight[0]?.start ?? 0;
  const shortVoices = [];
  const coverNotes = [];
  for (const voice of score.voices) {
    const { all, here, extra } = voiceAt(choir, voice, at, data, piece.id);
    const leader = all.find((singer) => singer.leads);
    const noLeader = leader && !here.includes(leader) ? leader : null;
    const asked = own.some(
      (mark) => !mark.rubbed && !mark.good && mark.voices.includes(voice),
    );
    const short = few(here.length, all.length);
    if (extra.length) {
      coverNotes.push(
        `${here.length} ${VOICE[voice]} (+${extra.map((s) => s.name).join(", ")}${noLeader ? ` for ${noLeader.name}` : ""})`,
      );
    } else if (short || (noLeader && asked)) {
      shortVoices.push(
        `${here.length} ${VOICE[voice]}${shortVoices.length ? "" : ` of ${all.length}`}${noLeader ? `, no ${noLeader.name}` : ""}`,
      );
    }
  }
  const words = placeWords(h, {
    model,
    piece,
    places,
    own,
    tonight,
    scale,
    size,
    reading,
  });
  return h.section
    .key(piece.id)
    .id(`piece-${piece.id}`)
    .class("score")
    .style({
      "--air": `${piece === data.pieces[0] ? airOver(places, model, scale, size) : 0}px`,
    })
    .children(
      h.header.class("title").children(
        h.h2.children(piece.title),
        h.p.class("by").children(piece.by),
        h.p.class("last").children(
          coverNotes.map((words) =>
            h.span.key(words).class("key-cover").children(words),
          ),
          shortVoices.map((words, i) =>
            h.span
              .key(words)
              .class("key-to")
              .children(
                i < shortVoices.length - 1
                  ? words
                  : `${words} at ${clock(data.rehearsal.start, at)}`,
              ),
          ),
          h.span.key("beat").class("beat").children(piece.beat),
        ),
      ),
      h.div
        .key("stand")
        .class("stand")
        .children(
          withKeys(
            h,
            {
              title: `On the bars of ${piece.short}`,
              rows: chosen ? barKeys(model) : [],
            },
            (keys) =>
              keys
                .scope(h.div)
                .ref(Sheet.at(piece.id))
                .class("sheet")
                .attr("data-sheet", piece.id)
                .attr("tabindex", "0")
                .attr("role", "group")
                .attr(
                  "aria-label",
                  `${piece.title}, ${chosen ? barWords(score, chosen.from, chosen.to) : "no bars chosen"}`,
                )
                .style({ "aspect-ratio": `${wide} / ${high}` })
                .on("focus", ({ focusVisible }) =>
                  focusVisible && !chosen
                    ? Msg.Chose({
                        stretch: {
                          piece: piece.id,
                          from: firstBar(score),
                          to: firstBar(score),
                        },
                        show: false,
                      })
                    : undefined,
                )
                .children(
                  h.svg
                    .key("under")
                    .class("under")
                    .attrs({ viewBox: `0 0 ${wide} ${high}`, "aria-hidden": "true" })
                    .children(
                      chosen
                        ? stretches(places, chosen.from, chosen.to).map((part) =>
                            h.rect
                              .key(`wash${part.system}`)
                              .class("wash")
                              .attrs({
                                x: String(part.left),
                                y: String(part.top - 180),
                                width: String(part.right - part.left),
                                height: String(part.bottom - part.top + 360),
                              }),
                          )
                        : null,
                    ),
                  h.div
                    .key(`drawing-${layout}`)
                    .class("engraving")
                    .attr("aria-hidden", "true")
                    .prop("innerHTML", drawing ?? ""),
                  h.svg
                    .key("pencil")
                    .class("pencil")
                    .attrs({ viewBox: `0 0 ${wide} ${high}` })
                    .children(
                      places.bars.map(([bar, system, left, right], i) =>
                        (places.bars.findIndex(([other]) => other === bar) === i
                          ? itemMarks(h.rect, `bar:${piece.id}-${bar}`, null, {
                              label: `${piece.short}, ${bar ? `bar ${bar}` : "the upbeat"}`,
                            }).attr("id", barId(piece.id, bar))
                          : h.rect
                        )
                          .key(`bar${i}`)
                          .class("bar")
                          .attrs({
                            "data-bar": String(bar),
                            "data-piece": piece.id,
                            x: String(left),
                            y: String(places.systems[system][0] - 500),
                            width: String(right - left),
                            height: String(
                              places.systems[system][1] -
                                places.systems[system][0] +
                                1000,
                            ),
                          }),
                      ),
                      tonight.map((item) =>
                        h.path
                          .key(`tonight-${item.id}`)
                          .class(item.id === model.item ? "tonight on" : "tonight")
                          .attr(
                            "d",
                            brackets(stretches(places, item.from, item.to), item.id),
                          ),
                      ),
                      own.flatMap((mark) => lines(h, places, mark, model)),
                    ),
                  writing(h, words, { model, piece, reading }),
                  chosen ? ends(h, places, chosen, wide, high) : null,
                  h.i.key("playhead").class("playhead").attr("aria-hidden", "true"),
                ),
          ),
        ),
    );
}

// The lines a mark draws, in both places while it isn't sure which is meant.
function lines(h, places, mark, model) {
  const at = [[mark.from, mark.to]];
  if (mark.unsure && !mark.rubbed) at.push(mark.unsure.other);
  const long = mark.voices.length > 2 || mark.good;
  return at.map(([from, to], i) => {
    const parts = stretches(places, from, to, mark.voices);
    const seed = `${mark.id}${i}`;
    return h.path
      .key(`mark-${mark.id}-${i}`)
      .class(
        `mark${mark.rubbed ? " rubbed" : ""}${mark.good ? " good" : ""}${mark.unsure ? " unsure" : ""}${model.mark === mark.id ? " on" : ""}`,
      )
      .attr(
        "d",
        parts
          .map((part) =>
            long
              ? Array.from({ length: mark.good ? 1 : mark.count }, (_, n) =>
                  over({ ...part, top: part.top - n * 45 }, `${seed}${n}`),
                ).join("")
              : lasso(part, seed, mark.count),
          )
          .join(""),
      );
  });
}

// The handles at the two ends of the bracket under the hand.
function ends(h, places, { piece, from, to }, wide, high) {
  const parts = stretches(places, from, to);
  const [first, last] = [parts[0], parts.at(-1)];
  const handle = (key, x, part, anchor) =>
    h.i
      .key(key)
      .class(`end ${key}`)
      .attrs({ "data-end": String(anchor), "data-piece": piece, "aria-hidden": "true" })
      .style({
        left: `${(x / wide) * 100}%`,
        top: `${((part.top - 180) / high) * 100}%`,
        height: `${((part.bottom - part.top + 360) / high) * 100}%`,
      });
  return [
    handle("start", first.left, first, to),
    handle("stop", last.right, last, from),
  ];
}

// Everything in handwriting on a sheet, each with its place: what each mark says, and
// tonight's minutes.
function placeWords(h, { model, piece, places, own, tonight, scale, size, reading }) {
  const { rehearsal } = reading.data;
  const tall = size;
  const words = [
    ...tonight.map((item) => {
      const [part] = stretches(places, item.from, item.to);
      const said = `${clock(rehearsal.start, item.start)}, ${item.minutes} min`;
      return {
        key: `item-${item.id}`,
        item,
        said,
        x: part.left * scale + 2,
        y: (part.top - 200) * scale - tall,
        away: -1,
        wide: wideOf(said, size),
        tall,
      };
    }),
    // A note she left unfinished waits on its bars.
    ...Object.entries(model.notes).flatMap(([key, text]) => {
      const [on, from, to] = key.split(" ");
      const chosen = key === noteKey(model.chosen) && model.writing;
      if (on !== piece.id || chosen || model.week !== null) return [];
      const [part] = stretches(places, Number(from), Number(to));
      if (!part) return [];
      const said = `${text} …`;
      return [
        {
          key: `note-${key}`,
          note: { piece: on, from: Number(from), to: Number(to) },
          said,
          x: part.left * scale + 6,
          y: (part.top - 200) * scale - tall,
          away: -1,
          wide: wideOf(said, size),
          tall,
        },
      ];
    }),
    ...own
      .filter((mark) => !mark.rubbed || mark.id === model.mark)
      .flatMap((mark) =>
        [
          [mark.from, mark.to],
          ...(mark.unsure && !mark.rubbed ? [mark.unsure.other] : []),
        ].map(([from, to], i) => {
          const [part] = stretches(places, from, to, mark.voices);
          const below = !mark.good && /^[TB]+$/.test(mark.voices);
          const long = mark.voices.length > 2 || mark.good;
          const said = mark.unsure ? `${mark.words} – here?` : mark.words;
          return {
            key: `${mark.id}-${i}`,
            mark,
            other: i === 1,
            said,
            x: part.left * scale + 6,
            y: below
              ? Math.max(part.low + 290, part.bottom + 60) * scale
              : (long
                  ? part.top - 330 - (mark.count - 1) * 45
                  : Math.min(part.high - 290, part.top - 60)) *
                  scale -
                tall,
            away: below ? 1 : -1,
            wide: wideOf(said, size) + (talked(h, `mark:${mark.id}`) ? 40 : 0),
            tall,
          };
        }),
      ),
  ];
  // The pencil's own lines are in the way of words as notes are.
  const drawn = own
    .filter((mark) => !mark.rubbed)
    .flatMap((mark) =>
      stretches(places, mark.from, mark.to, mark.voices).flatMap((part) => {
        const long = mark.voices.length > 2 || mark.good;
        const rows = long
          ? [[part.top - 340 - (mark.count - 1) * 45, part.top - 290]]
          : [
              [part.high - 320, part.high - 250],
              [part.low + 250, part.low + 320],
            ];
        return rows.map(([top, bottom]) => [
          part.left * scale,
          top * scale,
          part.right * scale,
          bottom * scale,
        ]);
      }),
    );
  const ink = [...inked(places, scale), ...drawn, ...drawn];
  return settle(words, model.width || 1080, ink);
}

function writing(h, words, { model, piece, reading }) {
  return words.map(({ key, mark, item, note, other, said, x, y }) => {
    const style = { left: `${x.toFixed(1)}px`, top: `${y.toFixed(1)}px` };
    if (note)
      return h.button
        .key(key)
        .attr("type", "button")
        .class("word unsent")
        .style(style)
        .on("click", Msg.Resumed({ stretch: note }))
        .children(said);
    if (item)
      return h.button
        .key(key)
        .attr("type", "button")
        .class(`word tonight${item.id === model.item ? " on" : ""}`)
        .style(style)
        .on("click", Msg.ChoseItem({ id: item.id, show: false }))
        .children(said);
    return (
      other
        ? h.button
        : itemMarks(h.button, `mark:${mark.id}`, null, {
            label: `“${mark.words}”, ${piece.short}, ${barWords(reading.book[piece.id], mark.from, mark.to)}`,
          })
    )
      .key(key)
      .attr("type", "button")
      .class(
        `word${mark.good ? " good" : ""}${mark.rubbed ? " rubbed" : ""}${model.mark === mark.id ? " on" : ""}${talked(h, `mark:${mark.id}`)}`,
      )
      .attrs({
        "data-mark": mark.id,
        "data-piece": piece.id,
        "data-from": String(mark.from),
        "aria-pressed": String(model.mark === mark.id),
      })
      .style(style)
      .on("click", Msg.OpenedMark({ id: mark.id, show: false, other }))
      .children(said);
  });
}

// ---- Beside the music ----------------------------------------------------------------

function side(h, model, reading) {
  const tab = (key, words) =>
    press(h, words, Msg.Turned({ side: key }))
      .key(key)
      .attr("aria-pressed", String(model.side === key));
  return h.aside
    .key("side")
    .class("side")
    .children(
      model.narrow && model.sheet
        ? press(h, "×", Msg.Raised({ sheet: "" }))
            .key("close-sheet")
            .class("sheet-close")
            .attr("aria-label", "Close")
        : null,
      h.div
        .key("tabs")
        .class("tabs")
        .children(
          tab("choir", "Choir"),
          tab("memo", "Memo"),
          tab(
            "order",
            reading.state?.plan?.detail?.items || reading.data.earlier
              ? "Order"
              : "Suggested order",
          ),
        ),
      model.side === "choir"
        ? people(h, model, reading)
        : model.side === "order"
          ? orderView(h, model, reading)
          : memoView(h, model, reading),
    );
}

const howSaid = (singer, start) =>
  ({
    late: `from ${clock(start, singer.from)}`,
    leaves: `till ${clock(start, singer.until)}`,
    listens: "listening",
  })[singer.status];

function people(h, model, reading) {
  const { data, choir, home, book, items } = reading;
  const { start } = data.rehearsal;
  const now = nowOf(model, reading);
  const activePiece = model.chosen.piece;
  const activeScore = book[activePiece];
  const coverForVoice = (voice) =>
    (data.cover ?? [])
      .filter((entry) => entry.to === voice)
      .map((entry) => {
        const names = entry.singers
          .map((id) => choir.find((s) => s.id === id))
          .filter((s) => s && !["away", "listens"].includes(s.status))
          .map((s) => s.name);
        const piece = pieceOf(data, entry.piece);
        const missing = entry.for ? choir.find((s) => s.id === entry.for)?.name : null;
        return names.length && piece ? { entry, names, piece, missing } : null;
      })
      .filter(Boolean);
  const lendsTo = (singer) =>
    (data.cover ?? []).find(
      (entry) => entry.singers.includes(singer.id) && entry.to !== singer.voice,
    );
  const waitingOthers = exchangesOf(h).filter(
    (ex) => ex.asksUser && !ex.item.startsWith("singer:"),
  );
  const headingFor = (ex) => {
    if (ex.item.startsWith("item:")) {
      const id = ex.item.slice(5);
      const item = items.find((one) => one.id === id);
      if (item) {
        const title = item.piece ? pieceOf(data, item.piece)?.brief : item.label;
        const bars = item.piece
          ? ` ${barWords(book[item.piece], item.from, item.to).replace(/^bars? /, "")}`
          : "";
        return `${clock(start, item.start)} ${title}${bars}`;
      }
    }
    return ex.title || "";
  };
  return h.div
    .key("people")
    .class("people")
    .children(
      waitingOthers.length
        ? h.div
            .key("waiting")
            .class("waiting-exchanges")
            .children(
              waitingOthers.map((ex) =>
                exchangeSlip(h, ex, {
                  key: `wait-${ex.id}`,
                  heading: headingFor(ex),
                  person: data.rehearsal.conductor,
                }),
              ),
            )
        : null,
      h.p
        .key("at")
        .class("at")
        .children(
          `At ${clock(start, now)}${activeScore && !activeScore.voices.includes("S") ? ` · ${pieceOf(data, activePiece).brief}` : ""}`,
        ),
      VOICES.map((voice) => {
        const {
          all,
          own: ownHere,
          extra,
          here,
        } = voiceAt(choir, voice, now, data, activePiece);
        const absent = all.filter(({ status }) => status === "away");
        const open = all.find(({ id }) => id === model.singer);
        const coversHere = coverForVoice(voice);
        const sectionExchanges = all
          .map((singer) => exchangeFor(h, `singer:${singer.id}`))
          .filter(Boolean);
        const name = (singer) => {
          const lent = lendsTo(singer);
          const detail =
            singer.status === "away"
              ? `${singer.why ?? "away"}${singer.unsure ? "?" : ""}`
              : howSaid(singer, start)
                ? howSaid(singer, start)
                : lent && activePiece === lent.piece
                  ? `(${VOICE[lent.to].slice(0, -1)})`
                  : null;
          return itemMarks(h.button, `singer:${singer.id}`, null, {
            label: singer.full,
          })
            .attr("type", "button")
            .class(
              `singer${singer.leads ? " leads" : ""}${sings(singer, now) ? "" : " missing"}${talked(h, `singer:${singer.id}`)}`,
            )
            .attr("aria-expanded", String(model.singer === singer.id))
            .on("click", Msg.Asked({ singer: singer.id }))
            .children(singer.name, detail ? h.small.children(` ${detail}`) : null);
        };
        const track = data.tracks.find((one) => one.voice === voice);
        const own = home
          .map((item, at) => ({ ...item, at }))
          .filter((i) => i.voices.includes(voice));
        return h.section
          .key(voice)
          .class(few(here.length, all.length) ? "voice thin" : "voice")
          .children(
            h.h3.children(
              capital(VOICE[voice]),
              h.span
                .class("heads")
                .attr("aria-hidden", "true")
                .children(
                  all
                    .toSorted((a, b) => Number(sings(b, now)) - Number(sings(a, now)))
                    .map((singer, place) =>
                      h.i
                        .key(String(place))
                        .class(sings(singer, now) ? "head" : "head open"),
                    ),
                  extra.map((singer) =>
                    h.i.key(`extra-${singer.id}`).class("head borrowed"),
                  ),
                ),
              h.b.children(
                extra.length
                  ? `${ownHere.length}+${extra.length} of ${all.length}`
                  : `${here.length} of ${all.length}`,
              ),
            ),
            h.p
              .class("names")
              .children(all.filter((s) => s.status !== "away").map(name)),
            absent.length ? h.p.class("names absent").children(absent.map(name)) : null,
            coversHere.map(({ entry, names, piece, missing }) =>
              h.p
                .key(`cover-${entry.piece}-${entry.to}`)
                .class("cover-note")
                .children(
                  `+ ${listed(names)} on ${piece.brief}${missing ? ` (for ${missing})` : ""}`,
                ),
            ),
            open ? singerCard(h, open, data) : null,
            sectionExchanges.map((ex) =>
              exchangeSlip(h, ex, {
                key: `ex-${ex.id}`,
                person: data.rehearsal.conductor,
              }),
            ),
            track
              ? h.p
                  .class("track")
                  .children(
                    `${inWords(track.opened.length)} of ${inWords(all.length)} opened last week’s track`.replace(
                      /^./,
                      (c) => c.toUpperCase(),
                    ),
                  )
              : null,
            own.length
              ? h.ul
                  .class("home")
                  .attr("aria-label", `${capital(VOICE[voice])} take home`)
                  .children(
                    own.map((item) =>
                      h.li
                        .key(`${item.piece}${item.from}${item.to}${item.voices}`)
                        .children(
                          press(
                            h,
                            `${pieceOf(data, item.piece).short}, ${barWords(book[item.piece], item.from, item.to)}`,
                            Msg.Chose({
                              stretch: {
                                piece: item.piece,
                                from: item.from,
                                to: item.to,
                              },
                              show: true,
                              heard: item.voices,
                              speed: item.speed,
                            }),
                          ),
                          h.span.children(` ${item.speed}%`),
                          press(h, "×", Msg.Untook({ at: item.at, voice }))
                            .class("off")
                            .attr("aria-label", "Don’t send it home"),
                        ),
                    ),
                  )
              : null,
          );
      }),
    );
}

function singerCard(h, singer, data) {
  const { start } = data.rehearsal;
  const answer = (words, reads, minute) =>
    press(
      h,
      words,
      Msg.Answered({
        singer: singer.id,
        reads,
        ...(minute !== undefined && { minute }),
      }),
    )
      .key(words)
      .attr(
        "aria-pressed",
        String(
          singer.status === reads &&
            (minute === undefined ||
              minute === (reads === "late" ? singer.from : singer.until)),
        ),
      );
  const at = singer.status === "late" ? singer.from : 30;
  return h.div
    .key(`card-${singer.id}`)
    .class("card")
    .children(
      h.p.children(
        h.b.children(singer.full),
        singer.leads ? ", leads. " : ". ",
        singer.note ?? "",
        " ",
        singer.missed?.length
          ? `Missed ${inWords(singer.missed.length)} of ${inWords(data.evenings.filter(({ date }) => date >= (singer.joined ?? "")).length)}: ${singer.missed.map(shortDay).join(", ")}.`
          : "Hasn’t missed one.",
        data.tracks.some(({ opened }) => opened.includes(singer.id))
          ? " Opened last week’s track."
          : "",
      ),
      singer.said.map((message) =>
        h.blockquote
          .key(message.id)
          .class(message.superseded ? "superseded" : "")
          .children(message.text, h.cite.children(`${message.via}, ${message.when}`)),
      ),
      singer.unsure ? h.p.class("unsure").children(singer.unsure) : null,
      h.div
        .class("answers")
        .attr("role", "group")
        .attr("aria-label", `${singer.name} tonight`)
        .children(
          answer("Coming", "here"),
          answer(`From ${clock(start, at)}`, "late", at),
          singer.status === "late"
            ? [
                press(
                  h,
                  "−",
                  Msg.Answered({
                    singer: singer.id,
                    reads: "late",
                    minute: Math.max(5, at - 5),
                  }),
                )
                  .key("sooner")
                  .attr("aria-label", "Five minutes sooner"),
                press(
                  h,
                  "+",
                  Msg.Answered({ singer: singer.id, reads: "late", minute: at + 5 }),
                )
                  .key("later")
                  .attr("aria-label", "Five minutes later"),
              ]
            : null,
          singer.status === "leaves"
            ? answer(`Till ${clock(start, singer.until)}`, "leaves", singer.until)
            : null,
          answer("Listening", "listens"),
          answer(singer.unsure ? "Definitely not coming" : "Not coming", "away"),
        ),
    );
}

const NO_MEMO = { date: null, lines: [] };
function memoView(h, model, reading) {
  const { data, marks, book, items } = reading;
  const memo = data.memos.at(-1) ?? NO_MEMO;
  const mark = marks.find(({ id }) => id === model.mark);
  const told = memo.lines.some(({ to }) => to === model.mark);
  // On a phone the mark's card stands alone, so that its bars stay in sight over it.
  if (model.narrow && mark)
    return h.div
      .key("memo")
      .class("memo")
      .children(
        markCard(h, mark, reading, false),
        press(h, "The whole memo", Msg.Turned({ side: "all" }))
          .key("whole")
          .class("whole"),
      );
  return h.div
    .key("memo")
    .class("memo")
    .children(
      mark && !told ? markCard(h, mark, reading, false) : null,
      h.div
        .key("spoken")
        .class("spoken")
        .children(
          memo.lines.flatMap((line) => {
            const made = marks.find(({ id }) => id === line.to);
            const plan = items.find(({ id }) => id === line.item);
            const marked = (element) =>
              itemMarks(element, `line:${line.id}`, null, {
                label: `Memo, ${shortDay(memo.date)}`,
              });
            const at = made ?? plan;
            if (!at) return [marked(h.span).class("said idle").children(line.text)];
            const score = book[at.piece];
            const where = !score
              ? ""
              : made?.unsure
                ? `${barWords(score, made.from, made.to)}, or ${made.unsure.other.join("–")}?`
                : barWords(score, at.from, at.to);
            const said = marked(h.button)
              .attr("type", "button")
              .class(
                `said${plan ? " tonight" : ""}${made?.good || made?.rubbed ? " good" : ""}${made && model.mark === made.id ? " on" : ""}`,
              )
              .on(
                "click",
                plan
                  ? Msg.ChoseItem({ id: line.item, show: true })
                  : Msg.OpenedMark({ id: made.id, show: true }),
              )
              .children(
                line.text,
                " ",
                h.small.children(
                  score ? `${pieceOf(data, at.piece).short}, ${where}` : at.label,
                ),
              );
            return made && made.id === model.mark
              ? [said, markCard(h, made, reading, true)]
              : [said];
          }),
        ),
      h.p
        .key("when")
        .class("when")
        .children(
          memo.date
            ? `Spoken ${longDay(memo.date)}, ${memo.at}. ${memo.length} long.`
            : "No memo yet.",
        ),
      others(h, model, reading, memo, book),
    );
}

// The evening as a list, each stretch with the reason it was put there and when it was
// last sung, and what was left for another week.
function orderView(h, model, reading) {
  const { data, book, items } = reading;
  const { start, minutes } = data.rehearsal;
  const total = totalOf(items);
  // What was proposed and taken out again stands with what was left out from the start.
  const dropped = data.plan.filter(
    (one) => one.piece && !items.some(({ id }) => id === one.id),
  );
  const missing = [
    ...data.left,
    ...dropped.map((one) => ({ ...one, why: "You took it out." })),
  ].filter((one) => !items.some((item) => item.piece && covers(item, one)));
  const firstMusic = items.find((item) => item.piece)?.id;
  // A reason stands only while what it rests on does, and what is wrong in a stretch is
  // read from the marks as they stand.
  const why = (reason, item) =>
    (typeof reason === "string" ? [{ say: reason }] : (reason ?? []))
      .filter(({ first, singer, reads, not, mark, rubbed = false }) => {
        if (first !== undefined && first !== (item?.id === firstMusic)) return false;
        if (mark) {
          const now = reading.marks.find(({ id }) => id === mark);
          if (!now || now.rubbed !== rubbed || !covers(item, now)) return false;
        }
        if (!singer) return true;
        const now = reading.choir.find(({ id }) => id === singer)?.status;
        return not ? now !== not : now === reads;
      })
      .map(({ say }) => say);
  const changes = planChanges(items, data.earlier);
  const deltaOf = (item) => {
    const ch = changes.get(item.id);
    if (!ch) return "";
    if (ch.added) return "Added tonight.";
    const bits = [];
    if (ch.movedFrom !== null) bits.push(`was ${clock(start, ch.movedFrom)}`);
    if (ch.deltaMin !== 0) bits.push(`was ${ch.wasMinutes} min`);
    return bits.length ? `${capital(bits.join(", "))}.` : "";
  };
  const reasonOf = (item) => {
    const proposed = data.plan.find(({ id }) => id === item.id);
    const { idle, covered, leaving, about } = lacks(
      book[item.piece],
      item,
      reading.marks,
      reading.choir,
      data,
    );
    const wrong = about
      .toSorted((a, b) => a.from - b.from)
      .map(
        ({ words, from, unsure }) =>
          `“${words}” at ${unsure ? `${from} or ${unsure.other[0]}` : from}`,
      );
    const coverText = covered.map(
      ({ extra, voice }) => `${listed(extra.map((s) => s.name))} on ${VOICE[voice]}.`,
    );
    const leaveText = leaving.map(
      (s) => `${s.name} leaves at ${clock(start, s.until)} mid-stretch.`,
    );
    return [
      ...(deltaOf(item) ? [deltaOf(item)] : []),
      ...(proposed && matching([proposed], item) ? why(proposed.why, item) : []),
      ...(wrong.length ? [`${capital(listed(wrong))}.`] : []),
      ...coverText,
      ...leaveText,
      ...(idle.length
        ? [
            `${coverText.length ? "Other " : ""}${coverText.length ? listed(idle.map((v) => VOICE[v])) : capital(listed(idle.map((v) => VOICE[v])))} rest.`,
          ]
        : []),
    ].join(" ");
  };
  const last = (one) => {
    const evening = data.evenings.findLast(({ items: sung }) =>
      sung.some((item) => covers(item, one)),
    );
    return evening ? `Last sung ${shortDay(evening.date)}.` : "";
  };
  const whole = (one) =>
    `${pieceOf(data, one.piece).short}, ${barWords(book[one.piece], one.from, one.to)}`;
  return h.div
    .key("order")
    .class("order")
    .children(
      h.ol.key("list").children(
        items.map((item) =>
          h.li.key(item.id).children(
            h.button
              .attr("type", "button")
              .class(item.id === model.item ? "on" : "")
              .on("click", Msg.ChoseItem({ id: item.id, show: true }))
              .children(
                h.time.children(clock(start, item.start)),
                h.b.children(item.piece ? pieceOf(data, item.piece).short : item.label),
                h.span.class("mins").children(`${item.minutes} min`),
                item.piece
                  ? h.span
                      .class("why")
                      .children(
                        `${capital(barWords(book[item.piece], item.from, item.to))}. `,
                        h.span.children(reasonOf(item), " ", last(item)),
                      )
                  : item.note
                    ? h.span.class("why").children(h.span.children(item.note))
                    : null,
              ),
            exchangeSlip(h, exchangeFor(h, `item:${item.id}`), {
              key: `ex-item-${item.id}`,
              person: data.rehearsal.conductor,
            }),
          ),
        ),
      ),
      h.p
        .key("total")
        .class(total > minutes ? "total over-time" : "total")
        .children(
          total > minutes
            ? `${total - minutes} min over`
            : total < minutes
              ? `${minutes - total} min free`
              : `${total} minutes`,
        ),
      missing.length
        ? h.div.key("left").children(
            h.h3.children("Not tonight"),
            h.ul.children(
              missing.map((one) =>
                h.li.key(`${one.piece}${one.from}`).children(
                  h.button
                    .attr("type", "button")
                    .on(
                      "click",
                      Msg.Chose({
                        stretch: { piece: one.piece, from: one.from, to: one.to },
                        show: false,
                        bring: true,
                      }),
                    )
                    .children(
                      h.b.children(whole(one)),
                      h.span
                        .class("why")
                        .children(why(one.why, one).join(" "), " ", last(one)),
                    ),
                ),
              ),
            ),
          )
        : null,
      model.narrow ? handOver(h, reading) : null,
      items.some((item) => item.piece)
        ? press(h, "Start from nothing", Msg.Emptied()).key("empty").class("whole")
        : null,
    );
}

// The marks that stand though last week's memo says nothing of them.
function others(h, model, { marks, data, book }, memo) {
  const told = new Set(memo.lines.map(({ to }) => to));
  const rest = marks.filter((mark) => !mark.rubbed && !told.has(mark.id));
  return rest.length
    ? h.ul
        .key("others")
        .class("others")
        .children(
          rest.map((mark) =>
            h.li
              .key(mark.id)
              .children(
                press(
                  h,
                  [
                    h.span.class("hand").children(mark.words),
                    ` ${pieceOf(data, mark.piece).short}, ${barWords(book[mark.piece], mark.from, mark.to)}`,
                  ],
                  Msg.OpenedMark({ id: mark.id, show: true }),
                ),
              ),
          ),
        )
    : null;
}

function markCard(h, mark, { data, book, choir }, told) {
  const heard = data.memos.at(-1)?.date;
  const score = book[mark.piece];
  const message = data.messages.find(({ id }) => id === mark.message);
  const from = choir.find(({ id }) => id === message?.singer);
  return h.div
    .key(`mark-${mark.id}`)
    .class("card mark-card")
    .children(
      h.p.class("hand").children(mark.words),
      h.p
        .class("where")
        .children(
          `${pieceOf(data, mark.piece).short}, ${mark.unsure ? `${barWords(score, mark.from, mark.to)} or ${mark.unsure.other.join("–")}?` : barWords(score, mark.from, mark.to)}`,
          mark.unsure
            ? null
            : h.span
                .class("nudge")
                .children(
                  press(h, "‹", Msg.Nudged({ id: mark.id, by: -1 })).attr(
                    "aria-label",
                    "Move it a bar earlier",
                  ),
                  press(h, "›", Msg.Nudged({ id: mark.id, by: 1 })).attr(
                    "aria-label",
                    "Move it a bar later",
                  ),
                ),
        ),
      mark.same
        ? (() => {
            const twin = data.marks.find((m) => m.id === mark.same);
            return twin
              ? h.p
                  .class("same-link")
                  .children(
                    "Same pattern as ",
                    press(
                      h,
                      `${pieceOf(data, twin.piece).short}, ${barWords(book[twin.piece], twin.from, twin.to)}`,
                      Msg.OpenedMark({ id: twin.id, show: true }),
                    ),
                    ".",
                  )
              : null;
          })()
        : null,
      h.div
        .class("answers")
        .attr("role", "group")
        .attr("aria-label", "Whose mark it is")
        .children(
          [...score.voices].map((voice) =>
            press(h, capital(VOICE[voice]), Msg.Voiced({ id: mark.id, voice }))
              .key(voice)
              .attr("aria-pressed", String(mark.voices.includes(voice))),
          ),
        ),
      mark.unsure
        ? h.div
            .class("which")
            .children(
              h.p.children(mark.unsure.why),
              h.div
                .class("answers")
                .children(
                  press(
                    h,
                    capital(barWords(score, mark.from, mark.to)),
                    Msg.PickedBars({ id: mark.id, other: false }),
                  ),
                  press(
                    h,
                    capital(barWords(score, ...mark.unsure.other)),
                    Msg.PickedBars({ id: mark.id, other: true }),
                  ),
                ),
            )
        : null,
      exchangeSlip(h, exchangeFor(h, `mark:${mark.id}`), {
        key: `ex-mark-${mark.id}`,
        person: data.rehearsal.conductor,
      }),
      mark.came
        .filter(({ on }) => !told || on !== heard)
        .toReversed()
        .map(({ on, said }) =>
          said
            ? h.blockquote.key(on).children(said, h.cite.children(shortDay(on)))
            : h.p
                .key(on)
                .class("when")
                .children(`You wrote it, ${shortDay(on)}.`),
        ),
      from
        ? h.blockquote
            .key("message")
            .children(
              message.text,
              h.cite.children(`${from.name}, ${message.via}, ${message.when}`),
            )
        : null,
      mark.gone
        ? h.p
            .class("when")
            .children(
              `Rubbed out ${shortDay(mark.gone)}.`,
              mark.goneSaid ? ` “${mark.goneSaid}”` : "",
            )
        : null,
      h.div
        .class("answers")
        .children(
          press(
            h,
            mark.rubbed ? "Put it back" : "Rub it out",
            Msg.Rubbed({ id: mark.id, rubbed: !mark.rubbed }),
          ).class("do"),
        ),
    );
}

// ---- The desk ------------------------------------------------------------------------

// The minute the chosen bars stand at tonight, or else the evening's first.
function nowOf(model, { items }) {
  const { piece, from, to } = model.chosen;
  const item =
    items.find(({ id }) => id === model.item) ??
    items.find((one) => one.piece === piece && one.from <= from && one.to >= to);
  if (item) return item.start;
  return 0;
}

function desk(h, model, reading) {
  return h.div
    .key("desk")
    .class("desk")
    .onMount(Cover({ docked: dockStands(model) }))
    .children(
      dockStands(model) ? dock(h, model, reading) : null,
      evening(h, model, reading),
      phoneTabs(h, model, reading),
    );
}

/* What can be done with the chosen bars, in one place at the window's foot whatever the
 * page scrolls to: hear them, give them minutes, write on them, send them home. On a phone
 * it opens on the hearing, and the rest is one press further. */
function dock(h, model, reading) {
  const { data, book, items } = reading;
  const item = items.find(({ id }) => id === model.item);
  const bars = !item || item.piece ? model.chosen : null;
  const score = bars && book[bars.piece];
  const piece = bars && pieceOf(data, bars.piece);
  const minutes =
    item?.minutes ??
    model.minutes ??
    (piece ? wants(piece, score, bars.from, bars.to) : 0);
  const heard = barsSing(model);
  return h.div
    .key("dock")
    .class(
      `dock${model.more ? " more" : ""}${model.writing ? " writing" : ""}${bars ? "" : " plain"}`,
    )
    .children(
      h.p
        .key("asks")
        .class("asks")
        .attr("aria-live", "polite")
        .children(
          h.b.children(
            bars
              ? `${piece.short}, ${barWords(score, bars.from, bars.to)}`
              : item.label,
          ),
          bars
            ? model.pitched
              ? h.span.class("pitches").children(
                  firstNotes(score, bars.from, bars.to)
                    .map(
                      ({ voice, name, late }) =>
                        `${voice} ${name}${late ? ` (bar ${late})` : ""}`,
                    )
                    .join(" · "),
                )
              : asks(h, reading, {
                  ...bars,
                  start: nowOf(model, reading),
                  end: nowOf(model, reading) + minutes,
                })
            : null,
        ),
      model.writing
        ? h.form
            .key("write")
            .class("write")
            .on("submit", (event) => (event.preventDefault?.(), Msg.Wrote()))
            .children(
              h.input
                .ref(Field)
                .onMount(FieldDraft({ id: h.props.id }))
                .attrs({
                  type: "text",
                  name: "words",
                  "aria-label": "Words for these bars",
                  autocomplete: "off",
                  maxlength: "60",
                })
                .value(wordsOf(model))
                .on("input", ({ value }) => Msg.Typed({ value }))
                .on("keydown", ({ key }) =>
                  key === "Escape" ? Msg.Writing({ on: false }) : undefined,
                ),
              h.div
                .class("voices")
                .attr("role", "group")
                .attr("aria-label", "Whose mark it is")
                .children(
                  [...score.voices].map((voice) =>
                    press(h, voice, Msg.Belongs({ voice }))
                      .key(voice)
                      .attr("aria-label", capital(VOICE[voice]))
                      .attr("aria-pressed", String(model.whose.includes(voice))),
                  ),
                ),
              h.button.attr("type", "submit").children("Write it"),
              press(h, "Leave it", Msg.Left()),
            )
        : bars
          ? h.div
              .key("hear")
              .class("hear")
              .children(
                press(h, heard ? "Stop" : "Hear", Msg.Heard())
                  .class("play")
                  .attr("aria-pressed", String(Boolean(heard))),
                h.div
                  .class("voices")
                  .attr("role", "group")
                  .attr("aria-label", "Voices heard")
                  .children(
                    [...score.voices].map((voice) =>
                      press(h, voice, Msg.Toggled({ voice }))
                        .key(voice)
                        .attr("aria-label", capital(VOICE[voice]))
                        .attr("aria-pressed", String(model.heard.includes(voice))),
                    ),
                  ),
                h.select
                  .class("speed")
                  .attr("aria-label", "Speed")
                  .on("change", ({ value }) => Msg.Paced({ speed: Number(value) }))
                  .children(
                    SPEEDS.map((speed) =>
                      h.option
                        .key(String(speed))
                        .attr("value", String(speed))
                        .prop("selected", speed === model.speed)
                        .children(`${speed}%`),
                    ),
                  ),
                press(h, "Repeat", Msg.Repeated())
                  .class("repeat")
                  .attr("aria-pressed", String(model.again)),
                press(h, model.narrow ? "Notes" : "First notes", Msg.Gave())
                  .class("notes")
                  .attr("aria-label", "First notes"),
                model.narrow
                  ? press(h, model.more ? "Less" : "More", Msg.Mored()).attr(
                      "aria-expanded",
                      String(model.more),
                    )
                  : null,
              )
          : null,
      h.div
        .key("minutes")
        .class("minutes")
        .children(
          h.div
            .class("step")
            .children(
              press(h, "−", Msg.Lengthened({ by: -1 })).attr(
                "aria-label",
                "A minute less",
              ),
              h.output.children(`${minutes} min`),
              press(h, "+", Msg.Lengthened({ by: 1 })).attr(
                "aria-label",
                "A minute more",
              ),
            ),
          item
            ? [
                press(h, "Earlier", Msg.Shifted({ by: -1 })).key("earlier"),
                press(h, "Later", Msg.Shifted({ by: 1 })).key("later"),
                press(h, "Take out", Msg.Removed()).key("out"),
              ]
            : press(h, "Put in tonight", Msg.Put()).key("put").class("put"),
        ),
      bars && !model.writing
        ? h.div
            .key("rest")
            .class("rest")
            .children(
              h.button
                .ref(WriteButton)
                .attr("type", "button")
                .on("click", Msg.Writing({ on: true }))
                .children("Write"),
              press(h, "Comment", Msg.Commented()).class("comment"),
              press(h, homeLabel(model, score, reading.home), Msg.Took())
                .class("send-home")
                .attr("aria-pressed", String(goesHome(model, reading.home))),
            )
        : null,
      press(h, "×", Msg.Shut())
        .key("shut")
        .class("shut")
        .attr("aria-label", "Put this away"),
      leaf(h, "desk-seat"),
    );
}

// Whether the chosen bars go home already with the voices heard, at the speed heard.
const goesHome = ({ chosen, heard, speed, book }, home) => {
  const voices = [...book[chosen.piece].voices]
    .filter((v) => heard.includes(v))
    .join("");
  return home.some(
    (item) =>
      matching([item], chosen) && item.voices === voices && item.speed === speed,
  );
};
const homeLabel = (model, score, home) => {
  const voices = [...score.voices].filter((voice) => model.heard.includes(voice));
  const who = voices.length === score.voices.length ? "all" : voices.join("");
  const words = goesHome(model, home) ? "Goes home" : "Send home";
  return `${model.narrow ? "Home" : words}: ${who}`;
};

// What the bars ask of the people here at that minute.
function asks(h, { data, book, marks, choir }, item) {
  const { start, minutes } = data.rehearsal;
  const { idle, thin, covered, leaving } = lacks(
    book[item.piece],
    item,
    marks,
    choir,
    data,
  );
  const tight =
    thin.length + covered.length + leaving.length + (idle.length ? 1 : 0) > 1;
  const parts = thin.map(({ voice, here, of, noLeader }) => {
    const then = better(choir, voice, item.start, minutes);
    if (tight)
      return `${here}/${of} ${VOICE[voice]}${noLeader ? `, no ${noLeader.name}` : ""}${then ? ` (${then.here} from ${clock(start, then.at)})` : ""}.`;
    return `${capital(inWords(here))} ${VOICE[voice]} of ${inWords(of)}${noLeader ? `, no ${noLeader.name}` : ""}${then ? `. ${capital(inWords(then.here))} from ${clock(start, then.at)}` : ""}.`;
  });
  for (const { voice, here, extra } of covered) {
    if (thin.some((t) => t.voice === voice)) continue;
    parts.push(`${here} ${VOICE[voice]} (+${extra.map((s) => s.name).join(", ")}).`);
  }
  for (const s of leaving) parts.push(`${s.name} leaves at ${clock(start, s.until)}.`);
  if (idle.length)
    parts.push(
      `${covered.length ? "Other " : ""}${covered.length ? listed(idle.map((v) => VOICE[v])) : capital(listed(idle.map((v) => VOICE[v])))} rest.`,
    );
  return h.span
    .class(thin.length || leaving.length ? "short" : "")
    .children(parts.join(" "));
}

function evening(h, model, reading) {
  const { data, items, choir } = reading;
  const { start, minutes } = data.rehearsal;
  const total = totalOf(items);
  const wide = Math.max(minutes + 6, total + 2);
  const at = (minute) => `${(minute / wide) * 100}%`;
  const left = minutes - total;
  return h.div
    .key("evening")
    .class("evening")
    .children(
      h.div.class("strip").children(
        h.ol
          .key("clock")
          .class("clock")
          .attr("aria-hidden", "true")
          .children(
            Array.from({ length: minutes / 15 + 1 }, (_, i) =>
              h.li
                .key(String(i))
                .style({ left: at(i * 15) })
                .children(clock(start, i * 15)),
            ),
          ),
        withKeys(
          h,
          {
            title: "On tonight’s order",
            rows: [
              {
                id: "rehearsal.earlier",
                title: "Earlier",
                keys: ["ArrowLeft"],
                repeat: true,
                message: Msg.Shifted({ by: -1 }),
              },
              {
                id: "rehearsal.later",
                title: "Later",
                keys: ["ArrowRight"],
                repeat: true,
                message: Msg.Shifted({ by: 1 }),
              },
              {
                id: "rehearsal.longer",
                title: "A minute more",
                keys: ["ArrowUp"],
                repeat: true,
                message: Msg.Lengthened({ by: 1 }),
              },
              {
                id: "rehearsal.shorter",
                title: "A minute less",
                keys: ["ArrowDown"],
                repeat: true,
                message: Msg.Lengthened({ by: -1 }),
              },
              {
                id: "rehearsal.out",
                title: "Take it out",
                keys: ["Delete", "Backspace"],
                message: Msg.Removed(),
              },
            ],
          },
          (keys) =>
            keys
              .scope(h.ol)
              .class("blocks")
              .attr("aria-label", "Tonight’s order")
              .children(
                items.map((item) => block(h, item, { model, reading, wide, at })),
              ),
        ),
        left >= 4
          ? h.span
              .key("free")
              .class("free")
              .style({ left: at(total), width: at(left) })
              .children(`${left} min free`)
          : left < 0
            ? h.span
                .key("over")
                .class("over")
                .style({ left: at(minutes), width: at(-left) })
                .children(`${-left} over`)
            : null,
        h.ol
          .key("doors")
          .class("doors")
          .children(
            doors(choir, minutes).map(({ minute, words, short }) =>
              h.li
                .key(String(minute))
                .class(short ? "short" : "")
                .style({ left: at(minute) })
                .children(words),
            ),
          ),
        h.i
          .key("close")
          .class("close")
          .style({ left: at(minutes) }),
      ),
      model.narrow ? null : handOver(h, reading),
    );
}

// Opens the letters, and says whether what went out is still what stands.
function handOver(h, reading) {
  const { state } = reading;
  const sent = sentOf(state);
  const now = outgoing(reading.letters);
  const stale = sent && JSON.stringify(sent.letters) !== JSON.stringify(now);
  return h.button
    .key("hand-over")
    .ref(HandButton)
    .attr("type", "button")
    .class(stale ? "hand-over stale" : "hand-over")
    .on("click", Msg.Opened({ on: true }))
    .children(
      sent ? (stale ? "Changed since" : "Handed over") : "Hand over",
      h.small.children(sent ? sent.at : `${now.length} letters`),
    );
}

function block(h, item, { model, reading, wide, at }) {
  const { data, book, items } = reading;
  const { start } = data.rehearsal;
  const piece = item.piece && pieceOf(data, item.piece);
  const score = piece && book[item.piece];
  const where = piece ? barWords(score, item.from, item.to) : "";
  const brief = where.replace(/^bars? /, "").replace(/^the top to bar /, "top–");
  const change = planChanges(items, data.earlier).get(item.id);
  const delta = change
    ? change.added
      ? "+in"
      : change.deltaMin
        ? `${change.deltaMin > 0 ? "+" : "−"}${Math.abs(change.deltaMin)}m`
        : change.movedFrom !== null
          ? `←${clock(start, change.movedFrom)}`
          : ""
    : "";
  const voiceTag = score && score.voices !== "SATB" ? score.voices : "";
  return h.li
    .key(item.id)
    .style({ left: at(item.start), width: at(item.minutes) })
    .children(
      itemMarks(h.button, `item:${item.id}`, null, {
        label: `${clock(start, item.start)}, ${piece ? `${piece.short}, ${where}` : item.label}`,
      })
        .ref(BlockRef.at(item.id))
        .attr("type", "button")
        .class(
          `block${piece ? "" : " plain"}${item.id === model.item ? " on" : ""}${item.minutes < 5 ? " tiny" : ""}${change?.added ? " added" : ""}`,
        )
        .attrs({
          "data-item": item.id,
          "data-minutes": String(item.minutes),
          "data-start": String(item.start),
          "data-close": String(item.end),
          "aria-pressed": String(item.id === model.item),
        })
        .on("focus", ({ focusVisible }) =>
          focusVisible ? Msg.ChoseItem({ id: item.id, show: false }) : undefined,
        )
        .on("click", Msg.ChoseItem({ id: item.id, show: true }))
        .children(
          h.b.children(
            piece ? piece.brief : item.label,
            delta ? h.small.class("delta").children(` ${delta}`) : null,
          ),
          h.span.class("where").children([brief, voiceTag].filter(Boolean).join(" · ")),
          h.i.class("edge").attr("data-edge", "").attr("aria-hidden", "true"),
        ),
    );
}

// Who comes and goes through the evening, and what that leaves of a voice that is short.
function doors(choir, minutes) {
  const count = (voice, minute) => voiceAt(choir, voice, minute).here.length;
  const of = (voice) => choir.filter((singer) => singer.voice === voice).length;
  const thin = VOICES.filter((voice) => few(count(voice, 0), of(voice)));
  const turns = new Map();
  for (const singer of choir) {
    if (["away", "listens"].includes(singer.status)) continue;
    for (const [minute, does] of [
      [singer.from, "in"],
      [singer.until, "out"],
    ])
      if (minute > 0 && minute < minutes)
        turns.set(minute, [...(turns.get(minute) ?? []), { singer, does }]);
  }
  const first = thin.map((voice) => {
    const leader = choir.find((singer) => singer.voice === voice && singer.leads);
    return `${count(voice, 0)} ${VOICE[voice]}${leader && !sings(leader, 0) ? `, no ${leader.name}` : ""}`;
  });
  return [
    ...(first.length ? [{ minute: 0, words: first.join(". "), short: true }] : []),
    ...[...turns]
      .sort(([a], [b]) => a - b)
      .map(([minute, moves]) => {
        const voices = [...new Set(moves.map(({ singer }) => singer.voice))].filter(
          (voice) => thin.includes(voice) || few(count(voice, minute), of(voice)),
        );
        return {
          minute,
          words: [
            ...moves.map(({ singer, does }) => `${singer.name} ${does}`),
            ...voices.map((voice) => `${count(voice, minute)} ${VOICE[voice]}`),
          ].join(", "),
          short: voices.some((voice) => few(count(voice, minute), of(voice))),
        };
      }),
  ];
}

function phoneTabs(h, model, reading) {
  const { items, data, choir, book } = reading;
  const { start, minutes } = data.rehearsal;
  const singers = choir.filter((singer) => sings(singer, nowOf(model, reading))).length;
  const tab = (key, words, small) =>
    press(h, [words, h.small.children(small)], Msg.Raised({ sheet: key }))
      .key(key)
      .class(`tab-${key}`)
      .attr("aria-expanded", String(model.sheet === key));
  const now = items.find(({ id }) => id === model.item);
  const name = now && (now.piece ? pieceOf(data, now.piece).short : now.label);
  return h.nav
    .key("tabs")
    .class("phone-tabs")
    .attr("aria-label", "Tonight")
    .children(
      press(h, "‹", Msg.Paged({ by: -1 }))
        .key("back")
        .class("page")
        .attr("aria-label", "The music before"),
      tab(
        "order",
        now ? `${clock(start, now.start)} ${name}` : "Tonight’s order",
        now?.piece
          ? `${barWords(book[now.piece], now.from, now.to)}, ${now.minutes} min`
          : `${totalOf(items)} of ${minutes} min`,
      ),
      press(h, "›", Msg.Paged({ by: 1 }))
        .key("on")
        .class("page")
        .attr("aria-label", "The music after"),
      tab("choir", "Choir", `${singers} of ${choir.length}`),
      tab(
        "memo",
        "Memo",
        data.memos.length ? shortDay(data.memos.at(-1).date) : "none",
      ),
      leaf(h, "tabs-seat"),
    );
}

// ---- The letters ---------------------------------------------------------------------

const rowsOf = (text, wide) =>
  text
    .split("\n")
    .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / wide)), 0);
/* The letters stand over the whole page, so a letter key pressed among them does nothing to
 * the page beneath, where what it opened couldn't be seen. Leaf's own Undo can't reach
 * through them either, so here it takes back what was recorded from the letters, save in a
 * box with typing of its own to undo. The document hears the keys, since a button that
 * goes as it is pressed leaves the focus nowhere. */
const KeysWithin = Mount.makeStream("lf-rehearsal/KeysWithin", {}, (dialog) =>
  listenEvents((send, signal) => {
    const typed = new WeakMap();
    dialog.addEventListener(
      "beforeinput",
      ({ target }) => {
        const held = typed.get(target);
        if (held?.last !== target.value)
          typed.set(target, { from: target.value, last: target.value });
      },
      { signal },
    );
    dialog.addEventListener(
      "input",
      ({ target }) => {
        const held = typed.get(target);
        if (held) held.last = target.value;
      },
      { signal },
    );
    const typing = (box) => {
      const held = typed.get(box);
      return held && held.last === box.value && held.from !== box.value;
    };
    document.addEventListener(
      "keydown",
      (event) => {
        if (!dialog.open || event.key.length !== 1 || event.key === " ") return;
        const box = event.target.matches("textarea");
        if (event.ctrlKey || event.metaKey) {
          const undo =
            event.key.toLowerCase() === "z" && !event.shiftKey && !event.altKey;
          if (!undo || (box && typing(event.target))) return;
          send(Msg.TookBack());
        } else if (box) return;
        event.preventDefault();
        event.stopPropagation();
      },
      { signal, capture: true },
    );
  }),
);
function post(h, model, reading) {
  const { state } = reading;
  const sent = sentOf(state);
  const now = model.letters ? reading.letters : [];
  const stands = sent && JSON.stringify(sent.letters) === JSON.stringify(outgoing(now));
  const changed = sent
    ? now.filter(
        (letter) =>
          !sent.letters.some((old) => old.to === letter.to && old.text === letter.text),
      )
    : now;
  const count = (n) => `${n} ${n === 1 ? "letter" : "letters"}`;
  const unsureCount = reading.marks.filter(
    (m) =>
      !m.rubbed &&
      m.unsure &&
      reading.items.some((item) => item.piece && covers(item, m)),
  ).length;
  return h.dialog
    .key("post")
    .class("post lf-popover")
    .modal(model.letters)
    .attr("aria-label", "What goes out")
    .on("cancel", Msg.Opened({ on: false }))
    .onMount(KeysWithin())
    .children(
      model.letters
        ? [
            h.header
              .key("head")
              .children(
                h.h2.children(
                  stands ? `Handed over at ${sent.at}` : "What goes out",
                  h.small.children(
                    unsureCount
                      ? `${counted(unsureCount, "unsure mark")} still open in tonight’s pieces. Click any letter to edit before handing over.`
                      : "Click any letter to edit before handing over. Your agent sends these; this page sends nothing itself.",
                  ),
                ),
                press(h, "Close", Msg.Opened({ on: false })),
                stands
                  ? null
                  : press(
                      h,
                      sent
                        ? changed.length
                          ? `Hand over the ${count(changed.length)} changed`
                          : "Hand over again"
                        : `Hand over ${count(now.length)}`,
                      Msg.HandedOver(),
                    ).class("do"),
              ),
            h.div
              .key("letters")
              .class("letters")
              .children(
                now.map((letter) =>
                  h.article
                    .key(letter.to)
                    .class(
                      sent && changed.includes(letter) ? "letter changed" : "letter",
                    )
                    .children(
                      h.h3.children(
                        letter.to,
                        letter.with ? h.small.children(` with a ${letter.with}`) : null,
                      ),
                      letter.stale
                        ? h.p
                            .key("stale")
                            .class("stale")
                            .children(
                              "The evening has changed since you wrote this. ",
                              press(
                                h,
                                "Take the new one",
                                Msg.Afresh({ to: letter.to }),
                              ),
                            )
                        : null,
                      h.textarea
                        .key("text")
                        .attrs({
                          name: letterKey(letter.to),
                          "aria-label": `The letter to ${letter.to}`,
                          rows: String(rowsOf(letter.text, model.narrow ? 40 : 62)),
                        })
                        .value(letter.text)
                        .on("input", ({ value }) =>
                          Msg.Edited({ to: letter.to, value }),
                        )
                        .on("change", Msg.LetterSettled({ to: letter.to })),
                    ),
                ),
              ),
          ]
        : null,
    );
}

export default Rehearsal;
