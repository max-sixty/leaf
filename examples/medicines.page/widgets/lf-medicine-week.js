/* lf-medicine-week: a week of somebody's medicines, as the seven-day box they go in.
 *
 * A compartment is shut once everything in it is settled, and stands open while a paper
 * disagrees about anything that belongs there. Below the box is one disagreement at a
 * time, its papers side by side as written, then the calls, what runs out when, who does
 * what, and the letters. All of it is one reading (../meds.js, `read`) of the papers and
 * of what the family recorded, so an answer given in one place shows in every other.
 *
 * What is decided is recorded by the verbs. The widget keeps for itself only which
 * question or compartment is showing (`kept`), a drag under way, and words being typed,
 * which are drafts, one for each question. */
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
import {
  itemMarks,
  defineWidget,
  drawRoot,
  InputReading,
  Kept,
  RecordAction,
  widgetProps,
  WidgetReveal,
  withKeys,
} from "/runtime/effect-widget.js";
import { OpenThread, readThreads } from "/runtime/threads.js";
import { draft, focusDestination, scrollIntoView } from "/runtime/widget-api.js";
import { nextFrame } from "/runtime/lib/frame-pass.js";
import { listenEvents, noop } from "/runtime/lib/effect-helpers.js";
import { hold } from "/runtime/lib/widget-events.js";
import {
  homePart,
  label,
  leafletPart,
  recordPart,
  recordWhole,
  sheetPart,
  sheetWhole,
  slotPart,
  wardNote,
  weightsPart,
} from "../documents.js";
import {
  addDays,
  apartWords,
  counted,
  dayDate,
  DAYS,
  daysBetween,
  fullDate,
  isAway,
  jobDay,
  kindAt,
  lateWords,
  listed,
  longDay,
  lower,
  monthDay,
  nearestOpen,
  nextOpen,
  papersOut,
  read,
  renewalWords,
  shortDay,
  SPAN,
  spelled,
  whenWords,
} from "../meds.js";

const plainWords = (text = "") =>
  text
    .replace(/<lf-[\s\S]*$/i, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`]+/g, "")
    .replace(/\s+/g, " ")
    .trim();

const clip = (text, max) => {
  if (text.length <= max) return text;
  return `${text
    .slice(0, max)
    .replace(/\s+\S*$/, "")
    .replace(/[.,;:]+$/, "")}…`;
};

const shortWhen = (ts) => {
  if (!ts) return "";
  const iso = ts.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return "";
  return dayDate(iso);
};

/** Live Leaf threads on this page, projected for quiet inline previews and one-press open. */
const Threads = UiAtom.share(
  Atom.make((get) =>
    readThreads(get).threads.map((thread) => {
      const msgs = (thread.msgs ?? []).filter((m) => !m.progress && !m.emoji);
      const userMsg = msgs.find((m) => m.author === "user") ?? msgs[0];
      const agentMsg = msgs.findLast((m) => m.author === "agent") ?? null;
      return {
        id: thread.id,
        title: thread.title ?? "",
        item: thread.anchor?.item ?? "",
        element: thread.anchor?.element ?? "",
        quote: thread.anchor?.quote ?? "",
        resolved: Boolean(thread.resolved),
        count: msgs.length,
        asking: thread.leading?.next_actor === "user",
        userText: plainWords(userMsg?.plainText ?? userMsg?.text ?? ""),
        userWhen: shortWhen(userMsg?.ts ?? ""),
        agentText: plainWords(agentMsg?.plainText ?? agentMsg?.text ?? ""),
        agentName: agentMsg?.agent ?? "Claude",
      };
    }),
  ),
  { name: "lf-medicine-week/Threads" },
);

const threadFor = (threads, { id, datums = [] }) =>
  (id && threads.find((t) => t.id === id)) ||
  threads.find((t) => t.item && datums.includes(t.item)) ||
  null;

const Drag = { visit: Schema.String, day: Schema.String };
const Msg = UiSchema.TaggedEnum({
  Showed: { what: Schema.String },
  Walked: { time: Schema.Number, day: Schema.Number },
  Reached: { time: Schema.Number, day: Schema.Number },
  Pointed: { medicine: Schema.NullOr(Schema.String) },
  Recorded: {
    verb: Schema.String,
    detail: Schema.Record(Schema.String, Schema.Unknown),
    next: Schema.optional(Schema.String),
  },
  Filled: { question: Schema.String, field: Schema.String, value: Schema.String },
  Heard: { question: Schema.String, when: Schema.String, at: Schema.String },
  Typed: { question: Schema.String, value: Schema.String },
  Counting: { box: Schema.String, value: Schema.String },
  Counted: { box: Schema.String, value: Schema.String },
  LeftCount: { box: Schema.String },
  CameBack: {},
  Dragged: Drag,
  Dropped: {},
  Stepped: { visit: Schema.String, step: Schema.Number },
  Opened: { paper: Schema.String },
  OpenedThread: { thread: Schema.String },
  Weighing: { day: Schema.String, value: Schema.String },
  Weighed: { day: Schema.String, value: Schema.String },
  Printed: {},
  Travelled: { id: Schema.Number, key: Schema.String },
});

const Model = Schema.Struct({
  cursor: Schema.Struct({ time: Schema.Number, day: Schema.Number }),
  pointed: Schema.NullOr(Schema.String),
  drag: Schema.NullOr(Schema.Struct(Drag)),
  words: Schema.Record(Schema.String, Schema.String),
  weighing: Schema.Record(Schema.String, Schema.String),
  paper: Schema.NullOr(Schema.String),
  shown: Schema.NullOr(
    Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Schema.String) }),
  ),
});

const Well = Html.ref("lf-medicine-week/Well", "button");

const SaveDraft = Command.make(
  "SaveDraft",
  { args: { id: Schema.String, text: Schema.String } },
  ({ id, text }) =>
    Effect.sync(() => {
      draft(id, "heard").save(text);
      return Component.noop;
    }),
);
/* On a phone the question stands a screen below the box, so showing one goes to it. */
const ShowBench = Command.make("ShowBench", { args: { id: Schema.String } }, ({ id }) =>
  goTo(
    `${id}-bench`,
    ({ top, bottom }) =>
      top > (innerWidth > 1240 ? innerHeight - 180 : 260) || bottom < 180,
  ),
);
// Once nothing is left to ask, the whole box is the thing to see.
const ShowBox = Command.make("ShowBox", { args: { id: Schema.String } }, ({ id }) =>
  goTo(`${id}-box`, ({ top }) => top < 0),
);
const goTo = (id, away) =>
  Effect.sync(() => {
    nextFrame(() => {
      const part = document.getElementById(id);
      if (!part || !away(part.getBoundingClientRect())) return;
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
      scrollIntoView(part, { block: "start", behavior: still ? "auto" : "smooth" });
    });
    return Component.noop;
  });
/* A press that answers a question goes away with it, so the keyboard goes on from the
 * question's own place. */
const StayAtBench = Command.make(
  "StayAtBench",
  { args: { id: Schema.String } },
  ({ id }) =>
    Effect.sync(() => {
      nextFrame(() => {
        const place = document.getElementById(id);
        if (!place) return;
        if (document.activeElement === document.body) focusDestination(place, "press");
        // The form it was written in has folded, which can leave its place above.
        if (place.getBoundingClientRect().top < 48)
          scrollIntoView(place, { block: "start" });
      });
      return Component.noop;
    }),
);
const Print = Command.make("Print", {}, () =>
  Effect.sync(() => {
    window.print();
    return Component.noop;
  }),
);

const papersOf = (props) => props.papers?.value ?? null;
/** What is recorded, as a map by verb, then by the thing the verb is about. */
const recorded = (state = {}) =>
  Object.fromEntries(
    Object.entries(state).map(([verb, { units = {} }]) => [
      verb,
      Object.fromEntries(
        Object.entries(units).map(([key, unit]) => [key, unit.detail]),
      ),
    ]),
  );
const pageOf = (props, model) => {
  const data = papersOf(props);
  return data ? read(data, recorded(props.state), model?.drag ?? null) : null;
};
const draftOf = (props, question) => `${props.id}.${question}`;
const typedIn = (props) =>
  Object.fromEntries(
    (papersOf(props)?.questions ?? [])
      .flatMap((q) => (q.tonight ? [q.id, `${q.id}/tonight`] : [q.id]))
      .map((id) => [id, draft(draftOf(props, id), "heard").read()?.text ?? ""]),
  );

/** What stands under the box, where what was showing is settled or gone. */
const showingNow = (page, showing) =>
  showing ??
  (page.openQuestions.length ? `question/${page.openQuestions[0].id}` : "none");

const firstName = (name) => name.split(/[\s,]/)[0];
const whoSaid = (q) => (q.contact.pharmacist ? q.contact.person : q.contact.name);

const act = (verb, detail) => RecordAction.make({ verb, detail }).pipe(Command.asNoop);
const record = ($, verb, detail) => $.run(act(verb, detail));
const WEEK_KEPT = {
  // What stands under the box: `question/<id>` or `well/<time>/<day>`, else the first
  // open question.
  showing: Kept.atom({
    key: "showing",
    schema: Schema.NullOr(Schema.String),
    defaultValue: () => null,
  }),
  // What is filled in of each answer before it is written down: who, when and what.
  forms: Kept.atom({
    key: "forms",
    schema: Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.String)),
    defaultValue: () => ({}),
  }),
  counting: Kept.atom({
    key: "counting",
    schema: Schema.Record(Schema.String, Schema.String),
    defaultValue: () => ({}),
  }),
};

const keep = ($, name, value) => WEEK_KEPT[name].set($.props, value);
const keepShowing = ($, what) => keep($, "showing", what);
const show = ($, what) => $.run(keepShowing($, what));
const keepCounting = ($, counting) => $.run(keep($, "counting", counting));
const keepForms = ($, forms) => $.run(keep($, "forms", forms));

const questionOf = (page, id) =>
  [...page.questions, ...page.tonight.questions].find((q) => q.id === id);

const aboutOf = (form) => (form.about ?? "").split(" ").filter(Boolean);

/** An answer as filled in so far. It can't be written down until it has a name, a day
 *  and what was said, so none stands on the record that nobody gave. `usual` is the day
 *  of the call it stands under, where it stands under one. */
function formOf(model, forms, q, usual) {
  const { who = "", when = usual, answer = "" } = forms[q.id] ?? {};
  const note = (model.words[q.id] ?? "").trim();
  const known = answer === "other" ? note : q.hears.some(({ id }) => id === answer);
  return {
    who: who.trim(),
    when,
    answer,
    note,
    needs: !who.trim()
      ? "Needs the name of who told you."
      : !when
        ? "Needs the day."
        : known
          ? ""
          : answer === "other"
            ? "Needs their words."
            : "Needs what they said.",
  };
}

/* The widget drawn again finds a count that was being typed. A field still in hand keeps
 * its count until it's left. */
const Returned = Mount.makeStream("lf-medicine-week/Returned", {}, (host) =>
  listenEvents((send) => {
    if (!host.contains(document.activeElement)) send(Msg.CameBack());
  }),
);

/* The box's arrows are heard at its compartments, so a press has to leave the focus there.
 * A pressed button takes none in Firefox and Safari on a Mac, so it's given it as the
 * press ends, before the press does its work. */
const PressFocus = Mount.makeStream("lf-medicine-week/PressFocus", {}, (host) =>
  listenEvents((_, signal) => {
    const CONTROL = "button, summary, input, [role=button]";
    let pressed = null;
    const land = (control) => {
      const held = document.activeElement;
      if (control?.isConnected && held !== control && held.contains(control))
        focusDestination(control, "press");
    };
    const on = (target, type, act) =>
      target.addEventListener(type, act, { signal, capture: true });
    on(host, "mousedown", ({ target, button }) => {
      pressed = button ? null : target.closest(CONTROL);
    });
    // A drag ends here too, wherever it is let go.
    on(window, "mouseup", () => {
      land(pressed);
      pressed = null;
    });
    // A label's press reaches its box as a click.
    on(host, "click", ({ target }) => {
      land(target.closest(CONTROL));
    });
  }),
);

/* A count takes only digits. Firefox lets anything into a number field, which then has no
 * value, so the count would be lost. */
const Digits = Mount.makeStream("lf-medicine-week/Digits", {}, (field) =>
  listenEvents((send, signal) => {
    field.addEventListener(
      "beforeinput",
      (event) => {
        if (/\D/.test(event.data ?? "")) event.preventDefault();
      },
      { signal },
    );
  }),
);

/** Records the counts typed in `typed`, a value for each box, and lets go of them. */
function count($, typed) {
  const { supply } = pageOf($.props, $.model);
  const rest = Object.fromEntries(
    Object.entries($.reads.counting).filter(([box]) => !(box in typed)),
  );
  const acts = Object.entries(typed).flatMap(([box, value]) => {
    const row = supply.find(({ id }) => id === box);
    const left = Number.parseInt(value, 10);
    if (!row || !(left >= 0 && left <= 999) || row.left === left) return [];
    const words = `${row.medicine.name}: we counted ${left} left in the box.`;
    return [act("count", { box, left, words })];
  });
  return keepCounting($, rest).run(...acts);
}

/* A drag on a pharmacy's line moves its day, landing on days it is open. */
const Line = Mount.makeStream(
  "lf-medicine-week/Line",
  { args: { visit: Schema.String, week: Schema.String } },
  (host, { visit, week }) =>
    listenEvents((send, signal) => {
      let release = null;
      const on = (type, act) => host.addEventListener(type, act, { signal });
      const to = (event) => {
        const box = host.closest(".tracks").getBoundingClientRect();
        const day = Math.floor(((event.clientX - box.left) / box.width) * SPAN);
        send(
          Msg.Dragged({
            visit,
            day: addDays(week, Math.min(SPAN - 1, Math.max(0, day))),
          }),
        );
      };
      const end = () => {
        if (!release) return;
        release();
        release = null;
        send(Msg.Dropped());
      };
      on("selectstart", (event) => event.preventDefault());
      on("pointerdown", (event) => {
        if (event.button !== 0) return;
        host.setPointerCapture(event.pointerId);
        release = hold(host);
      });
      on("pointermove", (event) => release && to(event));
      on("pointerup", end);
      on("pointercancel", end);
      return () => release?.();
    }),
);

const Week = Html.component({
  name: "lf-medicine-week",
  props: Schema.Struct({
    ...widgetProps,
    papers: Schema.optional(InputReading()),
  }),
  model: Model,
  message: Msg,
  reads: {
    showing: { provider: WEEK_KEPT.showing, select: (_model, props) => props },
    forms: { provider: WEEK_KEPT.forms, select: (_model, props) => props },
    counting: { provider: WEEK_KEPT.counting, select: (_model, props) => props },
    threads: Threads,
    reveal: {
      provider: WidgetReveal,
      optional: true,
      onChange: (trip) => (trip ? Msg.Travelled(trip) : undefined),
      report: (model) => model.shown,
    },
  },
}).make({
  init: ({ props }) => ({
    cursor: { time: 0, day: 0 },
    pointed: null,
    drag: null,
    words: typedIn(props),
    weighing: {},
    paper: null,
    shown: null,
  }),
  update: {
    Showed: ($, { what }) => {
      const next = show($, what).run(ShowBench.make({ id: $.props.id }));
      const [kind, time, day] = what.split("/");
      if (kind !== "well") return next;
      const at = papersOf($.props).times.findIndex((t) => t.id === time);
      return next.evolve({ cursor: { time: at, day: Number(day) } });
    },
    Walked: ($, { time, day }) => {
      const { cursor } = $.model;
      const times = papersOf($.props).times.length;
      const to = {
        time: Math.min(times - 1, Math.max(0, cursor.time + time)),
        day: Math.min(DAYS - 1, Math.max(0, cursor.day + day)),
      };
      return $.evolve({ cursor: to }).run(
        HtmlCommand.focus(Well.at(`${to.time}-${to.day}`), noop),
      );
    },
    // The arrows go on from the compartment that was pressed, whatever the press showed.
    Reached: ($, { time, day }) =>
      $.model.cursor.time === time && $.model.cursor.day === day
        ? $
        : $.evolve({ cursor: { time, day } }),
    Pointed: ($, { medicine }) =>
      $.model.pointed === medicine ? $ : $.evolve({ pointed: medicine }),
    Recorded: ($, { verb, detail, next }) => {
      if (!next) return record($, verb, detail);
      const page = pageOf($.props, $.model);
      const q = page.questions.find(({ id }) => id === detail.question);
      const settles = q.says.find(({ id }) => id === detail.answer)?.effect.places;
      const last = settles && page.openQuestions.every(({ id }) => id === q.id);
      const after = show($, last ? "none" : next).run(
        act(verb, detail),
        StayAtBench.make({ id: `${$.props.id}-bench` }),
      );
      return last ? after.run(ShowBox.make({ id: $.props.id })) : after;
    },
    Filled: ($, { question, field, value }) =>
      keepForms($, {
        ...$.reads.forms,
        [question]: { ...$.reads.forms[question], [field]: value },
      }),
    Heard: ($, { question, when: usual, at }) => {
      const page = pageOf($.props, $.model);
      const q = questionOf(page, question);
      const { who, when, answer, note, needs } = formOf(
        $.model,
        $.reads.forms,
        q,
        usual,
      );
      if (needs) return $;
      const tonight = question.endsWith("/tonight");
      const plain = (words = "") =>
        words
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, " ")
          .trim();
      const same =
        plain(note) === plain(q.hears.find(({ id }) => id === answer)?.button);
      const told = q.hears.find(({ id }) => id === answer);
      const last =
        !tonight && told && page.openQuestions.every(({ id }) => id === question);
      const next = tonight ? $.reads.showing : last ? "none" : `question/${question}`;
      const { [question]: form = {}, ...forms } = $.reads.forms;
      const about = aboutOf(form);
      const after = keepForms($, forms)
        .evolve({
          words: { ...$.model.words, [question]: "" },
        })
        .run(
          keepShowing($, next),
          act("heard", {
            question,
            answer,
            who,
            when,
            ...(note && !same ? { note } : {}),
            ...(answer === "other" && q.subject ? { about } : {}),
            words: `${q.medicine.name}${tonight ? ", for tonight only" : ""}: on ${fullDate(when)}, ${who} said ${[told ? `“${told.button}”` : "", note && !same ? `“${note}”` : ""].filter(Boolean).join(", and ")}.${told ? "" : ` It fits none of the page’s choices, so ${!q.subject ? "the place stays open" : about.length ? `these wait: ${about.join(", ")}` : "every medicine in the box waits"}.`}`,
          }),
          SaveDraft.make({ id: draftOf($.props, question), text: "" }),
          StayAtBench.make({ id: at }),
        );
      return last ? after.run(ShowBox.make({ id: $.props.id })) : after;
    },
    Typed: ($, { question, value }) =>
      $.evolve({ words: { ...$.model.words, [question]: value } }).run(
        SaveDraft.make({ id: draftOf($.props, question), text: value }),
      ),
    Counting: ($, { box, value }) =>
      keepCounting($, { ...$.reads.counting, [box]: value }),
    LeftCount: ($, { box }) =>
      box in $.reads.counting ? count($, { [box]: $.reads.counting[box] }) : $,
    // Leaving the page left the field too, so what was typed there counts as it would have.
    CameBack: ($) =>
      Object.keys($.reads.counting).length ? count($, $.reads.counting) : $,
    Counted: ($, { box, value }) => count($, { [box]: value }),
    Dragged: ($, { visit, day }) => {
      const page = pageOf($.props, $.model);
      const trip = page.trips.find(({ id }) => id === visit);
      if (!trip) return $;
      const to = nearestOpen(page.data, trip.contact, day);
      return $.model.drag?.day === to
        ? $
        : $.evolve({ drag: () => ({ visit, day: to }) });
    },
    Dropped: ($) => {
      const { drag } = $.model;
      if (!drag) return $;
      const trip = pageOf($.props, $.model).trips.find(({ id }) => id === drag.visit);
      return (trip ? chosen($, trip, drag.day) : $).evolve({ drag: null });
    },
    Stepped: ($, { visit, step }) => {
      const page = pageOf($.props, $.model);
      const trip = page.trips.find(({ id }) => id === visit);
      const day = trip && nextOpen(page.data, trip.contact, trip.day, step);
      return !trip || day === trip.day ? $ : chosen($, trip, day);
    },
    Opened: ($, { paper }) => $.evolve({ paper: () => paper }),
    OpenedThread: ($, { thread }) =>
      $.run(OpenThread.make({ thread }).pipe(Command.asNoop)),
    Weighing: ($, { day, value }) =>
      $.evolve({ weighing: { ...$.model.weighing, [day]: value } }),
    Weighed: ($, { day, value }) => {
      const kg = Number.parseFloat(value);
      const { [day]: _drop, ...rest } = $.model.weighing;
      if (!(kg >= 20 && kg <= 250)) return $.evolve({ weighing: rest });
      const rounded = Math.round(kg * 10) / 10;
      return $.evolve({ weighing: rest }).run(
        act("weigh", {
          day,
          kg: rounded,
          words: `Morning weight on ${fullDate(day)}: ${rounded.toFixed(1)} kg.`,
        }),
      );
    },
    Printed: ($) => $.run(Print.make()),
    // A comment's place: a question or compartment is shown under the box.
    Travelled: ($, { id, key }) => {
      const page = pageOf($.props, $.model);
      const [kind, what, day] = key.split("/");
      const known =
        !page ||
        (kind === "question"
          ? page.questions.some((q) => q.id === what)
          : kind === "well"
            ? page.data.times.some((t) => t.id === what) && Number(day) < DAYS
            : ["medicine", "box", "job", "paper", "letter"].includes(kind));
      const next = known && kind === "question" ? show($, key) : $;
      return next.evolve({ shown: () => ({ id, at: known ? key : null }) });
    },
  },
  view: (h, model) => {
    const page = pageOf(h.props, model);
    if (!page) return drawRoot(h, (root) => root);
    const live = !h.props.readonly;
    const threads = h.reads.threads ?? [];
    const ui = { h, model, page, live, threads, id: h.props.id ?? "pillbox" };
    return drawRoot(h, (root) =>
      root
        .onMount(PressFocus())
        .children(
          top(ui),
          tonight(ui),
          tray(ui),
          apart(ui),
          choices(ui),
          bench(ui),
          callSheets(ui),
          supply(ui),
          jobs(ui),
          letters(ui),
          fridge(ui),
          papersWhole(ui),
        ),
    );
  },
});

const chosen = ($, trip, day) =>
  record($, "collect", {
    visit: trip.id,
    day,
    words: `Collect ${listed(tripItems(trip).map(lowered))} from ${trip.contact.full} on ${fullDate(day)}.`,
  });

const tripItems = ({ fetch, due, lost }) => [
  ...fetch.map((m) => m.name),
  ...due.map((row) => row.medicine.name),
  ...lost.map((box) => box.drug),
];
const lowered = (name) => lower({ name });

const press = ({ h, live }, message, cls = "") =>
  h.button
    .class(cls)
    .attr("type", "button")
    .attr("disabled", live ? undefined : "")
    .on("click", message);
const datum = (key, label) => itemMarks(key, null, { identity: key, label });

// ---- The box -------------------------------------------------------------------------

function top({ h, page }) {
  const { data, medicines } = page;
  const going = medicines.filter((m) => m.status === "ready" && !m.apart);
  const left = going.filter((m) => m.spots.some((s) => !m.putIn(s.time)));
  const dark = page.wells
    .flat()
    .some((w) => w.open && w.here.some((m) => left.includes(m)));
  return h.header
    .key("top")
    .class("top")
    .children(
      h.p
        .class("tally")
        .attr("aria-live", "polite")
        .children(
          h.b.children(
            left.length
              ? `${spelled(left.length)} ${left.length < going.length ? "more " : ""}${left.length === 1 ? "medicine goes" : "medicines go"} in the box tonight${dark ? ", even where a compartment is dark" : ""}.`
              : !going.length
                ? "Nothing more goes in yet."
                : `All ${spelled(going.length).toLowerCase()} that can go in are in.`,
          ),
        ),
      h.nav
        .class("jumps")
        .attr("aria-label", "On this page")
        .children(
          h.a
            .key("jobs")
            .attr("href", `#${h.props.id}-jobs`)
            .children(`${data.family[1].name}’s part`),
          h.a
            .key("fridge")
            .attr("href", `#${h.props.id}-fridge`)
            .children("Fridge sheet"),
        ),
    );
}

/** What is due before the box starts, and whom to ring now about what isn't settled. */
function tonight(ui) {
  const { h, page, id } = ui;
  const { due, extra = [], contact: call } = page.tonight;
  const taken = due;
  // What stands beside the box, such as eye drops, is due tonight like the rest.
  const beside = page.medicines.filter((m) =>
    m.at?.some((time) => page.data.tonight.times.includes(time)),
  );
  if (!taken.length && !beside.length && !extra.length) return null;
  const stripCount = beside.length + taken.length + extra.length;
  return h.section
    .key("tonight")
    .class("strip")
    .attr("aria-label", "Tonight")
    .children(
      h.h2.children(`${longDay(page.data.today)} night`),
      h.ul.attr("data-n", String(stripCount)).children(
        beside.map((m) => {
          const lost = page.data.boxes.some(
            (b) => b.medicine === m.id && page.state.found?.[b.id]?.where === "none",
          );
          return h.li
            .key(m.id)
            .class(lost ? "ask" : "")
            .children(
              sign(h, m, lost ? "ask" : "ready"),
              h.span.children(
                h.b.children(m.name),
                lost ? " can’t find the bottle" : ` ${m.dose}`,
              ),
            );
        }),
        taken.map(({ medicine: m, told, settled }) =>
          h.li
            .key(m.id)
            .class(settled ? "" : "ask")
            .children(
              sign(h, m, !settled ? "ask" : m.status === "out" ? "out" : "ready"),
              h.span.children(
                h.b.children(m.name),
                " ",
                told
                  ? told.button.replace(/ tonight$/, "")
                  : m.status === "out"
                    ? "not taken"
                    : settled
                      ? `${m.strength}, 1 ${m.unit}`
                      : m.status === "fetch"
                        ? m.available
                          ? `collect ${shortDay(m.available.day)}${m.available.note === "afternoon" ? " pm" : m.available.note ? ` ${m.available.note}` : ""}`
                          : `none of the ${m.strength} here`
                        : m.own.brief,
              ),
            ),
        ),
        extra.map(({ week, medicine: m, told, settled, question }) =>
          h.li
            .key(`extra-${week.id}`)
            .class(settled ? "" : "ask")
            .children(
              sign(
                h,
                week.tonight.sign ? { sign: week.tonight.sign } : m,
                settled ? "ready" : "ask",
              ),
              h.span.children(
                h.b.children(question?.label ?? week.tonight.label ?? m.name),
                " ",
                told
                  ? told.button.replace(/ tonight$/, "")
                  : (question?.brief ?? week.tonight.brief ?? week.brief),
              ),
            ),
        ),
      ),
      call
        ? h.p.class("ring").children(
            h.a
              .attr("href", `#${id}-calls`)
              .children(`${call.name}, ${call.opens.replace("at ", "")}`),
            h.a
              .class("phone")
              .attr("href", `tel:${call.phone.replace(/\D/g, "")}`)
              .children(call.phone),
          )
        : null,
    );
}

const homes = (m) => (m.spots.length ? m.spots : (m.places ?? []));
const slotsOf = (page, time) =>
  page.data.medicines
    .map(({ id }) => page.medicines.find((m) => m.id === id))
    // Keep one not taken (or moved out of this slot while tablets are still inside) so
    // nothing beside it moves and the user sees to take tablets back out.
    .filter(
      (m) =>
        (!m.apart && !m.beside && homes(m).some((s) => s.time === time.id)) ||
        m.inside?.(time.id),
    );

// Two letters, drawn by the styles, that stand for a name the page says beside them or in a
// control's label.
const sign = (h, m, kind) => h.i.class(`sign ${kind}`).attr("data-letters", m.sign);
/** How `m` is drawn in one compartment. */
const drawnAt = (m, well) => {
  const kind = kindAt(m, well.time.id, well.day);
  return kind === "ready" && m.putIn(well.time.id) ? "in" : kind;
};
const kindOf = (m, time) => {
  const scheduled = m.spots.some((s) => s.time === time.id);
  if (!scheduled && m.inside?.(time.id)) return "out";
  return m.status === "ready" && m.putIn(time.id) ? "in" : m.status;
};

function tray(ui) {
  const { h, model, page } = ui;
  const { data, wells } = page;
  const walk = (id, title, key, time, day) => ({
    id: `week.${id}`,
    title,
    keys: [key],
    repeat: true,
    message: Msg.Walked({ time, day }),
  });
  const rows = [
    walk("day-before", "The day before", "ArrowLeft", 0, -1),
    walk("day-after", "The day after", "ArrowRight", 0, 1),
    walk("earlier", "Earlier that day", "ArrowUp", -1, 0),
    walk("later", "Later that day", "ArrowDown", 1, 0),
  ];
  const now = showingNow(page, h.reads.showing);
  const asked = now.startsWith("question/") ? now.slice(9) : null;
  const lit =
    model.pointed ?? page.questions.find((q) => q.id === asked)?.medicine.id ?? null;
  return withKeys(h, { title: "In the box", rows }, (keys) =>
    h.section
      .key("tray")
      .attr("id", `${ui.id}-box`)
      .class("tray")
      .attr("aria-label", "The box")
      .children(
        Array.from({ length: DAYS }, (_, d) => {
          const date = addDays(data.week, d);
          return h.p
            .key(`day-${d}`)
            .class("day")
            .style({ "--d": String(d) })
            .children(
              h.b.children(shortDay(date)),
              h.span.children(String(Number(date.slice(8)))),
            );
        }),
        data.times.map((time, t) => {
          const noteQ = page.questions.find((q) => q.time === time.id && !q.settled);
          return h.div
            .key(`time-${time.id}`)
            .class("time")
            .style({ "--t": String(t) })
            .children(
              h.span.children(time.name),
              noteQ
                ? press(
                    ui,
                    Msg.Showed({ what: `question/${noteQ.id}` }),
                    "time-note",
                  ).children(noteQ.brief)
                : null,
            );
        }),
        data.times.map((time, t) => drawer(ui, time, t)),
        keys
          .scope(h.div)
          .key("wells")
          .class("wells")
          .children(
            wells.flatMap((row, t) => row.map((well) => compartment(ui, well, t, lit))),
          ),
      ),
  );
}

/** A time's medicines, named: press one once its tablets are in the box. */
function drawer(ui, time, t) {
  const { h, page } = ui;
  const all = slotsOf(page, time);
  const noteQ = page.questions.find((q) => q.time === time.id && !q.settled);
  return h.ul
    .key(`names-${time.id}`)
    .class("names")
    .attr("aria-label", time.name)
    .style({ "--t": String(t) })
    .children(
      h.li
        .key("time")
        .class("names-time")
        .children(
          h.span.attr("aria-hidden", "true").children(time.name),
          noteQ
            ? press(
                ui,
                Msg.Showed({ what: `question/${noteQ.id}` }),
                "time-note-inline",
              ).children(noteQ.brief)
            : null,
        ),
      all.map((m) => {
        const kind = kindOf(m, time);
        const at = m.spots.filter((s) => s.time === time.id);
        const here = at.filter((s) => !m.has || m.has(s.time, s.day)).length;
        const n = here;
        const when = whenWords(page.data, { ...m, spots: at });
        const part = `${m.id}/${time.id}`;
        const doing =
          kind === "ready"
            ? Msg.Recorded({
                verb: "put",
                detail: {
                  medicine: part,
                  in: true,
                  plan: m.planFor(time.id),
                  words: `${m.name} ${m.strength}: ${counted(n, m.unit)} put in the box, ${when}.`,
                },
              })
            : kind === "in"
              ? Msg.Recorded({
                  verb: "put",
                  detail: {
                    medicine: part,
                    in: false,
                    words: `${m.name} ${m.strength}, ${time.name.toLowerCase()}: not in the box yet after all.`,
                  },
                })
              : kind === "out" && m.inside(time.id)
                ? Msg.Recorded({
                    verb: "put",
                    detail: {
                      medicine: part,
                      in: false,
                      words: `${m.name}, ${time.name.toLowerCase()}: taken out of the box.`,
                    },
                  })
                : Msg.Showed({ what: `question/${m.question.id}` });
        const none = kind === "ready" && here === 0;
        const count =
          m.changed(time.id) && kind === "ready"
            ? "changed"
            : ({ ask: "", fetch: "", out: "" }[kind] ??
              (none
                ? "none left"
                : here < at.length
                  ? `${here} of ${at.length}`
                  : `× ${here}`));
        const said =
          {
            ask: m.touch ? touchWords(m) : m.question?.brief,
            fetch: `${m.strength}, to collect`,
            out: m.inside(time.id) ? "take it out" : "not taken",
          }[kind] ?? m.strength;
        const button = press(
          ui,
          doing,
          `name ${kind}${["ask", "out"].includes(kind) && m.inside(time.id) ? " inside" : ""}`,
        )
          .attr("disabled", none || !ui.live ? "" : undefined)
          .on("pointerenter", Msg.Pointed({ medicine: m.id }))
          .on("pointerleave", Msg.Pointed({ medicine: null }));
        return h.li.key(m.id).children(
          (kind === "ready" || kind === "in"
            ? button.attr("aria-pressed", String(kind === "in"))
            : button
          )
            .attr(
              "aria-label",
              kind === "ready" || kind === "in"
                ? `${m.name} ${said} ${count}, ${counted(n, m.unit)}, ${time.name.toLowerCase()}, in the box`
                : `${m.name} ${said}${{ fetch: ", none in the cupboard", out: "" }[kind] ?? `, ${m.question.title}`}`,
            )
            .children(
              sign(h, m, kind),
              h.span
                .class("what")
                .attrs(
                  datum(
                    // A key stands once on the page, so a second time of day adds itself.
                    homes(m)[0].time === time.id
                      ? `medicine/${m.id}`
                      : `medicine/${m.id}/${time.id}`,
                    `${m.name} ${m.strength}`,
                  ),
                )
                .children(h.b.children(lettered(h, m)), " ", said),
              " ",
              h.span.class("n").children(count),
              h.i.class("tick").attr("aria-hidden", "true"),
            ),
        );
      }),
    );
}
/** What a medicine waits for once an answer that fits no choice may be about it. */
const touchWords = (m) => `${firstName(m.question.heard.who)}’s answer`;

/** What is kept out of the box: a cup of its own under each day it's taken. */
function apart(ui) {
  const { h, page } = ui;
  const cups = page.medicines.filter((m) => m.apart);
  if (!cups.length) return null;
  const now = showingNow(page, h.reads.showing);
  return h.section
    .key("apart")
    .class("apart")
    .attr("aria-label", "Not in the box")
    .children(
      cups.map((m) => {
        const kind = m.status;
        const targetQ = m.fromQuestion ?? (m.paused ?? m.question)?.id;
        const what = targetQ ? `question/${targetQ}` : null;
        const firstCup = m.spots.length ? Math.min(...m.spots.map((s) => s.day)) : 7;
        const rowEl = what
          ? press(ui, Msg.Showed({ what }), `cup-row ${kind}`)
          : h.div.class(`cup-row ${kind}`);
        return rowEl
          .key(m.id)
          .style({ "--first-cup": String(firstCup) })
          .attrs(datum(`medicine/${m.id}`, `${m.name} ${m.strength}`))
          .children(
            h.span.class("cup-time").children("Not in the box"),
            h.span
              .class("cup-name")
              .children(
                h.b.children(`${m.name} ${m.strength}`),
                m.often ? ` ${m.often}. ` : ". ",
                h.span
                  .class("cup-ask")
                  .children(
                    kind === "ask"
                      ? m.touch
                        ? touchWords(m)
                        : m.question.subject
                          ? m.question.brief
                          : m.question.title
                      : m.status === "out"
                        ? "Not taken"
                        : m.paused
                          ? `On hold until the blood test (${m.paused.heard.who})`
                          : (m.how ?? ""),
                  ),
              ),
            m.spots.map((s) =>
              h.span
                .key(String(s.day))
                .class("cup")
                .style({ "--d": String(s.day) })
                .children(
                  sign(h, m, `${kind}${now === what ? " lit" : ""}`),
                  h.span
                    .class("cup-day")
                    .children(shortDay(addDays(page.data.week, s.day))),
                ),
            ),
          );
      }),
    );
}

/** A name with the letters of its sign marked, which is how the sign is learned. */
function lettered(h, { name, sign: [first, second] }) {
  const a = name.toLowerCase().indexOf(first.toLowerCase());
  const b = name.toLowerCase().indexOf(second, a + 1);
  if (a < 0 || b < 0) return [name];
  return [
    name.slice(0, a),
    h.u.key("a").children(name[a]),
    name.slice(a + 1, b),
    h.u.key("b").children(name[b]),
    name.slice(b + 1),
  ];
}

const DOSE = { ask: "to ask", fetch: "to collect", ready: "", in: "in" };
function compartment(ui, well, t, lit) {
  const { h, model, page } = ui;
  const { time, day, date, here, held, open, done } = well;
  const key = `well/${time.id}/${day}`;
  const slots = slotsOf(page, time);
  const now = showingNow(page, h.reads.showing);
  const asked = held.map((m) => m.question).filter(Boolean);
  const question = asked.find((q) => `question/${q.id}` !== now) ?? asked[0];
  const to = question ? `question/${question.id}` : key;
  const name = `${longDay(date)} ${time.name.toLowerCase()}`;
  const words = here.map(
    (m) => `${m.name}${DOSE[drawnAt(m, well)] ? ` ${DOSE[drawnAt(m, well)]}` : ""}`,
  );
  return press(ui, Msg.Showed({ what: to }), "well")
    .key(key)
    .ref(Well.at(`${t}-${day}`))
    .attrs(datum(key, name))
    .attr("tabindex", model.cursor.time === t && model.cursor.day === day ? "0" : "-1")
    .on("focus", Msg.Reached({ time: t, day }))
    .attr("data-state", open ? "open" : done ? "done" : "ready")
    .attr("aria-pressed", String(now === key))
    .attr("aria-label", `${name}: ${words.join(", ") || "nothing"}`)
    .style({ "--d": String(day), "--t": String(t) })
    .children(
      h.span
        .class("signs")
        .style({ "--n": String(Math.min(3, slots.length)) })
        .children(
          slots.map((m) =>
            here.includes(m)
              ? sign(h, m, `${drawnAt(m, well)}${lit === m.id ? " lit" : ""}`).key(m.id)
              : h.i.key(m.id).class("sign none"),
          ),
        ),
    );
}

// ---- One disagreement at a time ------------------------------------------------------

function choices(ui) {
  const { h, page } = ui;
  const now = showingNow(page, h.reads.showing);
  return h.nav
    .key("choices")
    .class("choices")
    .attr("aria-label", "Questions")
    .children(
      page.questions.map((q) => {
        const what = `question/${q.id}`;
        const held =
          Boolean(q.pausedBy) ||
          (page.medicines.some((m) => m.id === q.medicine.id && m.paused) && q.settled);
        const quiet = q.settled || Boolean(q.pausedBy);
        return press(ui, Msg.Showed({ what }), quiet ? "choice settled" : "choice")
          .key(q.id)
          .attr("aria-current", now === what ? "true" : undefined)
          .children(
            h.b.children(q.medicine.name),
            h.span.children(
              held
                ? "On hold until the blood test"
                : q.settled
                  ? q.settledBy === "told" && q.heard.when
                    ? `${firstName(q.heard.who)}, ${shortDay(q.heard.when)}: ${q.told.button}`
                    : (q.told ?? q.said).button
                  : q.title,
            ),
          );
      }),
    );
}

function bench(ui) {
  const { h, page } = ui;
  const now = showingNow(page, h.reads.showing);
  const [kind, what, day] = now.split("/");
  const root = h.section
    .key("bench")
    .attr("id", `${ui.id}-bench`)
    .attr("tabindex", "-1")
    .class("bench");
  if (kind === "well") {
    const well = page.wells
      .flat()
      .find((w) => w.time.id === what && w.day === Number(day));
    if (well)
      return root.attr("aria-label", "One compartment").children(oneWell(ui, well));
  }
  const q = page.questions.find(({ id }) => id === what);
  if (q) return root.attr("aria-label", q.medicine.name).children(oneQuestion(ui, q));
  return root.attr("aria-label", "All answered").children(allAnswered(ui));
}

/** Nothing is left to ask: what each answer was, and the sheet to put up. */
function allAnswered(ui) {
  const { h, page } = ui;
  const fetch = page.medicines.filter((m) => m.status === "fetch" || m.short);
  return h.div
    .key("none")
    .class("all-answered")
    .children(
      h.div
        .class("finish")
        .children(
          h.h2.children("Everything is answered."),
          h.p.children(
            fetch.length
              ? `Still to collect: ${listed(fetch.map((m) => `${m.short ? "more " : ""}${lower(m)} ${m.strength}`))}.`
              : "Every compartment can be filled.",
          ),
          press(ui, Msg.Printed(), "go").children("Print the fridge sheet"),
          h.a
            .class("link")
            .attr("href", `#${ui.id}-fridge`)
            .children("Look at it first"),
        ),
      h.ul.children(
        page.questions
          .filter((q) => q.settled)
          .map((q) =>
            h.li
              .key(q.id)
              .children(
                h.b.children(q.medicine.name),
                h.span.children((q.told ?? q.said).button),
                h.span
                  .class("quiet")
                  .children(
                    q.settledBy === "told"
                      ? `${q.heard.who}, ${dayDate(q.heard.when)}`
                      : "You",
                  ),
              ),
          ),
      ),
    );
}

function oneWell({ h, page }, well) {
  return h.div
    .key(`well-${well.time.id}-${well.day}`)
    .class("one-well")
    .children(
      h.h2.children(`${longDay(well.date)} ${well.time.name.toLowerCase()}`),
      h.ul.children(
        well.here
          .toSorted((a, b) => b.apart - a.apart)
          .map((m) =>
            h.li
              .key(m.id)
              .children(
                sign(h, m, drawnAt(m, well)),
                h.b.children(`${m.name} ${m.strength}`),
                h.span.children(`1 ${m.unit}`),
                h.span.children(
                  drawnAt(m, well) === "fetch" && m.status === "ready"
                    ? "The box runs out before this day"
                    : (m.how ?? ""),
                ),
                h.span
                  .class("quiet")
                  .children(
                    m.box?.fresh
                      ? "The new box"
                      : m.box?.from
                        ? `${page.data.contacts.find((c) => c.id === m.box.from).name} box, Rx ${m.box.rx}`
                        : "Bought off the shelf",
                  ),
              ),
          ),
      ),
    );
}

const PAPERS = {
  discharge: "discharge",
  doctor: "doctor",
  note: "note",
  box: "boxes",
  leaflet: "leaflet",
};
const paperId = (ui, paper) => `${ui.id}-${PAPERS[paper]}`;

function oneQuestion(ui, q) {
  const { h, page, threads } = ui;
  const thread = threadFor(threads, {
    id: q.thread,
    datums: [`question/${q.id}`],
  });
  const count = q.papers.length + (thread ? 1 : 0);
  return h.div
    .key(q.id)
    .class("one-question")
    .attrs(datum(`question/${q.id}`, `${q.medicine.name}: ${q.title}`))
    .children(
      h.h2.children(
        q.medicine.name,
        " ",
        h.span.children(
          !q.settled
            ? q.title
            : `${page.medicines.some((m) => m.id === q.medicine.id && m.paused) ? "On hold. Then: " : ""}${(q.told ?? q.said).button}`,
        ),
      ),
      h.div
        .class("sources")
        .attr("data-n", String(count))
        .children(
          thread ? exchangeSource(ui, thread, q) : null,
          q.papers.map((at, i) => source(ui, q, at, i)),
        ),
      answer(ui, q, page),
    );
}

/** A live Leaf exchange anchored to this question, with one press to open the full thread. */
function exchangeSource(ui, thread, q) {
  const { h, page } = ui;
  const writer = page.data.family[0]?.name ?? "You";
  const who = thread.userWhen ? `${writer}, ${thread.userWhen}` : writer;
  const links = [
    ...((q.contacts ?? []).some((c) => c.id === "penrose")
      ? [["Tom’s call", `#${ui.id}-calls`]]
      : []),
    ...((q.contacts ?? []).some((c) => c.id === "doctor")
      ? [["Dr. Lindqvist’s letter", `#${ui.id}-letter-doctor`]]
      : []),
  ];
  return h.figure
    .key(`exchange-${thread.id}`)
    .class("source of-exchange")
    .children(
      h.figcaption.children(
        h.span.children(who),
        press(ui, Msg.OpenedThread({ thread: thread.id }), "whole").children(
          thread.count > 1 ? `Read thread (${thread.count})` : "Open note",
        ),
      ),
      h.div.class("paper exchange").children(
        h.p.class("exchange-user").children(`“${clip(thread.userText, 190)}”`),
        thread.agentText
          ? h.p
              .class("exchange-agent")
              .children(
                h.b.children(`${thread.agentName}: `),
                clip(thread.agentText, 230),
              )
          : null,
        links.length
          ? h.p.class("exchange-links").children(
              "Also in: ",
              links.flatMap(([text, href], i) => [
                i ? " · " : "",
                h.a.key(text).attr("href", href).children(text),
              ]),
            )
          : null,
      ),
    );
}

function source(ui, q, at, i) {
  const { h, page } = ui;
  const { data, state } = page;
  const { papers } = data;
  const note = papers.note;
  const box = at.paper === "box" ? data.boxes.find((b) => b.id === at.line) : null;
  const leaflet = data.leaflets.find((l) => l.about && l.about === at.about);
  const drawn =
    at.paper === "discharge"
      ? sheetPart(h, papers.discharge, at)
      : at.paper === "doctor"
        ? recordPart(h, papers.doctor, at)
        : at.paper === "note"
          ? wardNote(h, note, null, at.mark)
          : at.paper === "leaflet"
            ? leafletPart(h, leaflet)
            : at.paper === "home"
              ? homePart(h, at)
              : at.paper === "slot"
                ? slotPart(
                    h,
                    data,
                    page.medicines,
                    at.takeOut
                      ? {
                          ...at,
                          status: page.medicines
                            .find((m) => m.id === at.takeOut.medicine)
                            ?.inside?.(at.takeOut.time)
                            ? at.status
                            : at.takeOut.done,
                        }
                      : at,
                  )
                : at.paper === "weights"
                  ? weightsPart(h, page.weights)
                  : label(h, box, data, at.mark);
  const title =
    at.paper === "leaflet"
      ? `${data.medicines.find((m) => m.id === leaflet.medicine).name} leaflet`
      : at.paper === "box"
        ? box.left === undefined
          ? "Label"
          : `Label, ${counted(box.left, q.medicine.unit)} left`
        : at.paper === "home"
          ? (at.title ?? "At home")
          : at.paper === "slot"
            ? (at.title ?? "What he takes then")
            : at.paper === "weights"
              ? "Morning weights"
              : papers[at.paper].title;
  const looked = state.read?.[note.read.id]?.value;
  return h.figure
    .key(`${at.paper}-${i}`)
    .class(`source of-${at.paper}`)
    .children(
      h.figcaption.children(
        h.span.children(title),
        at.absent ? h.b.children("Not on it") : null,
        ["note", "home", "slot", "weights"].includes(at.paper)
          ? null
          : at.paper === "leaflet"
            ? h.a
                .class("whole")
                .attr("href", leaflet.url)
                .attr("target", "_blank")
                .attr("rel", "noreferrer")
                .children("DailyMed")
            : h.button
                .class("whole")
                .attr("type", "button")
                .attr("popovertarget", paperId(ui, at.paper))
                .on("click", Msg.Opened({ paper: at.line ?? "" }))
                .children(at.paper === "box" ? "All labels" : "Whole paper"),
      ),
      drawn,
      at.paper === "note"
        ? h.p.class("reading").children(
            looked ? "It says " : "Which is it? ",
            [note.read.as, note.read.or].map((word) =>
              press(
                ui,
                Msg.Recorded({
                  verb: "read",
                  detail: {
                    reading: note.read.id,
                    value: word,
                    words: `The ward note says “till ${word}”. We looked.`,
                  },
                }),
                "word",
              )
                .key(word)
                .attr("aria-pressed", String(looked === word))
                .children(`till ${word}`),
            ),
          )
        : null,
    );
}

function answer(ui, q, page) {
  const { h } = ui;
  const root = h.div.key("answer").class("answer");
  if (q.settled) {
    const m = page.medicines.find(({ id }) => id === q.medicine.id);
    return root.children(
      h.p
        .class("verdict")
        .children(
          q.settledBy === "told"
            ? `${q.heard.who} said, ${q.heard.when ? fullDate(q.heard.when) : "today"}:`
            : "You said:",
        ),
      h.p.class("verdict-words").children((q.told ?? q.said).button),
      q.settledBy === "told" && q.heard.note
        ? h.blockquote.children(q.heard.note)
        : null,
      m ? h.p.class("outcome").children(outcome(page, m)) : null,
      m?.status === "fetch"
        ? press(
            ui,
            Msg.Recorded({
              verb: "found",
              detail: {
                box: `${m.id} ${m.strength}`,
                where: "home",
                words: `${m.name} ${m.strength}: we have it at home now.`,
              },
            }),
            "answer-press next",
          )
            .key("got")
            .children("We have it now")
        : null,
      page.openQuestions.length
        ? press(
            ui,
            Msg.Showed({ what: `question/${page.openQuestions[0].id}` }),
            "answer-press next",
          )
            .key("next")
            .children(`Next: ${page.openQuestions[0].medicine.name}`)
        : press(ui, Msg.Showed({ what: "none" }), "answer-press next")
            .key("next")
            .children("See all the answers"),
      q.placed ? placing(ui, q) : null,
      reopen(ui, q, "Open it again"),
    );
  }
  return root.children(
    q.said?.left
      ? h.p
          .key("left")
          .class("outcome")
          .children(`${q.said.left} `, reopen(ui, q, "Change that"))
      : null,
    q.says.length && !q.said
      ? h.div
          .key("says")
          .class("presses")
          .children(q.says.map((s) => sayButton(ui, q, s)))
      : null,
    asking(ui, q),
  );
}
const reopen = (ui, q, words, stay = false) =>
  press(
    ui,
    Msg.Recorded({
      verb: q.settledBy === "told" ? "heard" : "say",
      detail: {
        question: q.id,
        answer: "reopened",
        words: `${q.medicine.name}: we took back the answer. It’s open again.`,
      },
      ...(stay ? {} : { next: `question/${q.id}` }),
    }),
    "link",
  )
    .key("reopen")
    .children(words);
const sayButton = (ui, q, s) =>
  press(
    ui,
    Msg.Recorded({
      verb: "say",
      detail: {
        question: q.id,
        answer: s.id,
        words: `${q.medicine.name}: we know this one. ${s.button}.`,
      },
      next: `question/${q.id}`,
    }),
    "answer-press",
  )
    .key(s.id)
    .children(s.button);

/** The strength in the cupboard, where it isn't the one that was settled. */
const boxed = (page, m) => {
  const other = page.data.boxes.find((b) => b.medicine === m.id && !b.aside);
  return other ? ` The box that’s there is ${other.strength}: don’t fill from it.` : "";
};
function outcome(page, m) {
  if (m.paused)
    return `On hold until the blood test on ${fullDate(page.data.patient.appointment.at)}: ${m.paused.heard.who} said so on ${dayDate(m.paused.heard.when)}. This is for when it starts again.`;
  if (m.status === "out") return "Nothing goes in the box.";
  if (m.touch && !m.touch.placed)
    return `${touchWords(m)} about ${lower(m.question.medicine)} may change this.`;
  if (m.beside) return `${m.strength}. ${m.how}.`;
  if (m.status === "ask")
    return `${m.question.medicine.name} come first: they’re still to ask about.`;
  if (m.apart) return `Not in the box. ${apartWords(page.data, m)}. ${m.how}.`;
  const places = `${counted(m.spots.length, "compartment")}, ${whenWords(page.data, m)}`;
  return m.status === "fetch"
    ? `${places}. There’s no ${m.strength} in the cupboard, so they stay open until you collect it.${boxed(page, m)}`
    : `${places}.`;
}

/** Whom to ask, in words to read out, and where the answer goes. */
function asking(ui, q) {
  const { h } = ui;
  const who = whoSaid(q);
  return h.div
    .key("asking")
    .class("asking")
    .children(
      h.p
        .key("who")
        .class("who")
        .children(
          h.b.children(q.says.length && !q.said ? `Or ask ${who}` : `Ask ${who}`),
          ` ${q.contact.phone}`,
          q.contacts
            .slice(1)
            .map((c) =>
              h.span.key(c.id).children(" or ", h.b.children(c.name), ` ${c.phone}`),
            ),
        ),
      // Once answered in words the page can't place, placing them is all there is to do.
      q.placed ? [noted(ui, q), placing(ui, q)] : script(ui, q),
      heardForm(ui, q, "bench"),
    );
}

/** What was said about the one night before the box, kept beside the week's question. */
function lastNight(page, q) {
  const heard = page.state.heard?.[`${q.id}/tonight`];
  const told = q.tonight?.hears.find((a) => a.id === heard?.answer);
  return told || heard?.note
    ? `${dayDate(heard.when)}, ${heard.who}: “${told?.button ?? heard.note}”.`
    : null;
}

const noted = ({ h }, q) =>
  q.heard?.answer === "other"
    ? h.p
        .key("noted")
        .class("noted")
        .children(
          `${q.heard.who} said “${q.heard.note}”.${q.placed ? "" : " Still open."}`,
        )
    : null;

function script(ui, q) {
  const { h, page } = ui;
  const quoted = page.data.leaflets.filter((l) => q.script.includes(l.quote));
  const tonightWords = lastNight(page, q);
  return h.div
    .key("script")
    .class("script")
    .children(
      h.p.children(q.script),
      quoted.length
        ? h.p.class("leaflets").children(
            "Leaflets: ",
            quoted.flatMap((l, i) => [
              i ? ", " : "",
              h.a
                .key(l.about ?? l.medicine)
                .attr("href", l.url)
                .attr("target", "_blank")
                .attr("rel", "noreferrer")
                .children(l.medicine),
            ]),
          )
        : null,
      tonightWords ? h.p.key("tonight").class("leaflets").children(tonightWords) : null,
      noted(ui, q),
    );
}

/** Each medicine an answer may be about, waiting for somebody to say what it means. */
function placing(ui, q) {
  const { h, page } = ui;
  if (!q.placed) return null;
  const said = q.heard.note ?? q.told.button;
  return h.ul
    .key("placing")
    .class("placing")
    .children(
      Object.entries(q.placed).map(([id, placed]) => {
        const m = page.medicines.find((other) => other.id === id);
        const choice = (answer, words) =>
          press(
            ui,
            Msg.Recorded({
              verb: "say",
              detail: {
                question: `${q.id}/${id}`,
                answer,
                said,
                words: `${m.name}: ${answer === "out" ? "leave it out" : "it stays as it was"}, going by what ${q.heard.who} said: “${said}”.`,
              },
            }),
            "word",
          )
            .key(answer)
            .attr("aria-pressed", String(placed === answer))
            .children(words);
        return h.li
          .key(id)
          .children(
            h.b.children(m.name),
            choice("out", "Leave it out"),
            choice("same", "As it was"),
          );
      }),
    );
}

/** An answer as it was written down, in the place it was asked. */
const receipt = (ui, q) =>
  ui.h.div
    .key("receipt")
    .class("receipt")
    .children(
      ui.h.p.children(
        `${q.heard.who}, ${dayDate(q.heard.when)}: `,
        ui.h.b.children(`“${q.told.button}”`),
        q.heard.note ? ` “${q.heard.note}”` : "",
      ),
      reopen(ui, q, "Open it again", true),
    );

/** What somebody said, written down with who and when. */
function heardForm(ui, q, place, contact = q.contact, usual = "") {
  const { h, model, page } = ui;
  const name = `${ui.id}-${place}-${q.id}`;
  const at = place === "sheet" ? `${name}-${contact.id}` : `${ui.id}-bench`;
  const form = formOf(model, h.reads.forms, q, usual);
  const days = Array.from({ length: 12 }, (_, i) => addDays(page.data.today, i - 2));
  const kept = h.reads.forms[q.id] ?? {};
  const about = aboutOf(kept);
  const fill =
    (field) =>
    ({ value }) =>
      Msg.Filled({ question: q.id, field, value });
  const option = (id, words) =>
    h.label
      .key(id)
      .class("option")
      .children(
        h.input
          .attr("type", "radio")
          .attr("name", `${name}-answer`)
          .attr("value", id)
          .checked(form.answer === id)
          .on("change", Msg.Filled({ question: q.id, field: "answer", value: id })),
        h.span.children(words),
      );
  return (
    h.details
      // Another answer starts from a folded form.
      .key(`heard-${q.heard?.note ?? ""}`)
      .attr("data-lf-open-key", `${place}-${q.id}-${q.heard?.note ?? ""}`)
      .children(
        h.summary.children(
          contact.pharmacist
            ? `Write down what ${contact.person.split(" ")[0]} says`
            : "Write down what they say",
        ),
        h.form
          .class("heard")
          .on("submit", Msg.Heard({ question: q.id, when: usual, at }), {
            preventDefault: true,
          })
          .children(
            h.div.class("who-when").children(
              h.label.children(
                h.span.children("Who told you"),
                h.input
                  .attr("type", "text")
                  .attr("name", `${name}-who`)
                  .attr("autocomplete", "off")
                  .value(kept.who ?? "")
                  .on("input", fill("who")),
              ),
              h.label.children(
                h.span.children("When"),
                h.select
                  .attr("name", `${name}-when`)
                  .value(form.when)
                  .on("change", fill("when"))
                  .children(
                    h.option.key("none").attr("value", "").children("Which day?"),
                    days.map((day) =>
                      h.option
                        .key(day)
                        .attr("value", day)
                        .attr("selected", form.when === day ? "" : undefined)
                        .children(dayDate(day)),
                    ),
                  ),
              ),
            ),
            h.div
              .class("options")
              .attr("role", "radiogroup")
              .attr("aria-label", "What they said")
              .children(
                q.hears.map((a) => option(a.id, `“${a.button}”`)),
                option("other", "Something else"),
              ),
            q.subject && form.answer === "other"
              ? h.fieldset
                  .key("about")
                  .class("about")
                  .children(
                    h.legend.children(
                      "About which? With none ticked, all of them wait.",
                    ),
                    page.medicines
                      .filter((m) => !m.beside)
                      .map((m) =>
                        h.label.key(m.id).children(
                          h.input
                            .attr("type", "checkbox")
                            .attr("name", `${name}-about-${m.id}`)
                            .checked(about.includes(m.id))
                            .on(
                              "change",
                              Msg.Filled({
                                question: q.id,
                                field: "about",
                                value: (about.includes(m.id)
                                  ? about.filter((id) => id !== m.id)
                                  : [...about, m.id]
                                ).join(" "),
                              }),
                            ),
                          h.span.children(m.name),
                        ),
                      ),
                  )
              : null,
            h.label.class("note-line").children(
              h.span.children("In their words"),
              h.input
                .attr("type", "text")
                .attr("name", `${name}-note`)
                .attr("autocomplete", "off")
                .value(model.words[q.id] ?? "")
                .on("input", ({ value }) => Msg.Typed({ question: q.id, value })),
            ),
            h.button
              .class("go")
              .attr("type", "submit")
              .attr("disabled", !form.needs && ui.live ? undefined : "")
              .children("Write it down"),
            h.p.class("needs").children(form.needs),
          ),
      )
  );
}

// ---- The calls -----------------------------------------------------------------------

function callSheets(ui) {
  const { h, page } = ui;
  if (!page.calls.length) return null;
  // A question for two people is written out once.
  const asked = (call, q) =>
    page.calls.slice(0, page.calls.indexOf(call)).find((c) => c.items.includes(q));
  const toMake = page.calls.filter((c) => c.open);
  const later = toMake.filter((c) => !c.tonight);
  const days = [...new Set(later.map((c) => longDay(c.day)))];
  const many = (n) => `${n === 1 ? "One call" : `${spelled(n)} calls`}`;
  const title = [
    toMake.length > later.length ? "One call tonight" : null,
    later.length ? `${many(later.length)} on ${listed(days)}` : null,
  ].filter(Boolean);
  return h.section
    .key("calls")
    .class("calls")
    .attr("id", `${ui.id}-calls`)
    .children(
      h.h2.children(
        title.map((part, i) => (i ? lowered(part) : part)).join(", ") || "The calls",
      ),
      h.div.class("slips").children(
        page.calls.map((call) =>
          h.article
            .key(call.id)
            .class("slip")
            .children(
              h.header.children(
                h.h3.children(
                  call.contact.pharmacist ? call.contact.person : call.contact.name,
                ),
                h.a
                  .class("phone")
                  .attr("href", `tel:${call.contact.phone.replace(/\D/g, "")}`)
                  .children(call.contact.phone),
                h.p.children(
                  `${call.contact.full}, ${call.contact.always ? "" : "from "}${call.contact.opens}`,
                  page.jobs
                    .filter((j) => j.id === call.id && j.who !== "ruth")
                    .map((j) =>
                      h.b
                        .key("who")
                        .children(
                          `. ${page.data.family.find((p) => p.id === j.who).name} is ringing.`,
                        ),
                    ),
                ),
              ),
              h.p.key("intro").class("script intro").children(call.intro),
              h.ol.children(
                call.items.map((q) =>
                  h.li
                    .key(q.id)
                    .attr("id", `${ui.id}-sheet-${q.id}-${call.contact.id}`)
                    .attr("tabindex", "-1")
                    .children(
                      h.h4.children(q.medicine.name),
                      q.settled
                        ? receipt(ui, q)
                        : [
                            asked(call, q)
                              ? h.details
                                  .key("again")
                                  .attr("data-lf-open-key", `again-${q.id}`)
                                  .children(
                                    h.summary.children(
                                      `The same as for ${asked(call, q).contact.name}`,
                                    ),
                                    script(ui, q),
                                  )
                              : script(ui, q),
                            q.placed
                              ? press(
                                  ui,
                                  Msg.Showed({ what: `question/${q.id}` }),
                                  "answer-press",
                                )
                                  .key("place")
                                  .children("Say which it changes")
                              : null,
                            heardForm(ui, q, "sheet", call.contact, call.day),
                          ],
                    ),
                ),
                call.renewals.map((r) =>
                  h.li.key(r.id).children(
                    h.h4.children(`${r.medicine.name}, a renewal`),
                    h.p.class("script").children(renewalWords(r)),
                    press(
                      ui,
                      Msg.Recorded({
                        verb: "renewed",
                        detail: {
                          box: r.id,
                          done: !r.done,
                          words: r.done
                            ? `${r.medicine.name}: the renewal isn’t agreed after all.`
                            : `${r.medicine.name}: the office will send the renewal.`,
                        },
                      }),
                      "answer-press",
                    )
                      .attr("aria-pressed", String(r.done))
                      .children("They’ll send it"),
                  ),
                ),
              ),
            ),
        ),
      ),
    );
}

// ---- What runs out ---------------------------------------------------------------------

const pct = (n) => `${(n / SPAN) * 100}%`;

function supply(ui) {
  const { h, page } = ui;
  const { data } = page;
  const shelf = page.supply.filter((row) => row.from === null);
  const missing = data.boxes.filter((box) => box.missing);
  return h.section
    .key("supply")
    .class("supply")
    .onMount(Returned())
    .children(
      h.h2.children(
        "The last tablet in each box",
        h.span
          .class("before")
          .children(`Counted ${longDay(data.today)}, before his bedtime tablets`),
      ),
      page.pharmacies.map((shop) => pharmacy(ui, shop)),
      h.div
        .key("shelf")
        .class("pharmacy shelf")
        .children(
          h.h3.children("Off the shelf"),
          shelf.map((row) => boxRow(ui, row, [])),
          missing.map((box) => missingRow(ui, box)),
        ),
    );
}

function scale({ h, page }) {
  const { data } = page;
  return h.div
    .key("scale")
    .class("tracks scale")
    .attr("aria-hidden", "true")
    .children(
      Array.from({ length: SPAN / 7 }, (_, w) =>
        h.span
          .key(w)
          .style({ left: pct(w * 7) })
          .children(monthDay(addDays(data.week, w * 7))),
      ),
    );
}

function pharmacy(ui, { contact, rows, visits }) {
  const { h, page } = ui;
  const { data } = page;
  const shown = rows.filter((row) => row.last || row.uncounted);
  const unneeded = rows.filter(
    (row) => !row.last && !row.uncounted && !row.medicine.paused,
  );
  const paused = rows.filter((row) => row.medicine.paused);
  return h.div
    .key(contact.id)
    .class("pharmacy")
    .children(
      h.div
        .key("head")
        .class("pharmacy-head")
        .children(
          h.h3.children(contact.name),
          h.div
            .class("trips")
            .attr("aria-live", "polite")
            .children(
              visits.map((trip) =>
                h.p
                  .key(trip.id)
                  .class("trip")
                  .children(
                    h.b.children(
                      `Collect ${fullDate(trip.day)}${trip.hours ? ` (${trip.hours})` : ""}`,
                    ),
                    `: ${listed(tripItems(trip).map(lowered))}.`,
                    h.span.class("late").children(` ${lateWords(trip)}`),
                  ),
              ),
            ),
        ),
      h.div
        .key("rows")
        .class("rows")
        .style({ "--lanes": String(visits.length) })
        .children(
          scale(ui),
          shown
            .toSorted((a, b) => (a.last ?? "").localeCompare(b.last ?? ""))
            .map((row) => boxRow(ui, row, visits)),
          h.div
            .key("line")
            .class("tracks over")
            .children(
              Object.entries(data.closed)
                .map(([date, name]) => [daysBetween(data.week, date), name, date])
                .filter(([n]) => n >= 0 && n < SPAN)
                .map(([n, name, date]) =>
                  h.span
                    .key(name)
                    .class("shut")
                    .style({ left: pct(n), width: pct(1) })
                    .children(h.b.children(h.span.children("Closed "), monthDay(date))),
                ),
              Object.entries(contact.hours ?? {})
                .map(([date, note]) => [daysBetween(data.week, date), note, date])
                .filter(([n]) => n >= 0 && n < SPAN)
                .map(([n, note, date]) =>
                  h.span
                    .key(`hours-${date}`)
                    .class("early-close")
                    .style({ left: pct(n), width: pct(1), "--day": String(n / SPAN) })
                    .children(
                      h.b.children(h.span.children(`${monthDay(date)} `), note),
                    ),
                ),
              visits.map((trip, lane) => visitLine(ui, trip, lane)),
            ),
        ),
      paused.map((row) =>
        h.p
          .key(row.id)
          .class("unneeded")
          .children(
            `${row.medicine.name} ${row.strength}: on hold until the blood test.`,
          ),
      ),
      unneeded.length
        ? h.p
            .key("unneeded")
            .class("unneeded")
            .children(
              `${listed(unneeded.map((r) => `${r.medicine.name} ${r.strength}`))}: not needed now.`,
            )
        : null,
    );
}

/** One visit's day, as a line down the boxes: drag it, or step it with the arrows. */
function visitLine({ h, page }, { id, contact, day }, lane) {
  const { week } = page.data;
  const at = daysBetween(week, day);
  const step = (name, title, key, by) => ({
    id: `week.${name}`,
    title,
    keys: [key],
    repeat: true,
    message: Msg.Stepped({ visit: id, step: by }),
  });
  return withKeys(
    h,
    {
      title: `The day to collect from ${contact.name}`,
      rows: [
        step("sooner", "Collect sooner", "ArrowLeft", -1),
        step("later", "Collect later", "ArrowRight", 1),
      ],
    },
    (keys) =>
      keys
        .scope(h.div)
        .key(id)
        .attr("role", "slider")
        .attr("tabindex", "0")
        .attr("aria-label", `Collect from ${contact.name}`)
        .attr("aria-valuemin", "0")
        .attr("aria-valuemax", String(SPAN - 1))
        .attr("aria-valuenow", String(at))
        .attr("aria-valuetext", fullDate(day))
        .class("collect-line")
        .style({
          left: pct(at + 0.5),
          "--lane": String(lane),
          "--day": String((at + 0.5) / SPAN),
        })
        .onMount(Line({ visit: id, week }))
        .children(h.span.class("grip").children(dayDate(day))),
  );
}

function boxRow(ui, row, visits) {
  const { h, page } = ui;
  const span = row.last ? Math.min(SPAN, daysBetween(page.data.week, row.last) + 1) : 0;
  const due = visits.some((trip) => trip.due.includes(row));
  return h.div
    .key(row.id)
    .class(`box-row${row.waits ? " waits" : ""}${due ? " due" : ""}`)
    .attrs(datum(`box/${row.id}`, `${row.medicine.name} box`))
    .children(
      h.span
        .class("box-name")
        .children(h.b.children(row.medicine.name), ` ${row.strength}`),
      h.span.class("left").children(
        h.input
          .attr("type", "number")
          .attr("inputmode", "numeric")
          .attr("min", "0")
          .attr("max", "999")
          .attr("name", `left-${row.id}`)
          .attr("aria-label", `${row.medicine.name} left`)
          .onMount(Digits())
          .value(h.reads.counting[row.id] ?? String(row.left ?? ""))
          .on("input", ({ value }) => Msg.Counting({ box: row.id, value }))
          .on("change", ({ value }) => Msg.Counted({ box: row.id, value }))
          .on("blur", Msg.LeftCount({ box: row.id })),
        " left",
        row.sure
          ? null
          : h.span
              .key("or")
              .class("or")
              .attr("title", row.why ?? "")
              .children(
                ", or ",
                press(
                  ui,
                  Msg.Counted({ box: row.id, value: String(row.or) }),
                  "link",
                ).children(`${row.or}?`),
              ),
      ),
      h.span.class("tracks bar-track").children(
        h.span.class("bar").style({ width: pct(span) }),
        h.span
          .class(
            span > SPAN * 0.8
              ? "until inside"
              : span > SPAN * 0.5
                ? "until long"
                : "until",
          )
          .style({ "--at": pct(span) })
          .children(
            `${row.last ? dayDate(row.last) : "not counted yet"}${row.waits ? ", if he takes it" : ""}`,
          ),
      ),
    );
}

const askFirst = (m) =>
  m.touch && !m.touch.named
    ? `${m.question.heard.who}’s answer on ${dayDate(m.question.heard.when)} may change this`
    : m.touch
      ? `${m.question.heard.who}, ${dayDate(m.question.heard.when)}: “${m.question.heard.note ?? m.question.told.button}”`
      : `Ask ${whoSaid(m.question)}`;
const said = (m) => `${m.own.heard.who}: “${m.note}”`;
const PLACES = [
  ["fridge", "It’s in the fridge"],
  ["none", "We can’t find it"],
];
function missingRow(ui, box) {
  const { h, page } = ui;
  const found = page.state.found?.[box.id]?.where;
  return h.div
    .key(box.id)
    .class("box-row lost")
    .attrs(datum(`box/${box.id}`, box.drug))
    .children(
      h.span.class("box-name").children(h.b.children(box.drug), ` ${box.strength}`),
      h.span.class("lost-words").children(
        h.span.children(found ? "" : "On both lists, but in none of the photos."),
        PLACES.map(([id, words]) =>
          press(
            ui,
            Msg.Recorded({
              verb: "found",
              detail: { box: box.id, where: id, words: `${box.drug}: ${words}.` },
            }),
            "answer-press slim",
          )
            .key(id)
            .attr("aria-pressed", String(found === id))
            .children(words),
        ),
      ),
    );
}

// ---- Who does what, and the letters ------------------------------------------------------

function jobs(ui) {
  const { h, page, threads } = ui;
  const { data } = page;
  const warnings = ({ here, late, who, day, span }) => {
    const person = data.family.find((p) => p.id === who);
    return [
      late,
      here && isAway(person, day, span)
        ? `${person.name} is in ${person.away}, and this has to be done here.`
        : "",
    ].filter(Boolean);
  };
  return h.section
    .key("jobs")
    .attr("id", `${ui.id}-jobs`)
    .class("jobs")
    .children(
      h.h2.children("Who does what"),
      page.weights.entries.length ? weightBar(ui) : null,
      h.ul.children(
        page.jobs.map((job) => {
          const thread = threadFor(threads, {
            id: job.thread,
            datums: [`job/${job.id}`],
          });
          return h.li.key(job.id).children(
            h.span.class("job-day").children(jobDay(job)),
            h.span
              .class("job-what")
              .attrs(datum(`job/${job.id}`, job.what))
              .children(
                h.b.children(job.what),
                h.span.children(job.detail),
                warnings(job).map((words) =>
                  h.span.key(words).class("late").children(words),
                ),
                thread
                  ? press(
                      ui,
                      Msg.OpenedThread({ thread: thread.id }),
                      "job-thread",
                    ).children(
                      `“${clip(thread.userText, 92)}” `,
                      h.span.class("link").children("Read thread"),
                    )
                  : null,
              ),
            h.span
              .class("whose")
              .attr("role", "group")
              .attr("aria-label", `Who will: ${job.what}`)
              .children(
                data.family.map((person) =>
                  press(
                    ui,
                    Msg.Recorded({
                      verb: "give",
                      detail: {
                        job: job.id,
                        who: person.id,
                        words: `${person.name} will do this: ${job.what}, ${jobDay(job)}.`,
                      },
                    }),
                  )
                    .key(person.id)
                    .attr("aria-pressed", String(job.who === person.id))
                    .children(person.name),
                ),
              ),
          );
        }),
      ),
    );
}

/** Morning weights logged so far, with an input for the next morning's reading. */
function weightBar(ui) {
  const { h, model, page } = ui;
  const { entries, baseline, delta } = page.weights;
  const rule = page.data.patient.weightRule;
  const nextDay = addDays(entries.at(-1)?.day ?? page.data.today, 1);
  const typed = model.weighing[nextDay] ?? "";
  return h.div
    .key("weights")
    .class("weight-log")
    .attrs(datum("weights", "Morning weights"))
    .children(
      h.div.class("weight-info").children(
        h.p.class("weight-summary").children(
          h.b.children("Morning weights "),
          entries.map((e, i) =>
            h.span
              .key(e.day)
              .class(i === entries.length - 1 && i > 0 ? "weight-latest" : "")
              .children(
                i ? " · " : "",
                `${i === 0 ? "Discharge " : ""}${shortDay(e.day)} ${e.kg.toFixed(1)}`,
              ),
          ),
          delta !== null && baseline
            ? h.span
                .class("weight-delta")
                .children(` kg (${delta >= 0 ? "+" : ""}${delta.toFixed(1)} kg)`)
            : " kg",
        ),
        rule ? h.p.class("weight-rule").children(rule.text) : null,
      ),
      h.form
        .class("weight-add")
        .on("submit", Msg.Weighed({ day: nextDay, value: typed }), {
          preventDefault: true,
        })
        .children(
          h.label.children(
            h.span.children(`${dayDate(nextDay)}`),
            h.input
              .attr("type", "number")
              .attr("inputmode", "decimal")
              .attr("step", "0.1")
              .attr("min", "20")
              .attr("max", "250")
              .attr("placeholder", "kg")
              .attr("aria-label", `Weight on ${dayDate(nextDay)} in kg`)
              .value(typed)
              .on("input", ({ value }) => Msg.Weighing({ day: nextDay, value })),
          ),
          h.button
            .class("answer-press slim")
            .attr("type", "submit")
            .attr("disabled", typed && ui.live ? undefined : "")
            .children("Log"),
        ),
    );
}

function letters(ui) {
  const { h, page } = ui;
  const out = papersOut(page);
  return h.section
    .key("letters")
    .class("letters")
    .children(
      h.h2.children("Ready to go"),
      h.div.class("letter-row").children(
        h.div
          .class("letter-notes")
          .children(
            out
              .filter((paper) => paper.id !== "doctor")
              .map((paper) => letter(ui, paper)),
          ),
        letter(
          ui,
          out.find((paper) => paper.id === "doctor"),
        ),
      ),
    );
}

function letter(ui, paper) {
  const { h } = ui;
  const { id, to, verb, empty, lines, items, day, text, sent, stale } = paper;
  return h.article
    .key(id)
    .attr("id", `${ui.id}-letter-${id.replaceAll("/", "-")}`)
    .class("letter")
    .attrs(datum(`letter/${id}`, `To ${to}`))
    .children(
      h.h3.children(`To ${to}`),
      empty
        ? h.p.class("empty").children(empty)
        : h.div
            .class("letter-body")
            .children(lines.map((line, i) => h.p.key(i).children(line))),
      empty
        ? null
        : h.footer.children(
            sent && !stale
              ? h.p
                  .class("sent")
                  .children("Left with your agent to send, just as it stands here.")
              : press(
                  ui,
                  Msg.Recorded({
                    verb: "send",
                    detail: {
                      paper: id,
                      to,
                      text,
                      ...(items ? { items, day } : {}),
                      words: `Please send this to ${to} as written.`,
                    },
                  }),
                  "go",
                ).children(stale && !items ? `${verb} again` : verb),
            stale && !items
              ? h.p.class("sent").children("Changed since you handed it over.")
              : null,
          ),
    );
}

// ---- The sheet for the fridge --------------------------------------------------------------

function fridge(ui) {
  const { h, page } = ui;
  const { data, medicines } = page;
  const { patient } = data;
  const stopped = medicines.filter((m) => m.status === "out" || m.paused);
  const first = medicines.filter((m) => m.first && m.status !== "out");
  const rows = data.times
    .map((time) => ({
      time,
      here: page.medicines.filter(
        (m) =>
          !m.apart &&
          !m.beside &&
          m.status !== "out" &&
          m.spots.some((s) => s.time === time.id),
      ),
    }))
    .filter(({ here }) => here.length);
  const line = (m, time) => {
    const again = m.spots[0]?.time !== time.id;
    const ask = m.status !== "ready";
    const here = { ...m, spots: m.spots.filter((s) => s.time === time.id) };
    const days = whenWords(data, here).split(", ").slice(1).join(", ");
    return h.tr
      .key(`${time.id}-${m.id}`)
      .class(ask ? "ask-first" : "")
      .children(
        h.td.children(h.b.children(m.name)),
        h.td.children(
          ask
            ? h.b
                .class("ask-words")
                .children(
                  m.status === "fetch" ? `${m.strength}, TO COLLECT` : "ASK FIRST",
                )
            : `${m.strength}, 1 ${m.unit}`,
        ),
        h.td.children(m.for),
        h.td.children(
          ask && m.status === "ask"
            ? askFirst(m)
            : [
                days ? `${days} only` : null,
                m.how,
                m.note && !again ? said(m) : null,
                m.status === "fetch" ? "None until it’s collected" : null,
              ]
                .filter(Boolean)
                .join(". "),
        ),
      );
  };
  return h.section
    .key("fridge")
    .attr("id", `${ui.id}-fridge`)
    .class("fridge")
    .children(
      h.div
        .class("fridge-head")
        .children(
          h.h2.children("For the fridge and the ambulance"),
          press(ui, Msg.Printed(), "go").children("Print"),
        ),
      h.article
        .class("fridge-sheet paper")
        .attrs(datum("letter/fridge", "The fridge sheet"))
        .children(
          h.header.children(
            h.h3.children(patient.name),
            h.p.children(
              `Born ${fullDate(patient.born).split(", ")[1]}, ${patient.born.slice(0, 4)}`,
            ),
          ),
          h.div.class("crew").children(
            first.map((m) =>
              h.p
                .key(m.id)
                .class("crew-first")
                .children(
                  `${m.first.toUpperCase()}: ${lower(m)} ${m.status === "ask" ? "(dose not settled, ask first)" : `${m.strength}, ${whenWords(data, m)}`}`,
                ),
            ),
            h.p
              .key("allergy")
              .class("allergy")
              .children(
                patient.allergies.length
                  ? `Allergic to ${patient.allergies.join(", ")}`
                  : "No allergy on any of the papers",
              ),
            medicines
              .filter(
                (m) => m.avoid && m.status === "out" && m.own?.settledBy === "told",
              )
              .map((m) =>
                h.p
                  .key(`avoid-${m.id}`)
                  .class("allergy")
                  .children(
                    `AVOID ${m.name}: ${m.own.told.button} (${m.own.heard.who}, ${dayDate(m.own.heard.when)})`,
                  ),
              ),
          ),
          h.p
            .class("conditions")
            .children(h.b.children(`${patient.stay}.`), ` ${patient.conditions}.`),
          h.table.children(
            rows.map(({ time, here }) =>
              h.tbody.key(time.id).children(
                h.tr
                  .key("time")
                  .children(
                    h.th
                      .attr("colspan", "4")
                      .attr("scope", "colgroup")
                      .children(time.name),
                  ),
                here.map((m) => line(m, time)),
              ),
            ),
            stopped.length
              ? h.tbody.key("stopped").children(
                  h.tr
                    .key("time")
                    .children(
                      h.th
                        .attr("colspan", "4")
                        .attr("scope", "colgroup")
                        .children("Not taking"),
                    ),
                  stopped.map((m) => {
                    const q = m.paused ?? m.question;
                    return h.tr
                      .key(m.id)
                      .children(
                        h.td.children(h.b.children(m.name)),
                        h.td.children(h.b.class("ask-words").children("DON’T GIVE")),
                        h.td.children(m.for),
                        h.td.children(
                          m.touch && !m.paused
                            ? askFirst(m)
                            : `${(q.told ?? q.said).button}${q.settledBy === "told" ? ` (${q.heard.who}, ${dayDate(q.heard.when)})` : ""}`,
                        ),
                      );
                  }),
                )
              : null,
            h.tbody.key("beside").children(
              h.tr
                .key("time")
                .children(
                  h.th
                    .attr("colspan", "4")
                    .attr("scope", "colgroup")
                    .children("Not in the box"),
                ),
              medicines
                .filter((m) => (m.beside || m.apart) && m.status !== "out" && !m.paused)
                .map((m) =>
                  h.tr
                    .key(m.id)
                    .class(m.status === "ask" ? "ask-first" : "")
                    .children(
                      h.td.children(h.b.children(m.name)),
                      h.td.children(
                        m.status === "ask"
                          ? h.b.class("ask-words").children("ASK FIRST")
                          : m.strength,
                      ),
                      h.td.children(m.for),
                      h.td.children(
                        m.status === "ask"
                          ? [m.how, askFirst(m)].filter(Boolean).join(". ")
                          : [
                              m.apart && m.spots.length ? apartWords(data, m) : null,
                              m.how,
                              m.note ? said(m) : null,
                            ]
                              .filter(Boolean)
                              .join(". "),
                      ),
                    ),
                ),
            ),
            page.questions.some((q) => q.time && q.fridgeNote)
              ? h.tbody.key("notes").children(
                  h.tr
                    .key("time")
                    .children(
                      h.th
                        .attr("colspan", "4")
                        .attr("scope", "colgroup")
                        .children("Notes"),
                    ),
                  page.questions
                    .filter((q) => q.time && q.fridgeNote)
                    .map((q) =>
                      h.tr
                        .key(`note-${q.id}`)
                        .children(
                          h.td.children(h.b.children(q.medicine.name)),
                          h.td.children(
                            q.settled
                              ? "Updated"
                              : h.b.class("ask-words").children("ASK FIRST"),
                          ),
                          h.td.children(q.title),
                          h.td.children(q.fridgeNote),
                        ),
                    ),
                )
              : null,
          ),
          patient.daily.map((job) =>
            h.div
              .key(job.id)
              .class("daily")
              .children(
                h.p.children(
                  h.b.children(job.sheet),
                  ` ${job.how}`,
                  job.id === "weigh" && page.weights.latest
                    ? ` (${page.weights.baseline.kg.toFixed(1)} kg at discharge; ${dayDate(page.weights.latest.day)}: ${page.weights.latest.kg.toFixed(1)} kg, ${page.weights.delta >= 0 ? "+" : ""}${page.weights.delta.toFixed(1)} kg)`
                    : "",
                  job.id === "weigh" && patient.weightRule
                    ? `. ${patient.weightRule.text}.`
                    : "",
                ),
                h.ul.children(
                  Array.from({ length: DAYS }, (_, d) => {
                    const iso = addDays(data.week, d);
                    const reading =
                      job.id === "weigh" ? page.weights.byDay.get(iso) : null;
                    return h.li
                      .key(d)
                      .children(
                        shortDay(iso),
                        reading
                          ? h.b.class("daily-val").children(`${reading.kg.toFixed(1)}`)
                          : null,
                      );
                  }),
                ),
              ),
          ),
          h.footer.children(
            h.ul.children(
              data.family.map((p) =>
                h.li
                  .key(p.id)
                  .children(
                    h.b.children(p.full),
                    ` ${p.note}, `,
                    h.span.class("number").children(p.phone),
                  ),
              ),
              data.contacts
                .filter((c) => c.id !== "marlow")
                .map((c) =>
                  h.li
                    .key(c.id)
                    .children(
                      h.b.children(c.full),
                      " ",
                      h.span.class("number").children(c.phone),
                    ),
                ),
            ),
            h.p.children(`As of ${fullDate(page.asOf)}, ${page.asOf.slice(0, 4)}`),
          ),
        ),
    );
}

// ---- The papers, whole ----------------------------------------------------------------------

function papersWhole(ui) {
  const { h, page, model } = ui;
  const { data } = page;
  const at = model.paper || undefined;
  const sheet = (kind, title, body) =>
    h.div
      .key(kind)
      .attr("id", paperId(ui, kind))
      .attr("popover", "auto")
      .class(`lf-popover whole-paper whole-${kind}`)
      .attrs(datum(`paper/${kind}`, title))
      .children(
        h.div
          .class("whole-head")
          .children(
            h.h2.children(title),
            h.button
              .class("quiet-press")
              .attr("type", "button")
              .attr("popovertarget", paperId(ui, kind))
              .attr("popovertargetaction", "hide")
              .children("Close"),
          ),
        body,
      );
  return h.div.key("whole").children(
    sheet("discharge", "Discharge sheet", sheetWhole(h, data.papers.discharge, at)),
    sheet("doctor", "Family doctor’s list", recordWhole(h, data.papers.doctor, at)),
    sheet(
      "box",
      `The cupboard, ${data.boxes.filter((b) => b.from).length} labels`,
      h.div.class("labels").children(
        data.boxes
          .filter((b) => b.from)
          .map((b) =>
            h.div
              .key(b.id)
              .class(b.id === at ? "one-label here" : "one-label")
              .children(label(h, b, data, null)),
          ),
      ),
    ),
  );
}

export default defineWidget("lf-medicine-week", Week);
