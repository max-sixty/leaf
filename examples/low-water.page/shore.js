/* What the page knows about a low water: when the rocks are bare, in daylight, while she
 * is free, and what the weather would do to it. Everything drawn, said and handed over is
 * read from here, so no two parts of the page can disagree.
 *
 * `prepare` reads the data once. `settle` reads her rules and corrections over it. */
import {
  clockOf,
  dateOf,
  DAY,
  dayKey,
  feet,
  fromLocal,
  HOUR,
  lengthOf,
  local,
  MINUTE,
  MONTHS,
  spanOf,
  timeOf,
  WEEKDAYS,
} from "./clock.js";
import { dayAt, moons } from "./sky.js";
import { curve, STEP } from "./tide.js";

export const SHAPE = "9413450"; // Monterey, whose shape Santa Cruz takes
export const RANGE = { low: -1.8, high: 2 }; // how far the counting height can be pulled
/** How much higher than the table the page allows for when it says to be off the rocks. */
export const SPARE = 1;

const minutesOf = (text) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3));

// ---- The data, read once ---------------------------------------------------------------

const readings = new WeakMap();
export function prepare(shore) {
  let known = readings.get(shore);
  if (!known) readings.set(shore, (known = read(shore)));
  return known;
}

function read(shore) {
  const now = fromLocal(shore.now);
  const hilo = Object.values(shore.stations)[0].hilo;
  const from = fromLocal(hilo[0][0].slice(0, 10));
  const lastDay = fromLocal(hilo.at(-1)[0].slice(0, 10));
  const days = [];
  for (let at = from + 12 * HOUR; at < lastDay + DAY; at += DAY) {
    const key = dayKey(at);
    days.push({ key, noon: at, ...local(at), start: fromLocal(key) });
  }
  const dayIndex = new Map(days.map(({ key }, i) => [key, i]));
  const until = days.at(-1).start + DAY;
  const count = Math.round((until - from) / STEP);
  const curves = new Map();
  const curveOf = (station) => {
    if (!curves.has(station)) {
      const own = shore.stations[station];
      const shape = own.harcon.length ? own : shore.stations[SHAPE];
      curves.set(station, curve(own, shape, from, count));
    }
    return curves.get(station);
  };
  const calendar = readCalendar(shore.calendar, days);
  const places = shore.places.map((place) => {
    const sea = shore.forecast[place.spot];
    const suns = days.map(({ noon }) => dayAt(noon, place.lat, place.lng));
    let lows = null;
    const known = {
      ...place,
      suns,
      stationName: shore.stations[place.station].name,
      get curve() {
        return curveOf(place.station);
      },
      forecast: readForecast(sea),
      get lows() {
        return (lows ??= known.curve.turns
          .map((turn, i) => ({ ...turn, i }))
          .filter(({ low, i }) => low && i > 0 && i < known.curve.turns.length - 1)
          .map((turn) => {
            const day = dayIndex.get(dayKey(turn.ms));
            return { ...turn, day, id: `${place.id}/${stamp(turn.ms)}` };
          }));
      },
    };
    return known;
  });
  const byId = new Map(places.map((place) => [place.id, place]));
  const lowOn = (place, date) =>
    byId
      .get(place)
      .lows.filter(({ ms }) => dayKey(ms) === date)
      .reduce((a, b) => (a && a.v <= b.v ? a : b), null);
  const moves = shore.moves.map(({ place, from: a, to, on, why }) => ({
    from: lowOn(place, a).id,
    to: lowOn(place, to).id,
    on,
    why,
  }));
  return {
    shore,
    now,
    from,
    until,
    days,
    calendar,
    places,
    place: (id) => byId.get(id),
    moons: moons(from, until, -122.2),
    holds: shore.holds.map(({ place, low, on, who, height, for: reason }) => ({
      id: lowOn(place, low).id,
      on,
      who,
      height,
      for: reason,
    })),
    moves,
    // The day the families have been answering about (the latest move target).
    asked: moves.length ? moves.at(-1).to : null,
    trips: new Map(
      shore.trips.map(({ place, low, text }) => [lowOn(place, low).id, text]),
    ),
  };
}

const stamp = (ms) => {
  const at = local(ms);
  const minutes = Math.round(at.minutes);
  return `${dayKey(ms)}T${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
};

function readCalendar({ offs, weekly, busy }, days) {
  return days.map(({ key, weekday }) => {
    const off = offs.find(([a, b]) => key >= a && key <= b);
    const free = Boolean(off) || weekday === 0 || weekday === 6;
    const taken = busy
      .filter(([date]) => date === key)
      .map(([, a, b, what]) => ({ from: minutesOf(a), to: minutesOf(b), what }));
    for (const { weekday: on, from, to, what } of weekly)
      if (on === weekday && !off)
        taken.push({ from: minutesOf(from), to: minutesOf(to), what });
    return { free, off: off?.[2] ?? null, taken };
  });
}

function readForecast(sea) {
  const from = fromLocal(sea.from);
  const end = (list) => from + (list.findLastIndex((v) => v !== null) + 1) * HOUR;
  const at = (list, ms) => {
    const i = (ms - from) / HOUR;
    if (i < 0 || i > list.length - 1) return null;
    const a = list[Math.floor(i)];
    const b = list[Math.ceil(i)];
    return a === null || b === null ? null : a + (b - a) * (i % 1);
  };
  const n = sea.waves.findLastIndex((v) => v !== null);
  // To the tenth of a foot that is said, so that the word never outruns the figures.
  const tenths = (i) => Math.round((sea.waves[i] ?? sea.waves[n]) * 10);
  const change = n < 0 ? 0 : tenths(n) - tenths(n - 3);
  return {
    ...sea,
    from,
    // How the forecast leaves the sea, against three hours earlier.
    last:
      n < 0
        ? null
        : {
            ms: from + n * HOUR,
            height: sea.waves[n],
            heading: change < 0 ? "falling" : change > 0 ? "rising" : "steady",
          },
    seaEnds: end(sea.waves),
    windEnds: end(sea.wind),
    wavesAt: (ms) => at(sea.waves, ms),
    windAt: (ms) => at(sea.wind, ms),
    rainAt: (ms) => at(sea.rain, ms),
    /** The hours a window touches, for the sentence and the table behind it. */
    hours: (a, b) => {
      const rows = [];
      for (
        let i = Math.floor((a - from) / HOUR);
        i <= Math.ceil((b - from) / HOUR);
        i++
      )
        if (i >= 0 && i < sea.wind.length)
          rows.push({
            ms: from + i * HOUR,
            waves: sea.waves[i],
            period: sea.period[i],
            wind: sea.wind[i],
            gusts: Math.max(sea.gusts[i] ?? 0, sea.wind[i] ?? 0),
            chance: sea.chance[i],
            rain: sea.rain[i],
            cloud: sea.cloud[i],
          });
      return rows;
    },
  };
}

// ---- Her rules -------------------------------------------------------------------------

/** What she is looking for: a ledge she knows by name, which stands at its own height at
 *  each place, or one height for all of them; for whom (`who`); and between what hours, from
 *  the earliest she can set out to the latest she would be on the rocks. */
export const OPENING = {
  height: "anemones",
  who: "family",
  free: [420, 1080],
  school: [930, 1080],
  class: [540, 810],
  minutes: 60,
  waves: {},
};
/** The part of the rules a held day keeps. The most waves she would go in isn't: a lower
 *  limit is a reason to look again at every plan. */
export const kept = ({ waves, ...rules }) => rules;

const measure = (ledges, height) => {
  const ledge =
    typeof height === "string" ? ledges.find(({ id }) => id === height) : null;
  return {
    height: ledge ? ledge.ft : height,
    counts: ledge ?? ledges.find(({ ft }) => Math.abs(ft - height) < 0.05) ?? null,
  };
};

/** The rules with her corrections to the ledges read over them. */
export function settle(known, rules, corrections) {
  const places = known.places.map((place) => {
    const ledges = place.ledges.map((ledge) => {
      const fixed = corrections[`${place.id}/${ledge.id}`];
      if (fixed === undefined || fixed === ledge.ft) return ledge;
      return {
        ...ledge,
        read: ledge.ft,
        ft: fixed,
        until: undefined,
        usual: undefined,
        unsure: undefined,
      };
    });
    const pathLedge = ledges.find(({ id }) => id === "path");
    return {
      place,
      ledges,
      ...measure(ledges, rules.height),
      waves: rules.waves[place.id] ?? place.waves,
      path: pathLedge.ft,
      pathLedge,
      rules,
    };
  });
  return { rules, places, at: (id) => places.find(({ place }) => place.id === id) };
}

/** A place's effective path-back height on `dayKey`, honoring seasonal scour (`until`/`usual`). */
export const pathOn = (settled, dayKey) => {
  const ledge = settled.pathLedge;
  return ledge?.until && ledge.usual !== undefined && dayKey > ledge.until
    ? ledge.usual
    : settled.path;
};

/** The stretch around a low water when the sea stands under `height`, or null. */
export function under(place, low, height) {
  if (low.v >= height) return null;
  const { turns, at } = place.curve;
  const before = turns[low.i - 1].ms;
  const after = turns[low.i + 1].ms;
  const edge = (step, end) => {
    let ms = low.ms;
    while ((step < 0 ? ms > end : ms < end) && at(ms) < height) ms += step;
    if (step < 0 ? ms <= end : ms >= end) return end;
    const back = ms - step;
    const a = at(back);
    const b = at(ms);
    return back + (step * (height - a)) / (b - a);
  };
  return [edge(-STEP, before), edge(STEP, after)];
}

const minus = (spans, a, b) =>
  spans.flatMap(([x, y]) =>
    b <= x || a >= y
      ? [[x, y]]
      : [...(a > x ? [[x, a]] : []), ...(b < y ? [[b, y]] : [])],
  );
const longest = (spans) =>
  spans.reduce(
    (best, s) => (best && best[1] - best[0] >= s[1] - s[0] ? best : s),
    null,
  );

/** One low water at a place, by her rules: when she could be on the rocks, and if she
 *  couldn't, what stops her (`why`). Whatever stops her, `weather` says what the sea and
 *  the wind would do then, as far as anybody knows. */
export function look(known, settled, low) {
  const { place, height } = settled;
  const { who } = settled.rules;
  const room = known.shore.class;
  const minFor =
    who === "class"
      ? (settled.rules.classMinutes ?? room.minutes ?? settled.rules.minutes)
      : settled.rules.minutes;
  const least = minFor * MINUTE;
  const drive = place.drive * MINUTE;
  const day = known.days[low.day];
  const path = pathOn(settled, day.key);
  const { free, taken: baseTaken } = known.calendar[low.day];
  const classBusy =
    who === "class"
      ? (room.busy ?? [])
          .filter(([date]) => date === day.key)
          .map(([, a, b, what]) => ({ from: minutesOf(a), to: minutesOf(b), what }))
      : [];
  const taken = classBusy.length ? [...baseTaken, ...classBusy] : baseTaken;
  const sun = place.suns[low.day];
  const at = (m) => fromLocal(day.key) + m * MINUTE + shiftOf(day, m);
  const bare = under(place, low, height);
  const lit = bare && [Math.max(bare[0], sun.sunrise), Math.min(bare[1], sun.sunset)];
  const over = ([a, b]) => weatherOver(place, a, b, settled.waves);
  const base = {
    by: settled,
    most: settled.waves,
    path,
    minFor,
    low,
    sun,
    day,
    free,
    bare,
    lit,
    turn: low.ms,
    pathCovers: under(place, low, path)?.[1] ?? null,
    // Where a sea running a foot over the table would cut the path.
    early: under(place, low, path - SPARE),
    weather: over(
      !bare ? [low.ms - HOUR, low.ms + HOUR] : lit[1] - lit[0] > 0 ? lit : bare,
    ),
  };
  const no = (why, more) => ({ ...base, ok: false, why, ...more });
  if (!bare) return no("covered");
  if (bare[1] - bare[0] < least) return no("brief");
  if (lit[1] - lit[0] < least) return no("dark");
  if (who === "class" && free) return no("noschool");
  if (who === "class" && room.weekdays && !room.weekdays.includes(day.weekday))
    return no("district");
  const [out, latest] =
    settled.rules[who === "class" ? "class" : free ? "free" : "school"];
  const long = (span) => (span ? Math.max(0, span[1] - span[0]) : 0);
  // For the class, `latest` is back at school, so subtract the return drive.
  const offCap = who === "class" ? at(latest) - drive : at(latest);
  const mine = [Math.max(lit[0], at(out) + drive), Math.min(lit[1], offCap)];
  if (long(mine) < least) return no(free ? "hours" : "school", { got: long(mine) });
  let spans = [mine];
  let clash = null;
  for (const { from, to, what } of taken) {
    // She has to drive between the two.
    const next = minus(spans, at(from) - drive, at(to) + drive);
    if (next.join() !== spans.join()) clash = what;
    spans = next;
  }
  let span = longest(spans);
  if (long(span) < least) return no("clash", { clash, got: long(span) });
  // Never past the time a high-running sea would reach the way back.
  const { early } = base;
  const safe = early && [Math.max(span[0], early[0]), Math.min(span[1], early[1])];
  if (long(safe) < least) return no("path", { got: long(safe) });
  // Whole minutes, inward, so that the times as printed are the times that hold.
  span = [Math.ceil(safe[0] / MINUTE) * MINUTE, Math.floor(safe[1] / MINUTE) * MINUTE];
  const weather = over(span);
  return {
    ...base,
    arrive: span[0],
    off: span[1],
    leave: span[0] - drive,
    weather,
    // What makes her leave while the rocks are still bare.
    next:
      taken.find(({ from }) => Math.abs(at(from) - drive - span[1]) < 2 * MINUTE) ??
      null,
    cut: safe[1] < longest(spans)[1],
    ok: !weather.spoils,
    why: weather.spoils,
  };
}

// Minutes past midnight on a day the clocks change.
const shiftOf = (day, m) => {
  const plain = fromLocal(day.key) + m * MINUTE;
  return m * MINUTE - local(plain).minutes * MINUTE;
};

/** The worst of the forecast over a window. `known` says how much of it there is. */
export function weatherOver(place, a, b, most = place.waves) {
  const { forecast } = place;
  const hours = forecast.hours(a, b);
  const max = (key) =>
    hours.reduce((m, h) => (h[key] === null ? m : Math.max(m ?? -1, h[key])), null);
  const inSea = b <= forecast.seaEnds && hours.length > 0;
  const inWind = b <= forecast.windEnds && hours.length > 0;
  const waves = inSea ? max("waves") : null;
  const gusts = inWind ? max("gusts") : null;
  const spoils =
    waves !== null && waves > most
      ? "waves"
      : gusts !== null && gusts > place.gusts
        ? "wind"
        : null;
  return {
    known: inSea ? "sea" : inWind ? "wind" : "tide",
    hours,
    waves,
    period: inSea ? hours.find((h) => h.waves === waves).period : null,
    wind: inWind ? max("wind") : null,
    gusts,
    chance: inWind ? max("chance") : null,
    spoils,
  };
}

/** Every low water at a place with what she could make of it. */
export function looks(known, settled, holds = new Map()) {
  return settled.place.lows.map((low) =>
    lookHeld(known, settled, low, holds.get(low.id)),
  );
}

/** A day she holds is planned by the rules it was held by: what she is searching for since
 *  is no reason to change a plan, or to hide it. `search` is what the day comes to by the
 *  rules she has now. */
export function lookHeld(known, settled, low, hold) {
  const search = look(known, settled, low);
  if (!hold) return search;
  const rules = { ...settled.rules, ...(hold.rules ?? kept(OPENING)) };
  const by = { ...settled, rules, ...measure(settled.ledges, rules.height) };
  return { ...look(known, by, low), search };
}

// ---- What stands held ------------------------------------------------------------------

/** The days in her calendar: what the agent put there, moved, and what she has pressed
 *  since. Each names the day it was moved from, if it was. */
export function holdsOf(known, pressed = {}) {
  const held = new Map(
    known.holds.map(({ id, on, who, height, for: reason }) => [
      id,
      {
        id,
        on,
        ...(reason ? { for: reason } : {}),
        ...(who || height
          ? {
              rules: {
                ...kept(OPENING),
                ...(who ? { who } : {}),
                ...(height ? { height } : {}),
              },
            }
          : {}),
      },
    ]),
  );
  for (const { from, to, on, why } of known.moves) {
    const was = held.get(from);
    held.delete(from);
    held.set(to, {
      id: to,
      on: was?.on ?? on,
      ...(was?.rules ? { rules: was.rules } : {}),
      moved: { from, on, why, prior: was?.moved ?? null },
    });
  }
  for (const [id, { held: on, rules }] of Object.entries(pressed)) {
    if (on) held.set(id, { ...held.get(id), id, rules });
    else held.delete(id);
  }
  return [...held.values()].sort((a, b) =>
    a.id.split("/")[1] < b.id.split("/")[1] ? -1 : 1,
  );
}

// ---- Words -----------------------------------------------------------------------------

const list = (words) =>
  words.length < 2
    ? words.join("")
    : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
export { list };

/** The first day a forecast reaches a window: `days` ahead of it. */
export const reaches = (known, ends, ms) => {
  const ahead = Math.floor((ends - known.now) / DAY);
  // Null where it should be in the forecast already and isn't.
  return ahead < 0 || ms - ahead * DAY < known.now ? null : dateOf(ms - ahead * DAY);
};

/** What the sea would be like, which is said of every day before anything else, whatever
 *  else rules it out: the waves that are forecast, or on the days after the forecast ends,
 *  how it leaves the sea and which way that is going. `alarm` where it is more than she
 *  would go in. */
export function seaWords(known, place, view) {
  const { weather, most, turn } = view;
  const { last } = place.forecast;
  const said = [];
  let alarm = Boolean(weather.spoils);
  if (weather.waves !== null)
    said.push(
      `Waves ${weather.waves.toFixed(1)} ft, ${Math.round(weather.period)} seconds apart${weather.waves > most ? `: you stop at ${most}` : ""}.`,
    );
  else if (last && turn > known.now && turn - last.ms < NEAR) {
    alarm ||= last.height > most;
    said.push(
      `Waves are ${last.height.toFixed(1)} ft and ${last.heading} where the forecast ends, ${dateOf(last.ms)}${last.height > most ? `: you stop at ${most}` : ""}.`,
    );
  }
  if (weather.gusts !== null && weather.gusts > place.gusts)
    said.push(
      `Gusts of ${Math.round(weather.gusts)} knots: you stop at ${place.gusts}.`,
    );
  return { words: said.join(" "), alarm };
}
/** How long after a forecast ends the sea it leaves still tells her something. */
const NEAR = 7 * DAY;

/** The wind and rain, and what isn't known yet, for a day she could go. */
export function weatherWords(known, place, view) {
  const { weather, arrive, next, cut, early } = view;
  const { forecast } = place;
  const waves = reaches(known, forecast.seaEnds, arrive);
  const wind = reaches(known, forecast.windEnds, arrive);
  const said = [];
  if (next) said.push(`Off early for ${next.what} at ${clockOf(next.from)}.`);
  else if (cut)
    said.push(`Off early: a sea a foot high reaches the path at ${timeOf(early[1])}.`);
  if (weather.wind !== null)
    said.push(
      `Wind ${Math.round(weather.wind)} knots, gusting ${Math.round(weather.gusts)}.`,
      `Rain ${weather.chance >= 50 ? "likely" : weather.chance >= 25 ? "possible" : "unlikely"} (${Math.round(weather.chance)}%).`,
    );
  if (weather.known === "wind")
    said.push(
      waves
        ? `First look at the waves ${waves}.`
        : "No wave forecast came back for this day: check before you go.",
    );
  if (weather.known === "tide")
    said.push(
      waves && wind
        ? `Only the tide is known this far off. Wind from ${wind}, waves from ${waves}.`
        : "Only the tide is known: no forecast came back for this day. Check before you go.",
    );
  return said.join(" ");
}

/** Why she couldn't go. */
export function whyNot(view) {
  const { why, bare, lit, low, sun, clash, got, by, free, minFor } = view;
  const { place, counts, height, rules } = by;
  const ledge = counts ? counts.name.toLowerCase() : `${feet(height)} line`;
  const need = (minFor ?? rules.minutes) * MINUTE;
  const most = () =>
    `the most you’d get there is ${lengthOf(got)}, not ${lengthOf(need)}`;
  // Whole minutes, inward, as a good day's are.
  const span =
    bare &&
    `Bare ${spanOf(Math.ceil(bare[0] / MINUTE) * MINUTE, Math.floor(bare[1] / MINUTE) * MINUTE)}`;
  switch (why) {
    case "covered":
      return `The sea only falls to ${feet(low.v)}, ${counts ? `which leaves the ${ledge} covered` : `not to ${feet(height)}`}.`;
    case "brief":
      return `The ${ledge} would be bare for only ${lengthOf(bare[1] - bare[0])}.`;
    case "dark":
      return `${span}, ${lit[1] > lit[0] ? `with ${lengthOf(lit[1] - lit[0])} of it in daylight` : "all of it in the dark"}. Sunrise ${timeOf(sun.sunrise)}, sunset ${timeOf(sun.sunset)}.`;
    case "noschool":
      return `${span}, but there’s no school.`;
    case "district":
      return `${span}, but district policy is Tuesday–Thursday only for field trips.`;
    case "school":
    case "hours":
      return got > 0
        ? `${span}. With the ${lengthOf(place.drive * MINUTE)} drive ${free ? "" : "from school "}${most()}.`
        : `${span}, ${free ? "outside the hours you’ve set" : rules.who === "class" ? "outside the class’s hours" : "while you’re at school"}.`;
    case "clash":
      return got > 0
        ? `${span}. With ${clash} ${most()}.`
        : `${span}, but you have ${clash}.`;
    case "path":
      return `${span}, but a sea running a foot high would cut the way back too soon.`;
    default:
      return "";
  }
}

export const dayWords = (known, view) => {
  const { off, free } = known.calendar[view.low.day];
  return off ?? (free ? "" : "School day");
};

/** Upcoming dates a seasonal ledge change drops or shortens, worked out from the curve. */
export function seasonalImpact(known, settled) {
  const ledge = settled.pathLedge;
  if (!ledge?.until || ledge.usual === undefined || ledge.usual === ledge.ft)
    return null;
  const before = {
    ...settled,
    path: ledge.usual,
    pathLedge: { ...ledge, ft: ledge.usual, until: undefined },
  };
  const dropped = [];
  const shortened = [];
  for (const low of settled.place.lows) {
    if (low.ms < known.now) continue;
    const day = known.days[low.day];
    if (day.key > ledge.until) continue;
    const was = look(known, before, low);
    const now = look(known, settled, low);
    if (was.ok && !now.ok) dropped.push({ was, now });
    else if (was.ok && now.ok && (was.arrive !== now.arrive || was.off !== now.off))
      shortened.push({ was, now });
  }
  return { ledge, dropped, shortened };
}

/** The calendar entry, as the agent is to write it. */
export function entry(known, view) {
  const { place, rules } = view.by;
  const path = view.path ?? view.by.path;
  const { home, class: room } = known.shore;
  const early = view.early
    ? `, or ${timeOf(view.early[1])} if the sea runs a foot high`
    : "";
  return [
    `Tide pools${rules.who === "class" ? ` with ${room.name}` : ""}, ${place.name}`,
    `${dateOf(view.turn)} ${local(view.turn).year}`,
    `Leave ${view.free ? home : "school"} ${timeOf(view.leave)}`,
    `On the rocks ${timeOf(view.arrive)}`,
    `Tide turns ${timeOf(view.turn)}, ${feet(view.low.v)}`,
    `Off the rocks by ${timeOf(view.off)}${rules.who === "class" ? ` (back at school ${timeOf(view.off + place.drive * MINUTE)})` : ""}`,
    `Path back (${feet(path)}) covers ${timeOf(view.pathCovers)}${early}`,
    ...(rules.who === "class" && place.permit ? [place.permit] : []),
  ];
}

const DUSK = 30 * MINUTE;

/** Families whose drive cap excludes this beach. */
export const skippedByDrive = (known, view) =>
  view.by.rules.who === "class"
    ? []
    : known.shore.families.filter(
        ({ answer, maxDrive }) =>
          answer !== "no" && maxDrive && view.by.place.drive > maxDrive,
      );

/** Who a day's note goes to. */
export const readers = (known, view) =>
  view.by.rules.who === "class"
    ? [known.shore.class.to]
    : known.shore.families
        .filter(
          ({ answer, maxDrive }) =>
            answer !== "no" && (!maxDrive || view.by.place.drive <= maxDrive),
        )
        .map(({ who }) => who);

const first = ({ who }) => who.split(" ")[0];

/** The note about a day: an invitation, a confirmation to those who have answered already,
 *  or a page for the class's parents. */
export function letter(known, view, hold = null) {
  const { place, rules, waves: most } = view.by;
  const { weather, arrive, off, turn, leave, low, sun } = view;
  const { families, class: room, gear } = known.shore;
  const { last } = place.forecast;
  const look = reaches(known, place.forecast.seaEnds, arrive);
  const forClass = rules.who === "class";
  const day = `${place.name} on ${dateOf(arrive)}`;
  const sign = forClass ? room.sign : "Marguerite";
  const hello = forClass ? "Dear parents," : "Hello all,";
  const high =
    last && arrive - last.ms < NEAR && last.height > most
      ? `The sea is rough until then: the forecast stops on ${dateOf(last.ms)} with waves of ${last.height.toFixed(0)} ft and ${last.heading}, and we only go in ${most} or less. `
      : "";
  const over =
    weather.spoils === "waves"
      ? `waves of ${weather.waves.toFixed(0)} ft, and we only go in ${most} or less`
      : `gusts of ${weather.gusts?.toFixed(0)} knots, and we stop at ${place.gusts}`;
  const sea = weather.spoils
    ? `The forecast has ${over}, so it may well be off. I’ll look again the night before and tell you.`
    : weather.known === "sea"
      ? "I’ve checked the waves and wind and they look fine, but I’ll look again the night before."
      : look
        ? `${high || "It’s too early to know the waves. "}I’ll look from ${look} on and tell you if it’s off.`
        : `${high}I don’t have the waves for this day yet. I’ll check before we go and tell you if it’s off.`;
  const walk =
    turn < off
      ? `The tide turns at ${timeOf(turn)}, and at ${timeOf(off)} we all walk back, whatever anyone has just found.`
      : `At ${timeOf(off)} we all walk back, whatever anyone has just found: the tide turns at ${timeOf(turn)}.`;
  // Where the light is short at either end of it, the note says so.
  const dark = sun.sunset - off < DUSK;
  const night = dark
    ? ` The sun sets at ${timeOf(sun.sunset)}, so it will be getting dark on the way back.`
    : "";
  const torch = dark || arrive - sun.sunrise < DUSK ? ", a torch" : "";
  const rule = place.rule
    ? " We look and put everything back; nothing goes home in a bucket."
    : "";
  const shoes = gear || "Shoes that can get wet";
  if (forClass)
    return [
      hello,
      `${room.name} is going to the tide pools at ${day}. We leave school at ${timeOf(leave)}, are on the rocks from ${timeOf(arrive)}, and are back at school by ${timeOf(off + place.drive * MINUTE)}. ${walk}${night}`,
      sea,
      `${shoes}${torch}, a dry pair of socks, something warm, and a packed lunch.${rule}`,
      `I need ${room.drivers ?? 3} parent drivers to take ${room.children} children and walk with us (please bring a booster seat if your child uses one and return the permission slip). Tell me if you can drive.`,
      sign,
    ].join("\n\n");
  const asked = low.id === known.asked;
  const active = families.filter(
    ({ answer, maxDrive }) => answer !== "no" && (!maxDrive || place.drive <= maxDrive),
  );
  const coming = asked ? active.filter(({ answer }) => answer === "yes") : [];
  const open = active.filter((family) => !coming.includes(family));
  const heads = coming.reduce((sum, { party }) => sum + party, 0);
  const late = coming.filter(
    ({ from }) => from && fromLocal(`${dayKey(arrive)} ${from}`) > arrive,
  );
  const purpose = hold?.for ? ` ${hold.for}` : "";
  return [
    hello,
    `${asked ? "We’re on for the tide" : view.by.counts?.id === "stars" ? "Tide pools for sea stars" : "Tide"} ${asked || view.by.counts?.id === "stars" ? "" : "pools "}at ${day}. Be there at ${timeOf(arrive)}. ${walk}${night}${purpose}`,
    sea,
    `${shoes}${torch}, a dry pair of socks, and something warm.${rule}`,
    asked
      ? `So far it’s ${list(coming.map(first))} with ${heads} between them, and the three of us.${late.map((family) => ` ${first(family)}, ${clockOf(minutesOf(family.from))} is fine.`).join("")}${open.length ? ` ${list(open.map(first))}, are you coming?` : ""}`
      : "Tell me if you’re coming and how many.",
    sign,
  ].join("\n\n");
}

/** The note to those who have been told of a day she has let go, or whose conditions broke. */
export function callingOff(known, view, to) {
  const { class: room, gear } = known.shore;
  const forClass = to.includes(room.to);
  const { place, waves: most, pathLedge } = view.by;
  const { waves } = view.weather;
  const why =
    view.why === "path"
      ? ` Winter surf has scoured the path back (${feet(view.path ?? view.by.path)}${pathLedge?.until ? " through March" : ""}), so a foot of surge cuts the way back too soon.`
      : waves > most
        ? ` Waves of ${waves.toFixed(0)} ft are forecast, and we stop at ${most}.`
        : "";
  const footwear = !forClass && gear ? `\n\nFor the next one: ${gear}.` : "";
  return [
    forClass ? "Dear parents," : "Hello all,",
    `The tide pools at ${place.name} on ${dateOf(view.turn)} are off.${why} Please don’t go down without us.`,
    `I’ll send another date.${footwear}`,
    forClass ? room.sign : "Marguerite",
  ].join("\n\n");
}

/** The times a letter names that aren't this day's, as "1:16 pm", and the dates it names. */
export function staleTimes(text, known, view) {
  const said = [...text.matchAll(/\b(1[0-2]|[1-9]):([0-5]\d) ?(am|pm)\b/g)].map(
    ([, h, m, half]) => `${h}:${m} ${half}`,
  );
  const right = [
    view.arrive,
    view.off,
    view.turn,
    view.leave,
    view.pathCovers,
    view.early?.[1],
    view.sun.sunset,
    view.sun.sunrise,
    view.off + view.by.place.drive * MINUTE,
  ]
    .filter(Boolean)
    .map((ms) => timeOf(ms))
    .concat(
      known.shore.families
        .filter(({ from }) => from)
        .map(({ from }) => clockOf(minutesOf(from))),
    );
  const dates = [
    ...text.matchAll(
      new RegExp(`\\b(${WEEKDAYS.join("|")}) (\\d{1,2}) (${MONTHS.join("|")})\\b`, "g"),
    ),
  ].map(([d]) => d);
  return { times: [...new Set(said)].filter((t) => !right.includes(t)), dates };
}

/** Her rules in words that make sense alone in the page's log. */
export function rulesWords(settled) {
  const { free, school, class: room, minutes, who, height } = settled[0].rules;
  const clock = (m) => timeOf(fromLocal("2027-01-05") + m * MINUTE);
  const hours = ([a, b]) => `set out from ${clock(a)}, off the rocks by ${clock(b)}`;
  return [
    `Looking for ${typeof height === "string" ? settled[0].counts.name.toLowerCase() : feet(height)} ${who === "class" ? "with the class" : "with the family"}`,
    ...settled.map(
      ({ place, height: ft, waves }) =>
        `${place.name}: ${feet(ft)} or lower, waves to ${waves} ft`,
    ),
    ...(who === "class"
      ? [`class: ${hours(room)}`]
      : [`days off: ${hours(free)}`, `school days: ${hours(school)}`]),
    `at least ${lengthOf(minutes * MINUTE)}`,
  ].join("; ");
}
