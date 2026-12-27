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
    matters: (f, _hunt, _place, walkupMax) =>
      !f.floor || Number(f.floor.value) > (walkupMax ?? 2),
  },
  faces: {
    topic: "which way it faces",
    gap: "Street or back",
    name: "Faces",
    values: ["street", "back"],
    say: (v) => (v === "street" ? "Faces the street" : "Faces the back"),
    ask: "Do the windows face the street or the back?",
    matters: (f) => !f.floor || Number(f.floor.value) <= 1,
  },
  heat: {
    topic: "heat",
    gap: "Heat",
    name: "Heat",
    values: ["included", "gas", "heatpump", "electric", "oil"],
    say: (v) =>
      ({
        included: "Heat in the rent",
        gas: "Gas heat, you pay",
        heatpump: "Heat pump / mini-splits, you pay",
        electric: "Electric baseboard, you pay",
        oil: "Oil heat, you pay",
      })[beside(v)[0]],
    ask: "Is heat included, and if it isn't, is it gas, heat pump / mini-splits, or electric baseboard?",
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
  upfront: {
    topic: "what’s due at signing",
    gap: "Move-in cash",
    name: "Move-in cash",
    values: ["1", "2", "3"],
    say: (v) =>
      ({
        1: "First month up front",
        2: "Two months up front",
        3: "Three months up front",
      })[v],
    matters: (_f, hunt) => Boolean(hunt?.upfrontCap),
    ask: "What's due at signing — first and security, or first, last and security?",
  },
  rooms: {
    topic: "the second bedroom",
    gap: "Second room",
    name: "Second room",
    values: ["real", "small", "interior", "walkthrough"],
    say: (v) =>
      ({
        real: "Separate room with door",
        small: "Small second room — check desk & door",
        interior: "Interior room, sliding door",
        walkthrough: "Walk-through bedroom",
      })[v],
    matters: (_f, hunt, place) =>
      Boolean(hunt?.needDoors) && (!place || place.beds >= 2),
    ask: "Does the second bedroom have a solid door and room for a desk?",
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
export const missing = (facts, hunt, place, walkupMax = null) =>
  Object.keys(FACTS).filter(
    (key) =>
      (!facts[key] ||
        facts[key].guess ||
        (key === "rooms" &&
          hunt?.needDoors &&
          ["small", "interior"].includes(facts[key].value))) &&
      (FACTS[key].matters?.(facts, hunt, place, walkupMax) ?? true),
  );

// The most telling first: what it costs, stairs/elevator when walk-ups are capped,
// move-in cash when capped, then whether they can have it at all.
const TELLING = [
  "heat",
  "floor",
  "lift",
  "upfront",
  "cat",
  "rooms",
  "faces",
  "laundry",
];
/** The one missing thing that matters most, in a few words. */
export const mostMissing = (facts, hunt, place, walkupMax = null) => {
  const asks = missing(facts, hunt, place, walkupMax);
  if (
    walkupMax != null &&
    facts.floor &&
    Number(facts.floor.value) > walkupMax &&
    !facts.lift
  ) {
    const f = Number(facts.floor.value);
    const ord = f === 3 ? "3rd" : `${f}th`;
    return `${ord} floor, elevator?`;
  }
  if (walkupMax != null && facts.lift?.value === "no" && !facts.floor)
    return "Walk-up, floor not said";
  const key = TELLING.find((one) => asks.includes(one));
  if (!key) return "";
  if (key === "rooms" && facts.rooms)
    return facts.rooms.value === "interior"
      ? "Sliding door — check sound"
      : "Small 2nd room — check desk";
  return `${FACTS[key].gap} ${facts[key] ? "unclear" : "not said"}`;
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
    if (n) {
      const label = kind === "heatpump" ? "heat pump" : `${kind} heat`;
      lines.push([
        n,
        known
          ? `${money(n)} ${label}, by their figure`
          : facts.heat.guess
            ? `about ${money(n)} if it’s ${kind === "heatpump" ? "a heat pump" : `${kind} heat`}`
            : `about ${money(n)} ${label}`,
      ]);
    }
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
    of: ({ facts }) => (facts.floor && Number(facts.floor.value) >= 3 ? "3" : null),
    test: ({ facts }, n) =>
      Boolean(facts.floor) &&
      !facts.floor.guess &&
      Number(facts.floor.value) >= Number(n) &&
      sure(facts.lift, "no"),
  },
  electric: {
    say: () => "Electric baseboard",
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
  doors: {
    say: () => "No separate 2nd room with door",
    test: ({ facts }) => sure(facts.rooms, "walkthrough", "interior"),
  },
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

// What was read from the adverts changes only with a correction or climb rule, not with a limit.
let read = {};
function readings(hunt, fix, walkupMax) {
  if (read.hunt !== hunt || read.fix !== fix || read.walkupMax !== walkupMax)
    read = {
      hunt,
      fix,
      walkupMax,
      homes: hunt.places.map((place) => {
        const facts = factsOf(place, fix ?? {});
        const [x, y] = placeAt(place.at);
        const cost = allIn(place, facts, hunt.heat);
        const upfront = facts.upfront ? place.rent * Number(facts.upfront.value) : null;
        return {
          place,
          id: place.id,
          facts,
          cost,
          upfront,
          upfrontOver:
            upfront != null && hunt.upfrontCap
              ? Math.max(0, upfront - hunt.upfrontCap)
              : 0,
          x,
          y,
          asks: missing(facts, hunt, place, walkupMax),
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
  const climbMin = rules
    .filter((rule) => rule.startsWith("climb:"))
    .map((rule) => Number(rule.split(":")[1]))
    .sort((a, b) => a - b)[0];
  const walkupMax = climbMin != null ? climbMin - 1 : null;
  const held = hunt.hold ?? {};
  const fields = settings.people.map(({ at, by }) => fieldTo(at, by, settings.pace));
  const homes = readings(hunt, state.correction, walkupMax).map((read) => {
    const { place, cost } = read;
    const minutes = fields.map((field) => tripOf(field, read)?.total ?? null);
    const home = { ...read, minutes };
    const strike = strikes[place.id];
    const struck = strike?.out ? strike : null;
    const broken = rules.filter((rule) => breaks(home, rule));
    const walkupDoubt =
      walkupMax != null &&
      ((home.facts.floor &&
        Number(home.facts.floor.value) > walkupMax &&
        !home.facts.lift) ||
        (sure(home.facts.lift, "no") && !home.facts.floor));
    return {
      ...home,
      struck,
      holding: held[place.id] ?? null,
      walkupDoubt,
      gone: Boolean(place.gone),
      rules: broken,
      far: minutes.map((m, i) => m === null || m > settings.people[i].limit),
      over: Math.max(0, cost.total - settings.money),
      fresh: place.came.slice(0, 10) === hunt.looked.slice(0, 10),
      week: minutes.every((m) => m !== null)
        ? minutes.reduce((sum, m, i) => sum + 2 * m * settings.people[i].days.length, 0)
        : null,
      pick:
        struck || place.gone || broken.length
          ? "no"
          : (state.pick?.[place.id]?.what ?? "no"),
    };
  });
  for (const home of homes) {
    home.standing = !home.gone && !home.struck && !home.rules.length;
    home.on = home.standing && !home.far.some(Boolean) && !home.over;
  }
  return {
    homes,
    rules,
    walkupMax,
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

const BUSY_PAD = 10; // buffer before a fixed appointment

/** The round that sees the most of `homes` with the least travel and waiting, starting no
 *  earlier than that needs. A time an agent has been given (`told`) is kept while the day
 *  still works round it, `order` keeps those places in order, and `busy` blocks hold
 *  fixed commitments with travel to and from them. */
export function round(homes, pace, told, order = [], busy = []) {
  const free = plan(homes, pace, {}, order, busy);
  if (!homes.some(({ id }) => told[id]?.at != null)) return free;
  const kept = plan(homes, pace, told, order, busy);
  return kept.left.length > free.left.length ? free : kept;
}

const STEP = 5; // times are given to five minutes
function plan(homes, pace, told, order, busy = []) {
  const stops = homes.slice(0, MOST);
  const ways = stops.map((a) =>
    stops.map((b) => (a === b ? null : between(a, b, pace))),
  );
  const blocks = [...busy]
    .map((b) => {
      const [x, y] = placeAt(b.at);
      const spot = { place: { at: b.at }, x, y };
      return {
        ...b,
        from: minutesOf(b.from),
        to: minutesOf(b.to),
        toBlock: stops.map((s) => between(s, spot, pace)),
        fromBlock: stops.map((s) => between(spot, s, pace)),
      };
    })
    .sort((a, b) => a.from - b.from);
  const windows = stops.map(({ id, facts }) => {
    const at = told[id]?.at;
    if (at != null) return { from: at, to: at };
    if (!facts.open) return { from: FIRST, to: LAST };
    const [from, to] = facts.open.value.split("-").map(minutesOf);
    return { from, to: to - Math.min(LOOK, to - from) };
  });
  const ranks = stops.map(({ id }) => order.indexOf(id));
  const placeAfter = (ready, i, prev, prevAt) => {
    let at = Math.ceil(Math.max(ready, windows[i].from) / STEP) * STEP;
    for (const b of blocks) {
      if (prev != null && prevAt >= b.to) continue;
      const fitsBefore = at + LOOK + b.toBlock[i].minutes + BUSY_PAD <= b.from;
      if (fitsBefore) break;
      if (prev != null && prevAt + LOOK + b.toBlock[prev].minutes + BUSY_PAD > b.from)
        return null;
      at =
        Math.ceil(Math.max(at, b.to + b.fromBlock[i].minutes, windows[i].from) / STEP) *
        STEP;
    }
    return at > windows[i].to ? null : at;
  };
  // The last stop as early as the order allows, and each before it as late as that lets.
  const times = (route) => {
    const at = [];
    for (let n = 0; n < route.length; n++) {
      const i = route[n];
      const prev = n ? route[n - 1] : null;
      const ready = n ? at[n - 1] + LOOK + ways[prev][i].minutes : windows[i].from;
      const start = placeAfter(ready, i, prev, n ? at[n - 1] : 0);
      if (start === null) return null;
      at.push(start);
    }
    for (let n = route.length - 2; n >= 0; n--) {
      const cur = route[n];
      const next = route[n + 1];
      let ceiling = at[n + 1] - LOOK - ways[cur][next].minutes;
      for (const b of blocks) {
        if (at[n] + LOOK <= b.from && at[n + 1] >= b.to)
          ceiling = Math.min(
            ceiling,
            b.from - LOOK - b.toBlock[cur].minutes - BUSY_PAD,
          );
      }
      const late = Math.floor(Math.min(ceiling, windows[cur].to) / STEP) * STEP;
      at[n] = Math.max(at[n], late);
    }
    return at;
  };
  let best = { route: [], at: [], score: [0, 0, 0] };
  const walk = (route, left, soonest, rank) => {
    if (route.length >= best.route.length && route.length) {
      const at = times(route);
      if (at) {
        const score = [route.length, at[0] - at.at(-1), -at.at(-1)];
        const n = score.findIndex((value, i) => value !== best.score[i]);
        if (n >= 0 && score[n] > best.score[n]) best = { route, at, score };
      }
    }
    for (const i of left) {
      if (ranks[i] >= 0 && ranks[i] < rank) continue;
      const prev = route.length ? route.at(-1) : null;
      const ready = route.length
        ? soonest + LOOK + ways[prev][i].minutes
        : windows[i].from;
      const at = placeAfter(ready, i, prev, soonest);
      if (at === null) continue;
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
  const scheduled = route.map((i, n) => {
    const prev = n ? route[n - 1] : null;
    const crossed =
      n > 0 ? blocks.filter((b) => at[n - 1] + LOOK <= b.from && at[n] >= b.to) : [];
    const way = n && !crossed.length ? ways[prev][i] : null;
    return {
      home: stops[i],
      at: at[n],
      way,
      wait: way ? at[n] - at[n - 1] - LOOK - way.minutes : 0,
      open: Boolean(stops[i].facts.open),
      afterBlocks: crossed.map((b) => ({
        ...b,
        wayTo: b.toBlock[prev],
        wayFrom: b.fromBlock[i],
        waitAfter: at[n] - b.to - b.fromBlock[i].minutes,
      })),
    };
  });
  // Explain why any left-out stop didn't fit when a busy block blocked it.
  const leftReasons = new Map();
  for (const home of homes) {
    if (route.some((i) => stops[i] === home)) continue;
    const idx = stops.indexOf(home);
    if (idx >= 0 && home.facts.open && blocks.length) {
      const [oFrom, oTo] = home.facts.open.value.split("-").map(minutesOf);
      const hit = blocks.find(
        (b) =>
          b.from < oTo &&
          b.to + b.fromBlock[idx].minutes + LOOK > oTo &&
          oFrom + LOOK + b.toBlock[idx].minutes + BUSY_PAD > b.from,
      );
      if (hit) {
        const arrive = Math.ceil((hit.to + hit.fromBlock[idx].minutes) / STEP) * STEP;
        leftReasons.set(
          home.id,
          `doesn’t fit around ${hit.label}: a ${hit.fromBlock[idx].minutes} min ${hit.fromBlock[idx].by === "foot" ? "walk" : "train"} from there reaches it at ${clock(arrive)}, and it’s open only ${clock(oFrom)} to ${clock(oTo)}.`,
        );
      }
    }
  }
  return {
    stops: scheduled,
    left: homes.filter((home) => !route.some((i) => stops[i] === home)),
    leftReasons,
    blocks,
  };
}
