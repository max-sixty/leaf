/* lf-low-water: a year of low water at the places she takes children, and the days worth
 * going. The drawing and the hands on it are the stage's (../stage.js, ../strip.js); what
 * a day comes to is the model's (../shore.js). This holds what she has chosen, records
 * what she decides, and draws the words.
 *
 * Her rules, corrections, holds and notes are verbs, so they outlast the tab and Undo
 * takes each back. The place and day she is looking at are this tab's (`kept`). A drag
 * shows at each move from the Model (`trial`) and is recorded once, as the hand lets go. */
import { Atom, Command, Html, Schema, UiAtom, UiSchema } from "/vendor/effect-ui.js";
import {
  datumMarks,
  defineWidget,
  drawRoot,
  drawSource,
  InputReading,
  Kept,
  RecordAction,
  widgetProps,
  WidgetReveal,
  withKeys,
} from "/runtime/effect-widget.js";
import { OpenThread, readThreads } from "/runtime/threads.js";
import { readWork } from "/runtime/widget-api.js";
import { iconSvg } from "/runtime/lib/icon-paths.js";
import {
  clockOf,
  dateOf,
  dayKey,
  feet,
  fromLocal,
  lengthOf,
  local,
  MINUTE,
  MONTHS,
  spanOf,
  timeOf,
} from "../clock.js";
import { derive, open, spell } from "../look.js";
import {
  callingOff,
  dayWords,
  entry,
  letter,
  list,
  kept,
  look,
  lookHeld,
  OPENING,
  RANGE,
  reaches,
  readers,
  rulesWords,
  seaWords,
  seasonalImpact,
  settle,
  skippedByDrive,
  staleTimes,
  weatherWords,
  whyNot,
} from "../shore.js";
import { makeStage } from "../stage.js";
import { CLOCK } from "../strip.js";

const Height = Schema.Union([Schema.String, Schema.Number]);
const Msg = UiSchema.TaggedEnum({
  Chose: { id: Schema.String },
  Stepped: { by: Schema.Number },
  Went: { place: Schema.String },
  For: { who: Schema.String },
  Pulled: { to: Height, done: Schema.Boolean },
  Nudged: { by: Schema.Number },
  Hours: {
    which: Schema.String,
    edge: Schema.Number,
    to: Schema.Number,
    done: Schema.Boolean,
  },
  Lasted: { by: Schema.Number },
  Waved: { by: Schema.Number },
  Dropped: {},
  Read: { ledge: Schema.String },
  Corrected: { by: Schema.Number },
  // `search`: by the rules she has now, in place of those it was held by.
  Held: {
    id: Schema.String,
    on: Schema.Boolean,
    search: Schema.optional(Schema.Boolean),
  },
  Typed: { text: Schema.String },
  Rested: {},
  Rewrote: {},
  Sent: {},
  Reopened: {},
  Opened: { thread: Schema.String },
  Travelled: { id: Schema.Number, key: Schema.String },
});
const Rules = Schema.Struct({
  height: Height,
  who: Schema.String,
  free: Schema.Array(Schema.Number),
  school: Schema.Array(Schema.Number),
  class: Schema.Array(Schema.Number),
  minutes: Schema.Number,
  classMinutes: Schema.optional(Schema.Number),
  waves: Schema.Record(Schema.String, Schema.Number),
});
const Model = Schema.Struct({
  place: Schema.String,
  chosen: Schema.NullOr(Schema.String),
  trial: Schema.NullOr(Rules),
  read: Schema.NullOr(Schema.String),
  typed: Schema.Record(Schema.String, Schema.String),
  again: Schema.NullOr(Schema.String),
  shown: Schema.NullOr(
    Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Schema.String) }),
  ),
});

/* Open threads anchored to this widget, with whether each asks the user something. */
const ShoreThreads = UiAtom.family(
  Atom.family((id) =>
    Atom.make((get) => {
      const asking = new Set(
        readWork(get)
          .work.questions.flat()
          .map((item) => item.thread)
          .filter(Boolean),
      );
      return JSON.stringify(
        readThreads(get)
          .threads.filter(({ anchor, resolved }) => !resolved && anchor?.element === id)
          .map((t) => ({
            id: t.id,
            title: t.title ?? "",
            datum: t.anchor?.datum ?? "",
            agent:
              [...t.msgs].reverse().find((m) => m.author === "agent")?.agent ??
              "Claude",
            asking: asking.has(t.id),
            unread: Object.keys(t.unread ?? {}).length > 0,
            count: t.msgs.length,
          })),
      );
    }),
  ),
  { name: "LowWater.threads" },
);

const readShoreThreads = (h) => {
  try {
    return JSON.parse(h.reads.talked || "[]");
  } catch {
    return [];
  }
};
const threadOn = (threads, datum) => threads.find((t) => t.datum === datum) ?? null;

const Stage = makeStage(Msg);
const Flag = Html.ref("lf-low-water/Flag", "button");

// ---- What she has recorded -------------------------------------------------------------

const units = (props, verb) =>
  Object.fromEntries(
    Object.entries(props.state?.[verb]?.units ?? {})
      .filter(([, unit]) => unit.detail)
      .map(([key, unit]) => [key, unit.detail]),
  );
const rulesOf = (props) => {
  const said = props.state?.rule?.detail;
  if (!said?.waves) return OPENING;
  const { says, ...rules } = said;
  return rules;
};
const correctionsOf = (props) =>
  Object.fromEntries(
    Object.entries(units(props, "correct")).map(([k, { ft }]) => [k, ft]),
  );

const lookOf = (props, model) =>
  spell({
    place: model.place,
    rules: model.trial ?? rulesOf(props),
    corrections: correctionsOf(props),
    chosen: model.chosen,
    pressed: Object.fromEntries(
      Object.entries(units(props, "hold")).map(([k, { held, rules }]) => [
        k,
        { held, rules },
      ]),
    ),
  });
const sceneOf = (props, model) => {
  const shore = props.shore?.value;
  if (!shore) return null;
  open(shore);
  return derive(lookOf(props, model));
};

const live = (props, verb) => !props.exhibit && Boolean(props.state?.[verb]?.available);

/** What stands in the note's field: her words, or the page's from the day. */
const noteOf = (props, model, scene) => {
  const { known, chosen, held } = scene;
  const day = chosen.low.id;
  const last = units(props, "send")[day] ?? null;
  // They expect her on a day whose note has gone out, or that they have answered about.
  // Once she lets it go, or conditions break it while held, what is there to write is
  // that it is off.
  const expected = last !== null || day === known.asked;
  const broken = !chosen.arrive || Boolean(chosen.why);
  const off = expected && (!held.has(day) || broken);
  // The two are written apart, so that neither's words stand in for the other's.
  const id = off ? `${day}/off` : day;
  const to = off
    ? (last?.to ??
      known.shore.families
        .filter(({ answer }) => answer !== "no")
        .map(({ who }) => who))
    : readers(known, chosen);
  const sent = last && Boolean(last.off) === off ? last.text : null;
  const saved = units(props, "letter")[id]?.text || null;
  const words = off
    ? callingOff(known, chosen, to)
    : chosen.arrive
      ? letter(known, chosen, held.get(day))
      : "";
  return {
    day,
    id,
    off,
    to,
    sent,
    words,
    text: model.typed[id] ?? saved ?? sent ?? words,
  };
};

/** Whether people have been told of a day and not that it is off. */
const told = (props, { known }, day) => {
  const last = units(props, "send")[day];
  return last ? !last.off : day === known.asked;
};

const keep = ($, name, value) =>
  Kept.set({ id: $.props.id ?? "", name, scope: $.props.scope }, value);
const record = ($, verb, detail, says) =>
  $.run(RecordAction.make({ verb, detail, says }).pipe(Command.asNoop));

/* Her rules as a hand has them, or as it leaves them. The day in view stays in view
 * whatever becomes of it, so that she sees it open and shut. */
const setRules = ($, rules, done, more = {}) => {
  const chosen = sceneOf($.props, $.model).chosen.low.id;
  if (!done) return $.evolve({ ...more, chosen, trial: rules });
  const next = $.evolve({ ...more, chosen, trial: null }).run(
    keep($, "at", { place: $.model.place, id: chosen }),
  );
  if (JSON.stringify(rulesOf($.props)) === JSON.stringify(rules)) return next;
  const scene = sceneOf($.props, { ...$.model, trial: rules });
  return record(
    next,
    "rule",
    { says: rulesWords(scene.all.places), ...rules },
    "Changed what counts",
  );
};
const pull = ($, to, done) => {
  const rules = $.model.trial ?? rulesOf($.props);
  return setRules($, { ...rules, height: to }, done, {
    read: typeof to === "string" ? to : null,
  });
};
const choose = ($, place, id, more = {}) =>
  $.evolve({ ...more, place, chosen: id }).run(keep($, "at", { place, id }));

/* What a hold records of a day, by the rules it is held by. */
const holding = (scene, view) => ({
  held: true,
  says: `Hold ${wordsForDay(scene, view)}${view.by.rules.who === "class" ? ", with the class" : ""}`,
  entry: view.arrive ? entry(scene.known, view) : [],
  rules: kept(view.by.rules),
});
const wordsForDay = (scene, view) =>
  `${scene.settled.place.name}, ${dateOf(view.turn)} ${local(view.turn).year}`;

const LowWater = Html.component({
  name: "lf-low-water",
  props: Schema.Struct({ ...widgetProps, shore: Schema.optional(InputReading()) }),
  model: Model,
  message: Msg,
  reads: {
    talked: { provider: ShoreThreads, select: (_model, props) => props.id ?? "" },
    reveal: {
      provider: WidgetReveal,
      optional: true,
      onChange: (trip) => (trip ? Msg.Travelled(trip) : undefined),
      report: (model) => model.shown,
    },
  },
}).make({
  init: ({ props }) => ({
    place: props.kept?.at?.place ?? props.attrs?.place ?? "natural-bridges",
    chosen: props.kept?.at?.id ?? null,
    trial: null,
    read: null,
    typed: props.kept?.typed ?? {},
    again: null,
    shown: null,
  }),
  update: {
    Chose: ($, { id }) => choose($, id.split("/")[0], id),
    Stepped: ($, { by }) => {
      const scene = sceneOf($.props, $.model);
      const stops = scene.good;
      if (!stops.length) return $;
      const here = scene.chosen.low.ms;
      const next =
        by > 0
          ? stops.find(({ low }) => low.ms > here)
          : stops.findLast(({ low }) => low.ms < here);
      return next ? choose($, $.model.place, next.low.id) : $;
    },
    Went: ($, { place }) => {
      const scene = sceneOf($.props, $.model);
      return choose($, place, sameDay(scene, place).id, { read: null });
    },
    For: ($, { who }) => setRules($, { ...rulesOf($.props), who }, true),
    Pulled: ($, { to, done }) => pull($, to, done),
    Nudged: ($, { by }) => {
      const { settled } = sceneOf($.props, $.model);
      const to = Math.min(
        RANGE.high,
        Math.max(RANGE.low, Math.round((settled.height + by) * 10) / 10),
      );
      const ledge = settled.ledges.find(({ id, ft }) => id !== "path" && ft === to);
      return pull($, ledge ? ledge.id : to, true);
    },
    Hours: ($, { which, edge, to, done }) => {
      const rules = $.model.trial ?? rulesOf($.props);
      const hours = [...rules[which]];
      hours[edge] = edge ? Math.max(to, hours[0] + 30) : Math.min(to, hours[1] - 30);
      return setRules($, { ...rules, [which]: hours }, done);
    },
    Lasted: ($, { by }) => {
      const scene = sceneOf($.props, $.model);
      const rules = rulesOf($.props);
      if (rules.who === "class") {
        const cur =
          rules.classMinutes ?? scene.known.shore.class.minutes ?? rules.minutes;
        return setRules(
          $,
          { ...rules, classMinutes: Math.min(240, Math.max(15, cur + by)) },
          true,
        );
      }
      return setRules(
        $,
        { ...rules, minutes: Math.min(240, Math.max(15, rules.minutes + by)) },
        true,
      );
    },
    Waved: ($, { by }) => {
      const { settled } = sceneOf($.props, $.model);
      const rules = rulesOf($.props);
      const waves = Math.min(12, Math.max(1, settled.waves + by));
      return setRules(
        $,
        { ...rules, waves: { ...rules.waves, [settled.place.id]: waves } },
        true,
      );
    },
    Dropped: ($) => $.evolve({ trial: null }),
    Read: ($, { ledge }) =>
      ledge === "path" ? $.evolve({ read: "path" }) : pull($, ledge, true),
    Corrected: ($, { by }) => {
      const { settled, chosen } = sceneOf($.props, $.model);
      const ledge = readLedge($.model, settled, chosen);
      const ft = Math.round((ledge.ft + by) * 10) / 10;
      const key = `${settled.place.id}/${ledge.id}`;
      return record(
        $,
        "correct",
        {
          ledge: key,
          ft,
          says: `${ledge.name} at ${settled.place.name} stand at ${feet(ft)}, not the ${feet(ledge.read ?? ledge.ft)} read from the notes`,
        },
        `Made ${ledge.name.toLowerCase()} ${feet(ft)}`,
      );
    },
    Held: ($, { id, on, search }) => {
      const scene = derive(
        lookOf($.props, { ...$.model, place: id.split("/")[0], chosen: id }),
      );
      const { chosen } = scene;
      const view = search ? (chosen.search ?? chosen) : chosen;
      return record(
        $,
        "hold",
        {
          day: id,
          ...(on
            ? holding(scene, view)
            : {
                held: false,
                says: `Let go of ${wordsForDay(scene, view)}${told($.props, scene, id) ? ", which people have been told of" : ""}`,
                entry: [],
              }),
        },
        `${on ? "Held" : "Let go of"} ${dateOf(view.turn)}`,
      );
    },
    Typed: ($, { text }) => {
      const { id } = noteOf($.props, $.model, sceneOf($.props, $.model));
      const typed = { ...$.model.typed, [id]: text };
      return $.evolve({ typed }).run(keep($, "typed", typed));
    },
    Rested: ($) => {
      const scene = sceneOf($.props, $.model);
      const { id, text } = noteOf($.props, $.model, scene);
      const saved = units($.props, "letter")[id]?.text;
      return $.model.typed[id] === undefined ||
        saved === text ||
        !live($.props, "letter")
        ? $
        : record($, "letter", { day: id, text }, "Changed the note");
    },
    Rewrote: ($) => {
      const scene = sceneOf($.props, $.model);
      const { id, words } = noteOf($.props, $.model, scene);
      const typed = { ...$.model.typed, [id]: words };
      return record(
        $.evolve({ typed }).run(keep($, "typed", typed)),
        "letter",
        {
          day: id,
          text: words,
        },
        "Wrote the note again",
      );
    },
    Sent: ($) => {
      const scene = sceneOf($.props, $.model);
      const { day, off, to, text } = noteOf($.props, $.model, scene);
      // Asking people along to a day holds it.
      const next =
        off || scene.held.has(day)
          ? $.evolve({ again: null })
          : record(
              $.evolve({ again: null }),
              "hold",
              { day, ...holding(scene, scene.chosen) },
              `Held ${dateOf(scene.chosen.turn)}`,
            );
      return record(
        next,
        "send",
        {
          day,
          off,
          says: `Send this note ${off ? "calling off" : "about"} ${wordsForDay(scene, scene.chosen)}`,
          to,
          text,
        },
        off ? "Handed over the calling-off" : "Handed over the note",
      );
    },
    Reopened: ($) =>
      $.evolve({ again: noteOf($.props, $.model, sceneOf($.props, $.model)).id }),
    Opened: ($, { thread }) => $.run(OpenThread.make({ thread }).pipe(Command.asNoop)),
    Travelled: ($, { id, key }) => {
      const scene = sceneOf($.props, $.model);
      const [place, part] = key.split("/");
      if (place === "family") return $.evolve({ shown: () => ({ id, at: key }) });
      if (place === "place") {
        const target = scene?.known.place(part);
        if (!target) return $.evolve({ shown: () => ({ id, at: null }) });
        return choose($, part, sameDay(scene, part).id, {
          read: null,
          shown: () => ({ id, at: key }),
        });
      }
      const there = scene?.known.place(place);
      if (!there) return $.evolve({ shown: () => ({ id, at: null }) });
      if (there.ledges.some((ledge) => ledge.id === part))
        return $.evolve({
          place,
          chosen: null,
          read: part,
          shown: () => ({ id, at: key }),
        });
      if (!there.lows.some((low) => low.id === key))
        return $.evolve({ shown: () => ({ id, at: null }) });
      return choose($, place, key, { shown: () => ({ id, at: key }) });
    },
  },
  view: (h, model) => {
    const scene = sceneOf(h.props, model);
    if (!scene)
      return drawRoot(h, (root) =>
        root.children((h.props.children ?? []).map((child) => drawSource(h, child))),
      );
    const step = (id, title, keys, by) => ({
      id: `shore.${id}`,
      title,
      keys,
      repeat: true,
      message: Msg.Stepped({ by }),
    });
    const press = holdRow(h, scene);
    return withKeys(
      h,
      {
        title: "Along the coast",
        at: "host",
        rows: [
          step("next", "Next good day", ["ArrowRight"], 1),
          step("previous", "Good day before", ["ArrowLeft"], -1),
          {
            id: "shore.lower",
            title: "Count only lower water",
            keys: ["ArrowDown"],
            repeat: true,
            message: Msg.Nudged({ by: -0.1 }),
          },
          {
            id: "shore.higher",
            title: "Count higher water",
            keys: ["ArrowUp"],
            repeat: true,
            message: Msg.Nudged({ by: 0.1 }),
          },
          press,
        ],
      },
      (keys) =>
        drawRoot(h, (root) =>
          root
            .attr("data-look", lookOf(h.props, model))
            .attr("tabindex", "-1")
            .onMount(Stage())
            .children(
              answer(h, model, scene, keys),
              strip(h, model, scene),
              bench(h, model, scene),
              year(h, model, scene),
              papers(h, model, scene),
            ),
        ),
    );
  },
});

/* What her calendar has for a held day: the entry as she held it, or as the agent wrote it
 * by the rules she started from. */
const booked = (h, scene, hold, low) => {
  const pressed = units(h.props, "hold")[hold.id];
  if (pressed?.entry?.length) return pressed.entry;
  const { known } = scene;
  const view = lookHeld(
    known,
    settle(known, OPENING, {}).at(hold.id.split("/")[0]),
    low,
    hold,
  );
  return view.arrive ? entry(known, view) : [];
};

const canHold = (scene) =>
  Boolean(scene.chosen.arrive) && scene.chosen.off > scene.known.now;
function holdRow(h, scene) {
  const { low } = scene.chosen;
  const on = scene.held.has(low.id);
  return {
    id: "shore.hold",
    title: on ? "Let the day go" : "Hold the day",
    keys: ["h"],
    when: live(h.props, "hold") && (on || canHold(scene)),
    message: Msg.Held({ id: low.id, on: !on }),
  };
}

// ---- The answer: the day, and what to know about it --------------------------------------

function answer(h, model, scene, keys) {
  const { off, sent } = noteOf(h.props, model, scene);
  const { known, settled, chosen, good, held } = scene;
  const { place } = settled;
  const past = chosen.turn < known.now && !(chosen.off > known.now);
  const trip = known.trips.get(chosen.low.id);
  const on = held.has(chosen.low.id);
  const span = chosen.arrive ? spanOf(chosen.arrive, chosen.off) : null;
  const more = dayWords(known, chosen);
  const lead = past ? null : seaWords(known, place, chosen);
  const words = trip
    ? `“${trip}”`
    : past
      ? "Gone by."
      : chosen.arrive
        ? weatherWords(known, place, chosen)
        : whyNot(chosen);
  const threads = readShoreThreads(h);
  const hold = held.get(chosen.low.id);
  const cue =
    threads.find(
      (t) =>
        t.asking &&
        (t.datum === chosen.low.id ||
          (chosen.why === "path" && t.datum === `${place.id}/path`) ||
          (chosen.low.id === known.asked && t.datum.startsWith("family/"))),
    ) ??
    threadOn(threads, chosen.low.id) ??
    (hold?.moved ? threadOn(threads, hold.moved.from) : null) ??
    (chosen.by.rules.who === "class" ? threadOn(threads, `place/${place.id}`) : null);
  const permitNote =
    chosen.by.rules.who === "class" && place.permit ? ` ${place.permit}` : "";
  const can = live(h.props, "hold") && (on || canHold(scene));
  const arrow = (id, by, label, icon) =>
    keys
      .control(
        h.button
          .key(id)
          .class("arrow")
          .attr("type", "button")
          .attr("aria-label", label)
          .attr(
            "aria-disabled",
            String(
              !(by > 0
                ? good.some(({ low }) => low.ms > chosen.low.ms)
                : good.some(({ low }) => low.ms < chosen.low.ms)),
            ),
          )
          .on("click", Msg.Stepped({ by })),
        id,
      )
      .children(iconSvg(h, icon, "arrow-mark"));
  return h.header
    .key("answer")
    .class("answer")
    .children(
      h.div
        .key("words")
        .class("words")
        .children(
          h.div
            .class("line")
            .attr("aria-live", "polite")
            .children(
              h.h2.class("date").children(dateOf(chosen.turn)),
              h.p
                .class("span")
                .children(
                  `${span ?? `low at ${timeOf(chosen.turn)}, ${feet(chosen.low.v)}`}, ${place.name}`,
                ),
            ),
          h.p.class("about").children(
            lead?.words
              ? h.b.class(lead.alarm ? "sea alarm" : "sea").children(lead.words)
              : null,
            more ? ` ${more}. ` : " ",
            words,
            permitNote,
            cue ? " " : null,
            cue?.asking ? h.b.class("asked-by").children(`${cue.agent} asked: `) : null,
            cue
              ? h.button
                  .key(`cue-${cue.id}`)
                  .attr("type", "button")
                  .class(`text thread-cue${cue.asking ? " asking" : ""}`)
                  .on("click", Msg.Opened({ thread: cue.id }))
                  .children(
                    cue.title || (cue.asking ? "Open question" : "Read exchange"),
                  )
              : null,
            cue && !cue.title?.endsWith("?") ? "." : null,
          ),
        ),
      h.div
        .key("press")
        .class("press")
        .children(
          arrow("shore.previous", -1, "Good day before", "previous"),
          arrow("shore.next", 1, "Next good day", "next"),
          keys
            .control(
              h.button
                .key("hold")
                .class(`seal${on ? " on" : ""}${can ? "" : " none"}`)
                .attr("type", "button")
                .attr("aria-pressed", String(on))
                .attr("aria-disabled", String(!can))
                .on("click", Msg.Held({ id: chosen.low.id, on: !on })),
              "shore.hold",
            )
            .children(on ? "Held" : chosen.why ? "Hold anyway" : "Hold"),
        ),
      h.a
        .key("to-note")
        .class(
          !past && (off || (chosen.arrive && (on || chosen.ok)))
            ? "to-note"
            : "to-note none",
        )
        .attr("href", "#families-note")
        .children(
          off
            ? sent !== null
              ? "Called off"
              : "Tell them it’s off"
            : sent !== null
              ? "Note handed over"
              : chosen.by.rules.who === "class"
                ? "Note to the parents"
                : "Note to the families",
        ),
      coast(h, scene),
    );
}

// ---- The coast -------------------------------------------------------------------------

/* The shore from Point Reyes to Monterey, turned to lie along the page: north to the left,
 * land above. */
const TURN = 1.147;
const EAST = Math.cos((37.3 * Math.PI) / 180);
const onCoast = (lng, lat) => {
  const x = (lng + 122.4) * EAST;
  const y = lat - 37.3;
  return [
    x * Math.cos(TURN) - y * Math.sin(TURN),
    -(x * Math.sin(TURN) + y * Math.cos(TURN)),
  ];
};
const MAP = { width: 560, height: 66 };
let mapped = null;
function mapOf({ coast: points, places }) {
  if (mapped?.points === points) return mapped;
  const ends = places.map(({ lng, lat }) => onCoast(lng, lat));
  const from = Math.min(...ends.map(([x]) => x)) - 0.15;
  const to = Math.max(...ends.map(([x]) => x)) + 0.15;
  const k = MAP.width / (to - from);
  const mid = ends.reduce((sum, [, y]) => sum + y, 0) / ends.length;
  const at = ([x, y]) => [(x - from) * k, (y - mid) * k + MAP.height * 0.6];
  const line = points
    .map(([lng, lat]) => at(onCoast(lng, lat)))
    .map(([x, y]) => `${x.toFixed(1)} ${y.toFixed(1)}`);
  const spots = places.map((place, i) => ({ place, at: at(ends[i]) }));
  // Each name under its place, moved along only as far as its neighbour needs.
  const wide = ({ place }) => place.short.length * 8.4;
  let limit = MAP.width + 8;
  for (const spot of [...spots].sort((a, b) => b.at[0] - a.at[0])) {
    spot.name = Math.min(spot.at[0], limit - wide(spot) / 2);
    limit = spot.name - wide(spot) / 2 - 8;
  }
  return (mapped = {
    points,
    shore: `M${line.join("L")}`,
    spots,
  });
}

/* The low water of the day in view at another place, nearest in time to the one in view:
 * the day a press on the place keeps. */
const sameDay = ({ known, chosen }, id) => {
  const day = dayKey(chosen.low.ms);
  return known
    .place(id)
    .lows.filter(({ ms }) => dayKey(ms) === day)
    .reduce((a, b) =>
      Math.abs(b.ms - chosen.low.ms) < Math.abs(a.ms - chosen.low.ms) ? b : a,
    );
};
/* The first good day there from that one on, by what she is looking for now. */
const goodFrom = ({ known, all }, id, from) => {
  const settled = all.at(id);
  for (const low of settled.place.lows) {
    if (low.ms < from.ms || low.ms < known.now) continue;
    const view = look(known, settled, low);
    if (view.ok) return view;
  }
  return null;
};

const driveShort = (minutes) => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? (m ? `${h} h ${m}` : `${h} h`) : `${m} min`;
};

function coast(h, scene) {
  const map = mapOf(scene.known.shore);
  return h.nav
    .key("coast")
    .class("coast")
    .attr("aria-label", "Places")
    .children(
      h.svg
        .attr("viewBox", `0 0 ${MAP.width} ${MAP.height}`)
        .attr("preserveAspectRatio", "none")
        .attr("aria-hidden", "true")
        .children(h.path.attr("d", map.shore)),
      map.spots.map(({ place, at: [x, y], name }) => {
        const low = sameDay(scene, place.id);
        const next = goodFrom(scene, place.id, low);
        const on = place.id === scene.settled.place.id;
        return h.button
          .key(place.id)
          .class(on ? "spot on" : "spot")
          .attrs(
            datumMarks(`place/${place.id}`, null, {
              identity: `place/${place.id}`,
              label: place.name,
            }),
          )
          .attr("type", "button")
          .attr("aria-pressed", String(on))
          .style({
            "--x": `${((name / MAP.width) * 100).toFixed(2)}%`,
            "--dot": `${(((x - name) / MAP.width) * 100).toFixed(2)}cqw`,
            "--y": `${y.toFixed(1)}px`,
          })
          .on("click", Msg.Went({ place: place.id }))
          .children(
            h.b.children(place.short),
            h.span.children(
              !next
                ? "none later"
                : next.low === low
                  ? timeOf(next.arrive)
                  : `next ${dateOf(next.turn, true).split(" ").slice(1).join(" ")}`,
            ),
            h.small.class("drive").children(driveShort(place.drive)),
          );
      }),
    );
}

// ---- The drawing, and the words laid over it -----------------------------------------------

const viewLabel = (scene, view) =>
  `${dateOf(view.turn)}, low water ${feet(view.low.v)} at ${timeOf(view.turn)}, ${scene.settled.place.name}`;

function strip(h, model, scene) {
  const { known, settled, views, held, chosen } = scene;
  // A day has a flag where there is something to know about it: a good day, one held or
  // been on, the one open, and each day the forecast reaches, which says its waves.
  const threads = readShoreThreads(h);
  const talked = threads.map(({ datum }) => datum);
  const activeLedge = readLedge(model, settled, chosen);
  const lowest = new Map();
  for (const view of views)
    if (view.turn > known.now && view.weather.waves !== null) {
      const least = lowest.get(view.low.day);
      if (!least || view.low.v < least.low.v) lowest.set(view.low.day, view);
    }
  const away = scene.plans.filter(({ here }) => !here);
  const flags = views.filter(
    (view) =>
      view === chosen ||
      (!away.some(({ day }) => day === view.low.day) &&
        (known.trips.has(view.low.id) ||
          held.has(view.low.id) ||
          lowest.get(view.low.day) === view ||
          (view.ok && view.off > known.now))),
  );
  const range = feet(settled.height);
  return h.section
    .key("strip")
    .class("strip")
    .attr("aria-label", "The sea through the weeks")
    .children(
      h.canvas
        .attr("role", "img")
        .attr("aria-label", `The tide at ${settled.place.name}`),
      h.div
        .key("flags")
        .class("flags")
        .children(
          flags.map((view) => {
            const { id } = view.low;
            const on = view === chosen;
            const kind = known.trips.has(id)
              ? "been"
              : held.has(id)
                ? "held"
                : view.ok
                  ? "good"
                  : "off";
            // Days that only say their waves stand evenly, at noon.
            const middle =
              !on && kind === "off"
                ? view.day.noon
                : view.arrive
                  ? (view.arrive + view.off) / 2
                  : view.low.ms;
            const { weekday } = local(view.turn);
            return h.button
              .key(id)
              .ref(Flag.at(id))
              .class(
                `flag ${kind}${on ? " on" : ""}${view.weather.spoils ? " rough" : ""}${talked.includes(id) ? " talked" : ""}`,
              )
              .attrs(
                datumMarks(id, null, { identity: id, label: viewLabel(scene, view) }),
              )
              .attr("type", "button")
              .attr("tabindex", on ? "0" : "-1")
              .attr("aria-pressed", String(on))
              .attr("data-ms", String(Math.round(middle)))
              .on("click", Msg.Chose({ id }))
              .children(
                h.b.children(
                  `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][weekday]} ${local(view.turn).date}`,
                ),
                h.span.children(
                  known.trips.has(id)
                    ? "went"
                    : held.has(id) || view.ok
                      ? view.arrive
                        ? timeOf(view.arrive)
                        : feet(view.low.v)
                      : view.weather.waves !== null
                        ? [
                            h.small.children("waves "),
                            `${view.weather.waves.toFixed(0)}\u00a0ft`,
                          ]
                        : view.why === "wind"
                          ? `wind ${view.weather.gusts.toFixed(0)} kn`
                          : view.arrive
                            ? timeOf(view.arrive)
                            : feet(view.low.v),
                ),
              );
          }),
          away.map(({ id, day, from, to, place }) =>
            h.button
              .key(id)
              .class(day === chosen.low.day ? "flag held away below" : "flag held away")
              .attrs(
                datumMarks(id, null, {
                  identity: id,
                  label: `${dateOf(from)}, held at ${place.name}`,
                }),
              )
              .attr("type", "button")
              .attr("tabindex", "-1")
              .attr("data-ms", String(Math.round((from + to) / 2)))
              .on("click", Msg.Chose({ id }))
              .children(
                h.b.children(dateOf(from, true).split(" ").slice(0, 2).join(" ")),
                h.span.children(place.short),
              ),
          ),
        ),
      marks(h, scene),
      h.div
        .key("ends")
        .class("ends")
        .children(
          [
            [
              settled.place.forecast.seaEnds,
              settled.place.forecast.last
                ? `waves ${settled.place.forecast.last.height.toFixed(1)} ft and ${settled.place.forecast.last.heading}, forecast ends`
                : "",
            ],
            [settled.place.forecast.windEnds, "wind forecast ends"],
          ].map(([ms, words]) =>
            h.span.key(words).attr("data-ms", String(ms)).children(h.i.children(words)),
          ),
        ),
      h.div
        .key("days")
        .class("days")
        .attr("aria-hidden", "true")
        .children(
          known.days.map(({ key, noon, date, month }) =>
            h.span
              .key(key)
              .class(date === 1 ? "day first" : "day")
              .attr("data-ms", String(noon))
              .children(date === 1 ? MONTHS[month] : String(date)),
          ),
        ),
      h.div
        .key("ledges")
        .class("ledges")
        .attr("role", "group")
        .attr("aria-label", "What has to be bare")
        .children(
          [...settled.ledges]
            .map((ledge) =>
              ledge.id === "path" && chosen?.path !== undefined
                ? { ...ledge, ft: chosen.path }
                : ledge,
            )
            .sort((a, b) => b.ft - a.ft)
            .map((ledge) => {
              const key = `${settled.place.id}/${ledge.id}`;
              const on = settled.counts?.id === ledge.id;
              const reading = activeLedge?.id === ledge.id && !on;
              return h.button
                .key(ledge.id)
                .class(
                  `ledge${on ? " on" : ""}${reading ? " reading" : ""}${ledge.id === "path" ? " path" : ""}${ledge.unsure ? " unsure" : ""}${talked.includes(key) ? " talked" : ""}`,
                )
                .attrs(
                  datumMarks(key, null, {
                    identity: key,
                    label: `${ledge.name} at ${settled.place.name}, ${feet(ledge.ft)}`,
                  }),
                )
                .attr("type", "button")
                .attr("aria-pressed", String(on))
                .attr("data-ft", String(ledge.ft))
                .on("click", Msg.Read({ ledge: ledge.id }))
                .children(
                  h.span.children(ledge.name),
                  h.i.children(
                    `${ledge.unsure ? "about " : ""}${feet(ledge.ft, false)}`,
                  ),
                );
            }),
        ),
      withKeys(
        h,
        {
          title: "The height that counts",
          rows: [
            {
              id: "shore.handle-down",
              title: "Lower",
              keys: ["ArrowDown", "ArrowLeft"],
              repeat: true,
              message: Msg.Nudged({ by: -0.1 }),
            },
            {
              id: "shore.handle-up",
              title: "Higher",
              keys: ["ArrowUp", "ArrowRight"],
              repeat: true,
              message: Msg.Nudged({ by: 0.1 }),
            },
          ],
        },
        (keys) =>
          keys
            .scope(h.div)
            .class("handle")
            .attr("role", "slider")
            .attr("tabindex", "0")
            .attr("aria-orientation", "vertical")
            .attr("aria-label", "Low enough")
            .attr("aria-valuemin", String(RANGE.low))
            .attr("aria-valuemax", String(RANGE.high))
            .attr("aria-valuenow", String(settled.height))
            .attr(
              "aria-valuetext",
              settled.counts ? `${settled.counts.name}, ${range}` : range,
            )
            .children(h.b.children(range)),
      ),
    );
}

/* The opened day's times, each at its place on the water. */
function marks(h, { chosen, known }) {
  const { arrive, off, turn, pathCovers, early, sun, low } = chosen;
  // Where two of the times all but meet, their words stand clear of the line between.
  const near = (ms) => arrive && Math.abs(ms - turn) < 25 * MINUTE;
  const mark = (key, ms, cls, time, words) =>
    h.div
      .key(key)
      .class(`mark ${cls}`)
      .attr("data-ms", String(Math.round(ms)))
      .attr("data-at", "sea")
      .children(
        h.b.children(time),
        [words].flat().map((line, i) => h.span.key(String(i)).children(line)),
      );
  const sky = (key, ms, words) =>
    h.div
      .key(key)
      .class(`mark sun ${key}`)
      .attr("data-ms", String(Math.round(ms)))
      .children(h.span.children(words), h.b.children(timeOf(ms, false)));
  const morning = local(turn).minutes < 720;
  return h.div
    .key(`marks-${low.id}`)
    .class(
      `marks${near(arrive) ? " tight-before" : ""}${near(off) ? " tight-after" : ""}`,
    )
    .children(
      mark("turn", turn, "turn", timeOf(turn, false), `turns ${feet(low.v)}`),
      arrive
        ? mark(
            "arrive",
            arrive,
            "before",
            timeOf(arrive, false),
            chosen.why
              ? "bare from"
              : ["be there", `leave ${timeOf(chosen.leave, false)}`],
          )
        : null,
      arrive
        ? mark(
            "off",
            off,
            "after",
            timeOf(off, false),
            chosen.why
              ? "to"
              : chosen.by.rules.who === "class"
                ? [
                    "off by",
                    `back ${timeOf(off + chosen.by.place.drive * MINUTE, false)}`,
                  ]
                : "off by",
          )
        : null,
      pathCovers
        ? mark("path", pathCovers, "path", timeOf(pathCovers, false), [
            "path back covers",
            early ? `${timeOf(early[1], false)} if the sea runs a foot high` : "",
          ])
        : null,
      morning
        ? sky("sunrise", sun.sunrise, "sunrise")
        : sky("sunset", sun.sunset, "sunset"),
    );
}

// ---- Between the drawings: what the height rests on, and how long is worth it ----------------

const readLedge = (model, settled, chosen) =>
  settled.ledges.find(({ id }) => id === model.read) ??
  (chosen?.why === "path" ? settled.pathLedge : null) ??
  settled.counts;

function bench(h, model, scene) {
  const { known, settled, left, chosen } = scene;
  const { who } = settled.rules;
  const minShown =
    who === "class"
      ? (settled.rules.classMinutes ??
        known.shore.class.minutes ??
        settled.rules.minutes)
      : settled.rules.minutes;
  const threads = readShoreThreads(h);
  const ledge = readLedge(model, settled, chosen);
  const stepper = (key, value, label, less, more, on) =>
    h.span
      .key(key)
      .class("stepper")
      .attr("role", "group")
      .attr("aria-label", label)
      .children(
        h.button
          .attr("type", "button")
          .attr("aria-label", `${label}, less`)
          .attr("aria-disabled", String(!on))
          .on("click", less)
          .children("−"),
        h.b.children(value),
        h.button
          .attr("type", "button")
          .attr("aria-label", `${label}, more`)
          .attr("aria-disabled", String(!on))
          .on("click", more)
          .children("+"),
      );
  let note = null;
  if (ledge) {
    const day = fromLocal(ledge.on);
    const [hour, minute] = ledge.at.split(":").map(Number);
    const tripId = [...known.trips.keys()].find((id) =>
      id.startsWith(`${settled.place.id}/${ledge.on}`),
    );
    const ledgeKey = `${settled.place.id}/${ledge.id}`;
    const ledgeThread = threadOn(threads, ledgeKey);
    const impact = ledge.id === "path" ? seasonalImpact(known, settled) : null;
    const dateLabel = `${dateOf(day, true)}${local(day).year < 2026 || dayKey(day) < "2026-12-01" ? ` ${local(day).year}` : ""}`;
    note = h.div
      .key("note")
      .class("note-wrap")
      .children(
        h.p.class("note").children(
          h.span
            .class("pair")
            .children(
              h.b.children(`${ledge.name} `),
              stepper(
                `ft-${ledge.id}`,
                feet(ledge.ft),
                `${ledge.name}, height`,
                Msg.Corrected({ by: -0.1 }),
                Msg.Corrected({ by: 0.1 }),
                live(h.props, "correct"),
              ),
            ),
          h.span.class("words-of").children(
            h.span.class("quote").children(ledge.text ? `“${ledge.text}”` : ""),
            h.span.class("from").children(
              " You, ",
              tripId
                ? h.button
                    .attr("type", "button")
                    .class("text")
                    .on("click", Msg.Chose({ id: tripId }))
                    .children(dateLabel)
                : dateLabel,
              `. The table had ${feet(ledge.table)} at ${clockOf(hour * 60 + minute)}${
                ledge.until && ledge.usual !== undefined
                  ? ` (was ${feet(ledge.usual)})`
                  : ""
              }.`,
              ledge.until && ledge.usual !== undefined && !ledgeThread
                ? ` Through ${MONTHS[local(fromLocal(ledge.until)).month]}, then ${feet(ledge.usual)}.`
                : ledge.read !== undefined && ledge.read !== ledge.ft
                  ? ` You’ve made it ${feet(ledge.ft)}.`
                  : ledge.unsure
                    ? ` “About”, so it could be ${ledge.unsure} ft out.`
                    : "",
              ledgeThread &&
                !(impact && (impact.dropped.length || impact.shortened.length))
                ? " "
                : null,
              ledgeThread &&
                !(impact && (impact.dropped.length || impact.shortened.length))
                ? h.button
                    .key(`lt-${ledgeThread.id}`)
                    .attr("type", "button")
                    .class(`text thread-cue${ledgeThread.asking ? " asking" : ""}`)
                    .on("click", Msg.Opened({ thread: ledgeThread.id }))
                    .children(ledgeThread.title || "Read exchange")
                : null,
            ),
          ),
        ),
        impact && (impact.dropped.length || impact.shortened.length)
          ? h.p
              .key("impact")
              .class("impact")
              .children(
                ledgeThread
                  ? `${ledgeThread.agent} set ${feet(ledge.ft)} through ${MONTHS[local(fromLocal(ledge.until)).month]} (back to ${feet(impact.ledge.usual)} in April): `
                  : "",
                impact.dropped.length
                  ? [
                      `${impact.dropped.length} winter ${impact.dropped.length === 1 ? "day" : "days"} dropped (`,
                      ...impact.dropped.flatMap(({ now }, i) => [
                        ...(i ? [", "] : []),
                        h.button
                          .key(now.low.id)
                          .attr("type", "button")
                          .class("text")
                          .on("click", Msg.Chose({ id: now.low.id }))
                          .children(dateOf(now.turn, true)),
                      ]),
                      ")",
                    ]
                  : null,
                impact.dropped.length && impact.shortened.length ? ", " : null,
                impact.shortened.length ? `${impact.shortened.length} shorter` : null,
                ledgeThread ? ". " : `; spring stays at ${feet(impact.ledge.usual)}.`,
                ledgeThread
                  ? h.button
                      .key(`lt-imp-${ledgeThread.id}`)
                      .attr("type", "button")
                      .class("text thread-cue")
                      .on("click", Msg.Opened({ thread: ledgeThread.id }))
                      .children("Read exchange")
                  : null,
              )
          : null,
      );
  }
  return h.div
    .key("bench")
    .class("bench")
    .children(
      note ??
        h.p
          .key("note")
          .class("note")
          .children(h.b.children(`${feet(settled.height)} or lower`)),
      h.p
        .key("least")
        .class("least")
        .children(
          h.span
            .key("who")
            .class("who-for")
            .attr("role", "group")
            .attr("aria-label", "Who the day is for")
            .children(
              [
                ["family", "Family"],
                ["class", scene.known.shore.class.name],
              ].map(([key, name]) =>
                h.button
                  .key(key)
                  .attr("type", "button")
                  .attr("aria-pressed", String(key === who))
                  .on("click", Msg.For({ who: key }))
                  .children(name),
              ),
            ),
          h.span
            .key("for")
            .class("pair")
            .children(
              "Bare for ",
              stepper(
                "minutes",
                lengthOf(minShown * MINUTE),
                "Shortest time worth going",
                Msg.Lasted({ by: -15 }),
                Msg.Lasted({ by: 15 }),
                live(h.props, "rule"),
              ),
            ),
          h.span
            .key("to")
            .class("pair")
            .children(
              "Waves to ",
              stepper(
                "waves",
                `${settled.waves} ft`,
                `Highest waves at ${settled.place.name}`,
                Msg.Waved({ by: -0.5 }),
                Msg.Waved({ by: 0.5 }),
                live(h.props, "rule"),
              ),
            ),
          h.span
            .key("left")
            .class("pair tally-of")
            .children(
              h.b.class("tally").children(String(left)),
              left === 1 ? "\u00a0good day left" : "\u00a0good days left",
            ),
        ),
    );
}

// ---- The year ----------------------------------------------------------------------------

function year(h, model, scene) {
  const { known, settled, left, chosen } = scene;
  const share = (ms) => ((ms - known.from) / (known.until - known.from)) * 100;
  const clockShare = (m) => ((m - CLOCK.from) / (CLOCK.to - CLOCK.from)) * 100;
  const hours = (which, title) => {
    const edges = settled.rules[which];
    const edge = (n) =>
      withKeys(
        h,
        {
          title: `${title}, ${n ? "latest" : "earliest"}`,
          rows: [
            {
              id: `shore.${which}-${n ? "latest" : "earliest"}-back`,
              title: "Earlier",
              keys: ["ArrowUp", "ArrowLeft"],
              repeat: true,
              message: Msg.Hours({ which, edge: n, to: edges[n] - 15, done: true }),
            },
            {
              id: `shore.${which}-${n ? "latest" : "earliest"}-on`,
              title: "Later",
              keys: ["ArrowDown", "ArrowRight"],
              repeat: true,
              message: Msg.Hours({ which, edge: n, to: edges[n] + 15, done: true }),
            },
          ],
        },
        (keys) =>
          keys
            .scope(h.span)
            .class(`hour ${n ? "to" : "from"}`)
            .attr("role", "slider")
            .attr("tabindex", "0")
            .attr("data-which", which)
            .attr("data-edge", String(n))
            .attr(
              "aria-label",
              `${title}, ${n ? (which === "class" ? "back at school by" : "latest on the rocks") : "earliest to set out"}`,
            )
            .attr("aria-valuemin", String(CLOCK.from))
            .attr("aria-valuemax", String(CLOCK.to))
            .attr("aria-valuenow", String(edges[n]))
            .attr("aria-valuetext", clockOf(edges[n]))
            .style({ "--at": `${clockShare(edges[n]).toFixed(2)}%` })
            .children(
              h.b.children(
                h.small.children(n ? (which === "class" ? "back " : "to ") : "from "),
                clockOf(edges[n], false),
              ),
            ),
      );
    return h.div
      .key(which)
      .class(`hours ${which}`)
      .children(
        h.span.class("name").children(title),
        h.div
          .class("bar")
          .style({
            "--from": `${clockShare(edges[0]).toFixed(2)}%`,
            "--to": `${clockShare(edges[1]).toFixed(2)}%`,
          })
          .children(h.i, edge(0), edge(1)),
      );
  };
  return h.section
    .key("year")
    .class("year")
    .attr("aria-label", "The year")
    .children(
      h.div
        .key("hours")
        .class("both")
        .children(
          settled.rules.who === "class"
            ? hours("class", `${known.shore.class.name}’s day`)
            : [hours("free", "Days off"), hours("school", "School days")],
        ),
      h.div
        .key("print")
        .class("print")
        .style({ "--at": `${share(chosen.low.ms).toFixed(3)}%` })
        .children(
          h.canvas
            .attr("role", "img")
            .attr(
              "aria-label",
              `${left} good days between now and the end of November`,
            ),
          h.i.class("window"),
          h.i.class("pin"),
        ),
      h.div
        .key("months")
        .class("months")
        .attr("aria-hidden", "true")
        .children(
          known.days
            .filter(({ date }) => date === 1)
            .map(({ start, month, year: y, key }) =>
              h.span
                .key(key)
                .style({ "--at": `${share(start).toFixed(3)}%` })
                .children(
                  MONTHS[month].slice(0, 3),
                  month === 0 ? h.small.children(` ${y}`) : null,
                ),
            ),
        ),
    );
}

// ---- The papers: what is held, and the note ------------------------------------------------

function papers(h, model, scene) {
  return h.div
    .key("papers")
    .class("papers")
    .children(heldList(h, scene), note(h, model, scene), families(h, scene));
}

const wavesDue = (known, place, view) => {
  const first = reaches(known, place.forecast.seaEnds, view.turn);
  return first ? `Waves first forecast ${first}.` : "No wave forecast yet.";
};

function heldList(h, scene) {
  const { known, holds, all, chosen } = scene;
  const threads = readShoreThreads(h);
  const items = holds.map((hold) => {
    const place = known.place(hold.id.split("/")[0]);
    const settled = all.at(place.id);
    const low = place.lows.find(({ id }) => id === hold.id);
    if (!low) return null;
    const view = lookHeld(known, settled, low, hold);
    const calendar = booked(h, scene, hold, low);
    const nextEntry = view.arrive ? entry(known, view) : [];
    const differs =
      view.arrive && calendar.length > 0 && nextEntry.join() !== calendar.join();
    const hoursDiffer =
      differs && (nextEntry[3] !== calendar[3] || nextEntry[5] !== calendar[5]);
    const from = hold.moved
      ? place.lows.find(({ id }) => id === hold.moved.from)
      : null;
    const was = from ? look(known, settled, from) : null;
    const movedThread = from
      ? (threadOn(threads, from.id) ??
        (hold.moved.why === "path" ? threadOn(threads, `${place.id}/path`) : null))
      : null;
    const prior = hold.moved?.prior
      ? place.lows.find(({ id }) => id === hold.moved.prior.from)
      : null;
    const priorThread = prior ? threadOn(threads, prior.id) : null;
    const ownThread = threadOn(threads, low.id);
    const brokenThread = !view.arrive
      ? (threadOn(threads, `${place.id}/path`) ??
        threads.find((t) => t.asking && t.datum.startsWith("family/")))
      : null;
    const next = view.weather.known === "sea" ? null : wavesDue(known, place, view);
    const sea = seaWords(known, place, view);
    // The hours the height she is looking for would give this day, where they differ.
    const { search } = view;
    const other =
      low.id === chosen.low.id &&
      search?.arrive &&
      view.arrive &&
      (search.arrive !== view.arrive || search.off !== view.off)
        ? search
        : null;
    return h.li
      .key(hold.id)
      .class(low.id === chosen.low.id ? "on" : "")
      .children(
        h.button
          .attr("type", "button")
          .class("go")
          .attr("aria-pressed", String(low.id === chosen.low.id))
          .on("click", Msg.Chose({ id: hold.id }))
          .children(
            h.b.children(dateOf(low.ms)),
            h.span.children(
              view.by.rules.who === "class"
                ? `${place.name} with ${known.shore.class.name}`
                : place.name,
            ),
            h.span
              .class("t")
              .children(
                view.arrive
                  ? spanOf(view.arrive, view.off)
                  : `low at ${timeOf(low.ms)}`,
              ),
            view.arrive ? h.span.children(`leave ${timeOf(view.leave)}`) : null,
          ),
        hold.for
          ? h.p.children(
              hold.for,
              ownThread ? " " : null,
              ownThread
                ? h.button
                    .key(`ht-${ownThread.id}`)
                    .attr("type", "button")
                    .class(`text thread-cue${ownThread.asking ? " asking" : ""}`)
                    .on("click", Msg.Opened({ thread: ownThread.id }))
                    .children(ownThread.title || "Read exchange")
                : null,
            )
          : null,
        sea.words ? h.p.class(sea.alarm ? "alarm" : "").children(sea.words) : null,
        view.arrive
          ? null
          : h.p.class("no").children(
              whyNot(view),
              brokenThread ? " " : null,
              brokenThread?.asking
                ? h.b.class("asked-by").children(`${brokenThread.agent} asked: `)
                : null,
              brokenThread
                ? h.button
                    .key(`bt-${brokenThread.id}`)
                    .attr("type", "button")
                    .class(`text thread-cue${brokenThread.asking ? " asking" : ""}`)
                    .on("click", Msg.Opened({ thread: brokenThread.id }))
                    .children(brokenThread.title || "Read exchange")
                : null,
            ),
        differs
          ? h.p.class("no").children(
              hoursDiffer
                ? `Your calendar has ${calendar[3].replace("On the rocks ", "")} to ${calendar[5].replace("Off the rocks by ", "")}. `
                : "Path-back time in your calendar changed. ",
              h.button
                .attr("type", "button")
                .class("text")
                .on("click", Msg.Held({ id: hold.id, on: true }))
                .children("Change it to this"),
            )
          : null,
        other
          ? h.p.children(
              `${other.by.counts ? other.by.counts.name : feet(other.by.height)}: ${spanOf(other.arrive, other.off)}. `,
              h.button
                .attr("type", "button")
                .class("text")
                .on("click", Msg.Held({ id: hold.id, on: true, search: true }))
                .children("Hold it for that"),
            )
          : null,
        next ? h.p.children(next) : null,
        was
          ? h.p.class("moved").children(
              h.s.children(dateOf(from.ms)),
              ` Moved ${dateOf(fromLocal(hold.moved.on), true)}${
                hold.moved.why === "path"
                  ? `: scoured path back (${feet(settled.path)})`
                  : was.weather?.waves
                    ? `: waves of ${was.weather.waves.toFixed(1)} ft, ${Math.round(was.weather.period)} seconds apart, and you stop at ${place.waves}`
                    : ""
              }.`,
              movedThread ? " " : null,
              movedThread
                ? h.button
                    .key(`mt-${movedThread.id}`)
                    .attr("type", "button")
                    .class("text thread-cue")
                    .on("click", Msg.Opened({ thread: movedThread.id }))
                    .children(movedThread.title || "Read exchange")
                : null,
            )
          : null,
        prior
          ? h.p.class("moved").children(
              h.s.children(dateOf(prior.ms)),
              ` Moved ${dateOf(fromLocal(hold.moved.prior.on), true)}: waves too high.`,
              priorThread ? " " : null,
              priorThread
                ? h.button
                    .key(`pt-${priorThread.id}`)
                    .attr("type", "button")
                    .class("text thread-cue")
                    .on("click", Msg.Opened({ thread: priorThread.id }))
                    .children(priorThread.title || "Read exchange")
                : null,
            )
          : null,
        was?.weather?.waves !== null && was?.weather?.hours.length
          ? h.details
              .attr("data-lf-open-key", `hours-${hold.id}`)
              .children(
                h.summary.children(`The forecast for ${dateOf(from.ms, true)}`),
                hourTable(h, was.weather.hours),
              )
          : null,
      );
  });
  return h.section
    .key("held")
    .class("held-days")
    .attr("aria-label", "Held")
    .children(
      h.h3.children("Held"),
      items.some(Boolean)
        ? h.ul.children(items)
        : h.p.class("none").children("Nothing held."),
    );
}

function hourTable(h, hours) {
  const n = (v, d = 0) => (v === null ? "" : v.toFixed(d));
  return h.table.children(
    h.thead.children(
      h.tr.children(
        ["", "waves ft", "every s", "wind kn", "gusts", "rain %"].map((t) =>
          h.th.children(t),
        ),
      ),
    ),
    h.tbody.children(
      hours.map((row) =>
        h.tr
          .key(String(row.ms))
          .children(
            h.th.children(timeOf(row.ms)),
            h.td.children(n(row.waves, 1)),
            h.td.children(n(row.period)),
            h.td.children(n(row.wind)),
            h.td.children(n(row.gusts)),
            h.td.children(n(row.chance)),
          ),
      ),
    ),
  );
}

function note(h, model, scene) {
  const { chosen, known, settled } = scene;
  const past = (chosen.off ?? chosen.turn) < known.now;
  const { id, off, to, text, sent } = noteOf(h.props, model, scene);
  const box = h.section
    .key("note")
    .class("letter")
    .attr("id", "families-note")
    .attr("aria-label", "The note");
  const unsafe = chosen.why && chosen.arrive && !scene.held.has(chosen.low.id);
  if (past || (!off && (!chosen.arrive || unsafe)))
    return box.children(
      h.h3.children("Note"),
      h.p
        .class("none")
        .children(
          past
            ? "That day has gone."
            : `Not a day to ask people along. ${[seaWords(known, settled.place, chosen).words, unsafe ? "" : whyNot(chosen)].filter(Boolean).join(" ")}`,
        ),
    );
  const about = off ? null : entry(known, chosen);
  const over = sent !== null && model.again !== id;
  const stale = off ? { times: [], dates: [] } : staleTimes(text, known, chosen);
  const wrong = [
    ...stale.times,
    ...stale.dates.filter(
      (d) => stale.dates.indexOf(d) === 0 && d !== dateOf(chosen.arrive),
    ),
  ];
  const skipped = off ? [] : skippedByDrive(known, chosen);
  return box.children(
    h.h3.children(`${off ? "Calling off" : "Note for"} ${dateOf(chosen.turn)}`),
    h.p.class("to").children(`To ${list(to)}`),
    skipped.length
      ? h.p
          .key("skipped")
          .class("skip")
          .children(
            `Skipping ${list(skipped.map(({ who }) => who))} (${driveShort(settled.place.drive)} drive; caps at ${skipped[0].maxDrive} min).`,
          )
      : null,
    over
      ? h.div
          .key("sent")
          .class("sent")
          .children(
            text.split("\n\n").map((para, i) => h.p.key(String(i)).children(para)),
          )
      : h.textarea
          .key(`field-${id}`)
          .attr("aria-label", `Note to ${list(to)}`)
          .attr("name", "note")
          .attr("spellcheck", "true")
          .attr("rows", "16")
          .value(text)
          .on("input", ({ value }) => Msg.Typed({ text: value }))
          .on("blur", Msg.Rested()),
    wrong.length
      ? h.p
          .key("stale")
          .class("stale")
          .children(
            `${list(wrong)} ${wrong.length > 1 ? "aren’t" : "isn’t"} in this day any more. `,
            over
              ? null
              : h.button
                  .attr("type", "button")
                  .class("text")
                  .on("click", Msg.Rewrote())
                  .children("Write it again from the day"),
          )
      : null,
    about &&
      h.details
        .key("entry")
        .class("entry")
        .attr("data-lf-open-key", "entry")
        .children(
          h.summary.children("Calendar entry"),
          h.p.children(h.b.children(about[0])),
          about.slice(1).map((line) => h.p.key(line).children(line)),
        ),
    h.p
      .key("hand")
      .class("hand")
      .children(
        over
          ? [
              h.span
                .key("s")
                .class("with")
                .children("With your agent to send, as written above."),
              h.button
                .key("b")
                .attr("type", "button")
                .class("text")
                .on("click", Msg.Reopened())
                .children("Change it"),
            ]
          : h.button
              .key("send")
              .attr("type", "button")
              .class("over")
              .attr("aria-disabled", String(!live(h.props, "send") || !text.trim()))
              .on("click", Msg.Sent())
              .children(
                off
                  ? "Hand over the calling-off"
                  : sent !== null
                    ? "Hand over the new note"
                    : "Hand over the note",
              ),
      ),
  );
}

function families(h, scene) {
  const { known, holds, held, settled, chosen } = scene;
  const threads = readShoreThreads(h);
  if (chosen.by.rules.who === "class") {
    const room = known.shore.class;
    const min = chosen.by.rules.classMinutes ?? room.minutes ?? chosen.by.rules.minutes;
    const back = clockOf(chosen.by.rules.class[1]);
    const roomThreads = threads.filter(
      (t) =>
        t.datum.startsWith(`${settled.place.id}/2027-03`) ||
        t.datum.startsWith(`${settled.place.id}/2027-04`) ||
        t.datum.startsWith(`${settled.place.id}/2027-05`) ||
        t.datum === `place/${settled.place.id}`,
    );
    const blocked = [...new Set((room.busy ?? []).map(([, , , what]) => what))];
    return h.section
      .key("room-plan")
      .class("families room-plan")
      .attr("aria-label", `${room.name} rules`)
      .children(
        h.h3.children(`${room.name} field trip`),
        h.p
          .class("sum")
          .children(
            h.b.children(String(room.children)),
            ` children, ${room.drivers ?? 3} parent drivers needed`,
          ),
        h.ul.children(
          h.li
            .key("hours")
            .children(
              h.p.class("who").children(h.b.children("Hours")),
              h.p
                .class("meta")
                .children(
                  `At least ${lengthOf(min * MINUTE)} on the rocks; back at school by ${back}.`,
                ),
            ),
          room.weekdays
            ? h.li
                .key("days")
                .children(
                  h.p.class("who").children(h.b.children("District policy")),
                  h.p
                    .class("meta")
                    .children("Tuesday–Thursday only (no Mondays or Fridays)."),
                )
            : null,
          blocked.length
            ? h.li
                .key("blocked")
                .children(
                  h.p.class("who").children(h.b.children("Blocked")),
                  h.p.class("meta").children(`${blocked.join("; ")}.`),
                )
            : null,
          settled.place.permit
            ? h.li
                .key("permit")
                .children(
                  h.p.class("who").children(h.b.children(settled.place.name)),
                  h.p.class("meta").children(settled.place.permit),
                )
            : null,
          roomThreads.map((t) =>
            h.li.key(`rt-${t.id}`).children(
              h.p.class("meta").children(
                h.button
                  .attr("type", "button")
                  .class(`text thread-cue${t.asking ? " asking" : ""}`)
                  .on("click", Msg.Opened({ thread: t.id }))
                  .children(t.title || "Read exchange"),
              ),
            ),
          ),
        ),
      );
  }
  const chosenHold = held.get(chosen.low.id);
  if (chosenHold && chosen.low.id !== known.asked) {
    const invited = readers(known, chosen);
    const skipped = skippedByDrive(known, chosen);
    return h.section
      .key("trip-plan")
      .class("families")
      .attr("aria-label", `Plan for ${dateOf(chosen.turn)}`)
      .children(
        h.h3.children(dateOf(chosen.turn)),
        chosenHold.for ? h.p.class("sum").children(chosenHold.for) : null,
        h.ul.children(
          h.li
            .key("invited")
            .children(
              h.p.class("who").children(h.b.children("Invited")),
              h.p.class("meta").children(`${list(invited)}.`),
            ),
          skipped.length
            ? h.li
                .key("skipped")
                .children(
                  h.p.class("who").children(h.b.children("Skipped by drive cap")),
                  h.p
                    .class("meta")
                    .children(
                      `${list(skipped.map(({ who }) => who))} (${driveShort(settled.place.drive)} drive; caps at ${skipped[0].maxDrive} min).`,
                    ),
                )
            : null,
        ),
      );
  }
  const asked = [...known.moves]
    .reverse()
    .map(({ to }) => to)
    .find((id) => holds.some((hold) => hold.id === id));
  const people = known.shore.families;
  const coming = people.filter(({ answer: a }) => a === "yes");
  const heads = coming.reduce((sum, { party }) => sum + party, 0);
  const day = asked
    ? scene.known.place(asked.split("/")[0]).lows.find(({ id }) => id === asked)
    : null;
  if (!day) return null;
  return h.section
    .key("families")
    .class("families")
    .attr("aria-label", "Who is coming")
    .children(
      h.h3.children(`Coming on ${dateOf(day.ms)}`),
      h.p
        .class("sum")
        .children(
          h.b.children(String(heads)),
          ` from ${coming.length} families, and you three`,
        ),
      h.ul.children(
        people.map(({ id, who, party, answer: a, says, limit, answered, remind }) => {
          const famThread = threadOn(threads, `family/${id}`);
          return h.li
            .key(id)
            .class(a || "quiet")
            .attrs(
              datumMarks(`family/${id}`, null, {
                identity: `family/${id}`,
                label: who,
              }),
            )
            .children(
              h.p
                .class("who")
                .children(
                  h.b.children(who),
                  h.span.children(
                    a === "yes"
                      ? String(party)
                      : a === "maybe"
                        ? `${party}, maybe`
                        : a === "no"
                          ? "out"
                          : "no answer",
                  ),
                ),
              says.map(([on, words]) =>
                h.p
                  .key(on)
                  .class("said")
                  .children(
                    `“${words}” `,
                    h.small.children(dateOf(fromLocal(on), true)),
                  ),
              ),
              limit ? h.p.class("meta").children(limit) : null,
              answered ? h.p.class("meta").children(answered) : null,
              remind
                ? h.p
                    .class("meta")
                    .children(`Check in ${dateOf(fromLocal(remind), true)}.`)
                : null,
              famThread
                ? h.p.class("meta").children(
                    h.button
                      .attr("type", "button")
                      .class(`text thread-cue${famThread.asking ? " asking" : ""}`)
                      .on("click", Msg.Opened({ thread: famThread.id }))
                      .children(famThread.title || "Read exchange"),
                  )
                : null,
            );
        }),
      ),
    );
}

export default defineWidget("lf-low-water", LowWater, {
  kept: ["at", "typed"],
  datumLabel: (key) => {
    const [place, part] = key.split("/");
    if (place === "family") return null;
    if (place === "place") return part.replaceAll("-", " ");
    return `${place.replaceAll("-", " ")}, ${part.replace("T", " ")}`;
  },
});
