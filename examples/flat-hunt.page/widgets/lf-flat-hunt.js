/* lf-flat-hunt: the map of where two people could both live, and the apartments on it.
 *
 * The map (../map.js) and the column beside it show one survey of the same data
 * (../hunt.js, `survey`), so a limit pulled on either changes both in the same task. The
 * column has five faces: every place, one place, Saturday, the letters, and places side by
 * side. On a
 * phone the column is a sheet over the map.
 *
 * What the pair decides goes through a verb, each saying in words what it was. A limit
 * being pulled stays in the Model and is recorded as the hand lets go. What the column
 * shows, the places held side by side and the letters being edited are this tab's
 * (`kept`). Each place is a datum under its id, so a comment names it, and a link or a
 * thread opens it (`WidgetReveal`). */
import {
  Atom,
  Command,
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
  drawSource,
  InputReading,
  Kept,
  RecordAction,
  UndoAction,
  widgetProps,
  WidgetReveal,
  withKeys,
} from "/runtime/effect-widget.js";
import {
  ComposeThread,
  OpenThread,
  readThreads,
  ThreadCards,
} from "/runtime/threads.js";
import { focusDestination } from "/runtime/widget-api.js";
import { listenEvents, noop } from "/runtime/lib/effect-helpers.js";
import { nextFrame } from "/runtime/lib/frame-pass.js";
import { hold } from "/runtime/lib/widget-events.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import * as H from "../hunt.js";
import * as L from "../letters.js";
import { drawCity, pullLimit } from "../map.js";
import { fieldTo, lineFamily, lineName, MODES, PACES, wholeMinutes } from "../reach.js";

const { money, plural } = H;
const Person = Schema.String;
const Id = Schema.NullOr(Schema.String);

const Msg = UiSchema.TaggedEnum({
  Pulled: { person: Person, limit: Schema.Number, done: Schema.Boolean },
  Set: {
    person: Schema.String,
    change: Schema.Record(Schema.String, Schema.Unknown),
  },
  Opened: { id: Schema.String },
  Went: { face: Schema.String },
  Pointed: { id: Id },
  Picked: { id: Schema.String, what: Schema.String },
  Striking: { on: Schema.Boolean },
  Tried: { rule: Id },
  Worded: { value: Schema.String },
  Struck: { id: Schema.String, rule: Id },
  Kept: { id: Schema.String },
  Unruled: { rule: Schema.String },
  Reading: { key: Id },
  Fixed: { id: Schema.String, key: Schema.String, value: Schema.String },
  Held: { id: Schema.String },
  Sorted: { by: Schema.String },
  Edited: { name: Schema.String, text: Schema.String, basis: Schema.String },
  Wrote: { name: Schema.String, text: Id, basis: Schema.String },
  Rested: {},
  Mend: { name: Schema.String },
  Sent: {},
  Unsent: {},
  Asked: { id: Schema.String },
  Thread: { id: Schema.String },
  Travelled: { id: Schema.Number, key: Schema.String },
  Sheet: { at: Schema.String },
  Moved: { id: Schema.String, to: Schema.Number, done: Schema.Boolean },
  Tuning: { on: Schema.Boolean },
});

const Model = Schema.Struct({
  pulling: Schema.NullOr(Schema.Struct({ person: Person, limit: Schema.Number })),
  back: Schema.String,
  pointed: Id,
  striking: Schema.Boolean,
  trying: Id,
  words: Schema.String,
  reading: Id,
  // Saturday's order while a stop is dragged, and the place that kept one from moving.
  moving: Schema.NullOr(Schema.Array(Schema.String)),
  refused: Id,
  sheet: Schema.NullOr(Schema.String), // low, half or full, on a phone
  tuning: Schema.Boolean,
  shown: Schema.NullOr(Schema.Struct({ id: Schema.Number, at: Id })),
});

// ---- One reading of the page ---------------------------------------------------------

/* What stands decided, by verb: the detail of each, and a map of them by unit where the
 * verb keeps one for each place or fact. */
const decided = new WeakMap();
const NONE = Object.freeze({});
function decisions(state) {
  if (!state) return NONE;
  if (!decided.has(state))
    decided.set(
      state,
      Object.fromEntries(
        Object.entries(state).map(([verb, held]) => [
          verb,
          held.units
            ? Object.fromEntries(
                Object.entries(held.units).map(([unit, { detail }]) => [unit, detail]),
              )
            : held.detail?.says
              ? held.detail
              : null,
        ]),
      ),
    );
  return decided.get(state);
}
let last = { key: [], reading: null };
/* The survey for the widget's state and the limit being pulled. The view and the updates
 * of one task share it. */
function surveyOf(props, model) {
  const hunt = props.hunt?.value;
  if (!hunt) return null;
  const state = decisions(props.state);
  const { pulling } = model;
  const key = [hunt, state, pulling?.person, pulling?.limit];
  if (key.every((part, i) => part === last.key[i])) return last.reading;
  const settings = H.settingsOf(hunt, state.limits);
  if (pulling?.person === "money") settings.money = pulling.limit;
  else if (pulling)
    settings.people = settings.people.map((person) =>
      person.id === pulling.person ? { ...person, limit: pulling.limit } : person,
    );
  const reading = { hunt, settings, ...H.survey(hunt, state, settings) };
  last = { key, reading };
  return reading;
}

const DAY = ["", "Mon", "Tue", "Wed", "Thu", "Fri"];
const settingWords = ({ people, pace, money: most }) =>
  `${people
    .map(
      ({ name, limit, by, days }) =>
        `${name}: up to ${limit} minutes ${by === "foot" ? "on foot" : `by ${by}`}, ${days.map((d) => DAY[d]).join(" ") || "no days"}`,
    )
    .join(". ")}. Up to ${money(most)} a month all in. Walking ${pace} minutes a mile.`;

const recordSet = (settings, change = {}) => {
  const next = {
    pace: change.pace ?? settings.pace,
    money: change.money ?? settings.money,
    people: settings.people.map((person) => ({
      ...person,
      ...change[person.id],
    })),
  };
  return RecordAction.make({
    verb: "limits",
    summary: "Changed the limits",
    detail: {
      says: settingWords(next),
      pace: next.pace,
      money: next.money,
      people: Object.fromEntries(
        next.people.map(({ id, limit, by, days }) => [
          id,
          { limit, by, days: [...days] },
        ]),
      ),
    },
  }).pipe(Command.asNoop);
};
const record = (verb, detail) =>
  RecordAction.make({ verb, detail, summary: detail.says.split(/[.:] /)[0] }).pipe(
    Command.asNoop,
  );
const nameOf = ({ street, hood }) => `${street}, ${hood}`;

const chosen = (reading, what) =>
  reading.homes.filter(({ pick, standing }) => pick === what && standing);

const compared = (state) => state.compare?.places ?? [];

/* Saturday and the letters as they stand. `told` is what every agent has been told so
 * far, which the last handover holds, and `mail` the letters that would bring it up to
 * date (../letters.js). `typing` holds a letter being edited, until its field is left. */
let lastPlan = { key: [], plan: null };
const NOBODY = Object.freeze({});
function planOf(reading, state, typing, moving) {
  const key = [reading, state, typing, moving];
  if (key.every((part, i) => part === lastPlan.key[i])) return lastPlan.plan;
  const { hunt, homes, settings } = reading;
  const sent = state.handover ?? null;
  const told = sent?.standing ?? NOBODY;
  const count = sent?.count ?? 0;
  const see = chosen(reading, "see");
  const { stops, left, leftReasons, blocks } = H.round(
    see,
    settings.pace,
    told,
    moving ?? state.order?.places,
    hunt.busy ?? [],
  );
  const { about, standing, stays } = L.changes(
    stops,
    chosen(reading, "ask"),
    homes,
    told,
  );
  const known = new Set(
    homes
      .filter(({ id, place }) => told[id] || place.asked)
      .map(({ place }) => place.agent.name),
  );
  const mail = [...Map.groupBy(about, ({ home }) => home.place.agent.name)].map(
    ([name, of]) => {
      const { office, reach } = of[0].home.place.agent;
      const written = L.compose(
        of,
        hunt,
        known.has(name),
        stays.map((stop) => ({
          home: { ...stop.home, toldAt: told[stop.home.id].at },
        })),
      );
      // Words written for one letter say nothing of the next one to the same agent.
      const own = [typing[name], state.letter?.[name]].find(
        (one) => one?.text != null && one.after === count,
      );
      const text = own ? L.merged(own.text, own.basis, written) : written;
      return {
        name,
        to: [name, office].filter(Boolean).join(", "),
        by: reach,
        about: of,
        written,
        text,
        ...(own
          ? L.wrongTimes(text, own.basis, written, of)
          : { stale: [], missing: [] }),
      };
    },
  );
  const round = stops.map(({ home, at }) => ({
    place: home.id,
    street: home.place.street,
    time: H.clock(at),
  }));
  const plan = {
    stops,
    left,
    leftReasons,
    blocks,
    mail,
    sent,
    told,
    count,
    detail: {
      says: `Send ${plural(mail.length, "letter")} as written: ${mail.map(({ name, about }) => `${name}, to ${H.listed(about.map(L.summary))}`).join("; ")}.${count ? " Everything handed over before stands." : ""}`,
      count: count + 1,
      earlier: [...(sent?.letters ?? []), ...(sent?.earlier ?? [])],
      letters: mail.map(({ to, by, text, about }) => ({
        to,
        by,
        text,
        about: about.map((one) => ({
          place: one.home.id,
          what: one.what,
          says: L.summary(one),
        })),
      })),
      round,
      standing,
    },
  };
  lastPlan = { key, plan };
  return plan;
}

// ---- Mounts --------------------------------------------------------------------------

const Chart = Mount.makeStream("lf-flat-hunt/Chart", {}, (host) =>
  listenEvents((send) => drawCity(host, (pull) => send(Msg.Pulled(pull)))),
);

/* Escape, a stop's arrows and the rest are heard where the focus is, so it has to stay on
 * the page. A pressed button takes none in Firefox and Safari on a Mac, so it's given it
 * as the press ends, before the press does its work. Where a press or a scroll leaves it
 * nowhere, the column that Escape goes back from takes it. */
const PressFocus = Mount.makeStream("lf-flat-hunt/PressFocus", {}, (host) =>
  listenEvents((_, signal) => {
    const CONTROL = "button, summary, input, [role=button]";
    let pressed = null;
    const land = (control) => {
      const held = document.activeElement;
      if (control?.isConnected && held !== control && held.contains(control))
        focusDestination(control, "press");
    };
    const keep = () =>
      nextFrame(() => {
        const column = host.querySelector(".scroll[tabindex]");
        if (column && !pressed && document.activeElement === document.body)
          focusDestination(column, "press");
      });
    const on = (target, type, act) =>
      target.addEventListener(type, act, { signal, capture: true });
    on(host, "focusout", keep);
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
      keep();
    });
  }),
);

/* A letter typed in just before the page was reloaded is recorded as the page comes back. */
const Reloaded = Mount.makeStream("lf-flat-hunt/Reloaded", {}, () =>
  listenEvents((send) => {
    send(Msg.Rested());
    return () => {};
  }),
);

/* A phrase of an advert breaks across lines as its sentence does, which a <button> can't,
 * so it is a span that presses like one. */
const Pressed = Mount.makeStream("lf-flat-hunt/Pressed", {}, (host) =>
  listenEvents((_, signal) =>
    host.addEventListener(
      "keydown",
      (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        event.preventDefault();
        host.click();
      },
      { signal },
    ),
  ),
);

/* The slider tells the map, which draws the reach before anything else hears of it. A
 * pull is recorded as the hand lets go, and a run of arrow keys once they rest, or before
 * the next key or press does anything, so that an Undo finds the run recorded. */
const Slider = Mount.makeStream(
  "lf-flat-hunt/Slider",
  { args: { limit: Schema.String } },
  (input, { limit }) =>
    listenEvents((_, signal) => {
      let held = false;
      let resting = 0;
      const tell = (done) => {
        clearTimeout(resting);
        resting = 0;
        const map = input.closest("lf-flat-hunt").querySelector(".map");
        pullLimit(map, limit, Number(input.value), done);
      };
      const on = (type, act) => input.addEventListener(type, act, { signal });
      on("pointerdown", () => (held = true));
      on("input", () => tell(false));
      on("change", () => {
        if (held) tell(true);
        else resting = setTimeout(tell, 900, true);
        held = false;
      });
      const settle = () => {
        if (resting) tell(true);
      };
      on("blur", settle);
      on("keydown", ({ key }) => {
        if (!/^(Arrow|Page|Home$|End$)/.test(key)) settle();
      });
      window.addEventListener("pointerdown", settle, { signal, capture: true });
      return () => clearTimeout(resting);
    }),
);

/* A stop of the round is dragged by its number, or moved with the arrow keys on it. The
 * list keeps the pointer, since the stop itself changes places under it. */
const Round = Mount.makeStream("lf-flat-hunt/Round", {}, (list) =>
  listenEvents((send, signal) => {
    let drag = null;
    const rows = () => [...list.children];
    const on = (type, act) => list.addEventListener(type, act, { signal });
    on("pointerdown", (event) => {
      const row = event.target.closest(".num")?.closest("li");
      if (!row || event.button) return;
      drag = { id: row.dataset.stop, release: hold(list) };
      list.setPointerCapture(event.pointerId);
    });
    on("pointermove", ({ clientY }) => {
      if (!drag) return;
      const to = rows().filter((row) => {
        if (row.dataset.stop === drag.id) return false;
        const { top, bottom } = row.querySelector(".visit").getBoundingClientRect();
        return clientY > (top + bottom) / 2;
      }).length;
      if (to !== drag.to) send(Msg.Moved({ id: drag.id, to, done: false }));
      drag.to = to;
    });
    const end = () => {
      if (!drag) return;
      drag.release();
      const at = rows().findIndex((row) => row.dataset.stop === drag.id);
      if (drag.to !== undefined) send(Msg.Moved({ id: drag.id, to: at, done: true }));
      drag = null;
    };
    on("pointerup", end);
    on("pointercancel", end);
    on("keydown", (event) => {
      const by = { ArrowUp: -1, ArrowDown: 1 }[event.key];
      const row = event.target.closest(".num")?.closest("li");
      if (!by || !row) return;
      event.preventDefault();
      const to = rows().indexOf(row) + by;
      send(Msg.Moved({ id: row.dataset.stop, to, done: true }));
    });
    return end;
  }),
);

/* A finger on the sheet's handle drags it, and lets it settle at the nearest height. */
const Handle = Mount.makeStream("lf-flat-hunt/Handle", {}, (host) =>
  listenEvents((send, signal) => {
    let drag = null;
    let dropped = false;
    const on = (type, act) =>
      host.addEventListener(type, act, { signal, capture: type === "click" });
    on("pointerdown", (event) => {
      dropped = false;
      if (getComputedStyle(host).position !== "fixed") return;
      const low = host.dataset.sheet === "low" && !event.target.closest(".foot");
      if (!low && !event.target.closest(".handle")) return;
      drag = { y: event.clientY, top: host.getBoundingClientRect().top };
    });
    on("pointermove", (event) => {
      if (!drag) return;
      const by = event.clientY - drag.y;
      if (!dropped && Math.abs(by) < 6) return;
      if (!dropped) host.setPointerCapture(event.pointerId);
      dropped = true;
      host.style.setProperty("--drag", `${Math.max(60, drag.top + by)}px`);
      host.dataset.dragging = "";
    });
    const end = () => {
      if (drag && dropped) {
        const top = host.getBoundingClientRect().top / innerHeight;
        const up = host.getBoundingClientRect().top < drag.top;
        delete host.dataset.dragging;
        host.style.removeProperty("--drag");
        send(
          Msg.Sheet({
            at: top < 0.3 ? "full" : top < (up ? 0.76 : 0.6) ? "half" : "low",
          }),
        );
      }
      drag = null;
    };
    on("pointerup", end);
    on("pointercancel", end);
    // The click that ends a drag presses nothing.
    on("click", (event) => {
      if (dropped) event.stopPropagation();
      dropped = false;
    });
  }),
);

const Head = Html.ref("lf-flat-hunt/Head", "button");
const Row = Html.ref("lf-flat-hunt/Row", "button");
const Why = Html.ref("lf-flat-hunt/Why", "button");
const Stop = Html.ref("lf-flat-hunt/Stop", "button");
const Letter = Html.ref("lf-flat-hunt/Letter", "textarea");

// ---- The widget ----------------------------------------------------------------------

const HUNT_KEPT = {
  at: Kept.atom({
    key: "at",
    schema: Schema.UndefinedOr(
      Schema.Struct({ face: Schema.String, open: Schema.NullOr(Schema.String) }),
    ),
    defaultValue: () => undefined,
  }),
  sort: Kept.atom({
    key: "sort",
    schema: Schema.Literals(["cost", "0", "1", "week"]),
    defaultValue: () => "cost",
  }),
  letters: Kept.atom({
    key: "letters",
    schema: Schema.Record(
      Schema.String,
      Schema.Struct({
        text: Schema.String,
        basis: Schema.String,
        after: Schema.Number,
      }),
    ),
    defaultValue: () => ({}),
  }),
};

const FACES = ["home", "place", "saturday", "letters", "beside"];
const atOf = (reads) => ({
  face: FACES.includes(reads.at?.face) ? reads.at.face : "home",
  open: typeof reads.at?.open === "string" ? reads.at.open : null,
});
const sheetOf = (model, face) =>
  model.sheet ?? (face === "place" ? "half" : face !== "home" ? "full" : "low");

const keep = ($, name, value) => HUNT_KEPT[name].set($.props, value);
const letterRecord = (name, { text, basis, after }) =>
  record("letter", {
    agent: name,
    text,
    basis,
    after,
    says: text
      ? `Reworded the letter to ${name}.`
      : `Use the letter to ${name} as first written.`,
  });
// Letters typed in and not yet recorded, each recorded as it stands.
const settled = ($) => {
  const { count } = planNow($);
  const due = [];
  const rest = {};
  for (const [name, draft] of Object.entries($.reads.letters)) {
    if (draft.after === count) due.push([name, draft]);
    else rest[name] = draft;
  }
  if (!due.length) return $;
  return $.run(
    keep($, "letters", rest),
    ...due.map(([name, draft]) => letterRecord(name, draft)),
  );
};
const goTo = ($, face, open, more = {}) => {
  const sheet = sheetOf($.model, atOf($.reads).face);
  return settled($)
    .evolve({
      pointed: null,
      striking: false,
      trying: null,
      words: "",
      reading: null,
      refused: null,
      tuning: false,
      sheet:
        face === "home"
          ? sheet === "full"
            ? "half"
            : sheet
          : face === "place"
            ? "half"
            : "full",
      ...more,
    })
    .run(keep($, "at", { face, open }));
};

const planNow = ($) =>
  planOf(surveyOf($.props, $.model), decisions($.props.state), $.reads.letters);

const Threads = UiAtom.share(
  Atom.make((get) => readThreads(get).threads),
  { name: "lf-flat-hunt/Threads" },
);

const Hunt = Html.component({
  name: "lf-flat-hunt",
  props: Schema.Struct({
    ...widgetProps,
    hunt: Schema.optional(InputReading()),
  }),
  model: Model,
  message: Msg,
  reads: {
    at: { provider: HUNT_KEPT.at, select: (_model, props) => props },
    sort: { provider: HUNT_KEPT.sort, select: (_model, props) => props },
    letters: { provider: HUNT_KEPT.letters, select: (_model, props) => props },
    threads: Threads,
    reveal: {
      provider: WidgetReveal,
      optional: true,
      onChange: (trip) => (trip ? Msg.Travelled(trip) : undefined),
      report: (model) => model.shown,
    },
  },
}).make({
  init: () => ({
    pulling: null,
    back: "home",
    pointed: null,
    striking: false,
    trying: null,
    words: "",
    reading: null,
    moving: null,
    refused: null,
    sheet: null,
    tuning: false,
    shown: null,
  }),
  update: {
    Pulled: ($, { person, limit, done }) => {
      const reading = surveyOf($.props, $.model);
      if (!reading) return $;
      if (!done)
        return $.model.pulling?.person === person && $.model.pulling.limit === limit
          ? $
          : $.evolve({ pulling: { person, limit } });
      const now = H.settingsOf(reading.hunt, decisions($.props.state).limits);
      const was =
        person === "money"
          ? now.money
          : now.people.find(({ id }) => id === person).limit;
      const next = $.evolve({ pulling: null });
      return was === limit
        ? next
        : next.run(
            recordSet(now, {
              [person]: person === "money" ? limit : { limit },
            }),
          );
    },
    Set: ($, { person, change }) => {
      const reading = surveyOf($.props, $.model);
      return $.run(
        recordSet(reading.settings, person === "pace" ? change : { [person]: change }),
      );
    },
    Opened: ($, { id }) => {
      const { face } = atOf($.reads);
      return goTo($, "place", id, {
        back: face === "place" ? $.model.back : face,
      }).run(HtmlCommand.focus(Head.at("head"), noop));
    },
    Went: ($, { face }) => {
      const { open: from } = atOf($.reads);
      const next = goTo($, face, face === "place" ? from : null);
      return next.run(
        HtmlCommand.focus(
          face === "home" && from ? Row.at(from) : Head.at("head"),
          noop,
        ),
      );
    },
    Pointed: ($, { id }) => ($.model.pointed === id ? $ : $.evolve({ pointed: id })),
    Picked: ($, { id, what }) => {
      const { by, hunt } = surveyOf($.props, $.model);
      const { place, pick } = by.get(id);
      const now = pick === what ? "no" : what;
      return $.run(
        record("pick", {
          place: id,
          what: now,
          says:
            now === "see"
              ? `See ${nameOf(place)} on ${H.dayName(hunt.viewing)}`
              : now === "ask"
                ? `Only ask about ${nameOf(place)} for now`
                : `Leave ${nameOf(place)} off ${H.dayName(hunt.viewing)}`,
        }),
      );
    },
    Striking: ($, { on }) => {
      const next = $.evolve({ striking: on, trying: null, reading: null });
      return on
        ? next.run(HtmlCommand.focus(Why.at("0"), noop))
        : next.run(HtmlCommand.focus(Why.at("open"), noop));
    },
    Tried: ($, { rule }) => ($.model.trying === rule ? $ : $.evolve({ trying: rule })),
    Worded: ($, { value }) => $.evolve({ words: value }),
    Struck: ($, { id, rule }) => {
      const { place } = surveyOf($.props, $.model).by.get(id);
      const why = $.model.words.trim();
      const reason = why || (rule ? H.ruleWords(rule) : "");
      return $.evolve({ striking: false, trying: null, words: "" })
        .run(
          record("strike", {
            place: id,
            out: true,
            ...(rule ? { rule } : {}),
            ...(why ? { why } : {}),
            says: `Strike out ${nameOf(place)}${reason ? `: ${reason}` : ""}.${rule ? ` From now on leave out any with: ${H.ruleWords(rule)}.` : ""}`,
          }),
        )
        .run(HtmlCommand.focus(Head.at("head"), noop));
    },
    Kept: ($, { id }) => {
      const { place, struck } = surveyOf($.props, $.model).by.get(id);
      const rule = struck?.rule;
      return $.run(
        record("strike", {
          place: id,
          out: false,
          says: `Put ${nameOf(place)} back${rule ? `, and drop the rule: ${H.ruleWords(rule)}` : ""}.`,
        }),
      );
    },
    // Each strike that taught the rule keeps its place out and lets the rule go.
    Unruled: ($, { rule }) => {
      const { by } = surveyOf($.props, $.model);
      let next = $;
      for (const [id, strike] of Object.entries(decisions($.props.state).strike ?? {}))
        if (strike.out && strike.rule === rule)
          next = next.run(
            record("strike", {
              place: id,
              out: true,
              why: strike.why ?? H.ruleWords(rule),
              says: `Take back the rule: ${H.ruleWords(rule)}. ${by.get(id)?.place.street ?? id} stays struck out.`,
            }),
          );
      return next;
    },
    Reading: ($, { key }) =>
      $.evolve({
        reading: $.model.reading === key ? null : key,
        striking: false,
      }),
    Fixed: ($, { id, key, value }) => {
      const { place, facts } = surveyOf($.props, $.model).by.get(id);
      const words = value === "unsaid" ? "not said" : H.say(key, value);
      return $.run(
        record("correction", {
          fact: `${id}/${key}`,
          place: id,
          value,
          says: `${nameOf(place)}: ${H.FACTS[key].name.toLowerCase()} is “${words}”${facts[key] ? `, not “${H.say(key, facts[key].value)}”` : ""}.`,
        }),
      );
    },
    Held: ($, { id }) => {
      const { by } = surveyOf($.props, $.model);
      const was = compared(decisions($.props.state));
      const places = was.includes(id) ? was.filter((one) => one !== id) : [...was, id];
      return $.run(
        record("compare", {
          places,
          says: places.length
            ? `Compare ${H.listed(places.map((one) => by.get(one)?.place.street ?? one))}.`
            : "Compare nothing.",
        }),
      );
    },
    Sorted: ($, { by }) => $.run(keep($, "sort", by)),
    Edited: ($, { name, text, basis }) => {
      const { count } = planNow($);
      const letters = {
        ...$.reads.letters,
        [name]: { text, basis, after: count },
      };
      return $.run(keep($, "letters", letters));
    },
    // A letter in the pair's own words is recorded as its field is left, and before it is
    // put back as first written, so that Undo has the words to bring back.
    Wrote: ($, { name, text, basis }) => {
      const { count } = planNow($);
      const due = [];
      const rest = {};
      for (const [who, draft] of Object.entries($.reads.letters)) {
        if (text === null && draft.after === count) due.push([who, draft]);
        else if (who !== name) rest[who] = draft;
      }
      return $.run(
        keep($, "letters", rest),
        ...due.map(([who, draft]) => letterRecord(who, draft)),
        letterRecord(name, { text, basis, after: count }),
      );
    },
    Rested: ($) => settled($),
    Mend: ($, { name }) => $.run(HtmlCommand.focus(Letter.at(name), noop)),
    Sent: ($) =>
      $.run(record("handover", planNow($).detail)).run(
        HtmlCommand.focus(Head.at("head"), noop),
      ),
    // What was handed over before this still stands.
    Unsent: ($) => $.run(UndoAction.make({ verb: "handover" }).pipe(Command.asNoop)),
    Asked: ($, { id }) => $.run(ComposeThread.make({ item: id })),
    Thread: ($, { id }) => $.run(OpenThread.make({ thread: id }).pipe(Command.asNoop)),
    Travelled: ($, { id, key }) => {
      if (key === "saturday")
        return goTo($, "saturday", null, { shown: () => ({ id, at: key }) });
      const known = surveyOf($.props, $.model)?.by.has(key);
      if (!known) return $.evolve({ shown: () => ({ id, at: null }) });
      return goTo($, "place", key, { shown: () => ({ id, at: key }) });
    },
    // An order that would shut a place out, as one with an open house, isn't taken, and
    // that place says when it's open.
    Moved: ($, { id, to, done }) => {
      const reading = surveyOf($.props, $.model);
      const state = decisions($.props.state);
      const now = planNow($);
      const ids = now.stops.map(({ home }) => home.id);
      const at = Math.min(ids.length - 1, Math.max(0, to));
      const places = ids.filter((one) => one !== id);
      places.splice(at, 0, id);
      let next = $;
      let moving = $.model.moving;
      if (ids[at] !== id) {
        const { left } = H.round(
          chosen(reading, "see"),
          reading.settings.pace,
          now.told,
          places,
          reading.hunt.busy ?? [],
        );
        const shut = left.find((home) => !now.left.includes(home));
        if (shut) next = next.evolve({ refused: shut.id });
        else {
          moving = places;
          next = next.evolve({ refused: null });
        }
      }
      if (!done) return next.evolve({ moving });
      next = next.evolve({ moving: null });
      if (moving && moving.join() !== state.order?.places.join())
        next = next.run(
          record("order", {
            places: [...moving],
            says: `See them in this order: ${H.listed(moving.map((one) => reading.by.get(one).place.street))}.`,
          }),
        );
      return moving === $.model.moving && !moving
        ? next
        : next.run(HtmlCommand.focus(Stop.at(id), noop));
    },
    Sheet: ($, { at }) => {
      const sheet = sheetOf($.model, atOf($.reads).face);
      return $.evolve({
        sheet: at === "next" ? { low: "half", half: "full", full: "low" }[sheet] : at,
      });
    },
    Tuning: ($, { on }) => $.evolve({ tuning: on }),
  },
  view: (h, model) => {
    const found = surveyOf(h.props, model);
    const [title, about, seat] = (h.props.children ?? []).filter((node) => node.tag);
    if (!found)
      return drawRoot(h, (root) =>
        root.children((h.props.children ?? []).map((child) => drawSource(h, child))),
      );
    const at = atOf(h.reads);
    const sheet = sheetOf(model, at.face);
    const reading = {
      ...found,
      model,
      sort: h.reads.sort,
      sheet,
      threads: h.reads.threads ?? [],
      held: compared(decisions(h.props.state)),
      told: decisions(h.props.state).handover?.standing ?? NOBODY,
    };
    const plan = planOf(found, decisions(h.props.state), h.reads.letters, model.moving);
    const open = at.face === "place" ? reading.by.get(at.open) : null;
    const face = at.face === "place" && !open ? "home" : at.face;
    // Escape goes back, as the button at the top of the column does.
    const keys = {
      title: "In the hunt",
      at: "host",
      rows: [
        {
          id: "hunt.back",
          title: "Back",
          keys: ["Escape"],
          when: face !== "home",
          message: model.striking
            ? Msg.Striking({ on: false })
            : Msg.Went({ face: face === "place" ? model.back : "home" }),
        },
      ],
    };
    return withKeys(h, keys, () =>
      drawRoot(h, (root) =>
        root.onMount(PressFocus()).children(
          chart(h, reading, plan, face, open),
          rulers(h, reading),
          h.div
            .key("side")
            .class("side")
            .attr(
              "data-wide",
              face === "beside" && reading.held.length > 3 ? "" : undefined,
            )
            .attr("data-sheet", sheet)
            .onMount(Handle())
            .children(
              h.button
                .key("handle")
                .class("handle")
                .attr("type", "button")
                .attr("aria-label", "Taller or shorter")
                .on("click", Msg.Sheet({ at: "next" })),
              h.div
                .key(open ? `at-${open.id}` : face)
                .class("scroll")
                .attr("tabindex", face === "home" ? undefined : "-1")
                .children(
                  face === "place"
                    ? onePlace(h, reading, open)
                    : face === "saturday"
                      ? saturday(h, reading, plan)
                      : face === "letters"
                        ? letters(h, reading, plan)
                        : face === "beside"
                          ? sideBySide(h, reading)
                          : everyPlace(h, reading, title, about),
                ),
              foot(h, reading, plan, face, seat),
            ),
        ),
      ),
    );
  },
});

// ---- The map -------------------------------------------------------------------------

function chart(h, reading, plan, face, open) {
  const { model } = reading;
  const { homes, settings, by } = reading;
  const shown = model.pointed ?? open?.id ?? null;
  const round = face === "saturday" ? plan.stops.map(({ home }) => home.id) : [];
  const beside = face === "beside" ? reading.held : [];
  const trying = model.trying;
  const scene = {
    people: settings.people.map(({ id, name, works, at, limit, by }) => ({
      id,
      name,
      works,
      at,
      limit,
      by,
    })),
    pace: settings.pace,
    homes: Object.fromEntries(
      homes.map(({ id, x, y }) => [id, [Math.round(x), Math.round(y)]]),
    ),
    shown: by.has(shown) ? shown : null,
    bring: open?.id ?? null,
    sheet: reading.sheet,
    round:
      face === "saturday"
        ? plan.stops.map(({ home, way }) => ({
            id: home.id,
            at: home.place.at,
            by: way?.by,
          }))
        : [],
  };
  return h.div
    .key("map")
    .class(`map${shown ? " showing" : ""}`)
    .attr("data-scene", JSON.stringify(scene))
    .onMount(Chart())
    .children(
      h.canvas
        .key("canvas")
        .attr("tabindex", "0")
        .attr("role", "img")
        .attr(
          "aria-label",
          `Boston. ${settings.people.map(({ name, limit, works }) => `${name} is within ${limit} minutes of ${works}`).join(", ")}. Arrow keys move the map, plus and minus zoom.`,
        ),
      h.div
        .key("marks")
        .class(`marks${round.length || beside.length ? " few" : ""}`)
        .children(
          homes.map((home) => {
            const { place, id, on, standing, fresh, cost } = home;
            const stop = round.indexOf(id);
            // What the rule under the pointer would take away, or let back.
            const would =
              trying &&
              H.breaks(home, trying) &&
              (standing ||
                (!home.gone && !home.struck && home.rules.join() === trying));
            const held = beside.includes(id);
            const kind =
              stop >= 0
                ? "stop"
                : held || on
                  ? "on"
                  : standing
                    ? "off"
                    : home.gone
                      ? "gone"
                      : "out";
            const says =
              stop >= 0
                ? `${stop + 1}`
                : held
                  ? place.street
                  : kind === "on" || id === open?.id
                    ? `${money(cost.total)}${cost.open.length ? " + heat" : ""}`
                    : "";
            return h.button
              .key(id)
              .id(`mark-${id}`)
              .class(
                `mark ${kind}${fresh && on ? " fresh" : ""}${home.pick === "see" ? " picked" : ""}${id === shown || held ? " here" : ""}${would ? " would" : ""}`,
              )
              .attr("type", "button")
              .attr("tabindex", "-1")
              .attr("data-id", id)
              .attr("data-says", says)
              .attr("data-first", id === shown ? "2" : fresh ? "1" : "0")
              .attr(
                "aria-label",
                `${place.street}, ${place.hood}, ${says || money(cost.total)} a month`,
              )
              .style({
                "--x": String(Math.round(home.x)),
                "--y": String(Math.round(home.y)),
              })
              .on("click", Msg.Opened({ id }))
              .on("pointerenter", (event) =>
                event.pointerType === "mouse" ? Msg.Pointed({ id }) : undefined,
              )
              .on("pointerleave", Msg.Pointed({ id: null }))
              .children(says ? h.span.class("rent").children(says) : null);
          }),
        ),
      h.output.key("pull").class("pull").attr("hidden", "").attr("aria-hidden", "true"),
      h.div
        .key("zoom")
        .class("zoom")
        .children(
          h.button
            .attr("type", "button")
            .attr("data-by", "in")
            .attr("aria-label", "Closer")
            .children("+"),
          h.button
            .attr("type", "button")
            .attr("data-by", "out")
            .attr("aria-label", "Further out")
            .children("−"),
          h.button
            .attr("type", "button")
            .attr("data-by", "all")
            .attr("aria-label", "The whole hunt")
            .children(symbolSvg(h, "collapse", "all-mark")),
        ),
    );
}

// ---- How far each will go ------------------------------------------------------------

const LOW = 10;
const HIGH = 60;
const along = (m) => (Math.min(HIGH, Math.max(LOW, m)) - LOW) / (HIGH - LOW);

function rulers(h, reading) {
  const { model } = reading;
  const { settings, homes } = reading;
  return h.section
    .key("rulers")
    .class(`rulers${model.tuning ? " tuning" : ""}`)
    .attr("aria-label", "How far each will travel")
    .children(
      settings.people.map((person, i) => {
        const { id, name, works, limit, by, days } = person;
        const other = i ? 0 : 1;
        return h.div
          .key(id)
          .class(`ruler ${i ? "b" : "a"}`)
          .id(`reach-${id}`)
          .children(
            h.p
              .key("who")
              .class("who")
              .children(h.b.children(name), h.span.children(` to ${works}`)),
            // On a phone the name opens how and when they travel.
            h.button
              .key("more")
              .class("who-more")
              .attr("type", "button")
              .attr("aria-expanded", String(model.tuning))
              .on("click", Msg.Tuning({ on: !model.tuning }))
              .children(
                h.b.children(name),
                h.span.children(by === "foot" ? "on foot" : `by ${by}`),
              ),
            h.span
              .key("limit")
              .class("limit")
              .children(h.b.children(String(limit)), " min"),
            h.div
              .key("track")
              .class("track")
              .children(
                h.div
                  .key("ticks")
                  .class("ticks")
                  .attr("aria-hidden", "true")
                  .children(
                    [10, 20, 30, 40, 50, 60].map((m) =>
                      h.span
                        .key(`n${m}`)
                        .class("n")
                        .style({ "--at": String(along(m)) })
                        .children(m === 60 ? "60 min" : String(m)),
                    ),
                    homes
                      .filter(
                        ({ standing, minutes }) => standing && minutes[i] !== null,
                      )
                      .map((home) =>
                        h.i
                          .key(home.id)
                          .class(
                            home.on
                              ? "tick on"
                              : home.far[other] || home.over
                                ? "tick"
                                : "tick next",
                          )
                          .style({ "--at": String(along(home.minutes[i])) }),
                      ),
                    h.i
                      .key("run")
                      .class("run")
                      .style({ "--at": String(along(limit)) }),
                  ),
                h.input
                  .key("input")
                  .attr("type", "range")
                  .attr("name", `limit-${id}`)
                  .attr("min", String(LOW))
                  .attr("max", String(HIGH))
                  .attr("step", "1")
                  .attr("aria-label", `The furthest ${name} will travel`)
                  .attr("aria-valuetext", `${limit} minutes`)
                  .value(String(limit))
                  .onMount(Slider({ limit: id })),
              ),
            h.div
              .key("by")
              .class("by")
              .attr("role", "group")
              .attr("aria-label", `How ${name} travels`)
              .children(
                [
                  ["train", "Train"],
                  ["bike", "Bike"],
                  ["foot", "Walk"],
                ].map(([way, words]) =>
                  h.button
                    .key(way)
                    .attr("type", "button")
                    .attr("aria-pressed", String(by === way))
                    .on("click", Msg.Set({ person: id, change: { by: way } }))
                    .children(words),
                ),
              ),
            h.div
              .key("days")
              .class("days")
              .attr("role", "group")
              .attr("aria-label", `The days ${name} goes in`)
              .children(
                [1, 2, 3, 4, 5].map((day) =>
                  h.button
                    .key(String(day))
                    .attr("type", "button")
                    .attr(
                      "aria-label",
                      ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday"][day],
                    )
                    .attr("aria-pressed", String(days.includes(day)))
                    .on(
                      "click",
                      Msg.Set({
                        person: id,
                        change: {
                          days: days.includes(day)
                            ? days.filter((d) => d !== day)
                            : [...days, day].sort(),
                        },
                      }),
                    )
                    .children(["", "M", "T", "W", "T", "F"][day]),
                ),
              ),
          );
      }),
      moneyRuler(h, reading),
    );
}

const LEAST = 2200;
const MOST = 4200;
const cost = (n) => (Math.min(MOST, Math.max(LEAST, n)) - LEAST) / (MOST - LEAST);

function moneyRuler(h, { settings, homes }) {
  const ticks = h.div
    .key("ticks")
    .class("ticks")
    .attr("aria-hidden", "true")
    .children(
      [2200, 2700, 3200, 3700, 4200].map((n) =>
        h.span
          .key(`n${n}`)
          .class("n")
          .style({ "--at": String(cost(n)) })
          .children(money(n)),
      ),
      homes
        .filter(({ standing }) => standing)
        .map((home) =>
          h.i
            .key(home.id)
            .class(home.on ? "tick on" : home.far.some(Boolean) ? "tick" : "tick next")
            .style({ "--at": String(cost(home.cost.total)) }),
        ),
      h.i
        .key("run")
        .class("run")
        .style({ "--at": String(cost(settings.money)) }),
    );
  return h.div
    .key("money")
    .class("ruler money")
    .id("reach-money")
    .children(
      h.p
        .key("who")
        .class("who")
        .children(h.b.children("Rent"), h.span.children(" and heat")),
      h.span
        .key("limit")
        .class("limit")
        .children(h.b.children(money(settings.money))),
      h.div
        .key("track")
        .class("track")
        .children(
          ticks,
          h.input
            .key("input")
            .attr("type", "range")
            .attr("name", "limit-money")
            .attr("min", String(LEAST))
            .attr("max", String(MOST))
            .attr("step", "50")
            .attr("aria-label", "The most you’ll pay a month, all in")
            .attr("aria-valuetext", money(settings.money))
            .value(String(settings.money))
            .onMount(Slider({ limit: "money" })),
        ),
    );
}

// ---- Every place ---------------------------------------------------------------------

const minutesPair = (h, home, settings) =>
  home.minutes.map((m, i) => {
    const over = m === null ? null : m - settings.people[i].limit;
    return h.span
      .key(`m${i}`)
      .class(`min ${i ? "b" : "a"}${over > 0 ? " over" : ""}`)
      .attr("aria-label", `${settings.people[i].name} ${m ?? "over 90"} minutes`)
      .children(m === null ? "—" : String(m));
  });

const cap = (words) => words.replace(/^./, (c) => c.toUpperCase());

const plainLine = (text = "") =>
  text
    .split(/\n\s*</)[0]
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`]/g, "")
    .replace(/\s+/g, " ")
    .trim();

const clip = (words, max) => {
  if (words.length <= max) return words;
  const cut = words.slice(0, max - 1).replace(/\s+\S*$/, "");
  return `${cut || words.slice(0, max - 1)}…`;
};

const firstSentence = (text, max) => {
  const clean = plainLine(text);
  const dot = clean.match(/^.+?[.!?](?=\s|$)/);
  return clip(dot && dot[0].length >= 24 ? dot[0] : clean, max);
};

// The open thread on a place that carries a real conversation (replied or awaiting user).
const threadFor = (reading, id) => {
  const open = reading.threads.filter(
    (t) =>
      !t.resolved &&
      (t.anchor?.item === id || t.anchor?.identity === id) &&
      t.msgs?.some((m) => m.author === "user"),
  );
  return (
    open.find((t) => t.leading?.next_actor === "user") ??
    open.find((t) => t.msgs.some((m) => m.author === "agent")) ??
    open[0] ??
    null
  );
};

function exchange(h, thread, id) {
  const asked = [...thread.msgs].reverse().find((m) => m.author === "user" && m.text);
  const reply = [...thread.msgs].reverse().find((m) => m.author === "agent" && m.text);
  if (!asked || !reply) return null;
  const waiting = thread.leading?.next_actor === "user";
  return h.button
    .key(`ex-${thread.id}`)
    .class("exchange")
    .attr("type", "button")
    .on("click", Msg.Thread({ id: thread.id }))
    .on("pointerenter", id ? Msg.Pointed({ id }) : undefined)
    .on("pointerleave", id ? Msg.Pointed({ id: null }) : undefined)
    .children(
      h.span.class("asked").children(`“${firstSentence(asked.text, 88)}”`),
      h.span
        .class("answered")
        .children(
          h.b.children(reply.agent || "Agent"),
          " ",
          firstSentence(reply.text, 108),
          waiting ? h.span.class("ask-wait").children(" · Waiting on you") : null,
        ),
    );
}

// What the price beside it doesn't say, and whether the advert only left it out.
const rowNote = (home, reading, full) => {
  const { hunt, sort, walkupMax } = reading;
  const gap =
    home.upfrontOver > 0
      ? ""
      : home.fresh && home.on
        ? H.mostMissing(home.facts, hunt, home.place, walkupMax)
        : home.walkupDoubt
          ? H.mostMissing(home.facts, hunt, home.place, walkupMax)
          : home.cost.open.length
            ? "Heat not said"
            : "";
  const { beds } = home.place;
  const said = [
    home.upfrontOver > 0 ? `${money(home.upfront)} up front` : "",
    sort === "week" && home.week != null ? `${H.hours(home.week)}/wk` : "",
    full || beds === 2 ? "" : plural(beds, "bed"),
    home.holding ? "between you" : "",
    home.asksFee ? "asks for a fee" : "",
  ].filter(Boolean);
  return { gap, said: said.length ? cap(said.join(", ")) : "" };
};

function row(h, home, reading, more, full = true, shownThreads = null) {
  const { place, id, cost } = home;
  const note = rowNote(home, reading, full);
  const thread = shownThreads && !shownThreads.has(id) ? threadFor(reading, id) : null;
  const ex = thread ? exchange(h, thread, id) : null;
  if (ex && shownThreads) shownThreads.add(id);
  return h.li
    .key(id)
    .class(`${home.pick === "see" ? "row picked" : "row"}${ex ? " has-ex" : ""}`)
    .attrs(
      itemMarks(id, null, {
        identity: id,
        label: `${place.street}, ${place.hood}`,
      }),
    )
    .children(
      h.button
        .ref(Row.at(id))
        .class("open")
        .attr("type", "button")
        .on("click", Msg.Opened({ id }))
        .on("pointerenter", Msg.Pointed({ id }))
        .on("pointerleave", Msg.Pointed({ id: null }))
        .on("focus", ({ focusVisible }) =>
          focusVisible ? Msg.Pointed({ id }) : undefined,
        )
        .on("blur", Msg.Pointed({ id: null }))
        .children(
          h.span
            .class("at")
            .children(
              h.span.class("street").children(place.street),
              " ",
              h.span
                .class("hood")
                .children(
                  full ? `${place.hood}, ${plural(place.beds, "bed")}` : place.hood,
                ),
            ),
          minutesPair(h, home, reading.settings),
          h.span.class(home.over ? "cost over" : "cost").children(money(cost.total)),
          note.gap || note.said
            ? h.span
                .class("note")
                .children(
                  note.said,
                  note.said && note.gap ? ". " : null,
                  note.gap ? h.span.class("unsaid").children(note.gap) : null,
                )
            : null,
          more ? h.span.class("more").children(more) : null,
        ),
      ex,
    );
}

const headings = (h, reading) => {
  const { sort } = reading;
  const heading = (by, words, cls) =>
    h.button
      .key(by)
      .class(`${cls}${sort === by ? " on" : ""}`)
      .attr("type", "button")
      .attr("aria-pressed", String(sort === by))
      .attr("aria-label", `Sort by ${words}`)
      .on("click", Msg.Sorted({ by }))
      .children(words);
  return h.div
    .key("headings")
    .class("headings")
    .children(
      heading("week", "Week", "week-sort"),
      heading("0", reading.settings.people[0].name, "min a"),
      heading("1", reading.settings.people[1].name, "min b"),
      heading("cost", "All in", "cost"),
    );
};

const sorted = (homes, by) =>
  [...homes].sort((a, b) =>
    by === "cost"
      ? a.cost.total - b.cost.total
      : by === "week"
        ? (a.week ?? 9999) - (b.week ?? 9999) || a.cost.total - b.cost.total
        : (a.minutes[by] ?? 999) - (b.minutes[by] ?? 999) ||
          a.cost.total - b.cost.total,
  );

const whyOut = (home, reading) =>
  home.gone
    ? "Let"
    : home.struck
      ? home.struck.why ||
        (home.struck.rule ? H.ruleWords(home.struck.rule) : "Struck out")
      : home.rules.length
        ? home.rules.map(H.ruleWords).join(", ")
        : [
            ...home.far.map((far, i) =>
              far
                ? `${reading.settings.people[i].name} ${home.minutes[i] === null ? "can’t get there in 90 minutes" : `${home.minutes[i] - reading.settings.people[i].limit} min over`}`
                : "",
            ),
            home.over ? `${money(home.over)} over` : "",
          ]
            .filter(Boolean)
            .join(", ");

function news(h, reading, shownThreads) {
  const { hunt, homes, by } = reading;
  const line = (home, words, ex = null, key = home.id) =>
    h.li
      .key(key)
      .class(ex ? "news-ex" : "")
      .attrs(
        itemMarks(`${home.id}/news`, null, {
          identity: `${home.id}/news`,
          label: `${home.place.street}: news`,
        }),
      )
      .children(
        h.p.children(
          h.button
            .class("inline")
            .attr("type", "button")
            .on("click", Msg.Opened({ id: home.id }))
            .on("pointerenter", Msg.Pointed({ id: home.id }))
            .on("pointerleave", Msg.Pointed({ id: null }))
            .children(home.place.street),
          " ",
          words,
        ),
        ex,
      );
  const lines = [];
  const seen = new Set();
  for (const item of hunt.changes ?? []) {
    if (item.place === "saturday") {
      const thread =
        (item.thread &&
          reading.threads.find((t) => t.id === item.thread && !t.resolved)) ||
        threadFor(reading, "saturday");
      const ex =
        thread && !shownThreads.has("saturday") ? exchange(h, thread, null) : null;
      if (ex) shownThreads.add("saturday");
      lines.push([
        -1,
        h.li
          .key("change-saturday")
          .class(ex ? "news-ex" : "")
          .children(
            h.p.children(
              h.button
                .class("inline")
                .attr("type", "button")
                .on("click", Msg.Went({ face: "saturday" }))
                .children(H.dayName(hunt.viewing)),
              " ",
              item.text,
            ),
            ex,
          ),
      ]);
      continue;
    }
    const home = by.get(item.place);
    if (!home) continue;
    const thread =
      (item.thread &&
        reading.threads.find((t) => t.id === item.thread && !t.resolved)) ||
      threadFor(reading, home.id);
    const ex =
      thread && !shownThreads.has(home.id) ? exchange(h, thread, home.id) : null;
    if (ex) shownThreads.add(home.id);
    seen.add(home.id);
    const liveText = item.text
      .replace("{cost}", money(home.cost.total))
      .replace(
        "{minutes}",
        `${home.minutes[0] ?? "—"} / ${home.minutes[1] ?? "—"} min`,
      );
    lines.push([-1, line(home, liveText, ex, `change-${home.id}`)]);
  }
  const since = (iso) => H.daysBetween(iso, hunt.looked);
  for (const home of homes) {
    if (seen.has(home.id)) continue;
    const { place } = home;
    if (place.answer && since(place.answer.at) <= 1)
      lines.push([
        home.standing ? 1 : 0,
        line(
          home,
          `${listedFacts(place.answer.says)}.${home.standing ? "" : " It’s out."}`,
        ),
      ]);
    else if (
      place.asked &&
      !place.answer &&
      since(place.asked.on) >= 1 &&
      home.standing
    )
      lines.push([
        3,
        line(
          home,
          `No answer yet, ${since(place.asked.on) === 1 ? "asked yesterday" : `asked ${H.inWords(since(place.asked.on))} days ago`}.`,
        ),
      ]);
    if (place.gone && since(place.gone) <= 1)
      lines.push([2, line(home, `Let, ${H.dayName(place.gone)} morning.`)]);
  }
  return lines.sort((a, b) => a[0] - b[0]).map(([, one]) => one);
}
const lower = (words) => words[0].toLowerCase() + words.slice(1);
// Why a place is out, inside a sentence, where a person's name keeps its capital.
const whyOutThen = (home, reading) =>
  home.standing ? whyOut(home, reading) : lower(whyOut(home, reading));
const listedFacts = (says) =>
  says
    .map(([key, value], i) => (i ? lower(H.say(key, value)) : H.say(key, value)))
    .join("; ");

// Why a new place is worth a look, and whose limit it only just meets.
const whyLook = (home, { hunt, settings, walkupMax }) => {
  const edge = settings.people.filter(({ limit }, i) => home.minutes[i] === limit);
  const gap =
    home.upfrontOver > 0 ? H.mostMissing(home.facts, hunt, home.place, walkupMax) : "";
  return [
    home.place.why,
    gap,
    edge.length ? `${edge.length > 1 ? "Both" : edge[0].name} right at the limit` : "",
  ]
    .filter(Boolean)
    .join(". ");
};

function everyPlace(h, reading, title, about) {
  const { homes, rules, hunt, settings, sort } = reading;
  const on = homes.filter((home) => home.on);
  const fresh = on.filter((home) => home.fresh);
  const others = on.filter((home) => !home.fresh);
  const near = homes
    .filter((home) => home.standing && !home.on)
    .map((home) => ({
      home,
      late: home.minutes.reduce(
        (sum, m, i) => sum + Math.max(0, (m ?? 99) - settings.people[i].limit),
        0,
      ),
    }))
    .sort((a, b) => a.late + a.home.over / 25 - b.late - b.home.over / 25);
  const nearly = ({ late, home }) => late <= 5 && home.over <= 150;
  const close = near.filter(nearly).map(({ home }) => home);
  const far = near.filter((one) => !nearly(one)).map(({ home }) => home);
  const out = homes.filter((home) => !home.standing);
  const list = (rows, cls = "") => h.ul.class(`rows ${cls}`.trim()).children(rows);
  const shownThreads = new Set();
  const freshRows = sorted(fresh, sort).map((home) =>
    row(h, home, reading, whyLook(home, reading), true, shownThreads),
  );
  const told = news(h, reading, shownThreads);
  const weeks = Math.floor(H.daysBetween(hunt.looked, hunt.keys) / 7);
  const days = H.daysBetween(hunt.looked, hunt.keys) % 7;
  const freshOut = homes.filter((home) => home.fresh && !home.on);
  return [
    h.header
      .key("top")
      .class("top")
      .children(
        title ? drawSource(h, title) : null,
        h.p
          .class("when")
          .children(
            `${H.dayName(hunt.looked)}, ${H.longDate(hunt.looked)}. ${plural(weeks, "week")}${days ? ` ${plural(days, "day")}` : ""} to ${H.longDate(hunt.keys)}.`,
          ),
        h.h2
          .class("count")
          .attr("aria-live", "polite")
          .children(
            on.length
              ? [
                  h.b.children(String(on.length)),
                  ` ${on.length === 1 ? "place" : "places"} you could both live`,
                ]
              : "Nowhere you could both live",
          ),
        fresh.length
          ? h.p.class("names").children(
              "New: ",
              sorted(fresh, sort).flatMap((home, i) => [
                i ? ", " : null,
                h.button
                  .key(home.id)
                  .class("inline")
                  .attr("type", "button")
                  .on("click", Msg.Opened({ id: home.id }))
                  .children(home.place.street),
              ]),
            )
          : null,
        h.p
          .class("of")
          .children(
            on.length
              ? `Of the ${homes.length} that came to you. `
              : `Nothing of the ${homes.length} that came to you is inside all three. `,
            on.length
              ? null
              : close.length
                ? "The nearest misses are below."
                : "Pull a limit further.",
          ),
      ),
    headings(h, reading),
    fresh.length || freshOut.length
      ? h.section
          .key("fresh")
          .class("block new")
          .children(
            h.h3.children("New this morning"),
            list(freshRows, "fresh"),
            freshOut.length
              ? h.p.class("quiet").children(
                  freshOut.flatMap((home, i) => [
                    i ? " " : null,
                    h.button
                      .key(home.id)
                      .class("inline")
                      .attr("type", "button")
                      .on("click", Msg.Opened({ id: home.id }))
                      .children(home.place.street),
                    ` came too: ${whyOutThen(home, reading)}.`,
                  ]),
                )
              : null,
          )
      : null,
    told.length
      ? h.section
          .key("news")
          .class("block")
          .children(h.h3.children("Since yesterday"), h.ul.class("news").children(told))
      : null,
    others.length
      ? h.section
          .key("others")
          .class("block")
          .children(
            h.h3.children("Still there"),
            list(
              sorted(others, sort).map((home) =>
                row(h, home, reading, null, false, shownThreads),
              ),
              "quieter",
            ),
          )
      : null,
    close.length
      ? h.section
          .key("close")
          .class("block")
          .children(
            h.h3.children("Just out of reach"),
            list(
              close.map((home) => row(h, home, reading, null, false)),
              "dim quieter",
            ),
          )
      : null,
    h.section
      .key("rules")
      .class("block rules")
      .children(
        h.h3.children("Ruled out"),
        rules.length || hunt.upfrontCap
          ? h.ul.children(
              rules.map((rule) => {
                // The same count the strike gave: what this rule alone keeps out.
                const by = homes.filter(({ struck }) => struck?.rule === rule);
                const more = homes.filter(
                  (home) => !home.gone && !home.struck && home.rules.join() === rule,
                ).length;
                const doubted = rule.startsWith("climb:")
                  ? homes.filter((home) => home.standing && home.walkupDoubt).length
                  : 0;
                return h.li
                  .key(rule)
                  .attr("id", `rule-${rule.replace(":", "-")}`)
                  .children(
                    h.span.children(
                      H.ruleWords(rule),
                      h.span
                        .class("n")
                        .children(
                          `${H.listed(by.map(({ place }) => place.street))}${more ? ` and ${more} more` : ""}${doubted ? `, ${doubted} unconfirmed` : ""}`,
                        ),
                    ),
                    h.button
                      .class("undo")
                      .attr("type", "button")
                      .attr("aria-label", `Take back: ${H.ruleWords(rule)}`)
                      .on("pointerenter", Msg.Tried({ rule }))
                      .on("pointerleave", Msg.Tried({ rule: null }))
                      .on("click", Msg.Unruled({ rule }))
                      .children("Take back"),
                  );
              }),
              hunt.upfrontCap
                ? h.li
                    .key("upfront-cap")
                    .attr("id", "rule-upfront-cap")
                    .children(
                      h.span.children(
                        `Move-in cash over ${money(hunt.upfrontCap)}`,
                        h.span.class("n").children(
                          (() => {
                            const over = homes.filter(
                              (home) => home.standing && home.upfrontOver > 0,
                            );
                            const silent = homes.filter(
                              (home) => home.on && !home.facts.upfront,
                            ).length;
                            return [
                              over.length
                                ? H.listed(
                                    over.map(
                                      (home) =>
                                        `${home.place.street} (${money(home.upfront)})`,
                                    ),
                                  )
                                : "",
                              silent ? `asking ${silent} others` : "",
                            ]
                              .filter(Boolean)
                              .join("; ");
                          })(),
                        ),
                      ),
                    )
                : null,
            )
          : h.p.class("quiet").children("Nothing yet. Strike a place out and say why."),
      ),
    folded(h, "out", `Out, ${out.length}`, () =>
      out.map((home) => row(h, home, reading, whyOut(home, reading), false)),
    ),
    folded(h, "far", `Too far or too much, ${far.length}`, () =>
      sorted(far, sort).map((home) => row(h, home, reading, null, false)),
    ),
    about ? h.div.key("about").class("about").children(drawSource(h, about)) : null,
  ];
}

const folded = (h, key, words, rows) =>
  h.details
    .key(key)
    .class("block folded")
    .attr("data-lf-open-key", key)
    .children(
      h.summary.children(words),
      h.ul.class("rows dim quieter").children(rows()),
    );

// ---- One place -----------------------------------------------------------------------

const back = (h, face, words) =>
  h.button
    .key("back")
    .ref(Head.at("head"))
    .class("back")
    .attr("type", "button")
    .on("click", Msg.Went({ face }))
    .children(symbolSvg(h, "previous", "back-mark"), words);

const BACK = {
  home: "Every place",
  saturday: "Saturday",
  letters: "Letters",
  beside: "Side by side",
};

function onePlace(h, reading, home) {
  const { model } = reading;
  const { place, id, facts, cost, struck, gone, rules } = home;
  const { hunt, homes, settings } = reading;
  const held = reading.held.includes(id);
  const near = H.nearby(home, homes);
  const standing = home.standing;
  return [
    back(
      h,
      model.back,
      model.back === "home"
        ? plural(homes.filter(({ on }) => on).length, "place")
        : BACK[model.back],
    ),
    h.article
      .key("place")
      .class("place")
      .attrs(
        itemMarks(id, null, {
          identity: id,
          label: `${place.street}, ${place.hood}`,
        }),
      )
      .children(
        h.header
          .key("head")
          .class("place-head")
          .children(
            h.h2.children(place.street),
            h.p
              .class("where")
              .children(
                place.block.includes(place.hood)
                  ? place.block
                  : `${place.block}, ${place.hood}`,
              ),
          ),
        h.p
          .key("cost")
          .class("sum")
          .children(
            h.b.children(money(cost.total)),
            h.span.children(
              " a month",
              cost.open.length ? ", before heat" : " all in",
              home.over ? `, ${money(home.over)} over` : "",
            ),
            cost.lines.length > 1
              ? h.span.class("lines").children(cost.lines.join(" + "))
              : null,
            facts.upfront
              ? h.span
                  .class(home.upfrontOver > 0 ? "lines over-cap" : "lines")
                  .children(
                    `${money(place.rent * Number(facts.upfront.value))} before you move in: ${lower(facts.upfront.quote)}${home.upfrontOver > 0 ? ` (${money(home.upfrontOver)} over your ${money(hunt.upfrontCap)} cap)` : ""}`,
                  )
              : null,
          ),
        gone
          ? null
          : h.div
              .key("do")
              .class("do")
              .children(
                h.button
                  .key("see")
                  .class(home.pick === "see" ? "act main on" : "act main")
                  .attr("type", "button")
                  .attr("disabled", !standing ? "" : undefined)
                  .attr("aria-pressed", String(home.pick === "see"))
                  .on("click", Msg.Picked({ id, what: "see" }))
                  .children(`See it ${H.dayName(hunt.viewing)}`),
                h.button
                  .key("ask")
                  .class(home.pick === "ask" ? "act on" : "act")
                  .attr("type", "button")
                  .attr("disabled", !standing ? "" : undefined)
                  .attr("aria-pressed", String(home.pick === "ask"))
                  .on("click", Msg.Picked({ id, what: "ask" }))
                  .children("Just ask"),
                h.button
                  .key("held")
                  .class(held ? "act on" : "act")
                  .attr("type", "button")
                  .attr("aria-pressed", String(held))
                  .on("click", Msg.Held({ id }))
                  .children("Compare"),
                !struck && rules.length
                  ? h.button
                      .key("unrule")
                      .class("act on")
                      .attr("type", "button")
                      .on("click", Msg.Unruled({ rule: rules[0] }))
                      .children("Drop the rule")
                  : h.button
                      .key("strike")
                      .ref(Why.at("open"))
                      .class(model.striking || struck ? "act on" : "act")
                      .attr("type", "button")
                      .attr(
                        "aria-expanded",
                        struck ? undefined : String(model.striking),
                      )
                      .on(
                        "click",
                        struck
                          ? Msg.Kept({ id })
                          : Msg.Striking({ on: !model.striking }),
                      )
                      .children(
                        struck
                          ? struck.rule
                            ? "Drop the rule"
                            : "Put back"
                          : "Strike out",
                      ),
              ),
        home.holding
          ? h.p
              .key("holding")
              .class("is-out")
              .children(`Between you: ${home.holding.note}`)
          : null,
        home.walkupDoubt && standing
          ? h.p
              .key("walkup-doubt")
              .class("is-out")
              .children(
                facts.floor
                  ? `${H.say("floor", String((reading.walkupMax ?? 2) + 1))} or higher, elevator not said — asking the agent.`
                  : "Walk-up building, floor not said — asking the agent.",
              )
          : null,
        standing
          ? null
          : h.p
              .key("out")
              .class("is-out")
              .children(
                gone
                  ? `Let ${H.dayName(place.gone)}, ${H.longDate(place.gone)}.`
                  : `Out: ${whyOutThen(home, reading)}.`,
              ),
        home.asksFee
          ? h.p
              .key("fee")
              .class("fee")
              .children(
                h.b.children(
                  facts.fee.value === "month"
                    ? "This advert asks you for a month’s broker’s fee. "
                    : "This advert asks you for half a month’s broker’s fee. ",
                ),
                h.a
                  .attr("href", L.FEE_LAW)
                  .children("In Massachusetts whoever hired the broker pays"),
              )
          : null,
        model.striking && !struck ? strikeOut(h, reading, home) : null,
        h.section
          .key("ways")
          .class("ways")
          .attr("aria-label", "Getting to work")
          .children(
            settings.people.map((person, i) => way(h, reading, home, person, i)),
            together(h, reading, home),
          ),
        advert(h, reading, home),
        h.section
          .key("near")
          .class("near")
          .children(
            h.h3.children("For the same money nearby"),
            h.p
              .class("quiet")
              .children(
                near.same
                  ? `Of ${H.inWords(near.same + 1)} ${H.inWords(place.beds)}-beds within a mile, ${near.cheaper ? `${H.inWords(near.cheaper)} ${near.cheaper === 1 ? "is" : "are"} cheaper` : "this is the cheapest"}.`
                  : `No other ${H.inWords(place.beds)}-bed within a mile has come to you.`,
              ),
            near.rows.length
              ? h.ul
                  .class("rows")
                  .children(
                    near.rows.map((one) =>
                      row(
                        h,
                        one,
                        reading,
                        one.standing ? undefined : whyOut(one, reading),
                      ),
                    ),
                  )
              : null,
          ),
        h.section
          .key("said")
          .class("said")
          .children(
            h.h3.children("What you said"),
            place.said.map(({ who, on, text }, i) => {
              const at = settings.people.findIndex(({ name }) => name === who);
              return h.p
                .key(String(i))
                .class(at ? "b" : "a")
                .children(
                  h.b.children(who),
                  " ",
                  h.q.children(text),
                  h.span.class("on").children(` ${H.dayName(on).slice(0, 3)}`),
                );
            }),
            ThreadCards(h, { key: "threads", props: { item: id } }),
            h.button
              .key("say")
              .class("act")
              .attr("type", "button")
              .on("click", Msg.Asked({ id }))
              .children(symbolSvg(h, "comment", "say-mark"), "Say something"),
          ),
        h.p
          .key("from")
          .class("quiet source")
          .children(
            `${place.agent.name}${place.agent.office ? `, ${place.agent.office}` : ""}, ${place.agent.reach}. ${place.via === "alert" ? "Came by mail alert" : `${place.via} pasted it in`} ${H.dayName(place.came)}, ${H.longDate(place.came)}.`,
          ),
      ),
  ];
}

function strikeOut(h, reading, home) {
  const { model } = reading;
  const offered = H.rulesFor(home).filter((rule) => !reading.rules.includes(rule));
  const also = (rule) =>
    reading.homes.filter(
      (other) => other !== home && other.standing && H.breaks(other, rule),
    );
  return h.section
    .key("strike")
    .class("strike")
    .attr("aria-label", "Why strike it out")
    .children(
      offered.map((rule, i) => {
        const others = also(rule);
        const here = others.filter(({ on }) => on);
        return h.button
          .key(rule)
          .ref(Why.at(String(i)))
          .class("why")
          .attr("type", "button")
          .on("pointerenter", Msg.Tried({ rule }))
          .on("pointerleave", Msg.Tried({ rule: null }))
          .on("focus", Msg.Tried({ rule }))
          .on("blur", Msg.Tried({ rule: null }))
          .on("click", Msg.Struck({ id: home.id, rule }))
          .children(
            h.span.children(H.ruleWords(rule)),
            h.span
              .class("also")
              .children(
                others.length
                  ? `and ${others.length} more${here.length > 2 ? `, ${here.length} in reach` : here.length ? `, ${H.listed(here.map(({ place }) => place.street))} in reach` : ""}`
                  : "only this",
              ),
          );
      }),
      h.form
        .key("words")
        .on("submit", Msg.Struck({ id: home.id, rule: null }), {
          preventDefault: true,
        })
        .children(
          h.input
            .attr("type", "text")
            .attr("name", "why")
            .attr("aria-label", "Another reason")
            .attr("placeholder", "Another reason, just for this one")
            .attr("autocomplete", "off")
            .value(model.words)
            .on("input", ({ value }) => Msg.Worded({ value })),
          h.button
            .ref(Why.at(String(offered.length)))
            .class("act")
            .attr("type", "submit")
            .children("Strike"),
        ),
    );
}

const SCALE = 60;
const legWords = (leg, by) =>
  leg.kind === "ride"
    ? `${lineName(leg.line).replace(/,.*/, "")} to ${leg.to}`
    : leg.kind === "bike"
      ? "by bike"
      : leg.to
        ? `walk to ${leg.to}`
        : by === "foot"
          ? "on foot"
          : "walk";

function way(h, reading, home, person, i) {
  const { settings, fields } = reading;
  const trip = H.tripOf(fields[i], home);
  const others = MODES.filter((by) => by !== person.by)
    .map((by) => [
      by,
      H.tripOf(fieldTo(person.at, by, settings.pace), home)?.total ?? null,
    ])
    .filter(([, m]) => m !== null);
  const over = trip ? trip.total - person.limit : null;
  return h.div
    .key(person.id)
    .class(`way ${i ? "b" : "a"}`)
    .id(`way-${person.id}`)
    .children(
      h.div
        .class("top-line")
        .children(
          h.p
            .class("total")
            .children(
              h.b.children(trip ? String(trip.total) : "90+"),
              h.span.children(` min, ${person.name}`),
              over > 0
                ? h.span.class("over").children(` ${over} over`)
                : over === 0
                  ? h.span.class("over").children(" right at the limit")
                  : null,
            ),
          h.p
            .class("else")
            .children(
              others
                .map(
                  ([by, m]) =>
                    `${m > 90 ? H.hours(m) : m} ${by === "foot" ? "on foot" : `by ${by}`}`,
                )
                .join(", "),
            ),
        ),
      trip
        ? h.div
            .class("strip")
            .attr("aria-hidden", "true")
            .children(
              trip.legs.map((leg, n) =>
                h.i
                  .key(String(n))
                  .class(leg.kind === "ride" ? "leg ride" : "leg")
                  .style({ "--w": `${(leg.minutes / SCALE) * 100}%` })
                  .children(
                    leg.kind === "ride" && leg.minutes > 5
                      ? lineFamily(leg.line)
                      : null,
                  ),
              ),
            )
        : null,
      trip
        ? h.p.class("legs").children(
            trip.legs.flatMap((leg, n) => [
              n ? ", " : null,
              h.span
                .key(String(n))
                .children(
                  h.b.children(leg.minutes.toFixed(1)),
                  ` ${legWords(leg, person.by)}`,
                ),
            ]),
            trip.legs.length > 1
              ? h.span.class("in-all").children(` = ${trip.exact.toFixed(1)}`)
              : null,
          )
        : null,
      trip && person.by === "train"
        ? h.details
            .key("working")
            .class("working")
            .attr("data-lf-open-key", `working-${person.id}`)
            .children(
              h.summary.children("The working"),
              h.ul.children(
                trip.legs.map((leg, n) =>
                  h.li
                    .key(String(n))
                    .children(
                      leg.kind === "ride"
                        ? `${lineName(leg.line)}, ${leg.from} to ${leg.to}: ${leg.riding.toFixed(1)} riding, ${leg.wait.toFixed(1)} waiting (one every ${leg.gap.toFixed(1)}), 2 in and out of the stations.`
                        : `Walk ${leg.minutes.toFixed(1)}${leg.to ? ` to ${leg.to}` : ""}.`,
                    ),
                ),
              ),
              h.p.children(
                "Scheduled times on a weekday, 8 to 9 am, trains and the Silver Line only. No other buses. A walk is measured round water and over bridges, with a fifth added for corners, at",
              ),
              h.div
                .class("pace")
                .attr("role", "group")
                .attr("aria-label", "Walking pace")
                .children(
                  PACES.map((pace) =>
                    h.button
                      .key(String(pace))
                      .attr("type", "button")
                      .attr("aria-pressed", String(pace === settings.pace))
                      .on("click", Msg.Set({ person: "pace", change: { pace } }))
                      .children(String(pace)),
                  ),
                  h.span.children(" minutes a mile"),
                ),
            )
        : null,
    );
}

function together(h, reading, home) {
  const { settings, fields } = reading;
  if (home.week === null) return null;
  const [one, two] = fields.map((field) => H.tripOf(field, home));
  const both = settings.people[0].days.filter((day) =>
    settings.people[1].days.includes(day),
  );
  const first = one.legs.find(({ kind }) => kind === "ride");
  const second = two.legs.find(({ kind }) => kind === "ride");
  let shared = "";
  if (
    first &&
    second &&
    first.from === second.from &&
    first.line === second.line &&
    both.length
  ) {
    const track = (trip) =>
      trip.steps
        .filter(({ track }) => track !== undefined)
        .map(({ ends }) => ends[1].join());
    const [a, b] = [track(one), track(two)];
    if (a[0] === b[0])
      shared = ` You’d ride out together ${both.length === 5 ? "every day" : both.map((d) => DAY[d]).join(", ")}.`;
  }
  return h.p
    .class("week")
    .children(
      h.b.children(H.hours(home.week)),
      ` a week between you, there and back.${shared}`,
    );
}

const askedOf = (key) => H.FACTS[key]?.name.toLowerCase() ?? key;

function advert(h, reading, home) {
  const { model } = reading;
  const { place, facts, asks, id } = home;
  const editor = (key) => {
    const fact = facts[key];
    const now =
      fact && !fact.guess
        ? H.FACTS[key].values.find((v) => v === fact.value.split(":")[0])
        : null;
    return h.span
      .key(`edit-${key}`)
      .class("edit")
      .attr("role", "group")
      .attr("aria-label", H.FACTS[key].name)
      .children(
        H.FACTS[key].values.map((value) =>
          h.button
            .key(value)
            .attr("type", "button")
            .attr("aria-pressed", String(now === value))
            .on("click", Msg.Fixed({ id, key, value }))
            .children(H.say(key, value).replace(", you pay", "")),
        ),
        h.button
          .key("unsaid")
          .attr("type", "button")
          .attr("aria-pressed", String(!fact))
          .on("click", Msg.Fixed({ id, key, value: "unsaid" }))
          .children("It doesn’t say"),
      );
  };
  const claim = facts.walk && walkClaim(reading, home);
  const read = model.reading;
  // A question just answered here stays where it is until another is opened.
  const answered = read?.startsWith("ask:") ? read.slice(4) : null;
  const asked = Object.keys(H.FACTS).filter(
    (key) =>
      asks.includes(key) ||
      key === answered ||
      (facts[key]?.from === "you" && !place.ad.some((part) => part.key === key)),
  );
  const before = L.askedBefore(home, reading.told);
  const readPart = read?.startsWith("ad:") ? read.slice(3) : null;
  return h.section
    .key("advert")
    .class("advert")
    .children(
      asked.length
        ? h.div
            .key("asks")
            .class("asks")
            .children(
              h.h3.children("What it leaves out"),
              h.ul.children(
                asked.map((key) => {
                  const guess = facts[key]?.guess;
                  const open = read === `ask:${key}`;
                  return h.li
                    .key(key)
                    .id(`ask-${key}`)
                    .children(
                      (H.FACTS[key].values.length
                        ? h.button
                            .attr("type", "button")
                            .attr("aria-expanded", String(open))
                            .on("click", Msg.Reading({ key: `ask:${key}` }))
                        : h.p
                      )
                        .class("ask")
                        .children(
                          h.b.children(H.FACTS[key].name),
                          guess
                            ? ` “${facts[key].quote}”. ${lower(H.say(key, facts[key].value)).replace(/^./, (c) => c.toUpperCase())}? Not sure.`
                            : facts[key]
                              ? ` ${H.say(key, facts[key].value)}, as you put it.`
                              : ` ${H.FACTS[key].ask}`,
                          before.includes(key)
                            ? h.span.class("quiet").children(" You’ve asked.")
                            : null,
                        ),
                      open ? editor(key) : null,
                    );
                }),
              ),
            )
        : null,
      place.answer
        ? h.div
            .key("answer")
            .class("answer")
            .children(
              h.h3.children(`${place.agent.name.split(" ")[0]} wrote back`),
              h.blockquote.children(place.answer.text),
              h.p
                .class("quiet")
                .children(
                  `${H.dayName(place.answer.at)}, ${H.clock(H.minutesOf(place.answer.at.slice(11)))}. You asked about ${H.listed((place.asked?.about ?? []).map(askedOf))}.`,
                ),
            )
        : place.asked
          ? h.p
              .key("asked")
              .class("quiet")
              .children(
                `You asked about ${H.listed((place.asked?.about ?? []).map(askedOf))} on ${H.dayName(place.asked.on)}. No answer yet.`,
              )
          : null,
      h.div
        .key("words")
        .class("words")
        .children(
          h.h3.children("The advert"),
          h.p.class("ad").children(
            place.ad.map((part, i) => {
              if (typeof part === "string") return part;
              const { key, text } = part;
              const fact = facts[key];
              const over = fact?.from !== "ad";
              return h.span
                .key(String(i))
                .class(
                  `read${part.guess && fact?.guess ? " guess" : ""}${over ? " over" : ""}`,
                )
                .attr("role", "button")
                .attr("tabindex", "0")
                .onMount(Pressed())
                .attr("aria-expanded", String(readPart === key))
                .on("click", Msg.Reading({ key: `ad:${key}` }))
                .children(
                  text,
                  over && fact && H.FACTS[key]
                    ? h.span.class("now").children(H.say(key, fact.value))
                    : null,
                );
            }),
          ),
          readPart
            ? h.div
                .key("reading")
                .class("reading")
                .children(
                  h.p.children(
                    readPart === "walk" && claim
                      ? claim
                      : facts[readPart]
                        ? [
                            h.b.children(H.say(readPart, facts[readPart].value)),
                            facts[readPart].from === "you"
                              ? ", as you put it"
                              : facts[readPart].from === "answer"
                                ? ", from the agent’s answer"
                                : facts[readPart].guess
                                  ? ", but that’s a guess"
                                  : ", as I read it",
                          ]
                        : "Read as saying nothing.",
                  ),
                  H.FACTS[readPart]?.values.length ? editor(readPart) : null,
                )
            : claim && Math.abs(walkGap(reading, home)) >= 1
              ? h.p.key("claim").class("reading").children(claim)
              : null,
        ),
    );
}

/* A walk the advert claims, against the same walk at the pair's pace: the one either
 * journey starts with, where it is, so that both say the same minutes. */
const claimed = new Map();
function walkTo(reading, home) {
  const [stop] = home.facts.walk.value.split(":");
  for (const field of reading.fields) {
    const leg = H.tripOf(field, home)?.legs[0];
    if (leg?.kind === "foot" && leg.to?.startsWith(stop))
      return { name: leg.to, minutes: leg.minutes };
  }
  const key = `${home.id} ${reading.settings.pace}`;
  if (!claimed.has(key))
    claimed.set(key, H.walkToStop(home, stop, reading.settings.pace));
  return claimed.get(key);
}
const walkGap = (reading, home) =>
  walkTo(reading, home).minutes - Number(home.facts.walk.value.split(":")[1]);
/* What the claim would make of each journey that starts with that walk. */
function walkClaim(reading, home) {
  const { minutes, name } = walkTo(reading, home);
  const says = Number(home.facts.walk.value.split(":")[1]);
  const { settings, fields } = reading;
  if (Math.abs(walkGap(reading, home)) < 1)
    return `It says ${says} minutes to ${name}, which is about right.`;
  const then = settings.people.flatMap((person, i) => {
    const trip = H.tripOf(fields[i], home);
    return person.by === "train" && trip?.legs[0].to === name
      ? [`${person.name} ${wholeMinutes(trip.exact + says - minutes)}`]
      : [];
  });
  return `It says ${says} minutes to ${name}. The map makes it ${minutes.toFixed(1)}.${then.length ? ` At ${says}: ${H.listed(then)}.` : ""}`;
}

// ---- Saturday ------------------------------------------------------------------------

function saturday(h, reading, plan) {
  const { model } = reading;
  const { hunt } = reading;
  const day = H.dayName(hunt.viewing);
  const { stops, left, leftReasons, mail, told } = plan;
  const moving = stops.reduce(
    (sum, { way, afterBlocks }) =>
      sum +
      (way?.minutes ?? 0) +
      (afterBlocks ?? []).reduce((s, b) => s + b.wayTo.minutes + b.wayFrom.minutes, 0),
    0,
  );
  const end = stops.length ? stops.at(-1).at + 25 : 0;
  const wayLine = (way, wait, dest) =>
    `${way.minutes} min ${way.by === "foot" ? "walk" : "by train, 10 of them for Saturday’s longer waits"}${dest ? ` ${dest}` : ""}${wait >= 10 ? `, then ${wait < 60 ? `${wait} min` : H.hours(wait)} to spare` : ""}`;
  return [
    back(h, "home", BACK.home),
    h.div
      .key("sat-wrap")
      .attrs(
        itemMarks("saturday", null, {
          identity: "saturday",
          label: `${day}’s round`,
        }),
      )
      .children(
        h.header
          .key("head")
          .class("place-head")
          .children(
            h.h2.children(`${day}, ${H.longDate(hunt.viewing)}`),
            h.p
              .class("where")
              .children(
                stops.length
                  ? `${plural(stops.length, "place")}, ${H.clock(stops[0].at)} to ${H.clock(end)}${moving ? `, ${moving < 60 ? `${moving} min` : H.hours(moving)} of it getting between them` : ""}${stops.length > 1 ? `, ${H.LOOK} minutes at each` : ""}.`
                  : `Open a place and press “See it ${day}”.`,
              ),
          ),
        stops.length
          ? h.ol
              .key("round")
              .class("round")
              .onMount(Round())
              .children(
                stops.map(({ home, at, way, wait, open, afterBlocks }, i) =>
                  h.li
                    .key(home.id)
                    .attrs(
                      itemMarks(`${home.id}/visit`, null, {
                        identity: `${home.id}/visit`,
                        label: `${home.place.street} on ${day}`,
                      }),
                    )
                    .attr("data-stop", home.id)
                    .children(
                      (afterBlocks ?? []).flatMap((b) => [
                        h.p
                          .key(`to-${b.from}`)
                          .class("between")
                          .children(
                            wayLine(b.wayTo, 0, b.where ? `to ${b.where}` : ""),
                          ),
                        h.div
                          .key(`busy-${b.from}`)
                          .class("visit busy-stop")
                          .children(
                            h.span.class("busy-mark").children("—"),
                            h.span.class("time").children(H.clock(b.from)),
                            h.span.class("busy-label").children(b.label),
                            h.span.class("state").children(`Until ${H.clock(b.to)}`),
                          ),
                        h.p
                          .key(`from-${b.to}`)
                          .class("between")
                          .children(
                            wayLine(
                              b.wayFrom,
                              b.waitAfter,
                              b.where ? `from ${b.where}` : "",
                            ),
                          ),
                      ]),
                      way
                        ? h.p.class("between").children(wayLine(way, wait, ""))
                        : null,
                      h.div.class("visit").children(
                        h.button
                          .ref(Stop.at(home.id))
                          .class("num")
                          .attr("type", "button")
                          .attr(
                            "aria-label",
                            `${home.place.street}, ${i + 1} of ${stops.length}. The up and down arrows move it.`,
                          )
                          .children(String(i + 1)),
                        h.span.class("time").children(H.clock(at)),
                        h.button
                          .class("inline")
                          .attr("type", "button")
                          .on("click", Msg.Opened({ id: home.id }))
                          .on("pointerenter", Msg.Pointed({ id: home.id }))
                          .on("pointerleave", Msg.Pointed({ id: null }))
                          .children(home.place.street),
                        h.span
                          .class(model.refused === home.id ? "state refused" : "state")
                          .children(
                            told[home.id]?.at != null && model.refused !== home.id
                              ? open
                                ? "Told them"
                                : "Asked, no answer yet"
                              : open
                                ? `Open ${home.facts.open.value
                                    .split("-")
                                    .map((t) =>
                                      H.clock(H.minutesOf(t))
                                        .replace(/ [ap]m$/, "")
                                        .replace(":00", ""),
                                    )
                                    .join(" to ")}`
                                : "If they say yes",
                          ),
                        h.button
                          .class("off")
                          .attr("type", "button")
                          .attr("aria-label", `Leave out ${home.place.street}`)
                          .on("click", Msg.Picked({ id: home.id, what: "see" }))
                          .children(symbolSvg(h, "cross", "off-mark")),
                      ),
                    ),
                ),
              )
          : null,
        left.length
          ? h.ul
              .key("left")
              .class("left")
              .children(
                left.map((home) =>
                  h.li.key(home.id).children(
                    h.button
                      .class("inline")
                      .attr("type", "button")
                      .on("click", Msg.Opened({ id: home.id }))
                      .children(home.place.street),
                    " ",
                    leftReasons?.get(home.id) ??
                      (home.facts.open
                        ? `doesn’t fit round the others. It’s open only ${home.facts.open.value
                            .split("-")
                            .map((t) => H.clock(H.minutesOf(t)))
                            .join(" to ")}.`
                        : "doesn’t fit in the day."),
                  ),
                ),
              )
          : null,
        h.div
          .key("sat-actions")
          .class("do read-letters")
          .children(
            mail.length
              ? h.button
                  .key("read")
                  .class("act main")
                  .attr("type", "button")
                  .on("click", Msg.Went({ face: "letters" }))
                  .children(
                    mail.length === 1
                      ? "Read the letter"
                      : `Read the ${H.inWords(mail.length)} letters`,
                  )
              : null,
            h.button
              .key("say-sat")
              .class("act")
              .attr("type", "button")
              .on("click", Msg.Asked({ id: "saturday" }))
              .children(symbolSvg(h, "comment", "say-sat-mark"), "Say something"),
          ),
        h.div
          .key("sat-threads")
          .class("said")
          .children(ThreadCards(h, { key: "threads", props: { item: "saturday" } })),
      ),
  ];
}

// ---- Letters -------------------------------------------------------------------------

function letters(h, reading, plan) {
  const { mail, sent } = plan;
  const wrong = mail.find(({ stale }) => stale.length);
  const silent = mail.find(({ missing }) => missing.length);
  const head = ({ to, by, about }, more) =>
    h.div
      .key("to")
      .class("to")
      .children(
        h.p.children(h.b.children(to), " ", h.span.class("quiet by-way").children(by)),
        h.p.class("quiet").children(`${cap(H.listed(about))}.`),
        more,
      );
  const takeBack = (look) =>
    h.button
      .key("undo")
      .class(look)
      .attr("type", "button")
      .on("click", Msg.Unsent())
      .children(sent.letters.length === 1 ? "Take it back" : "Take them back");
  const handed = ({ to, by, text, about }, i) =>
    h.div
      .key(`${i} ${to}`)
      .class("letter")
      .children(
        head({ to, by, about: about.map(({ says }) => says) }, null),
        h.p.key("words").class("words-of fixed").children(text),
      );
  return [
    back(h, "home", BACK.home),
    h.header
      .key("head")
      .class("place-head")
      .children(
        h.h2.children(
          mail.length
            ? `${cap(H.inWords(mail.length))} ${mail.length === 1 ? "letter" : "letters"} to hand over`
            : sent
              ? "All handed over"
              : "No letters yet",
        ),
        mail.length
          ? h.p
              .class("where")
              .children("Click any letter to edit its wording before handing over.")
          : sent
            ? null
            : h.p
                .class("where")
                .children(
                  `Open a place and press “See it ${H.dayName(reading.hunt.viewing)}” or “Just ask”.`,
                ),
      ),
    mail.length
      ? h.section
          .key("letters")
          .class("letters")
          .children(
            mail.map(({ name, to, by, about, text, written, stale }) =>
              h.div
                .key(name)
                .class(stale.length ? "letter wrong" : "letter")
                .id(`letter-${name.toLowerCase().replace(/[^a-z]+/g, "-")}`)
                .children(
                  head(
                    { to, by, about: about.map(L.summary) },
                    text === written
                      ? null
                      : h.button
                          .key("again")
                          .class("inline")
                          .attr("type", "button")
                          .on("click", Msg.Wrote({ name, text: null, basis: written }))
                          .children("As first written"),
                  ),
                  h.textarea
                    .key("words")
                    .ref(Letter.at(name))
                    .class("words-of")
                    .attr("aria-label", `Letter to ${name}`)
                    .attr("name", `letter-${name}`)
                    .value(text)
                    .on("input", ({ value }) =>
                      Msg.Edited({ name, text: value, basis: written }),
                    )
                    .on("change", ({ value }) =>
                      Msg.Wrote({ name, text: value, basis: written }),
                    ),
                ),
            ),
            h.div
              .key("send")
              .class("send")
              .children(
                wrong
                  ? [
                      h.p
                        .key("wrong")
                        .class("sent")
                        .children(
                          `${wrong.name.split(" ")[0]}’s letter still says ${H.listed(wrong.stale)}.`,
                        ),
                      h.button
                        .key("mend")
                        .class("act")
                        .attr("type", "button")
                        .on("click", Msg.Mend({ name: wrong.name }))
                        .children("Change it"),
                    ]
                  : [
                      h.button
                        .key("go")
                        .class("act main")
                        .attr("type", "button")
                        .on("click", Msg.Sent())
                        .children(
                          `Hand over ${mail.length === 1 ? "this letter" : `these ${H.inWords(mail.length)} letters`}`,
                        ),
                      silent
                        ? h.p
                            .key("silent")
                            .children(
                              `${silent.name.split(" ")[0]}’s letter doesn’t say ${H.listed(silent.missing)}.`,
                            )
                        : null,
                    ],
              ),
          )
      : null,
    sent
      ? h.section
          .key("sent")
          .class("letters handed")
          .children(
            h.div
              .key("bar")
              .class("handed-bar")
              .children(
                h.h3.children(mail.length ? "Handed over before" : "As you wrote them"),
                mail.length ? takeBack("inline") : null,
              ),
            sent.letters.map(handed),
            sent.earlier?.length
              ? h.details
                  .key("earlier")
                  .class("folded")
                  .attr("data-lf-open-key", "earlier")
                  .children(
                    h.summary.children(`Earlier, ${sent.earlier.length}`),
                    sent.earlier.map(handed),
                  )
              : null,
            // Where the hand-over button stood, so that a press at the foot is answered there.
            mail.length
              ? null
              : h.div
                  .key("done")
                  .class("send")
                  .children(
                    h.p
                      .class("sent")
                      .attr("role", "status")
                      .children(
                        `Handed over: ${plural(sent.letters.length, "letter")}`,
                      ),
                    takeBack("act"),
                  ),
          )
      : null,
  ];
}

// ---- Side by side --------------------------------------------------------------------

function sideBySide(h, reading) {
  const { settings } = reading;
  const homes = reading.held.map((id) => reading.by.get(id)).filter(Boolean);
  const least = (values) => {
    const known = values.filter((v) => v !== null);
    const low = Math.min(...known);
    return known.some((v) => v !== low) ? low : null;
  };
  const numbers = (name, pick, show, cls = "") => {
    const values = homes.map(pick);
    const best = least(values);
    return [
      name,
      values.map((v, i) => [
        v === null ? "—" : show(v, homes[i]),
        v === best ? "best" : "",
      ]),
      cls,
    ];
  };
  const fact = (key) => [
    H.FACTS[key].name,
    homes.map(({ facts }) =>
      facts[key]
        ? facts[key].guess
          ? ["Unclear", "guess"]
          : [shortFact(key, facts[key]), ""]
        : ["Doesn’t say", "unsaid"],
    ),
    "",
  ];
  const rows = [
    [
      "All in",
      homes.map(({ cost }) => [
        `${money(cost.total)}${cost.open.length ? ` + ${H.listed(cost.open)}` : ""}`,
        !homes.some((home) => home.cost.open.length) &&
        cost.total === least(homes.map((home) => home.cost.total))
          ? "best"
          : "",
      ]),
      "cost",
    ],
    ...settings.people.map((person, idx) =>
      numbers(
        person.name,
        ({ minutes }) => minutes[idx],
        (m, home) => {
          if (person.by !== "bike") return `${m} min`;
          const winter =
            H.tripOf(fieldTo(person.at, "train", settings.pace), home)?.total ?? null;
          return winter ? `${m} min (${winter} train)` : `${m} min`;
        },
        idx ? "b" : "a",
      ),
    ),
    numbers("A week between you", ({ week }) => week, H.hours),
    (reading.hunt.upfrontCap || homes.some(({ facts }) => facts.upfront)) && [
      "To move in",
      homes.map(({ place, facts, upfrontOver }) =>
        facts.upfront
          ? [
              `${money(place.rent * Number(facts.upfront.value))}${upfrontOver > 0 ? " (over cap)" : ""}`,
              upfrontOver > 0 ? "guess" : "",
            ]
          : ["Doesn’t say", "unsaid"],
      ),
      "",
    ],
    ["Bedrooms", homes.map(({ place }) => [String(place.beds), ""]), ""],
    reading.hunt.needDoors && fact("rooms"),
    ...["size", "floor", "lift", "faces", "heat", "laundry", "cat", "from"].map(fact),
    homes.some(({ asksFee }) => asksFee) && [
      "Broker’s fee",
      homes.map(({ facts, asksFee }) => [
        asksFee ? shortFact("fee", facts.fee) : "Doesn’t ask",
        "",
      ]),
      "",
    ],
  ].filter(Boolean);
  return [
    back(h, "home", BACK.home),
    homes.length < 2
      ? h.p
          .key("none")
          .class("where")
          .children(
            homes.length
              ? "One place so far. Press “Compare” on another."
              : "Press “Compare” on two or three places.",
          )
      : null,
    homes.length
      ? h.div
          .key("table")
          .class("beside")
          .style({ "--n": String(homes.length) })
          .children(
            h.table.children(
              h.thead.children(
                h.tr.children(
                  h.td,
                  homes.map((home) =>
                    h.th
                      .key(home.id)
                      .attr("scope", "col")
                      .children(
                        h.button
                          .class("inline")
                          .attr("type", "button")
                          .on("click", Msg.Opened({ id: home.id }))
                          .on("pointerenter", Msg.Pointed({ id: home.id }))
                          .on("pointerleave", Msg.Pointed({ id: null }))
                          .children(home.place.street),
                        h.button
                          .class("off")
                          .attr("type", "button")
                          .attr("aria-label", `Take ${home.place.street} away`)
                          .on("click", Msg.Held({ id: home.id }))
                          .children(symbolSvg(h, "cross", "off-mark")),
                      ),
                  ),
                ),
              ),
              h.tbody.children(
                rows.map(([name, cells, cls]) =>
                  h.tr
                    .key(name)
                    .class(cls)
                    .children(
                      h.th.attr("scope", "row").children(name),
                      cells.map(([words, mark], i) =>
                        h.td.key(homes[i].id).class(mark).children(words),
                      ),
                    ),
                ),
                h.tr
                  .key("see")
                  .class("see")
                  .children(
                    h.td,
                    homes.map((home) =>
                      h.td.key(home.id).children(
                        home.gone
                          ? "Let"
                          : h.button
                              .class(home.pick === "see" ? "act on" : "act")
                              .attr("type", "button")
                              .attr("disabled", !home.standing ? "" : undefined)
                              .attr("aria-pressed", String(home.pick === "see"))
                              .on("click", Msg.Picked({ id: home.id, what: "see" }))
                              .children(H.dayName(reading.hunt.viewing)),
                      ),
                    ),
                  ),
              ),
            ),
          )
      : null,
  ];
}
const shortFact = (key, { value }) =>
  H.say(key, value)
    .replace(
      /^(Heat |Faces the |Laundry |Free from |No |Cats )/,
      (lead) =>
        ({
          "Faces the ": "",
          "Free from ": "",
          "Laundry ": "",
          "Heat ": "",
          "Cats ": "",
          "No ": "No ",
        })[lead],
    )
    .replace(/^./, (c) => c.toUpperCase())
    .replace(/, you pay$/, "")
    .replace(/ floor$/, "")
    .replace(/ heat$/, "")
    .replace(" broker’s fee", "")
    .replace("No cats", "No")
    .replace("No laundry", "None")
    .replace("No elevator", "No")
    .replace(/^Elevator$/, "Yes")
    .replace(/^Heat pump \/ mini-splits$/, "Heat pump")
    .replace(/^Separate room with door$/, "Separate")
    .replace(/^Small second room — check desk & door$/, "Small — check")
    .replace(/^Interior room, sliding door$/, "Sliding door")
    .replace(/^Walk-through bedroom$/, "Walk-through")
    .replace(/^A month’s fee$/, "Asks a month")
    .replace(/^Half a month’s fee$/, "Asks half a month");

// ---- The foot ------------------------------------------------------------------------

function foot(h, reading, plan, face, seat) {
  const day = H.dayName(reading.hunt.viewing);
  const tab = (to, words, n) =>
    h.button
      .key(to)
      .class("tab")
      .attr("type", "button")
      .attr("aria-current", face === to ? "page" : undefined)
      .on("click", Msg.Went({ face: face === to ? "home" : to }))
      .children(words, " ", h.b.class(n ? "" : "none").children(String(n)));
  return h.footer
    .key("foot")
    .class("foot")
    .onMount(Reloaded())
    .children(
      tab("saturday", day, plan.stops.length),
      tab("letters", "Letters", plan.mail.length),
      tab("beside", "Compare", reading.held.length),
      seat ? drawSource(h, seat) : null,
    );
}

export default defineWidget("lf-flat-hunt", Hunt, {
  says: () => "Between two jobs",
});
