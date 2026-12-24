/* The week's rota as bars, one row a person. Swaps answered yes and shifts dragged by
   hand both change what is drawn; nothing goes to the agent until the week is settled. */
import { Command, Effect, Html, Mount, Schema, UiSchema } from "/vendor/effect-ui.js";
import {
  Announce, asReadingRegion, datumMarks, defineWidget, drawRoot, InputReading, RecordAction,
  widgetProps, withKeys,
} from "/runtime/effect-widget.js";
import { pressAttributes } from "/runtime/lib/controls.js";
import { listenEvents } from "/runtime/lib/effect-helpers.js";
import { cancelAnimation, nextAnimation } from "/runtime/lib/frame-pass.js";
import { hold } from "/runtime/lib/widget-events.js";

// ---------- Time ----------
const OPENS = 7, CLOSES = 23, SPAN = CLOSES - OPENS, STEP = 0.5, SHORTEST = 1;
const num = (t) => { const [h, m] = t.split(":"); return +h + +m / 60; };
const clock = (n) => `${Math.floor(n)}:${String(Math.round((n % 1) * 60)).padStart(2, "0")}`;
const brief = (n) => (n % 1 ? clock(n) : String(n));
const range = (a, b) => `${brief(a)}–${brief(b)}`;
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const snap = (n) => Math.round(n / STEP) * STEP;
const pct = (n) => `${+(n * 100).toFixed(4)}%`;

/** `place` slid by `by` hours along the week, kept whole within the day it lands in. */
const slide = ({ day, from, to }, by) => {
  const long = to - from;
  const start = day * SPAN + from - OPENS + by;
  const at = clamp(Math.floor((start + long / 2) / SPAN), 0, 6);
  const next = clamp(snap(start - at * SPAN + OPENS), OPENS, CLOSES - long);
  return { day: at, from: next, to: next + long };
};
const pull = ({ day, from, to }, by, end) =>
  end === "from"
    ? { day, from: clamp(snap(from + by), OPENS, to - SHORTEST), to }
    : { day, from, to: clamp(snap(to + by), from + SHORTEST, CLOSES) };
const moved = (place, by, part) => (part === "whole" ? slide(place, by) : pull(place, by, part));
const samePlace = (a, b) => a.day === b.day && a.from === b.from && a.to === b.to;

// ---------- The rota as it stands ----------
let parsedFrom, parsed;
const dataOf = (props) => {
  const text = props.value?.value;
  if (text !== parsedFrom) {
    const d = JSON.parse(text);
    const at = (day) => d.days.findIndex((x) => x.name === day);
    parsed = {
      ...d,
      days: d.days.map((x) => ({ ...x, need: x.need.map(([a, b, n]) => [num(a), num(b), n]) })),
      opening: num(d.opening),
      people: d.people.map((p) => ({
        ...p,
        away: (p.away ?? []).map((w) => ({
          why: w.why, days: w.days.map(at), from: w.from ? num(w.from) : OPENS,
        })),
      })),
      shifts: d.shifts.map(([n, day, who, from, to]) => ({
        id: `shift-${n}`, n, who, day: at(day), from: num(from), to: num(to),
      })),
      swaps: d.swaps.map((s) => ({
        ...s, id: `swap-${s.n}`,
        does: s.does.map((x) => ({
          ...x, ...(x.from && { from: num(x.from) }), ...(x.to && { to: num(x.to) }),
        })),
      })),
    };
    parsedFrom = text;
  }
  return parsed;
};

const unitsOf = (state, verb) => {
  const out = {};
  for (const [key, unit] of Object.entries(state?.[verb]?.units ?? {}))
    if (unit?.action && unit.detail) out[key] = unit.detail;
  return out;
};
const answersOf = (state) =>
  Object.fromEntries(Object.entries(unitsOf(state, "swap")).map(([k, d]) => [k, d.answer]));

/** What the user's own changes come to, so a settled week knows when it has changed. */
const standingOf = (state) =>
  JSON.stringify([
    Object.entries(answersOf(state)).sort(([a], [b]) => (a < b ? -1 : 1)),
    Object.entries(unitsOf(state, "move"))
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, d]) => [k, d.day, d.from, d.to, d.base.day, d.base.from, d.base.to]),
  ]);

/** The shifts with `answers`' yeses made, then what was dragged. A dragged day, start or
 *  finish gives way where a swap has since changed that same thing. */
const rotaOf = (data, answers, moves) => {
  const agreed = data.shifts.map((s) => ({ ...s, was: s }));
  for (const swap of data.swaps)
    if (answers[swap.id] === "yes")
      for (const { shift, ...change } of swap.does)
        Object.assign(agreed.find((s) => s.n === shift), change);
  return agreed.map((s) => {
    const base = { day: s.day, from: s.from, to: s.to };
    const m = moves[s.id];
    if (!m) return { ...s, base };
    const hand = {
      day: m.base.day === data.days[s.day].name ? data.days.findIndex((d) => d.name === m.day) : s.day,
      from: m.base.from === clock(s.from) ? num(m.from) : s.from,
      to: m.base.to === clock(s.to) ? num(m.to) : s.to,
    };
    return { ...s, ...(hand.to - hand.from >= SHORTEST ? hand : {}), base };
  });
};

const altered = (s) => s.drop || s.who !== s.was.who || !samePlace(s, s.was);

const hoursOf = (rota, who) =>
  rota.reduce((sum, s) => (s.who === who && !s.drop ? sum + s.to - s.from : sum), 0);

const wants = ({ min, max }) =>
  min === undefined ? `up to ${max}` : min === max ? `${min}` : `${min}–${max}`;

/** Every half hour that is short of people: [day, from, in, needed]. */
const thinSlots = (data, rota) =>
  data.days.flatMap((d, day) =>
    d.need.flatMap(([a, b, need]) => {
      const out = [];
      for (let t = a; t < b; t += STEP) {
        const here = new Set(
          rota.filter((s) => !s.drop && s.day === day && s.from <= t && s.to > t).map((s) => s.who),
        ).size;
        if (here < need) out.push([day, t, here, need]);
      }
      return out;
    }),
  );
const stretches = (slots) => {
  const out = [];
  for (const [day, t, here, need] of slots) {
    const last = out.at(-1);
    if (last && last.day === day && last.to === t && last.here === here && last.need === need)
      last.to = t + STEP;
    else out.push({ day, from: t, to: t + STEP, here, need });
  }
  return out;
};
const inWords = (here, need) => `${here || "nobody"} in, needs ${need}`;

/** What breaks somebody's limits, as [key, words, shift ids]. */
const clashes = (data, rota) => {
  const out = [];
  const live = rota.filter((s) => !s.drop);
  for (const p of data.people) {
    const own = live.filter((s) => s.who === p.name).sort((a, b) => a.day - b.day || a.from - b.from);
    for (const s of own)
      for (const w of p.away)
        if (w.days.includes(s.day) && s.to > w.from)
          out.push([
            `${s.id} ${p.name} ${w.why}`,
            `${p.name} is on ${data.days[s.day].name} ${range(s.from, s.to)}, but ${w.why}.`,
            [s.id],
          ]);
    data.days.forEach((d, day) => {
      const on = own.filter((s) => s.day === day);
      const hours = on.reduce((sum, s) => sum + s.to - s.from, 0);
      const most = p.maxDay ?? 10;
      if (hours > most)
        out.push([
          `long ${p.name} ${day}`,
          p.maxDay
            ? `${p.name} has ${hours} h on ${d.name}, more than the ${most} allowed.`
            : `${p.name} has a ${hours} h day on ${d.name}.`,
          on.map((s) => s.id),
        ]);
      if (on.some((s, i) => i && s.from < on[i - 1].to))
        out.push([`twice ${p.name} ${day}`, `${p.name} has two shifts at once on ${d.name}.`, on.map((s) => s.id)]);
    });
  }
  const openers = data.people.filter((p) => p.opens).map((p) => p.name);
  data.days.forEach((d, day) => {
    if (!live.some((s) => s.day === day && s.from <= data.opening && s.to > data.opening && openers.includes(s.who)))
      out.push([
        `open ${day}`,
        `Nobody who can open up is in at ${clock(data.opening)} on ${d.name}.`,
        [],
      ]);
  });
  return out;
};

/** What a yes to `swap` does, against a no, with everything else as it stands. */
const effectOf = (data, answers, moves, swap) => {
  const no = rotaOf(data, { ...answers, [swap.id]: "no" }, moves);
  const yes = rotaOf(data, { ...answers, [swap.id]: "yes" }, moves);
  const had = clashes(data, no), has = clashes(data, yes);
  const keys = (list) => new Set(list.map(([k]) => k));
  const hadKeys = keys(had), hasKeys = keys(has);
  const slotKey = ([day, t]) => `${day} ${t}`;
  const before = new Map(thinSlots(data, no).map((s) => [slotKey(s), s]));
  const after = new Map(thinSlots(data, yes).map((s) => [slotKey(s), s]));
  const missing = (s) => (s ? s[3] - s[2] : 0);
  const worse = [...after.values()].filter((s) => missing(s) > missing(before.get(slotKey(s))));
  const better = [...before.values()].filter((s) => missing(s) > missing(after.get(slotKey(s))));
  const say = (s) => `${data.days[s.day].name} ${range(s.from, s.to)}`;
  return {
    bad: [
      ...has.filter(([k]) => !hadKeys.has(k)).map(([, words]) => words),
      ...stretches(worse).map((s) => `${say(s)}: ${inWords(s.here, s.need)}.`),
    ],
    good: [
      ...had.filter(([k]) => !hasKeys.has(k)).map(([, words]) => `No longer: ${words}`),
      ...stretches(better).map((s) => `${say(s)} gets another person.`),
    ],
    hours: data.people.flatMap((p) => {
      const a = hoursOf(no, p.name), b = hoursOf(yes, p.name);
      const out = (n) => Math.max(0, n - p.max, (p.min ?? 0) - n);
      return a === b ? [] : [[`${p.name} ${a} → ${b} h, wants ${wants(p)}`, out(b) > out(a)]];
    }),
  };
};

// ---------- Component ----------
const Place = { day: Schema.Number, from: Schema.Number, to: Schema.Number };
const Held = Schema.NullOr(Schema.Struct({ id: Schema.String, pointer: Schema.Boolean, ...Place }));
const Message = UiSchema.TaggedEnum({
  Focused: { id: Schema.String },
  Left: {},
  Grabbed: { id: Schema.String, ...Place },
  Dragged: Place,
  Dropped: {},
  Cancelled: {},
  Stepped: { by: Schema.Number, part: Schema.String },
  Recorded: { id: Schema.String },
  ShowsDay: { day: Schema.Number },
  Answered: { id: Schema.String, answer: Schema.String },
  Settled: {},
});

/** Drags by mouse, pen and finger, and the day buttons that turn a narrow week. */
const Hands = Mount.makeStream("RotaHands", {}, (board) =>
  listenEvents((send, signal) => {
    const scroller = board.querySelector(".rota-scroll");
    const track = () => scroller.querySelector(".rota-track");
    let drag = null, frame = 0;
    const by = () => {
      const x = drag.x - drag.startX + scroller.scrollLeft - drag.scroll;
      return (x / track().getBoundingClientRect().width) * SPAN * 7;
    };
    const follow = () => {
      const next = moved(drag.place, by(), drag.part);
      if (!samePlace(next, drag.now)) send(Message.Dragged((drag.now = next)));
    };
    // Held at the edge of a week wider than the screen, a shift turns the week.
    const edge = () => {
      frame = 0;
      if (!drag?.moving || drag.part !== "whole") return;
      const box = scroller.getBoundingClientRect();
      const way = drag.x > box.right - 24 && drag.x > drag.startX ? 1
        : drag.x < box.left + 24 && drag.x < drag.startX ? -1 : 0;
      if (!way) return;
      scroller.scrollTo({ left: scroller.scrollLeft + way * 5, behavior: "instant" });
      follow();
      frame = nextAnimation(edge);
    };
    const end = (message) => {
      if (!drag) return;
      const { moving, release } = drag;
      drag = null;
      cancelAnimation(frame);
      frame = 0;
      if (moving) send(message);
      release?.();
    };
    board.addEventListener("pointerdown", (ev) => {
      const bar = ev.target.closest(".rota-bar");
      if (!bar || drag || !ev.isPrimary || ev.button || board.dataset.fixed) return;
      const { id, day, from, to } = bar.dataset;
      const place = { day: +day, from: +from, to: +to };
      drag = {
        id, place, now: place, part: ev.target.dataset.part ?? "whole", pointer: ev.pointerId,
        x: ev.clientX, startX: ev.clientX, scroll: scroller.scrollLeft, moving: false,
      };
      board.setPointerCapture(ev.pointerId);
    }, { signal });
    board.addEventListener("pointermove", (ev) => {
      if (!drag || ev.pointerId !== drag.pointer) return;
      drag.x = ev.clientX;
      if (!drag.moving) {
        if (Math.abs(drag.x - drag.startX) < 4) return;
        drag.moving = true;
        drag.release = hold(board);
        send(Message.Grabbed({ id: drag.id, ...drag.place }));
      }
      follow();
      if (!frame) frame = nextAnimation(edge);
    }, { signal });
    board.addEventListener("pointerup", (ev) => {
      if (ev.pointerId === drag?.pointer) end(Message.Dropped());
    }, { signal });
    board.addEventListener("pointercancel", (ev) => {
      if (ev.pointerId === drag?.pointer) end(Message.Cancelled());
    }, { signal });
    addEventListener("keydown", (ev) => {
      if (ev.key !== "Escape" || !drag?.moving) return;
      ev.preventDefault();
      ev.stopPropagation();
      end(Message.Cancelled());
    }, { signal, capture: true });

    const dayAt = () => {
      const { left } = scroller.getBoundingClientRect();
      const heads = [...scroller.querySelectorAll(".rota-day")];
      const near = heads.findIndex((el) => el.getBoundingClientRect().right > left + el.offsetWidth / 2 + (heads[0].offsetLeft || 0));
      return near < 0 ? 6 : near;
    };
    let shown = 0;
    scroller.addEventListener("scroll", () => {
      const day = dayAt();
      if (day !== shown) send(Message.ShowsDay({ day: (shown = day) }));
    }, { signal, passive: true });
    board.addEventListener("click", (ev) => {
      const to = ev.target.closest("[data-go]");
      if (!to) return;
      const head = scroller.querySelectorAll(".rota-day")[+to.dataset.go];
      const first = scroller.querySelector(".rota-day");
      scroller.scrollTo({
        left: head.getBoundingClientRect().left - first.getBoundingClientRect().left,
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      });
    }, { signal });
    return () => { drag?.release?.(); cancelAnimation(frame); };
  }),
);

/** The rota now: Leaf's state, the drop still on its way to it, and what is in hand. */
const standing = (props, model) => {
  const data = dataOf(props);
  const answers = answersOf(props.state);
  const moves = unitsOf(props.state, "move");
  const rota = rotaOf(data, answers, moves).map((s) =>
    model.held?.id === s.id ? { ...s, ...placeOf(model.held) }
      : model.landed?.id === s.id ? { ...s, ...placeOf(model.landed) } : s,
  );
  return { data, answers, moves, rota };
};
const placeOf = ({ day, from, to }) => ({ day, from, to });

const drop = ($) => {
  const { held } = $.model;
  if (!held) return $.model;
  const { data, rota } = standing($.props, { ...$.model, held: null });
  const s = rota.find((x) => x.id === held.id);
  if (!s || s.drop || samePlace(s, held)) return $.evolve({ held: null });
  const day = data.days[held.day].name;
  return $.evolve({ held: null, landed: held }).run(
    RecordAction.make({
      verb: "move",
      detail: {
        shift: s.id, day, from: clock(held.from), to: clock(held.to),
        base: { day: data.days[s.base.day].name, from: clock(s.base.from), to: clock(s.base.to) },
      },
      says: `moved ${s.who} to ${day} ${range(held.from, held.to)}`,
    }).pipe(Command.as(Message.Recorded({ id: s.id }))),
  );
};

const Rota = Html.component({
  name: "Rota",
  props: Schema.Struct({ ...widgetProps, value: Schema.optional(InputReading()) }),
  model: Schema.Struct({ active: Schema.NullOr(Schema.String), held: Held, landed: Held, day: Schema.Number }),
  message: Message,
}).make({
  init: () => ({ active: null, held: null, landed: null, day: 0 }),
  update: {
    Focused: ($, { id }) => $.evolve({ active: id }),
    Left: ($) => ($.model.held && !$.model.held.pointer ? drop($) : $.model),
    Grabbed: ($, held) => $.evolve({ held: { id: held.id, ...placeOf(held), pointer: true }, active: held.id }),
    Dragged: ($, place) =>
      $.model.held ? $.evolve({ held: { ...$.model.held, ...placeOf(place) } }) : $.model,
    Dropped: ($) => drop($),
    Cancelled: ($) => $.evolve({ held: null }),
    Stepped: ($, { by, part }) => {
      const { active, held } = $.model;
      if (!active || held?.pointer || !$.props.state?.move?.available) return $.model;
      const s = standing($.props, $.model).rota.find((x) => x.id === active);
      if (!s || s.drop) return $.model;
      let next = moved(s, by, part);
      if (samePlace(next, s) && part === "whole") {
        const day = s.day + Math.sign(by), long = s.to - s.from;
        if (day < 0 || day > 6) return $.model;
        next = by > 0 ? { day, from: OPENS, to: OPENS + long } : { day, from: CLOSES - long, to: CLOSES };
      }
      return $.evolve({ held: { id: active, pointer: false, ...next } }).run(
        Announce.make({ words: `${dataOf($.props).days[next.day].name} ${clock(next.from)} to ${clock(next.to)}` }),
      );
    },
    Recorded: ($, { id }) => ($.model.landed?.id === id ? $.evolve({ landed: null }) : $.model),
    ShowsDay: ($, { day }) => $.evolve({ day }),
    Answered: ($, { id, answer }) => {
      if (!$.props.state?.swap?.available || answersOf($.props.state)[id] === answer) return $.model;
      const { title } = dataOf($.props).swaps.find((s) => s.id === id);
      return $.run(
        RecordAction.make({
          verb: "swap", detail: { swap: id, answer }, says: `said ${answer} to ${title}`,
        }).pipe(Command.asNoop),
      );
    },
    Settled: ($) => {
      const { props } = $;
      const { data, answers, rota } = standing(props, { held: null, landed: null });
      if (!props.state?.settle?.available || data.swaps.some((s) => !answers[s.id])) return $.model;
      return $.run(
        RecordAction.make({
          verb: "settle",
          detail: {
            rota: rota.filter((s) => !s.drop).map((s) => ({
              shift: s.n, day: data.days[s.day].name, who: s.who, from: clock(s.from), to: clock(s.to),
              changed: Boolean(altered(s)),
            })),
            dropped: rota.filter((s) => s.drop).map((s) => `${s.n}: ${s.was.who}, ${data.days[s.was.day].name} ${range(s.was.from, s.was.to)}`),
            swaps: answers,
            problems: [
              ...clashes(data, rota).map(([, words]) => words),
              ...stretches(thinSlots(data, rota)).map((s) => `${data.days[s.day].name} ${range(s.from, s.to)}: ${inWords(s.here, s.need)}`),
            ],
            standing: standingOf(props.state),
          },
          says: "settled the week",
        }).pipe(Command.asNoop),
      );
    },
  },
  view: (h, model) => {
    const { data, answers, moves, rota } = standing(h.props, model);
    const live = !h.props.exhibit;
    const canMove = live && Boolean(h.props.state?.move?.available);
    const broken = clashes(data, rota);
    const brokenIds = new Set(broken.flatMap(([, , ids]) => ids));
    const thin = stretches(thinSlots(data, rota));
    const left = data.swaps.filter((s) => !answers[s.id]).length;
    const settledAt = h.props.state?.settle?.action ? h.props.state.settle.detail.standing : null;
    const settled = settledAt !== null && settledAt === standingOf(h.props.state);
    const canSettle = live && Boolean(h.props.state?.settle?.available) && !left && !settled;
    const x = (day, at) => pct((day * SPAN + at - OPENS) / (SPAN * 7));
    const w = (a, b) => pct((b - a) / (SPAN * 7));
    const box = (cls, key, day, a, b) =>
      h.span.key(key).class(cls).attr("aria-hidden", "true").style({ left: x(day, a), width: w(a, b) });
    const closed = data.days.flatMap((d, day) => {
      const a = d.need[0][0], b = d.need.at(-1)[1];
      return [box("rota-shut", `am${day}`, day, OPENS, a), box("rota-shut rota-eve", `pm${day}`, day, b, CLOSES)];
    });

    const keyRows = [
      { id: "rota.earlier", title: "Shift half an hour earlier", keys: ["ArrowLeft"], repeat: true, message: Message.Stepped({ by: -STEP, part: "whole" }) },
      { id: "rota.later", title: "Shift half an hour later", keys: ["ArrowRight"], repeat: true, message: Message.Stepped({ by: STEP, part: "whole" }) },
      { id: "rota.end-earlier", title: "Finish half an hour earlier", keys: ["Shift+ArrowLeft"], repeat: true, message: Message.Stepped({ by: -STEP, part: "to" }) },
      { id: "rota.end-later", title: "Finish half an hour later", keys: ["Shift+ArrowRight"], repeat: true, message: Message.Stepped({ by: STEP, part: "to" }) },
      { id: "rota.start-later", title: "Start half an hour later", keys: ["Shift+ArrowUp"], repeat: true, message: Message.Stepped({ by: STEP, part: "from" }) },
      { id: "rota.start-earlier", title: "Start half an hour earlier", keys: ["Shift+ArrowDown"], repeat: true, message: Message.Stepped({ by: -STEP, part: "from" }) },
      { id: "rota.keep", title: "Keep it here", keys: ["Enter"], when: Boolean(model.held), message: Message.Dropped() },
      { id: "rota.back", title: "Put it back", keys: ["Escape"], when: Boolean(model.held), message: Message.Cancelled() },
    ];

    const bar = (keys, s) => {
      const held = model.held?.id === s.id;
      const day = data.days[s.day].name;
      const label = `${s.who}, ${day}`;
      return h.div
        .key(s.id)
        .class("rota-bar")
        .attrs(datumMarks(s.id, null, { label: `${label} ${range(s.from, s.to)}`, identity: s.id }))
        .attrs({
          role: "group", "aria-roledescription": "shift", tabindex: "0",
          "aria-label": `${label} ${clock(s.from)} to ${clock(s.to)}`,
          "data-id": s.id, "data-day": String(s.day), "data-from": String(s.from), "data-to": String(s.to),
          "data-changed": altered(s) ? "" : undefined,
          "data-broken": brokenIds.has(s.id) ? "" : undefined,
          "data-held": held ? "" : undefined,
        })
        .style({ left: x(s.day, s.from), width: w(s.from, s.to) })
        .on("focus", Message.Focused({ id: s.id }))
        .on("blur", Message.Left())
        .children(
          h.span.key("from").class("rota-grip").attr("data-part", "from"),
          h.span.key("times").class("rota-times").children(
            h.span.key("a").children(`${brief(s.from)}–`), h.span.key("b").children(brief(s.to)),
          ),
          h.span.key("to").class("rota-grip rota-grip-to").attr("data-part", "to"),
          held
            ? h.span.key("tip").class("rota-tip").attr("aria-hidden", "true")
                .children(`${day.slice(0, 3)} ${range(s.from, s.to)}, ${s.to - s.from} h`)
            : null,
        );
    };

    const row = (keys, p) => {
      const hours = hoursOf(rota, p.name);
      const off = hours > p.max || (p.min !== undefined && hours < p.min);
      const mine = rota.filter((s) => !s.drop && s.who === p.name).sort((a, b) => a.n - b.n);
      return h.div.key(p.name).class("rota-row").children(
        h.div.key("name").class("rota-name").children(
          h.strong.key("n").children(p.name),
          h.span.key("h").class("rota-hours").attr("data-off", off ? "" : undefined)
            .children(`${hours} h, wants ${wants(p)}`),
        ),
        h.div.key("track").class("rota-track").children(
          ...closed,
          ...p.away.flatMap((a, i) => a.days.map((day) => box("rota-away", `away${i}-${day}`, day, a.from, CLOSES))),
          ...rota.filter((s) => altered(s) && s.was.who === p.name)
            .map((s) => box("rota-was", `was-${s.id}`, s.was.day, s.was.from, s.was.to)),
          ...mine.map((s) => bar(keys, s)),
        ),
      );
    };

    const swap = (s) => {
      const answer = answers[s.id];
      const effect = effectOf(data, answers, moves, s);
      const line = (cls, words) => h.li.key(cls + words).class(cls).children(words);
      const press = (value, label) =>
        h.button.key(value).attrs(pressAttributes("answer", "rota-press"))
          .attr("aria-pressed", String(answer === value))
          .attr("aria-label", `${label} to ${s.title}`)
          .attr("aria-disabled", String(!live || !h.props.state?.swap?.available))
          .on("click", Message.Answered({ id: s.id, answer: value }))
          .children(label);
      return h.article.key(s.id).class("rota-swap")
        .attrs(datumMarks(s.id, null, { label: `Swap: ${s.title}`, identity: s.id }))
        .children(
          h.h3.key("t").children(s.title),
          h.p.key("p").children(s.asks),
          h.p.key("if").class("rota-if").children("If yes"),
          h.ul.key("e").children(
            ...effect.bad.map((t) => line("rota-bad", t)),
            ...effect.good.map((t) => line("rota-good", t)),
            ...effect.hours.map(([t, worse]) => line(worse ? "rota-bad" : "rota-plain", t)),
          ),
          h.div.key("b").class("rota-answers").children(press("yes", "Yes"), press("no", "No")),
        );
    };

    const thinDays = data.days.flatMap((d, day) => {
      const here = thin.filter((s) => s.day === day);
      return here.length ? [[d.name, here.map((s) => `${range(s.from, s.to)} (${s.here} of ${s.need})`).join(", ")]] : [];
    });
    const gaps = thin.length + broken.length;

    return withKeys(h, { title: "Rota", rows: canMove ? keyRows : [] }, (keys) =>
      drawRoot(h, (root) =>
        root.children(
          h.div.key("board").class("rota-board").attr("data-fixed", canMove ? undefined : "1")
            .onMount(Hands())
            .children(
              h.div.key("days").class("rota-days").children(
                ...data.days.map((d, day) =>
                  h.button.key(d.name).attrs(pressAttributes("word", "rota-go"))
                    .attr("data-go", String(day)).attr("aria-label", `Show ${d.name}`)
                    .attr("aria-pressed", String(model.day === day))
                    .children(d.name.slice(0, 3)),
                ),
              ),
              keys.scope(h.div.key("scroll").class("rota-scroll").pipe(asReadingRegion({ name: "" }))).children(
                h.div.key("grid").class("rota-grid").children(
                  h.div.key("head").class("rota-row rota-head").children(
                    h.div.key("name").class("rota-name"),
                    h.div.key("track").class("rota-track").children(
                      ...data.days.map((d, day) =>
                        h.div.key(d.name).class("rota-day").style({ left: x(day, OPENS), width: w(OPENS, CLOSES) })
                          .children(
                            h.strong.key("d").children(d.name),
                            ...[d.need[0][0], 12, d.need.at(-1)[1]].map((t) =>
                              h.span.key(`t${t}`).class("rota-tick").style({ left: pct((t - OPENS) / SPAN) }).children(String(t))),
                          ),
                      ),
                    ),
                  ),
                  ...data.people.map((p) => row(keys, p)),
                  h.div.key("thin").class("rota-row rota-thin").children(
                    h.div.key("name").class("rota-name").children(
                      h.strong.key("n").children("Too few in"),
                      h.span.key("h").class("rota-hours").children("people in, of needed"),
                    ),
                    h.div.key("track").class("rota-track").children(
                      ...closed,
                      ...thin.map((s) =>
                        h.span.key(`${s.day}-${s.from}`).class("rota-short")
                          .style({ left: x(s.day, s.from), width: w(s.from, s.to) })
                          .children(h.span.key("w").children(`${s.here}/${s.need}`))),
                    ),
                  ),
                ),
              ),
              h.p.key("key").class("rota-key").children(
                h.span.key("1").children(h.i.class("k-changed"), "changed from your rota"),
                h.span.key("2").children(h.i.class("k-was"), "where it was"),
                h.span.key("3").children(h.i.class("k-away"), "can’t work"),
                h.span.key("4").children(h.i.class("k-broken"), "breaks a limit"),
              ),
            ),
          h.section.key("swaps").class("rota-swaps").attr("aria-label", "Swaps").children(...data.swaps.map(swap)),
          h.div.key("foot").class("rota-foot").children(
            h.section.key("gaps").class("rota-gaps").children(
              h.h2.key("t").children(gaps ? "Problems left in the rota" : "Nothing left to fix"),
              h.ul.key("l").children(
                ...broken.map(([k, words]) => h.li.key(k).class("rota-bad").children(words)),
                ...thinDays.map(([name, words]) =>
                  h.li.key(name).children(h.strong.key("d").children(name), ` too few in ${words}`)),
              ),
            ),
            h.section.key("settle").class("rota-settle").children(
              h.h2.key("t").children(settled ? "The week is settled" : "Settle the week"),
              h.p.key("p").attr("role", "status").children(
                settled ? "I’ll write everyone’s message from the rota above. Change anything and you can settle it again."
                  : left ? `${left === 1 ? "One swap still needs" : `${left} swaps still need`} your yes or no.`
                  : `${settledAt !== null ? "You’ve changed it since you settled. " : ""}I’ll write everyone’s message from the rota above${gaps ? ", with the problems listed here still in it" : ""}.`,
              ),
              h.button.key("b").attrs(pressAttributes("commit", "rota-press"))
                .attr("aria-pressed", String(settled)).attr("aria-disabled", String(!canSettle))
                .on("click", Message.Settled())
                .children(settled ? "Settled" : "Settle the week"),
            ),
          ),
        ),
      ),
    );
  },
});

export default defineWidget("lf-rota", Rota, {
  answerWords: (value) => {
    const said = Object.values(value?.swaps ?? {});
    return `Settled, ${said.filter((a) => a === "yes").length} of ${said.length} swaps agreed`;
  },
  answered: (state) => Boolean(state.settle?.action) && state.settle.detail.standing === standingOf(state),
  datumLabel: (key) => key.replace("-", " "),
});
