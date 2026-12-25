/* The page's data with what the person has done to it laid on top: their corrections to
 * what was read, their rules, and where they have moved people and tables. */
import { fold, issues, list, PLACES, LANGS, setOut, tableName } from "./plan.js";

const units = (state, verb) =>
  Object.fromEntries(
    Object.entries(state?.[verb]?.units ?? {}).map(([id, unit]) => [id, unit.detail]),
  );

let held = { value: null, state: null, reading: null };
export function readingOf(value, state) {
  if (!value) return null;
  if (held.value !== value || held.state !== state)
    held = { value, state, reading: read(value, state) };
  return held.reading;
}

function read(value, state) {
  const facts = units(state, "correct");
  const said = units(state, "rule");
  const sent = units(state, "send");
  const arrange = state?.arrange?.detail;
  // An arrangement made on an earlier plan went into this one.
  const arranged = arrange && arrange.rev === value.rev ? arrange : null;

  const everyone = value.guests.map((guest) => {
    const fact = facts[guest.id];
    if (!fact) return guest;
    return {
      ...guest,
      ...(fact.name && {
        name: fact.name,
        call: fact.call ?? fact.name.split(" ")[0],
        named: true,
      }),
      ...(fact.plate && { plate: fact.plate, guess: false }),
      ...(fact.note !== undefined && {
        note: fact.note,
        checked: true,
        ...(!fact.note && { care: null }),
      }),
      ...(fact.coming !== undefined && { gone: !fact.coming, silent: false }),
    };
  });
  for (const [id, fact] of Object.entries(facts))
    if (fact.with && !value.guests.some((guest) => guest.id === id)) {
      const host = everyone.find((guest) => guest.id === fact.with);
      if (host && fact.coming !== false)
        everyone.push({
          id,
          name: fact.name,
          call: fact.call ?? fact.name,
          age: null,
          plate: fact.plate,
          pair: true,
          ...(fact.note && { note: fact.note }),
          side: host.side,
          party: host.party,
          circles: [],
          langs: host.langs,
          replies: [],
          late: true,
          added: true,
        });
    }
  // Whoever is brought sits beside who brings them.
  for (const [at, guest] of everyone.entries())
    if (
      everyone.some(({ added, party }) => added && party === guest.party) &&
      facts[guest.id]?.with === undefined &&
      !guest.pair &&
      everyone
        .filter(({ party }) => party === guest.party)
        .every(({ added, pair }) => added || !pair)
    )
      everyone[at] = { ...guest, pair: true };
  const guests = everyone.filter(({ gone }) => !gone);
  const byId = new Map(everyone.map((guest) => [guest.id, guest]));

  const rules = [
    ...value.rules.map((rule) => ({ ...rule, ...said[rule.id] })),
    ...Object.entries(said)
      .filter(
        ([id, rule]) =>
          !value.rules.some((one) => one.id === id) && (rule.kind || rule.text),
      )
      .map(([id, rule]) => ({ id, own: true, from: "you", ...rule }))
      .reverse(),
  ].map(settle);

  const tables = (arranged?.tables ?? value.tables).filter(({ gone }) => !gone);
  const out = setOut({
    guests,
    tables,
    rules: rules.filter(({ struck, kind }) => !struck && kind && kind !== "note"),
  });
  const where = new Map();
  const taken = new Set();
  const seat = (id, chair) => {
    if (!chair || !out.guests.has(id) || !out.chairs.has(chair) || taken.has(chair))
      return;
    where.set(id, chair);
    taken.add(chair);
  };
  const own = arranged?.seats ?? {};
  for (const [id, chair] of Object.entries(own)) seat(id, chair);
  for (const [id, chair] of Object.entries(value.seats))
    if (!(id in own)) seat(id, chair);
  const found = issues(out, where);
  return {
    value,
    state,
    everyone,
    guests,
    byId,
    rules,
    tables,
    out,
    where,
    issues: found,
    arranged,
    sent,
    facts,
    said,
  };
}

// A reading with a doubt in it takes the person the doubt was settled for.
function settle(rule) {
  if (!rule.pick || !rule.unsure) return rule;
  return {
    ...rule,
    who: rule.who.map((id) => (id === rule.unsure.at ? rule.pick : id)),
  };
}

/** A rule the page already holds that asks the same as `rule`. */
export function already(reading, rule) {
  const asks = ({ kind, who = [], a = [], b = [], groups, place, table }) => {
    const all =
      kind === "apart" || kind === "notbeside"
        ? (groups ?? [a, b]).map((ids) => ids.toSorted().join()).toSorted()
        : who.toSorted();
    return `${kind} ${place ?? ""} ${table ?? ""} ${all.join(" ")}`;
  };
  const within = (one) =>
    rule.kind === "apart" &&
    one.kind === "apart" &&
    rule.a &&
    one.a &&
    ((rule.a.every((id) => one.a.includes(id)) &&
      rule.b.every((id) => one.b.includes(id))) ||
      (rule.a.every((id) => one.b.includes(id)) &&
        rule.b.every((id) => one.a.includes(id))));
  return (
    reading.rules.find(
      (one) => !one.struck && one.kind && (asks(one) === asks(rule) || within(one)),
    ) ?? null
  );
}

/** What a rule asks, in plain words. */
export function ruleWords(rule, name) {
  const all = (ids) => list(ids.map(name));
  switch (rule.kind) {
    case "apart": {
      const [first, ...rest] = rule.groups ?? [rule.a, rule.b];
      return rest.length > 1
        ? `${[first, ...rest].map((ids) => (ids.length > 2 ? `${name(ids[0])}’s lot` : ids.map(name).join(" and "))).join("; ")}: all at different tables`
        : `${all(first)} not at a table with ${all(rest[0])}`;
    }
    case "notbeside":
      return `${all(rule.a)} not next to ${all(rule.b)}`;
    case "same":
      return `${all(rule.who)} at one table`;
    case "beside":
      return `${name(rule.who[0])} next to ${name(rule.who[1])}`;
    case "near":
      return `${rule.called ?? all(rule.who)} near ${PLACES[rule.place].name}`;
    case "far":
      return `${rule.called ?? all(rule.who)} away from ${PLACES[rule.place].name}`;
    case "speaks":
      return rule.whole
        ? `${all(rule.who)} at a table with more ${LANGS[rule.lang]}`
        : `${LANGS[rule.lang]} beside ${all(rule.who)}`;
    case "kin":
      return `${all(rule.who)} with others of ${rule.called}`;
    case "right":
      return `Somebody ${all(rule.who)} knows on the right`;
    case "child":
      return `Another child at ${all(rule.who)}’s table`;
    case "at":
      return rule.who.length > 4
        ? "The two families and Felix at the long table"
        : `${all(rule.who)} at ${rule.tableName ?? "the long table"}`;
    default:
      return rule.who?.length ? `${all(rule.who)}: ${rule.text}` : (rule.text ?? "");
  }
}
export const subjects = (rule) => [
  ...(rule.who ?? []),
  ...(rule.groups ?? [rule.a ?? [], rule.b ?? []]).flat(),
];

/** Whose name begins as `text` does, any part of it. */
export function matching(reading, text) {
  const sought = fold(text.trim());
  return sought
    ? reading.everyone
        .filter(
          ({ name, call }) =>
            fold(name).startsWith(sought) ||
            fold(`${name} ${call}`)
              .split(/[ ’]/)
              .some((word) => word.startsWith(sought)),
        )
        .slice(0, 6)
    : [];
}

/** Who is at a table, in chair order. */
export function sitting(out, where, table) {
  const sat = new Map([...where].map(([guest, chair]) => [chair, guest]));
  return out.idsAt
    .get(table)
    .map((chair) => ({ chair, guest: sat.get(chair) ?? null }));
}
export const placeOf = (reading, id, where = reading.where) => {
  const chair = where.get(id);
  return chair
    ? tableName(reading.out.tables.get(reading.out.chairs.get(chair).table))
    : null;
};

/** What a move did, in words that stand alone: each who changed tables, or chairs. */
export function moveWords(reading, after) {
  const { out, where, byId } = reading;
  const name = (id) => byId.get(id).name;
  const table = (chair) =>
    chair ? tableName(out.tables.get(out.chairs.get(chair).table)) : null;
  const byRoute = new Map();
  for (const id of out.guests.keys()) {
    const [from, to] = [where.get(id), after.get(id)];
    if (from === to) continue;
    const [a, b] = [table(from), table(to)];
    const route =
      a === b
        ? `changed chairs at ${a}`
        : !a
          ? `sat down at ${b}`
          : !b
            ? `left ${a}, without a chair now`
            : `moved from ${a} to ${b}`;
    byRoute.set(route, [...(byRoute.get(route) ?? []), name(id)]);
  }
  return [...byRoute].map(([route, who]) => `${list(who)} ${route}`).join("; ");
}
