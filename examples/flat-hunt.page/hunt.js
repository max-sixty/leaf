/* What the page works out about the apartments: what was read from each advert, what it
 * leaves out, what it costs all in, which rules put it out, and Saturday's round. Nothing
 * here draws anything. */
import {
  fieldTo,
  journey,
  minutesFrom,
  placeAt,
  stopNear,
  wholeMinutes,
} from "./reach.js";

export const money = (n) => `$${Math.round(n).toLocaleString("en-US")}`;
const DAY = 86400000;
const utc = (iso) =>
  Date.UTC(
    ...iso
      .slice(0, 10)
      .split("-")
      .map((n, i) => n - (i === 1)),
  );
const MONTHS =
  "January February March April May June July August September October November December".split(
    " ",
  );
const DAYS = "Sunday Monday Tuesday Wednesday Thursday Friday Saturday".split(" ");
export const daysBetween = (a, b) => Math.round((utc(b) - utc(a)) / DAY);
export const dayName = (iso) => DAYS[new Date(utc(iso)).getUTCDay()];
export const longDate = (iso) =>
  `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${Number(iso.slice(8, 10))}`;
export const clock = (minutes) => {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")}${h < 12 ? " am" : " pm"}`;
};
export const inWords = (n) =>
  "no one two three four five six seven eight nine ten eleven twelve".split(" ")[n] ??
  String(n);
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const listed = (words) =>
  words.length < 2
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;

// ---- Reading an advert ---------------------------------------------------------------

const ORDINAL = [
  "Garden level",
  "First floor",
  "Second floor",
  "Third floor",
  "Fourth floor",
  "Fifth floor",
  "Sixth floor",
  "Seventh floor",
];
const beside = (value) => value.split(":");

/** Every fact the page reads: its name, its answers, how a value is said, and the
 *  question to the agent where it isn't known. */
export const FACTS = {
  floor: {
    topic: "the floor",
    gap: "Floor",
    name: "Floor",
    values: ["0", "1", "2", "3", "4", "5", "6", "7"],
    say: (v) => ORDINAL[v] ?? `Floor ${v}`,
    ask: "Which floor is it on?",
  },
  lift: {
    topic: "an elevator",
    gap: "Elevator",
    name: "Elevator",
    values: ["yes", "no"],
    say: (v) => (v === "yes" ? "Elevator" : "No elevator"),
    ask: "Is there an elevator?",
    matters: (f) => !f.floor || Number(f.floor.value) > 2,
  },
  faces: {
    topic: "which way it faces",
    gap: "Street or back",
    name: "Faces",
    values: ["street", "back"],
    say: (v) => (v === "street" ? "Faces the street" : "Faces the back"),
    ask: "Do the windows face the street or the back?",
  },
  heat: {
    topic: "heat",
    gap: "Heat",
    name: "Heat",
    values: ["included", "gas", "electric", "oil"],
    say: (v) =>
      ({
        included: "Heat in the rent",
        gas: "Gas heat, you pay",
        electric: "Electric heat, you pay",
        oil: "Oil heat, you pay",
      })[beside(v)[0]],
    ask: "Is heat included, and if it isn't, is it gas or electric?",
  },
  laundry: {
    topic: "laundry",
    gap: "Laundry",
    name: "Laundry",
    values: ["unit", "building", "none"],
    say: (v) =>
      ({
        unit: "Laundry in the apartment",
        building: "Laundry in the building",
        none: "No laundry",
      })[v],
    ask: "Is there laundry in the building?",
  },
  fee: {
    topic: "the fee",
    gap: "Fee",
    name: "Broker’s fee",
    values: ["none", "half", "month"],
    say: (v) =>
      ({
        none: "No broker’s fee",
        half: "Half a month’s fee",
        month: "A month’s fee",
      })[v],
    // The renter owes nothing to a broker they didn't hire, so silence isn't a gap.
    matters: () => false,
    ask: "Is there a broker's fee, and who pays it?",
  },
  cat: {
    topic: "the cat",
    gap: "Cats",
    name: "Cat",
    values: ["yes", "no"],
    say: (v) => {
      const [yes, monthly] = beside(v);
      return yes === "no"
        ? "No cats"
        : monthly
          ? `Cats, $${monthly} a month`
          : "Cats allowed";
    },
    ask: "We have one cat. Is that all right?",
  },
  size: {
    topic: "its size",
    gap: "Size",
    name: "Size",
    values: [],
    say: (v) => `${Number(v).toLocaleString("en-US")} sq ft`,
    ask: "How big is it, and is there a floor plan?",
  },
  from: {
    topic: "when it’s free",
    gap: "Move-in",
    name: "Free from",
    values: [],
    say: (v) => `Free from ${longDate(v)}`,
    ask: "When is it free from?",
  },
};
const OTHER = {
  upfront: (v) =>
    ({
      1: "First month up front",
      2: "Two months up front",
      3: "Three months up front",
    })[v],
  walk: (v) => `Says ${beside(v)[1]} minutes to ${beside(v)[0]}`,
  open: (v) =>
    `Open Saturday ${v
      .split("-")
      .map((t) => clock(minutesOf(t)))
      .join(" to ")}`,
};
export const say = (key, value) => (FACTS[key]?.say ?? OTHER[key])(value);
export const minutesOf = (time) => {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
};

/** The facts of a place: the advert's, then what its agent wrote back, then what the
 *  person corrected. Each keeps where it came from. */
export function factsOf(place, fixes) {
  const facts = {};
  for (const part of place.ad)
    if (part.key)
      facts[part.key] = {
        value: part.value,
        from: "ad",
        quote: part.text,
        guess: Boolean(part.guess),
      };
  for (const [key, value] of place.answer?.says ?? [])
    facts[key] = {
      value,
      from: "answer",
      quote: place.answer.text,
      guess: false,
    };
  for (const key of Object.keys(FACTS)) {
    const fix = fixes[`${place.id}/${key}`];
    if (!fix) continue;
    if (fix.value === "unsaid") delete facts[key];
    else if (fix.value !== facts[key]?.value || facts[key].guess)
      facts[key] = { value: fix.value, from: "you", quote: "", guess: false };
  }
  return facts;
}

/** What the advert leaves out or leaves in doubt, as the facts to ask about. */
export const missing = (facts) =>
  Object.keys(FACTS).filter(
    (key) => (!facts[key] || facts[key].guess) && (FACTS[key].matters?.(facts) ?? true),
  );

// The most telling first: what it costs, then whether they can have it at all.
const TELLING = ["heat", "cat", "floor", "lift", "faces", "laundry"];
/** The one missing thing that matters most, in a few words. */
export const mostMissing = (facts) => {
  const asks = missing(facts);
  const key = TELLING.find((one) => asks.includes(one));
  return key ? `${FACTS[key].gap} ${facts[key] ? "unclear" : "not said"}` : "";
};

/** What a month costs: the sum's lines, and its total. `open` names what isn't known. */
export function allIn(place, facts, heatTable) {
  const lines = [[place.rent, `${money(place.rent)} rent`]];
  const open = [];
  const beds = Math.min(3, Math.max(1, place.beds)) - 1;
  if (!facts.heat) open.push("heat");
  else {
    const [kind, known] = beside(facts.heat.value);
    const n = known ? Number(known) : heatTable[kind]?.[beds];
    if (n)
      lines.push([
        n,
        known
          ? `${money(n)} ${kind} heat, by their figure`
          : facts.heat.guess
            ? `about ${money(n)} if the heat is ${kind}`
            : `about ${money(n)} ${kind} heat`,
      ]);
  }
  const pet = facts.cat && beside(facts.cat.value)[1];
  if (pet) lines.push([Number(pet), `${money(Number(pet))} for the cat`]);
  return {
    lines: lines.map(([, words]) => words),
    open,
    total: lines.reduce((sum, [n]) => sum + n, 0),
  };
}

// ---- Rules ---------------------------------------------------------------------------

const sure = (fact, ...values) =>
  Boolean(fact) && !fact.guess && values.includes(beside(fact.value)[0]);
/** The rules a strike can teach. Each holds only for what was plainly read, never for a
 *  guess. `for` makes the rule of a place, with its limit where it has one. */
export const RULES = {
  street: {
    say: () => "First floor or lower, on the street",
    test: ({ facts }) => sure(facts.floor, "0", "1") && sure(facts.faces, "street"),
  },
  below: {
    say: () => "Garden level",
    test: ({ facts }) => sure(facts.floor, "0"),
  },
  climb: {
    say: (n) => `${ORDINAL[n]} or higher, no elevator`,
    of: ({ facts }) =>
      facts.floor && Number(facts.floor.value) >= 3 ? facts.floor.value : null,
    test: ({ facts }, n) =>
      Boolean(facts.floor) &&
      !facts.floor.guess &&
      Number(facts.floor.value) >= Number(n) &&
      sure(facts.lift, "no"),
  },
  electric: {
    say: () => "Electric heat",
    test: ({ facts }) => sure(facts.heat, "electric"),
  },
  oil: { say: () => "Oil heat", test: ({ facts }) => sure(facts.heat, "oil") },
  fee: {
    say: () => "Asks for a broker’s fee",
    test: ({ facts }) => sure(facts.fee, "month", "half"),
  },
  laundry: {
    say: () => "No laundry",
    test: ({ facts }) => sure(facts.laundry, "none"),
  },
  cat: { say: () => "No cats", test: ({ facts }) => sure(facts.cat, "no") },
  one: { say: () => "One bedroom", test: ({ place }) => place.beds === 1 },
  small: {
    say: (n) => `Under ${n} sq ft`,
    of: ({ facts }) =>
      facts.size && Number(facts.size.value) < 700
        ? String(Math.ceil((Number(facts.size.value) + 1) / 50) * 50)
        : null,
    test: ({ facts }, n) => Boolean(facts.size) && Number(facts.size.value) < Number(n),
  },
};
const ruleParts = (rule) => rule.split(":");
export const ruleWords = (rule) => {
  const [id, n] = ruleParts(rule);
  return RULES[id]?.say(n) ?? rule;
};
export const breaks = (home, rule) => {
  const [id, n] = ruleParts(rule);
  return RULES[id]?.test(home, n) ?? false;
};
/** The rules a place could teach if it were struck out. */
export const rulesFor = (home) =>
  Object.entries(RULES).flatMap(([id, { of, test }]) => {
    const n = of ? of(home) : undefined;
    if (n === null) return [];
    const rule = n === undefined ? id : `${id}:${n}`;
    return test(home, n) ? [rule] : [];
  });

// ---- Everything together -------------------------------------------------------------

export const settingsOf = (hunt, set) => ({
  pace: set?.pace ?? hunt.pace,
  money: set?.money ?? hunt.money,
  people: hunt.people.map((person) => ({
    ...person,
    limit: set?.people?.[person.id]?.limit ?? person.limit,
    by: set?.people?.[person.id]?.by ?? person.by,
    days: set?.people?.[person.id]?.days ?? person.days,
  })),
});

// What was read from the adverts changes only with a correction, not with a limit.
let read = {};
function readings(hunt, fix) {
  if (read.hunt !== hunt || read.fix !== fix)
    read = {
      hunt,
      fix,
      homes: hunt.places.map((place) => {
        const facts = factsOf(place, fix ?? {});
        const [x, y] = placeAt(place.at);
        const cost = allIn(place, facts, hunt.heat);
        return {
          place,
          id: place.id,
          facts,
          cost,
          x,
          y,
          asks: missing(facts),
          asksFee: sure(facts.fee, "half", "month"),
        };
      }),
    };
  return read.homes;
}

const trips = new WeakMap();
/** A home's journey over one field, worked out once. */
export function tripOf(field, { id, x, y }) {
  if (!trips.has(field)) trips.set(field, new Map());
  const held = trips.get(field);
  if (!held.has(id)) held.set(id, journey(field, x, y));
  return held.get(id);
}

/** Every place with its facts, cost, minutes and what puts it out, for one state of the
 *  page. `out` is a list of reasons; a place with none, in both reaches and within the money, is `on`. */
export function survey(hunt, state, settings) {
  const strikes = state.strike ?? {};
  const rules = [
    ...new Set(
      Object.values(strikes)
        .filter(({ out, rule }) => out && rule)
        .map(({ rule }) => rule),
    ),
  ];
  const fields = settings.people.map(({ at, by }) => fieldTo(at, by, settings.pace));
  const homes = readings(hunt, state.correction).map((read) => {
    const { place, cost } = read;
    const minutes = fields.map((field) => tripOf(field, read)?.total ?? null);
    const home = { ...read, minutes };
    const strike = strikes[place.id];
    const struck = strike?.out ? strike : null;
    return {
      ...home,
      struck,
      gone: Boolean(place.gone),
      rules: rules.filter((rule) => breaks(home, rule)),
      far: minutes.map((m, i) => m === null || m > settings.people[i].limit),
      over: Math.max(0, cost.total - settings.money),
      fresh: place.came.slice(0, 10) === hunt.looked.slice(0, 10),
      week: minutes.every((m) => m !== null)
        ? minutes.reduce((sum, m, i) => sum + 2 * m * settings.people[i].days.length, 0)
        : null,
      pick: struck || place.gone ? "no" : (state.pick?.[place.id]?.what ?? "no"),
    };
  });
  for (const home of homes) {
    home.standing = !home.gone && !home.struck && !home.rules.length;
    home.on = home.standing && !home.far.some(Boolean) && !home.over;
  }
  return {
    homes,
    rules,
    fields,
    by: new Map(homes.map((home) => [home.id, home])),
  };
}

export const hours = (minutes) => {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${String(m).padStart(2, "0")}` : `${h} h`;
};

/** What the same money rents within `reach` minutes' walk: the places closest in cost. */
export function nearby(home, homes) {
  const metres = (other) => Math.hypot(other.x - home.x, other.y - home.y) * 5;
  const near = homes.filter(
    (other) => other !== home && !other.gone && metres(other) < 1610,
  );
  const same = near.filter(({ place }) => place.beds === home.place.beds);
  const cheaper = same.filter(({ cost }) => cost.total < home.cost.total).length;
  return {
    same: same.length,
    cheaper,
    rows: near
      .filter(({ cost }) => Math.abs(cost.total - home.cost.total) <= 200)
      .sort(
        (a, b) =>
          Math.abs(a.cost.total - home.cost.total) -
          Math.abs(b.cost.total - home.cost.total),
      )
      .slice(0, 4),
  };
}

/** The minutes on foot from a place to the stop an advert names, by how its name starts. */
export function walkToStop(home, name, pace) {
  const stop = stopNear(name, home.x, home.y);
  return {
    name: stop.name,
    minutes: minutesFrom(fieldTo(home.place.at, "foot", pace), stop.x, stop.y),
  };
}

// ---- Saturday ------------------------------------------------------------------------

export const LOOK = 25; // minutes inside
const FIRST = 10 * 60;
const LAST = 17 * 60;
export const MOST = 6;

/** The way between two places on a Saturday: on foot, or by train where that is quicker
 *  even with ten minutes more for Saturday's longer gaps. */
function between(a, b, pace) {
  const walk = wholeMinutes(minutesFrom(fieldTo(b.place.at, "foot", pace), a.x, a.y));
  const field = fieldTo(b.place.at, "train", pace);
  const train = wholeMinutes(minutesFrom(field, a.x, a.y)) + 10;
  return walk <= 30 || walk <= train
    ? { by: "foot", minutes: walk }
    : { by: "train", minutes: train };
}

/** The round that sees the most of `homes` with the least travel and waiting, starting no
 *  earlier than that needs. A time an agent has been given (`told`) is kept while the day
 *  still works round it, and the places in `order` come in that order. */
export function round(homes, pace, told, order = []) {
  const free = plan(homes, pace, {}, order);
  if (!homes.some(({ id }) => told[id]?.at != null)) return free;
  const kept = plan(homes, pace, told, order);
  return kept.left.length > free.left.length ? free : kept;
}

const STEP = 5; // times are given to five minutes
function plan(homes, pace, told, order) {
  const stops = homes.slice(0, MOST);
  const ways = stops.map((a) =>
    stops.map((b) => (a === b ? null : between(a, b, pace))),
  );
  const windows = stops.map(({ id, facts }) => {
    const at = told[id]?.at;
    if (at != null) return { from: at, to: at };
    if (!facts.open) return { from: FIRST, to: LAST };
    const [from, to] = facts.open.value.split("-").map(minutesOf);
    return { from, to: to - 15 };
  });
  const ranks = stops.map(({ id }) => order.indexOf(id));
  // The last stop as early as the order allows, and each before it as late as that lets.
  const times = (route) => {
    const at = [];
    route.forEach((i, n) => {
      const ready = n
        ? at[n - 1] + LOOK + ways[route[n - 1]][i].minutes
        : windows[i].from;
      at.push(Math.ceil(Math.max(ready, windows[i].from) / STEP) * STEP);
    });
    for (let n = route.length - 2; n >= 0; n--) {
      const leave = at[n + 1] - LOOK - ways[route[n]][route[n + 1]].minutes;
      const late = Math.floor(Math.min(leave, windows[route[n]].to) / STEP) * STEP;
      at[n] = Math.max(at[n], late);
    }
    return at;
  };
  let best = { route: [], at: [], score: [0, 0, 0] };
  const walk = (route, left, soonest, rank) => {
    if (route.length >= best.route.length && route.length) {
      const at = times(route);
      const score = [route.length, at[0] - at.at(-1), -at.at(-1)];
      const n = score.findIndex((value, i) => value !== best.score[i]);
      if (n >= 0 && score[n] > best.score[n]) best = { route, at, score };
    }
    for (const i of left) {
      if (ranks[i] >= 0 && ranks[i] < rank) continue;
      const ready = route.length
        ? soonest + LOOK + ways[route.at(-1)][i].minutes
        : windows[i].from;
      const at = Math.ceil(Math.max(ready, windows[i].from) / STEP) * STEP;
      if (at > windows[i].to) continue;
      walk(
        [...route, i],
        left.filter((j) => j !== i),
        at,
        Math.max(rank, ranks[i]),
      );
    }
  };
  walk(
    [],
    stops.map((_, i) => i),
    0,
    -1,
  );
  const { route, at } = best;
  return {
    stops: route.map((i, n) => {
      const way = n ? ways[route[n - 1]][i] : null;
      return {
        home: stops[i],
        at: at[n],
        way,
        wait: n ? at[n] - at[n - 1] - LOOK - way.minutes : 0,
        open: Boolean(stops[i].facts.open),
      };
    }),
    left: homes.filter((home) => !route.some((i) => stops[i] === home)),
  };
}
