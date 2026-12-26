/* The room, who sits in it and what is wrong with that. Everything the page says about a
 * seat is worked out here, from the guests, the rules and where people sit, as is the
 * plan the page opens with.
 *
 * Lengths are in the drawing's units, 45 to the metre. A chair is `<table>.<n>`, counted
 * clockwise, and `where` maps each seated guest to one. */

export const METRE = 45;
export const ROOM = { w: 1080, h: 860 };
/** What a rule can be near to or far from. `x`, `y` is the spot a distance runs from. */
export const PLACES = {
  door: { name: "the door", x: 22, y: 745, near: 8.1, far: 9.5 },
  band: { name: "the band", x: 985, y: 421, near: 8, far: 8.2 },
  floor: { name: "the dance floor", x: 805, y: 421, near: 7.4, far: 6 },
  kitchen: { name: "the kitchen", x: 985, y: 8, near: 5, far: 6 },
  stove: { name: "the stove", x: 440, y: 852, near: 5.6, far: 6 },
};
/** The dance floor and the stage, which no table stands on. */
export const KEPT_CLEAR = [{ x: 706, y: 325, w: 374, h: 194 }];
export const LANGS = {
  en: "English",
  de: "German",
  it: "Italian",
  pt: "Portuguese",
};
export const PLATES = {
  lamb: "lamb",
  trout: "trout",
  squash: "squash",
  child: "child’s plate",
  baby: "brings own food",
};

// ---- Words ---------------------------------------------------------------------------

export const list = (words) =>
  words.length < 2
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
const NUMBERS = [
  "no",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
  "eleven",
  "twelve",
];
export const count = (n, one, many = `${one}s`) =>
  `${NUMBERS[n] ?? n} ${n === 1 ? one : many}`;
export const capital = (words) => words.charAt(0).toUpperCase() + words.slice(1);
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const dayOf = (iso) => new Date(`${iso.slice(0, 10)}T12:00:00Z`);
export const shortDay = (iso) =>
  `${dayOf(iso).getUTCDate()} ${MONTHS[dayOf(iso).getUTCMonth()]}`;
export const longDay = (iso) => `${DAYS[dayOf(iso).getUTCDay()]} ${shortDay(iso)}`;
export const daysBetween = (a, b) => Math.round((dayOf(b) - dayOf(a)) / 864e5);
export const fold = (words) =>
  words
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ø/g, "o")
    .replace(/ß/g, "ss")
    .replace(/[’']/g, "")
    .toLowerCase();

// ---- Tables and chairs ---------------------------------------------------------------

/** A table's chairs, about its middle: a round's stand either side of the upright, so
 *  that every name has a side of its own to run out to. */
export function chairsOf(table) {
  const { id, x, y, seats, turn = 0, long } = table;
  if (long) {
    const side = seats / 2;
    const gap = 27;
    const upright = turn % 2 === 0;
    return Array.from({ length: seats }, (_, at) => {
      const right = at < side;
      const along =
        (right ? at - (side - 1) / 2 : side - 1 - (at - side) - (side - 1) / 2) * gap;
      const across = right ? 33 : -33;
      const [dx, dy] = upright ? [across, along] : [-along, across];
      return {
        id: `${id}.${at}`,
        table: id,
        at,
        x: x + dx,
        y: y + dy,
        dx,
        dy,
        angle: Math.atan2(upright ? 0 : across, upright ? across : 0),
        upright,
      };
    });
  }
  const radius = seats > 8 ? 51 : 46;
  return Array.from({ length: seats }, (_, at) => {
    const angle = -Math.PI / 2 + ((at + 0.5 + turn) * 2 * Math.PI) / seats;
    const [dx, dy] = [Math.cos(angle) * radius, Math.sin(angle) * radius];
    return {
      id: `${id}.${at}`,
      table: id,
      at,
      x: x + dx,
      y: y + dy,
      dx,
      dy,
      angle,
      upright: true,
    };
  });
}
export const radiusOf = ({ seats, long }) => (long ? 0 : seats > 8 ? 39 : 34);
export const tableName = ({ long, number }) =>
  long ? "the long table" : `table ${number}`;

/** How far a table reaches from its middle, chairs included. */
export const reachOf = ({ seats, long, turn = 0 }) =>
  long
    ? turn % 2
      ? { x: (seats / 4) * 27 + 6, y: 46 }
      : { x: 46, y: (seats / 4) * 27 + 6 }
    : { x: seats > 8 ? 63 : 58, y: seats > 8 ? 63 : 58 };
export const POSTS = [228, 440, 652, 864].flatMap((x) => [
  [x, 211],
  [x, 630],
]);
/** What a table stands in the way of, in words, or null. */
export function inTheWay(table, tables) {
  const a = reachOf(table);
  const near = (b, x, y) =>
    Math.abs(table.x - x) < a.x + b.x && Math.abs(table.y - y) < a.y + b.y;
  const other = tables.find(
    (one) => one.id !== table.id && near(reachOf(one), one.x, one.y),
  );
  if (other) return `stands too close to ${tableName(other)}`;
  if (
    KEPT_CLEAR.some(({ x, y, w, h }) =>
      near({ x: w / 2 - 14, y: h / 2 - 14 }, x + w / 2, y + h / 2),
    )
  )
    return table.x > 880 ? "stands on the stage" : "stands on the dance floor";
  if (
    POSTS.some(([x, y]) =>
      table.long
        ? near({ x: -4, y: -4 }, x, y)
        : Math.hypot(table.x - x, table.y - y) < a.x,
    )
  )
    return "has a post in it";
  return null;
}
export const clashes = (table, tables) => inTheWay(table, tables) !== null;

/** The room as it can be reckoned with: guests, tables, chairs and rules by id, who sits
 *  beside whom, and who knows whom. */
export function setOut({ guests, tables, rules }) {
  const people = new Map(guests.map((guest) => [guest.id, guest]));
  const chairs = new Map();
  const byTable = new Map();
  for (const table of tables) {
    const own = chairsOf(table);
    const n = own.length;
    own.forEach((chair, at) => {
      if (table.long) {
        const side = n / 2;
        const row = at < side ? 0 : side;
        chair.beside = [at - 1, at + 1].filter(
          (next) => next >= row && next < row + side,
        );
        chair.across = [n - 1 - at];
      } else {
        chair.beside = [(at + n - 1) % n, (at + 1) % n];
        chair.across = [(at + n / 2) % n];
      }
      chair.beside = chair.beside.map((next) => own[next].id);
      chair.across = chair.across.map((next) => own[next].id);
      chair.round = [...chair.beside, ...chair.across];
      chair.right =
        chair.beside.find((id) => id === `${table.id}.${(at + n - 1) % n}`) ?? null;
      chairs.set(chair.id, chair);
    });
    byTable.set(table.id, own);
  }
  const parties = new Map();
  for (const guest of guests) {
    if (!parties.has(guest.party)) parties.set(guest.party, []);
    parties.get(guest.party).push(guest.id);
  }
  const relation = (test) =>
    new Map(
      guests.map((a) => [
        a.id,
        new Set(guests.filter((b) => b !== a && test(a, b)).map(({ id }) => id)),
      ]),
    );
  return {
    // Tables that stand where a table can't.
    standing: tables
      .map((table) => [table.id, inTheWay(table, tables)])
      .filter(([, words]) => words),
    guests: people,
    knownTo: relation(knows),
    talksTo: relation(share),
    idsAt: new Map(
      [...byTable].map(([table, own]) => [table, own.map(({ id }) => id)]),
    ),
    tables: new Map(tables.map((table) => [table.id, table])),
    chairs,
    byTable,
    parties,
    rules: rules.filter(({ kind }) => kind),
  };
}
export const knows = (a, b) =>
  a.party === b.party || a.circles.some((circle) => b.circles.includes(circle));
export const share = (a, b) => a.langs.find((lang) => b.langs.includes(lang)) ?? null;
const distance = (chair, { x, y }) => Math.hypot(chair.x - x, chair.y - y) / METRE;
export const metresTo = (chair, place) => distance(chair, PLACES[place]);
const metres = (n) => `${n.toFixed(1).replace(/\.0$/, "")} m`;

// ---- What is wrong -------------------------------------------------------------------

const MUST = 10;
const WISH = 4;
/** At or above this an issue is drawn on the room; below it, it is said beside the guest. */
export const SHOWS = 7;

/** Everything wrong with where people sit: `{ kind, who, table, weight, says, rule }`, by
 *  weight. `where` is a Map from guest to chair. */
export function issues(out, where) {
  const found = [];
  weigh(out, where, (kind, who, table, weight, says, rule = null) =>
    found.push({ kind, who, table, weight, says: says(), rule }),
  );
  return found.sort((a, b) => b.weight - a.weight);
}
/** The weight of all that is wrong, which a search asks for thousands of times. Where only
 *  `tables` differ from the plan `before`, the rest are weighed as they were there. */
export function cost(out, where, before = null, tables = null) {
  let sum = 0;
  weigh(out, where, (kind, who, table, weight) => (sum += weight), tables);
  if (before) {
    const was = tableCosts(out, before);
    for (const [table, weight] of was) if (!tables.has(table)) sum += weight;
  }
  return sum;
}
const weighed = new WeakMap();
function tableCosts(out, where) {
  const known = weighed.get(where);
  if (known?.out === out) return known.costs;
  const costs = new Map();
  weigh(out, where, (kind, who, table, weight) => {
    if (kind === "alone" || kind === "talk")
      costs.set(table, (costs.get(table) ?? 0) + weight);
  });
  weighed.set(where, { out, costs });
  return costs;
}
const nameIn = (out) => (id) => out.guests.get(id)?.call ?? id;

function weigh(out, where, add, tables = null) {
  const { guests, chairs, parties, rules, knownTo, talksTo } = out;
  const name = nameIn(out);
  const seats = new Map();
  const sat = new Map();
  for (const [guest, chair] of where) {
    const at = chairs.get(chair);
    if (!at || !guests.has(guest)) continue;
    seats.set(guest, at);
    sat.set(chair, guest);
  }
  const at = (id) => seats.get(id);
  for (const [table, words] of out.standing)
    add(
      "table",
      [],
      table,
      8,
      () => `${capital(tableName(out.tables.get(table)))} ${words}`,
    );
  const here = (ids) => ids.filter((id) => seats.has(id));
  for (const id of guests.keys())
    if (!seats.has(id))
      add("seat", [id], null, 12, () => `${name(id)} has no chair yet`);

  for (const rule of rules) {
    const weight = rule.must ? MUST : WISH;
    if (rule.kind === "apart" || rule.kind === "notbeside") {
      const apart = rule.kind === "apart";
      const met = new Set();
      const groups = rule.groups ?? [rule.a, rule.b];
      groups.forEach((group, n) => {
        for (const other of groups.slice(n + 1))
          for (const a of group)
            for (const b of other) {
              const [ca, cb] = [at(a), at(b)];
              if (
                ca &&
                cb &&
                (apart ? ca.table === cb.table : ca.beside.includes(cb.id))
              )
                met.add(a).add(b);
            }
      });
      if (met.size)
        add(
          "rule",
          [...met],
          at([...met][0]).table,
          weight + met.size - 2,
          () =>
            `${list([...met].map(name))} are ${apart ? "at one table" : "side by side"}`,
          rule,
        );
    } else if (rule.kind === "same") {
      const seated = here(rule.who);
      if (seated.every((id) => at(id).table === at(seated[0]).table)) continue;
      const [most, ...rest] = [
        ...Map.groupBy(seated, (id) => at(id).table).values(),
      ].sort((a, b) => b.length - a.length);
      const away = rest.flat();
      if (rule.who.length > 2)
        add(
          "rule",
          away,
          at(away[0]).table,
          rule.must ? weight : weight * Math.min(1.5, 0.6 * away.length),
          () =>
            `${list(away.map(name))} ${away.length > 1 ? "are" : "is"} not with ${most.length > 3 ? "the others" : list(most.map(name))}`,
          rule,
        );
      else
        add(
          "rule",
          [...most, ...away],
          at(most[0]).table,
          weight,
          () => `${list([...most, ...away].map(name))} are at different tables`,
          rule,
        );
    } else if (rule.kind === "beside") {
      const [a, b] = rule.who;
      if (at(a) && at(b) && !at(a).beside.includes(at(b).id))
        add(
          "rule",
          [a, b],
          at(a).table,
          at(a).table === at(b).table ? weight / 2 : weight,
          () => `${name(a)} isn’t next to ${name(b)}`,
          rule,
        );
    } else if (rule.kind === "at") {
      for (const id of rule.who)
        if (at(id) && at(id).table !== rule.table)
          add(
            "rule",
            [id],
            at(id).table,
            weight,
            () => `${name(id)} isn’t at ${tableName(out.tables.get(rule.table))}`,
            rule,
          );
    } else if (rule.kind === "near" || rule.kind === "far") {
      const place = PLACES[rule.place];
      const seated = here(rule.who);
      if (!seated.length) continue;
      const bad = seated
        .map((id) => ({ id, away: distance(at(id), place) }))
        .filter(({ away }) =>
          rule.kind === "near" ? away > place.near : away < place.far,
        )
        .sort((a, b) => (rule.kind === "near" ? b.away - a.away : a.away - b.away));
      if (bad.length) {
        const [{ id: lead, away }] = bad;
        const who = bad.map(({ id }) => id);
        add(
          "rule",
          who,
          at(lead).table,
          weight,
          () =>
            who.length > 1 && rule.called
              ? `${list(who.map(name))} are ${metres(away)} from ${place.name}`
              : `${name(lead)} is ${metres(away)} from ${place.name}`,
          rule,
        );
      }
    } else if (rule.kind === "speaks") {
      for (const id of here(rule.who)) {
        const chair = at(id);
        const reach = rule.whole ? out.idsAt.get(chair.table) : chair.beside;
        const own = guests.get(id).party;
        if (
          !reach.some(
            (next) =>
              sat.has(next) &&
              guests.get(sat.get(next)).langs.includes(rule.lang) &&
              (!rule.whole || guests.get(sat.get(next)).party !== own) &&
              sat.get(next) !== id,
          )
        )
          add(
            "rule",
            [id],
            chair.table,
            weight,
            () =>
              rule.whole
                ? `Nobody else at ${name(id)}’s table speaks ${LANGS[rule.lang]}`
                : `Nobody beside ${name(id)} speaks ${LANGS[rule.lang]}`,
            rule,
          );
      }
    } else if (rule.kind === "kin") {
      const seated = here(rule.who);
      const table = seated.length && at(seated[0]).table;
      const own = seated.length && guests.get(seated[0]).party;
      if (
        seated.length &&
        !out.idsAt.get(table).some((chair) => {
          const other = guests.get(sat.get(chair));
          return other && other.party !== own && other.circles.includes(rule.circle);
        })
      )
        add(
          "rule",
          seated,
          table,
          weight,
          () => `Nobody else of ${rule.called} at ${list(seated.map(name))}’s table`,
          rule,
        );
    } else if (rule.kind === "right") {
      for (const id of here(rule.who)) {
        const beside = sat.get(at(id).right);
        if (!beside || !knownTo.get(id).has(beside))
          add(
            "rule",
            [id],
            at(id).table,
            weight,
            () =>
              beside
                ? `${name(beside)}, on ${name(id)}’s right, is a stranger`
                : `Nobody on ${name(id)}’s right`,
            rule,
          );
      }
    } else if (rule.kind === "child") {
      for (const id of here(rule.who)) {
        const others = out.idsAt
          .get(at(id).table)
          .map((chair) => guests.get(sat.get(chair)));
        if (
          !others.some(
            (other) =>
              other &&
              other.id !== id &&
              other.age !== null &&
              other.age >= rule.min &&
              other.age <= rule.max,
          )
        )
          add(
            "rule",
            [id],
            at(id).table,
            weight,
            () => `No other child at ${name(id)}’s table`,
            rule,
          );
      }
    }
  }

  for (const party of parties.values()) {
    if (party.length < 2) continue;
    const seated = here(party);
    if (seated.length < 2) continue;
    const [lead, second] = seated;
    const [a, b] = [at(lead), at(second)];
    if (guests.get(lead).pair && guests.get(second).pair) {
      if (a.table !== b.table)
        add(
          "party",
          [lead, second],
          b.table,
          MUST,
          () => `${name(lead)} and ${name(second)} came together and sit apart`,
        );
      else if (!a.beside.includes(b.id))
        add(
          "party",
          [lead, second],
          a.table,
          5,
          () => `${name(lead)} and ${name(second)} aren’t side by side`,
        );
    }
    for (const id of seated.slice(2)) {
      const { age } = guests.get(id);
      const small = age !== null && age < 10;
      const chair = at(id);
      if (chair.table !== a.table && chair.table !== b.table) {
        // Unless they are grown and a wish of theirs is what put them there.
        const grown = age === null || age > 15;
        const asked = rules.some(
          ({ kind, who }) => kind === "same" && who.includes(id) && who.includes(lead),
        );
        if (asked) continue;
        if (
          !grown ||
          !wished(out, id, party, (other) => at(other)?.table === chair.table)
        )
          add("party", [id], chair.table, small ? MUST : 8, () => {
            const others = seated.filter((other) => at(other).table !== chair.table);
            return `${name(id)} is away from ${list(others.map(name))}`;
          });
      } else if (small && !chair.beside.some((next) => party.includes(sat.get(next))))
        add(
          "party",
          [id],
          chair.table,
          5,
          () => `${name(id)} has no family beside them`,
        );
    }
  }

  for (const [table, ids] of out.idsAt) {
    if (tables && !tables.has(table)) continue;
    const seated = ids.filter((id) => sat.has(id)).map((id) => sat.get(id));
    // Those with no language in common with anybody here but who they came with.
    const unheard = seated.filter((id) => {
      const { langs, age, party } = guests.get(id);
      if (!langs.length || (age !== null && age < 13)) return false;
      const others = seated.filter((other) => guests.get(other).party !== party);
      return others.length > 0 && !others.some((other) => talksTo.get(id).has(other));
    });
    for (const together of unheard.length
      ? Map.groupBy(unheard, (id) => guests.get(id).party).values()
      : [])
      add("talk", together, table, 8, () => {
        const tongues = guests.get(together[0]).langs.map((lang) => LANGS[lang]);
        return `Nobody else at ${tableName(out.tables.get(table))} speaks ${tongues.join(" or ")} with ${list(together.map(name))}`;
      });
    for (const id of seated) {
      const known = knownTo.get(id);
      if (!seated.some((other) => known.has(other)))
        add("alone", [id], table, 8, () =>
          seated.length > 1
            ? `${name(id)} knows nobody here`
            : `${name(id)} sits alone`,
        );
      const chair = seats.get(id);
      const talks = talksTo.get(id);
      let near = 0;
      let heard = false;
      for (const next of chair.round) {
        const other = sat.get(next);
        if (!other) continue;
        near++;
        if (talks.has(other)) heard = true;
      }
      if (near && !heard && guests.get(id).langs.length && !unheard.includes(id))
        add(
          "talk",
          [id],
          table,
          WISH,
          () =>
            `Nobody round ${name(id)} speaks ${list(guests.get(id).langs.map((lang) => LANGS[lang])).replace(" and ", " or ")}`,
        );
    }
  }
}

/** Whether somebody away from their party sits with others that a rule ties them to. */
function wished(out, id, party, here) {
  return out.rules.some(
    ({ kind, who }) =>
      (kind === "same" || kind === "beside") &&
      who.includes(id) &&
      who.some((other) => !party.includes(other) && here(other)),
  );
}

// ---- Moving people -------------------------------------------------------------------

const runs = new WeakMap();
/** The plan once `who` sit down with the first of them on `chair`, or on the free chairs
 *  of `table`: they take a run of chairs that holds it, whoever sat there takes the chairs
 *  they left, and the run and its order are the ones that upset least. Null where the
 *  table is too small. */
export function putDown(out, where, who, chair) {
  const target = out.chairs.get(chair);
  const own = out.byTable.get(target.table);
  if (who.length > own.length) return null;
  const free = who.map((id) => where.get(id)).filter(Boolean);
  const sat = new Map([...where].map(([guest, at]) => [at, guest]));
  const table = out.tables.get(target.table);
  const touched = new Set([
    target.table,
    ...free.map((id) => out.chairs.get(id).table),
  ]);
  if (runs.get(where)?.out !== out) runs.set(where, { out, runs: new Map() });
  const known = runs.get(where);
  const sitDown = (run) => {
    let best = null;
    const chairs = run.map((at) => own[(at + own.length) % own.length].id);
    const out_ = chairs
      .map((id) => sat.get(id))
      .filter((id) => id && !who.includes(id));
    // Whoever is moved takes a chair that came free, or shuffles along to one at this table.
    const left = [
      ...free.filter((id) => !chairs.includes(id)),
      ...own.map(({ id }) => id).filter((id) => !sat.has(id) && !chairs.includes(id)),
    ];
    for (const order of ordersOf(out, who)) {
      const next = new Map(where);
      for (const id of out_) next.delete(id);
      order.forEach((id, at) => next.set(id, chairs[at]));
      out_.forEach((id, at) => left[at] && next.set(id, left[at]));
      const price = cost(out, next, where, touched) + out_.length;
      if (!best || price < best.cost)
        best = { where: next, cost: price, moved: out_, chairs };
    }
    return best;
  };
  let best = null;
  for (let start = 0; start < who.length; start++) {
    const run = who.map((_, at) => target.at - start + at);
    if (table.long) {
      const side = own.length / 2;
      const row = target.at < side ? 0 : side;
      if (run.some((at) => at < row || at >= row + side)) continue;
    }
    // Every chair of a run asks for the same run, so each is weighed once.
    const mark = `${who.join()}@${own[(run[0] + own.length) % own.length].id}`;
    if (!known.runs.has(mark)) known.runs.set(mark, sitDown(run));
    const put = known.runs.get(mark);
    if (!best || put.cost < best.cost) best = put;
  }
  return best;
}

// A wish that several be together or apart is one thing however many it fails; any other
// fails for each person by themselves.
const key = ({ kind, who, rule, table }) =>
  rule && (rule.kind === "same" || rule.kind === "apart")
    ? rule.id
    : `${rule?.id ?? kind}:${who.length ? who.toSorted().join() : table}`;
/** What a change mends, and what it upsets or makes worse. */
export function difference(before, after) {
  const was = new Map(before.map((issue) => [key(issue), issue.weight]));
  const is = new Set(after.map(key));
  return {
    mends: before.filter((issue) => !is.has(key(issue))),
    upsets: after.filter((issue) => issue.weight > (was.get(key(issue)) ?? 0) + 0.01),
  };
}

/** The orders `who` could sit down in, side by side: those that keep a couple, a child
 *  and their family, and any who asked for it next to each other. */
const orders = new WeakMap();
function ordersOf(out, who) {
  if (who.length < 2) return [who];
  const known = orders.get(out) ?? new Map();
  orders.set(out, known);
  const mark = who.join();
  if (known.has(mark)) return known.get(mark);
  if (who.length > 6) return [who, who.toReversed()];
  const every = (some) =>
    some.length < 2
      ? [some]
      : some.flatMap((id) =>
          every(some.filter((other) => other !== id)).map((rest) => [id, ...rest]),
        );
  const strain = (line) => {
    const next = (a, b) => Math.abs(line.indexOf(a) - line.indexOf(b)) === 1;
    let sum = 0;
    const pairs = Map.groupBy(
      line.filter((id) => out.guests.get(id).pair),
      (id) => out.guests.get(id).party,
    );
    for (const pair of pairs.values())
      if (pair.length === 2 && !next(...pair)) sum += 5;
    line.forEach((id, at) => {
      const { age, party } = out.guests.get(id);
      const own = [line[at - 1], line[at + 1]].filter(
        (other) => other && out.guests.get(other).party === party,
      );
      if (age !== null && age < 10 && !own.length) sum += 5;
    });
    for (const { kind, who: asked, a, b } of out.rules) {
      if (
        kind === "beside" &&
        line.includes(asked[0]) &&
        line.includes(asked[1]) &&
        !next(...asked)
      )
        sum += 4;
      if (kind === "notbeside" && a.some((one) => b.some((two) => next(one, two))))
        sum += 10;
    }
    return sum;
  };
  const lines = every(who).map((line) => ({ line, strain: strain(line) }));
  const least = Math.min(...lines.map((one) => one.strain));
  const found = lines.filter((one) => one.strain === least).map(({ line }) => line);
  const kept =
    found.length > 6
      ? [...found.slice(0, 3), ...found.slice(0, 3).map((line) => line.toReversed())]
      : found;
  known.set(mark, kept);
  return kept;
}

/** What each chair would mean for `who`: how glad they would be, from the reasons that
 *  concern them there, and the word that says why. */
export function offers(out, where, who) {
  const found = new Map();
  const before = issues(out, where);
  // What their leaving upsets is upset wherever they go, so a chair answers only for the
  // rest; the hand says the first.
  const without = new Map(where);
  for (const id of who) without.delete(id);
  const gone = issues(out, without);
  const base = before.reduce((sum, { weight }) => sum + weight, 0);
  const mine = new Set(who.map((id) => out.guests.get(id).party));
  for (const [id, chair] of out.chairs) {
    const put = putDown(out, where, who, id);
    if (!put) {
      found.set(id, {
        glad: -1,
        cost: Infinity,
        why: `Only ${count(out.byTable.get(chair.table).length, "chair")}`,
      });
      continue;
    }
    const after = issues(out, put.where);
    const theirs = after.filter((issue) =>
      issue.who.some((guest) => who.includes(guest)),
    );
    const upset = difference([...before, ...gone], after).upsets.filter(
      (issue) => !issue.who.some((guest) => who.includes(guest)),
    );
    // What they asked for and would have here, beyond not being somewhere.
    const got = out.rules.filter(
      (rule) =>
        ["near", "same", "beside", "speaks", "child", "kin"].includes(rule.kind) &&
        rule.who.some((guest) => who.includes(guest)) &&
        rule.who.every((guest) => put.where.get(guest)) &&
        !after.some((issue) => issue.rule === rule),
    );
    const seated = new Set(put.where.values());
    const others = out.byTable
      .get(chair.table)
      .filter(({ id }) => seated.has(id))
      .map(({ id }) => [...put.where].find(([, at]) => at === id)[0])
      .filter((guest) => !who.includes(guest));
    const known = others.filter(
      (guest) =>
        !mine.has(out.guests.get(guest).party) &&
        who.some((one) => knows(out.guests.get(one), out.guests.get(guest))),
    );
    const bad = theirs[0]?.weight ?? 0;
    const hard = [...theirs, ...upset].some(breaks);
    const worst = upset[0]?.weight ?? 0;
    found.set(id, {
      glad: bad >= SHOWS ? -1 : bad >= 4 ? 0 : known.length || got.length ? 1 : 0,
      cost: put.cost - base,
      hard,
      theirs,
      upset,
      worst,
      known,
      put,
    });
  }
  return found;
}

/** What is upset by `who` getting up, wherever they then sit. */
export function leaving(out, where, who) {
  const without = new Map(where);
  for (const id of who) without.delete(id);
  return difference(issues(out, where), issues(out, without)).upsets.filter(
    (issue) => !issue.who.some((guest) => who.includes(guest)) && issue.weight >= 4,
  );
}

/** Room for `who`, who have no chair: one other party moves to free chairs, and they sit
 *  down where that party was. The two or three ways that leave least wrong. */
export function makeRoom(out, where, who) {
  const before = issues(out, where);
  // Somebody sitting alone whom a wish ties to them may come along.
  const brought = [
    ...new Set(
      out.rules
        .filter(
          ({ kind, who: asked }) =>
            (kind === "same" || kind === "beside") &&
            asked.some((id) => who.includes(id)),
        )
        .flatMap(({ who: asked }) => asked)
        .filter(
          (id) =>
            !who.includes(id) &&
            where.get(id) &&
            out.parties.get(out.guests.get(id).party).length === 1,
        ),
    ),
  ];
  // Who came with them and sits already may move along to sit beside them.
  const mates = out.parties
    .get(out.guests.get(who[0]).party)
    .filter((id) => where.get(id) && !who.includes(id));
  // The best other place for each party, which both ways of asking share.
  const away = new Map();
  const ways = [
    ...roomWays(out, where, who, before, away),
    ...(mates.length && who.length + mates.length < 7
      ? roomWays(out, where, [...mates, ...who], before, away)
      : []),
    ...(brought.length
      ? roomWays(out, where, [...brought, ...who], before, away).map((way) => ({
          ...way,
          brought,
        }))
      : []),
  ];
  return ways
    .filter(({ upsets }) => !upsets.some(breaks))
    .sort((a, b) => a.put.cost - b.put.cost)
    .filter((one, n, all) => all.findIndex(({ table }) => table === one.table) === n)
    .slice(0, 3);
}
function roomWays(out, where, who, before, away) {
  const base = cost(out, where);
  const taken = new Set(where.values());
  const free = new Map(
    [...out.idsAt].map(([table, ids]) => [table, ids.filter((id) => !taken.has(id))]),
  );
  const tried = [];
  for (const [table, ids] of out.idsAt) {
    // Where the free chairs are enough, those there move along.
    const own = who.filter((id) => ids.includes(where.get(id))).length;
    if (free.get(table).length + own >= who.length) {
      const [along] = ids
        .map((chair) => putDown(out, where, who, chair))
        .filter((put) => put?.moved.every((guest) => put.where.get(guest)))
        .sort((a, b) => a.cost - b.cost);
      if (along && along.cost < base)
        tried.push({
          who,
          table,
          put: along,
          ...difference(before, issues(out, along.where)),
        });
    }
    const parties = Map.groupBy(
      [...where].filter(([, chair]) => ids.includes(chair)).map(([guest]) => guest),
      (guest) => out.guests.get(guest).party,
    );
    for (const [party, those] of parties) {
      if (party === "couple" || free.get(table).length + those.length < who.length)
        continue;
      if (!away.has(party)) {
        let gone = null;
        for (const [to, spare] of free)
          if (to !== table && spare.length >= those.length)
            for (const chair of spare) {
              const put = putDown(out, where, those, chair);
              if (
                put &&
                put.moved.every((guest) => put.where.get(guest)) &&
                (!gone || put.cost < gone.cost)
              )
                gone = put;
            }
        away.set(party, gone);
      }
      const gone = away.get(party);
      if (!gone) continue;
      let best = null;
      for (const chair of ids) {
        const put = putDown(out, gone.where, who, chair);
        if (
          put &&
          put.moved.every((guest) => put.where.get(guest)) &&
          (!best || put.cost < best.cost)
        )
          best = put;
      }
      if (best && best.cost < base)
        tried.push({
          who,
          others: those,
          table,
          to: out.chairs.get(gone.where.get(those[0])).table,
          put: best,
          ...difference(before, issues(out, best.where)),
        });
    }
  }
  return tried;
}

/** Whether an issue breaks what has to hold: a must, a couple or a small child parted, or
 *  somebody left standing. A suggestion that does any of these isn't one. */
export const breaks = ({ kind, rule, weight }) =>
  kind === "seat" || Boolean(rule?.must) || (kind === "party" && weight >= MUST);

/** The two or three swaps that would do most good for those at `tables`, or that mend one
 *  of `wanted`. */
export function better(out, where, tables, wanted = null) {
  const before = issues(out, where);
  const base = before.reduce((sum, { weight }) => sum + weight, 0);
  const sat = new Map([...where].map(([guest, at]) => [at, guest]));
  const units = new Map();
  const seats = tables.flatMap((id) => out.byTable.get(id));
  for (const { id: chair, table: id } of seats) {
    const guest = sat.get(chair);
    if (!guest) continue;
    const party = out.parties
      .get(out.guests.get(guest).party)
      .filter(
        (other) => where.get(other) && out.chairs.get(where.get(other)).table === id,
      );
    units.set(party.join(), party);
    // One of a couple, or a child, never goes alone: that would part a family.
    const { pair, age } = out.guests.get(guest);
    if (party.length > 1 && !pair && (age === null || age > 15))
      units.set(guest, [guest]);
  }
  const tried = [];
  // Where something is wrong at this table, only what mends some of that is worth a look.
  const asked = wanted && new Set(wanted.map(key));
  const own = before.filter((issue) =>
    asked
      ? asked.has(key(issue))
      : tables.includes(issue.table) ||
        issue.who.some((guest) =>
          tables.includes(out.chairs.get(where.get(guest))?.table),
        ),
  );
  for (const who of units.values()) {
    if (who.some((guest) => out.guests.get(guest).party === "couple")) continue;
    const seen = new Set();
    for (const chair of out.chairs.values()) {
      const put = putDown(out, where, who, chair.id);
      if (!put || put.moved.some((guest) => !put.where.get(guest))) continue;
      const mark = [...put.where]
        .filter(([guest, at]) => where.get(guest) !== at)
        .map(String)
        .sort()
        .join("|");
      if (
        !mark ||
        seen.has(mark) ||
        put.moved.some((guest) => out.guests.get(guest).party === "couple")
      )
        continue;
      seen.add(mark);
      if (put.cost < base - 1.5) tried.push({ who, put, gain: base - put.cost });
    }
  }
  tried.sort((a, b) => b.gain - a.gain);
  const picked = [];
  for (const one of tried) {
    const change = difference(before, issues(out, one.put.where));
    if (!change.mends.some((issue) => own.includes(issue))) continue;
    if (change.upsets.some(breaks)) continue;
    const first = change.mends[0].says;
    if (
      picked.some(
        ({ who, mends }) =>
          who.join() === one.who.join() ||
          (mends[0].says === first && picked.length > 1),
      )
    )
      continue;
    picked.push({ ...one, ...change });
    if (picked.length === 3) break;
  }
  return picked;
}
/** How two people know each other, for the page to say. */
export const CIRCLES = {
  ferrar: "the Ferrars",
  bernasconi: "the Bernasconis",
  brandt: "the Brandts",
  sousa: "the Sousas",
  leeds: "Leeds",
  clinic: "the vet practice",
  kassel: "school in Kassel",
  rope: "the climbing club",
  studio: "the joinery",
  lane: "the lane",
};
export function common(a, b) {
  if (a.party === b.party) return "came together";
  const circle = a.circles.find((one) => b.circles.includes(one));
  if (circle) return `both from ${CIRCLES[circle] ?? circle}`;
  const lang = share(a, b);
  return lang
    ? `new to ${a.call}, both speak ${LANGS[lang]}`
    : `new to ${a.call}, and no language in common`;
}
