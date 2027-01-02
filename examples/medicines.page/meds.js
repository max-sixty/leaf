/* What the page works out: which compartment holds what, what each box has left, what
 * can be collected together and what each letter says. Everything here is a reading of
 * the `medicines` data and of what the family has recorded on the widget (its `state`,
 * a map by verb, then by the thing the verb is about). Nothing here chooses a dose. */

export const DAYS = 7;
export const SPAN = 35;
const DAY = 86400000;

const at = (iso) => Date.parse(`${iso}T12:00:00Z`);
export const addDays = (iso, n) =>
  new Date(at(iso) + n * DAY).toISOString().slice(0, 10);
export const daysBetween = (a, b) => Math.round((at(b) - at(a)) / DAY);
export const weekday = (iso) => new Date(at(iso)).getUTCDay();
const written = (iso, options) =>
  new Date(at(iso)).toLocaleDateString("en-US", { timeZone: "UTC", ...options });
export const shortDay = (iso) => written(iso, { weekday: "short" });
export const longDay = (iso) => written(iso, { weekday: "long" });
export const dayDate = (iso) =>
  written(iso, { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
export const monthDay = (iso) => written(iso, { day: "numeric", month: "short" });
export const fullDate = (iso) =>
  written(iso, { weekday: "long", day: "numeric", month: "long" });
export const slashDate = (iso) => {
  const [y, m, d] = iso.split("-");
  return `${m}/${d}/${y.slice(2)}`;
};

export const listed = (words) =>
  words.length < 2
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
export const counted = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** A medicine's name inside a sentence. */
export const lower = (m) => m.name[0].toLowerCase() + m.name.slice(1);
const NUMBERS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight"];
export const spelled = (n) => NUMBERS[n] ?? String(n);

const by = (list, id) => list.find((item) => item.id === id);
const same = (a, b) => (a ?? "").toLowerCase() === (b ?? "").toLowerCase();

/** The days (0 is the box's first) a place falls on: every day where it names none. */
function daysOf(data, place) {
  return Array.from({ length: DAYS }, (_, d) => d).filter(
    (d) => !place.days || place.days.includes(weekday(addDays(data.week, d))),
  );
}
const spots = (data, places = []) =>
  places.flatMap((place) =>
    daysOf(data, place).map((day) => ({ time: place.time, day })),
  );

export const noteText = (data, state) => {
  const { text, read } = data.papers.note;
  // Until somebody has looked, both readings are passed on.
  return text.replace(
    "{seen}",
    state.read?.[read.id]?.value ?? `${read.as}”, or perhaps “till ${read.or}`,
  );
};

/** Whether `person` is away from Wexcombe for `day` (or any day in `span`). */
const onVisit = (person, iso) =>
  Boolean(person.here && iso >= person.here[0] && iso <= person.here[1]);
export const isAway = (person, day, span) => {
  if (!person.away) return false;
  if (span?.length) return span.some((d) => !onVisit(person, d));
  return !onVisit(person, day);
};

/** Early closing or special hours for `contact` on `day`, if any. */
export const hoursNote = (contact, day) => contact.hours?.[day] ?? "";

/** Morning weights from data plus any recorded on the page, with change from baseline. */
export function readWeights(data, state) {
  const byDay = new Map((data.patient.weights ?? []).map((w) => [w.day, { ...w }]));
  for (const [day, detail] of Object.entries(state.weigh ?? {})) {
    if (typeof detail?.kg === "number")
      byDay.set(day, { day, kg: detail.kg, recorded: true });
  }
  const entries = [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day));
  const baseline = entries[0] ?? null;
  const latest = entries.length > 1 ? entries.at(-1) : null;
  const delta = baseline && latest ? latest.kg - baseline.kg : null;
  const readings = entries
    .slice(1)
    .map((e) => `${dayDate(e.day)} ${e.kg.toFixed(1)} kg`);
  const words =
    baseline && latest
      ? `Discharge weight was ${baseline.kg.toFixed(1)} kg on ${monthDay(baseline.day)}; on home scales: ${readings.join(", ")} (${delta >= 0 ? "+" : ""}${delta.toFixed(1)} kg).`
      : "";
  return { entries, baseline, latest, delta, words, byDay };
}

/** Substitute dynamic readings (`{note}`, `{count}`, `{weights}`, `{weightDelta}`, `{weightLatest}`) into text. */
function fillTokens(text, data, state, { count = "", weights, quotes = {} } = {}) {
  if (!text) return text;
  const delta =
    weights?.delta !== null && weights?.delta !== undefined
      ? `${weights.delta >= 0 ? "+" : ""}${weights.delta.toFixed(1)} kg`
      : "";
  const latest = weights?.latest ? `${weights.latest.kg.toFixed(1)} kg` : "";
  return text.replace(/\{(\w+)\}/g, (whole, key) => {
    if (key === "note")
      return noteText(data, state).split(". ")[0].replace("Leon, ", "");
    if (key === "count") return count;
    if (key === "weights") return weights?.words ?? "";
    if (key === "weightDelta") return delta;
    if (key === "weightLatest") return latest;
    return quotes[key] ?? whole;
  });
}

/** Each question, with what is known about it now: `open`, or settled by `by`. */
function readQuestion(data, state, q, weights) {
  const say = state.say?.[q.id];
  const heard = state.heard?.[q.id];
  const said = q.says.find(({ id }) => id === say?.answer);
  const told = q.hears.find(({ id }) => id === heard?.answer);
  const contacts = [q.ask, ...(q.also ?? [])].map((id) => by(data.contacts, id));
  const effect = told?.effect ?? said?.effect ?? {};
  const settled = Boolean(effect.places || effect.settles);
  const quotes = Object.fromEntries(
    data.leaflets.map((l) => [l.about ?? l.medicine, l.quote]),
  );
  const box =
    q.tonight && data.boxes.find((b) => b.medicine === q.medicine && !b.aside);
  const count = box ? countWords(data, state, box) : "";
  const sub = (t) => fillTokens(t, data, state, { count, weights, quotes });
  const script = sub(said?.script ?? q.script);
  return {
    ...q,
    title: sub(said?.title ?? q.title),
    brief: sub(said?.brief ?? q.brief),
    // One about no medicine of its own, such as his kidneys, stands under its subject.
    medicine: by(data.medicines, q.medicine) ?? { id: q.id, name: q.subject },
    contacts,
    contact: contacts[0],
    said,
    told,
    heard: heard?.answer === "reopened" ? null : heard,
    script,
    count,
    effect,
    settled,
    holds: settled ? [] : spots(data, effect.opens ?? q.opens),
    hears: said?.hears ? q.hears.filter(({ id }) => said.hears.includes(id)) : q.hears,
    settledBy: !settled ? null : told ? "told" : "said",
  };
}

/** What a box's count shows, beside the nights he has been at home since it was filled. */
function countWords(data, state, box) {
  const left = state.count?.[box.id]?.left ?? box.left;
  if (left === undefined || !box.qty) return "";
  const { admitted, home } = data.patient;
  const nights = daysBetween(box.filled, admitted) + daysBetween(home, data.today);
  const gone = box.qty - left;
  return `The box was filled with ${box.qty} on ${monthDay(box.filled)} and has ${left} left${gone === nights ? `, so he has probably had one every night at home, the last ${daysBetween(home, data.today)} included` : ""}.`;
}

/** What to ask tonight about a medicine due before the box starts: a question of its
 *  own, whose answer is for tonight and settles nothing in the box. */
const dueTonight = (data, m) =>
  !m.apart &&
  (m.places ?? []).some(
    (p) =>
      data.tonight.times.includes(p.time) &&
      (!p.days || p.days.includes(weekday(data.today))),
  );
/** What tonight takes out of a box counted before it: one, unless told to leave it. */
const usedTonight = (data, state, m) =>
  dueTonight(data, m) && state.heard?.[`${m.id}/tonight`]?.answer !== "none" ? 1 : 0;

function readTonight(data, state, questions, medicines, weights) {
  const { ask } = data.tonight;
  const contact = by(data.contacts, ask);
  const sub = (text, count) => fillTokens(text, data, state, { count, weights });
  const makeTonight = (week, id, heard, told) => ({
    ...week,
    ...week.tonight,
    label: sub(week.tonight.label, week.count),
    brief: sub(week.tonight.brief, week.count),
    script: sub(week.tonight.script, week.count),
    id,
    title: "Tonight",
    says: [],
    said: undefined,
    heard: heard?.answer === "reopened" ? null : heard,
    contacts: [contact],
    contact,
    holds: [],
    told,
    settled: Boolean(told),
    settledBy: told ? "told" : null,
  });
  const due = medicines
    .filter((m) => dueTonight(data, m))
    .map((medicine) => {
      const week = questions.find((q) => q.id === medicine.own?.id);
      const id = `${medicine.id}/tonight`;
      const rawHeard = state.heard?.[id];
      const heard = rawHeard?.when >= data.today ? rawHeard : null;
      const told = week?.tonight?.hears.find((a) => a.id === heard?.answer);
      const settled =
        medicine.status === "ready" ||
        medicine.status === "out" ||
        medicine.status === "fetch" ||
        told;
      return {
        medicine,
        told,
        heard,
        settled: Boolean(settled),
        question:
          (settled && !told) || !week?.tonight
            ? null
            : makeTonight(week, id, heard, told),
      };
    });
  const dueIds = new Set(due.map((d) => d.medicine.own?.id).filter(Boolean));
  const extra = questions
    .filter((q) => q.tonight?.always && !dueIds.has(q.id))
    .map((week) => {
      const id = `${week.id}/tonight`;
      const rawHeard = state.heard?.[id];
      const heard = rawHeard?.when >= data.today ? rawHeard : null;
      const told = week.tonight.hears.find((a) => a.id === heard?.answer);
      const settled = week.settled || Boolean(told);
      return {
        week,
        medicine: week.medicine,
        told,
        heard,
        settled,
        question: settled && !told ? null : makeTonight(week, id, heard, told),
      };
    })
    .filter((item) => item.question);
  return {
    due,
    extra,
    contact,
    questions: [
      ...extra.map((e) => e.question),
      ...due.map((d) => d.question).filter(Boolean),
    ],
  };
}

const boxFor = (data, medicine, strength) =>
  data.boxes.find(
    (box) =>
      box.medicine === medicine.id &&
      !box.aside &&
      !box.missing &&
      same(box.strength, strength),
  );

/* One collected since the photos, which has no label here yet. */
const NEW_BOX = { fresh: true };

/** Each medicine: where it goes, and why it can't go in yet where it can't.
 *  `ready` goes in tonight, `ask` waits on a question, `fetch` is settled but in no box
 *  in the cupboard, and `out` isn't taken. */
function readMedicine(data, state, medicine, own, holder, paused, touching) {
  const touch = touching?.placed === "same" ? undefined : touching;
  // Its own question comes first, then one that holds every medicine of a kind.
  const question = touch
    ? touch.question
    : holder && !holder.settled && (!own || own.settled)
      ? holder
      : own;
  if (medicine.beside) {
    const status = !own
      ? "beside"
      : !own.settled
        ? "ask"
        : own.effect.places
          ? "out"
          : "beside";
    return { ...medicine, own, question, status, spots: [] };
  }
  const effect = own?.effect ?? {};
  const settled = touch
    ? touch.placed && (!own || own.settled)
    : !question || question.settled;
  const strength = effect.strength ?? medicine.strength;
  const places =
    paused || touch?.placed === "out"
      ? []
      : !own
        ? spots(data, medicine.places)
        : own.settled
          ? spots(data, effect.places)
          : own.holds;
  const box =
    boxFor(data, medicine, strength) ??
    (state.found?.[`${medicine.id} ${strength}`]?.where === "home"
      ? NEW_BOX
      : undefined);
  const status = paused
    ? "held"
    : touch?.placed === "out" || (own?.settled && !places.length)
      ? "out"
      : !settled
        ? "ask"
        : box
          ? "ready"
          : "fetch";
  const how = effect.how ?? medicine.how;
  // Where the box runs dry within the week, the later places wait for the next one.
  const left =
    box?.left === undefined
      ? Infinity
      : Math.max(
          0,
          (state.count?.[box.id]?.left ?? box.left) -
            usedTonight(data, state, medicine),
        );
  const order = data.times.map(({ id }) => id);
  const dry = new Set(
    status === "ready"
      ? places
          .toSorted(
            (a, b) => a.day - b.day || order.indexOf(a.time) - order.indexOf(b.time),
          )
          .slice(left)
          .map((p) => `${p.time}${p.day}`)
      : [],
  );
  const plan = `${strength} ${places.map((p) => `${p.time}${p.day}`).join(" ")}`;
  const planFor = (time) =>
    `${strength} ${places
      .filter((p) => p.time === time)
      .map((p) => `${p.time}${p.day}`)
      .join(" ")}`;
  const put = (time) => state.put?.[`${medicine.id}/${time}`];
  const matchesPlan = (time) => {
    const p = put(time);
    if (!p?.in) return false;
    return p.plan === planFor(time) || p.plan === plan;
  };
  return {
    ...medicine,
    question,
    own,
    paused,
    touch,
    strength,
    status,
    how,
    note: own?.settledBy === "told" ? own.heard.note : undefined,
    spots: places,
    short: dry.size,
    has: (time, day) => !dry.has(`${time}${day}`),
    box,
    putIn: (time) => status === "ready" && matchesPlan(time),
    // Tablets she has put in for something that has since been stopped or called in doubt.
    inside: (time) => put(time)?.in === true,
    changed: (time) => put(time)?.in === true && !matchesPlan(time),
    plan,
    planFor,
  };
}

/** How a medicine stands in one compartment, which differs where its box runs dry. */
export const kindAt = (m, time, day) =>
  m.status === "ready" && !m.has(time, day) ? "fetch" : m.status;

/** How long a box lasts at `places` a week: the day of its last tablet, and the day
 *  before the first miss, which is later for one not taken every day. */
function lasting(data, left, places) {
  if (!places.length) return {};
  const perDay = Array.from(
    { length: DAYS },
    (_, d) => places.filter(({ day }) => day === d).length,
  );
  let rest = left;
  let last = addDays(data.week, -1);
  for (let d = 0; d < 400; d++) {
    rest -= perDay[d % DAYS];
    if (rest < 0) return { last, through: addDays(data.week, d - 1) };
    if (perDay[d % DAYS]) last = addDays(data.week, d);
  }
  return { last, through: last };
}

const openOn = (data, contact, iso) =>
  contact.always || (contact.days.includes(weekday(iso)) && !data.closed[iso]);
export const firstOpen = (data, contact, from) => {
  let day = from;
  for (let i = 0; i < 30 && !openOn(data, contact, day); i++) day = addDays(day, 1);
  return day;
};

function readSupply(data, state, medicines) {
  return data.boxes
    .filter((box) => !box.aside && !box.missing)
    .map((box) => {
      const medicine = by(medicines, box.medicine);
      const typed = state.count?.[box.id]?.left;
      const left = typed ?? box.left;
      const wrong =
        medicine.status === "fetch" || !same(box.strength, medicine.strength);
      const waits = medicine.status === "ask";
      const needed =
        !waits && !wrong && medicine.status !== "out" && medicine.status !== "held";
      const extra = medicines
        .filter((m) => m.sharesBox === box.medicine && m.status !== "out" && !m.paused)
        .flatMap((m) => spots(data, m.places ?? []));
      const places = [
        ...(waits ? spots(data, medicine.places) : medicine.spots),
        ...extra,
      ];
      return {
        ...box,
        medicine,
        left,
        sure: typed !== undefined || box.or === undefined,
        typed: typed !== undefined,
        waits,
        needed,
        uncounted: left === undefined && (needed || waits),
        ...(left !== undefined && (needed || waits)
          ? lasting(data, left - usedTonight(data, state, medicine), places)
          : {}),
      };
    });
}

const DUE = 14;
// Days in hand between collecting a box and the last tablet of the one before.
const SLACK = 2;

/** The visits to one pharmacy: one at once for what no box holds, then one for each
 *  time a box runs low, with whatever else runs out in the two weeks after it. A visit
 *  is known by its `id`, which its day doesn't change. */
function readVisits(data, state, contact, supply, medicines, drag) {
  const rows = supply.filter((row) => row.from === contact.id);
  const fetch = medicines.filter(
    (m) =>
      m.status === "fetch" &&
      data.boxes.some((b) => b.medicine === m.id && b.from === contact.id),
  );
  const lost = data.boxes.filter(
    (box) => box.askAt === contact.id && state.found?.[box.id]?.where === "none",
  );
  const soonest = firstOpen(data, contact, data.week);
  const dayOf = (id, usual) => {
    if (drag?.visit === id) return drag.day;
    const kept = state.collect?.[id]?.day;
    return kept && kept >= data.week ? kept : usual;
  };
  const visit = (id, day, due, now, note = "") => ({
    id,
    contact,
    day,
    hours: note || hoursNote(contact, day),
    due,
    fetch: now ? fetch : [],
    lost: now ? lost : [],
    late: due.filter((row) => row.through < day),
    // What no box holds is missed from the first day it could have been collected.
    without: now && day > soonest ? fetch : [],
  });
  const visits = [];
  let rest = rows
    .filter((row) => row.needed && row.through)
    .sort((a, b) => a.through.localeCompare(b.through));
  while (rest.length && rest[0].through < addDays(data.week, SPAN)) {
    const [{ through }] = rest;
    let usual = soonest;
    for (let day = soonest; day <= addDays(through, -SLACK); day = addDays(day, 1))
      if (openOn(data, contact, day)) usual = day;
    const id = `${contact.id}/${visits.length + 1}`;
    const day = dayOf(id, usual);
    const due = rest.filter(
      (row) => row.through === through || row.through < addDays(day, DUE),
    );
    visits.push(visit(id, day, due, false));
    rest = rest.filter((row) => !due.includes(row));
  }
  if (fetch.length || lost.length) {
    const id = `${contact.id}/now`;
    const readyDays = fetch.map((m) => m.available?.day).filter(Boolean);
    const earliest = readyDays.length
      ? readyDays.reduce((a, b) => (b > a ? b : a), soonest)
      : soonest;
    const availNote = fetch
      .map((m) => m.available?.note)
      .filter(Boolean)
      .join(", ");
    const day = dayOf(id, firstOpen(data, contact, earliest));
    const same = visits.findIndex((v) => v.day === day);
    if (same < 0) visits.push(visit(id, day, [], true, availNote));
    else visits[same] = visit(visits[same].id, day, visits[same].due, true, availNote);
  }
  return {
    contact,
    rows,
    visits: visits.sort((a, b) => a.day.localeCompare(b.day)),
  };
}

/** The next open day from `day` in the direction `step`, or `day` where none is near. */
export function nextOpen(data, contact, day, step) {
  const last = addDays(data.week, SPAN - 1);
  for (
    let next = addDays(day, step);
    next >= data.week && next <= last;
    next = addDays(next, step)
  )
    if (openOn(data, contact, next)) return next;
  return day;
}
/** The open day nearest `day`, which a drag snaps to. */
export function nearestOpen(data, contact, day) {
  for (let off = 0; off < 7; off++)
    for (const next of [addDays(day, off), addDays(day, -off)])
      if (
        next >= data.week &&
        next < addDays(data.week, SPAN) &&
        openOn(data, contact, next)
      )
        return next;
  return day;
}

const birthday = ({ patient: { born } }) =>
  `${written(born, { month: "long", day: "numeric" })}, ${born.slice(0, 4)}`;

/** Everything the page shows, from the data, what is recorded and what is mid-drag. */
export function read(data, state, drag = null) {
  const weights = readWeights(data, state);
  const questions = data.questions.map((q) => readQuestion(data, state, q, weights));
  const holderOf = (id) =>
    questions.find((q) =>
      data.leaflets.some((l) => l.about === q.id && l.medicine === id),
    );
  // An answer that fits none of a question's choices puts every medicine it may be
  // about in doubt, until somebody has said of each what it means.
  const touches = questions
    .filter((q) => q.subject && q.heard?.answer === "other")
    .map((q) => {
      const held = data.leaflets.filter((l) => l.about === q.id).map((l) => l.medicine);
      const about = q.heard.about?.length ? [...q.heard.about, ...held] : null;
      const placed = Object.fromEntries(
        data.medicines
          .filter((m) => !m.beside && (!about || about.includes(m.id)))
          .map((m) => {
            const said = state.say?.[`${q.id}/${m.id}`];
            return [m.id, said?.said === q.heard.note ? said.answer : undefined];
          }),
      );
      q.placed = placed;
      if (Object.values(placed).every(Boolean))
        Object.assign(q, {
          told: { id: "other", button: q.heard.note },
          heard: { ...q.heard, note: undefined },
          settled: true,
          settledBy: "told",
        });
      return q;
    });
  const medicines = data.medicines.map((m) => {
    const touching = touches.find((q) => m.id in q.placed);
    // One she didn't name waits for its own reasons until she says it's stopped too.
    const { about = [] } = touching?.heard ?? {};
    const named = about.includes(m.id);
    const placed = touching?.placed[m.id];
    const touch =
      touching && (named || !about.length || placed === "out")
        ? { question: touching, placed, named: named || placed === "out" }
        : undefined;
    const own = questions.find((q) => q.medicine.id === m.id);
    // An answer about something else, such as his kidneys, can put a medicine on hold.
    const paused = questions.find((q) => q.effect.holds?.includes(m.id));
    if (paused && own) own.pausedBy = paused;
    return readMedicine(data, state, m, own, holderOf(m.id), paused, touch);
  });
  const given = medicines
    .filter((m) => !m.beside && m.status !== "out")
    .map((m) => `${lower(m)}${m.own && !m.own.settled ? "" : ` ${m.strength}`}`);
  for (const q of questions) q.script = q.script.replace("{list}", listed(given));
  // The latest day the page knows of: the data's, or the last answer's.
  const asOf = questions.reduce(
    (day, q) => (q.heard?.when > day ? q.heard.when : day),
    data.today,
  );
  const tonight = readTonight(data, state, questions, medicines, weights);
  const wells = data.times.map((time) =>
    Array.from({ length: DAYS }, (_, day) => {
      const here = medicines.filter(
        (m) => !m.apart && m.spots.some((s) => s.time === time.id && s.day === day),
      );
      const held = here.filter((m) => kindAt(m, time.id, day) !== "ready");
      return {
        time,
        day,
        date: addDays(data.week, day),
        here,
        held,
        open: held.length > 0,
        done: here.length > 0 && !held.length && here.every((m) => m.putIn(time.id)),
      };
    }),
  );
  const flat = wells.flat();
  const supply = readSupply(data, state, medicines);
  const pharmacies = data.contacts
    .filter((c) => data.boxes.some((b) => b.from === c.id))
    .map((c) => readVisits(data, state, c, supply, medicines, drag));
  const trips = pharmacies
    .flatMap((p) => p.visits)
    .sort((a, b) => a.day.localeCompare(b.day));
  const renewals = trips.flatMap((trip) =>
    trip.due
      .filter((row) => row.refills === 0)
      .map((row) => ({ ...row, trip, done: state.renewed?.[row.id]?.done === true })),
  );
  const calls = data.contacts
    .map((contact) => ({
      contact,
      id: `ring-${contact.id}`,
      day: firstOpen(data, contact, data.week),
      // What bears on the whole list comes first, then what holds the most compartments.
      // Its place doesn't change as answers come in, and an answer stays as its receipt.
      items: questions
        .filter((q) => q.contacts.includes(contact))
        .filter(
          (q) =>
            (!q.settled && !q.pausedBy) ||
            (q.settledBy === "told" && q.heard.when >= data.today),
        )
        .sort(
          (a, b) =>
            Boolean(b.subject) - Boolean(a.subject) ||
            spots(data, b.opens).length - spots(data, a.opens).length,
        ),
      renewals: contact.id === "doctor" ? renewals : [],
    }))
    .filter((call) => call.items.length || call.renewals.length)
    .map((call) => ({
      ...call,
      questions: call.items.filter((q) => !q.settled),
      intro: `I’m ringing about my father, ${data.patient.name}, born ${birthday(data)}.`,
    }));
  if (tonight.questions.length)
    calls.unshift({
      contact: tonight.questions[0].contact,
      id: "ring-tonight",
      day: data.today,
      tonight: true,
      intro: `My father, ${data.patient.name}, born ${birthday(data)}, went home from you on ${longDay(data.patient.home)}. He’s due his bedtime tablets.`,
      items: tonight.questions,
      questions: tonight.questions.filter((q) => !q.settled),
      renewals: [],
    });
  const page = {
    asOf,
    weights,
    tonight,
    data,
    state,
    questions,
    openQuestions: questions.filter((q) => !q.settled && !q.pausedBy),
    medicines,
    wells,
    ready: flat.filter((w) => !w.open).length,
    held: flat.filter((w) => w.open).length,
    total: flat.length,
    supply,
    pharmacies,
    trips,
    renewals,
    calls: calls.map((call) => ({
      ...call,
      open: call.questions.length > 0 || call.renewals.some((r) => !r.done),
    })),
  };
  page.jobs = readJobs(page);
  return page;
}

/** Boxes in the cupboard that shouldn't be taken now (expired, wrong strength, or stopped). */
export function disposeList(data, medicines) {
  const out = [];
  for (const box of data.boxes) {
    if (box.missing || !box.from) continue;
    const m = by(medicines, box.medicine);
    if (!m) continue;
    if (box.aside)
      out.push(`expired ${box.drug.split(" ")[0].toLowerCase()} ${box.strength}`);
    else if (m.status === "out" && m.own?.settledBy === "told")
      out.push(`stopped ${lower(m)} ${box.strength}`);
    else if (m.status === "fetch" && !same(box.strength, m.strength))
      out.push(`old ${lower(m)} ${box.strength}`);
  }
  return out;
}
/** What `who` is called on the page, from a person the family has. */
export const personOf = (data, id) => by(data.family, id);

function readJobs({ data, state, calls, trips, supply, medicines }) {
  const { appointment, first } = data.patient;
  const dispose = disposeList(data, medicines);
  const jobs = [
    ...calls
      .filter((call) => call.open)
      .map(({ id, contact, day, tonight, questions, renewals }) => ({
        id,
        day,
        what: `Ring ${contact.name}${tonight ? " tonight" : ""}`,
        detail: [
          questions.length ? counted(questions.length, "question") : null,
          renewals.some((r) => !r.done)
            ? counted(renewals.filter((r) => !r.done).length, "renewal")
            : null,
          contact.always ? contact.opens : `from ${contact.opens}`,
        ]
          .filter(Boolean)
          .join(", "),
      })),
    ...trips.map((trip) => ({
      id: `collect-${trip.id}`,
      day: trip.day,
      here: true,
      late: lateWords(trip),
      hours: trip.hours,
      what: `Collect from ${trip.contact.name}`,
      detail: [
        listed([
          ...trip.fetch.map((m) => `${lower(m)} ${m.strength}`),
          ...trip.due.map((row) => lower(row.medicine)),
          ...trip.lost.map((box) => lower({ name: box.drug })),
        ]),
        trip.hours || null,
        trip.fetch.length && dispose.length
          ? `bring to dispose: ${listed(dispose)}`
          : null,
      ]
        .filter(Boolean)
        .join(" — "),
    })),
    ...(data.transfers ?? []).map((tr) => {
      const from = by(data.contacts, tr.from);
      const to = by(data.contacts, tr.to);
      return {
        id: `transfer-${tr.id}`,
        day: tr.day,
        thread: tr.thread,
        what: `Transfer ${from.name} Rx to ${to.name}`,
        detail: listed(tr.items),
      };
    }),
    ...supply
      .filter(
        (row) =>
          !row.from &&
          row.needed &&
          row.through &&
          row.through < addDays(data.week, SPAN),
      )
      .map((row) => ({
        id: `buy-${row.id}`,
        day: addDays(row.last, -SLACK),
        here: true,
        what: `Buy ${lower(row.medicine)}`,
        detail: `${row.left} left on ${longDay(data.today)}, the last for ${dayDate(row.last)}`,
      })),
    {
      id: "appointment",
      day: appointment.at,
      here: true,
      what: `Take ${first} to Dr. Lindqvist`,
      detail: `${appointment.time}, ${appointment.also}. Bring every box${data.patient.weights?.length ? " and weight log" : ""}${medicines
        .filter((m) => m.paused)
        .map((m) => `, and ask whether the ${lower(m)} starts again`)
        .join("")}`,
    },
  ];
  const weekDays = Array.from({ length: DAYS }, (_, d) => addDays(data.week, d));
  const visitor = data.family.find((p) => p.here);
  const daily = data.patient.daily.flatMap((job) => {
    if (!visitor) return [{ ...job, daily: true, here: true, span: weekDays }];
    // Split a daily job into contiguous stretches around a visiting helper's dates.
    const runs = [];
    for (const iso of weekDays) {
      const visiting = onVisit(visitor, iso);
      if (!runs.length || runs.at(-1).visiting !== visiting)
        runs.push({ visiting, days: [iso] });
      else runs.at(-1).days.push(iso);
    }
    if (runs.length === 1) return [{ ...job, daily: true, here: true, span: weekDays }];
    return runs.map((run, i) => {
      const id = i === 0 ? job.id : `${job.id}-${run.visiting ? "visit" : i}`;
      const label =
        run.days.length === 1
          ? shortDay(run.days[0])
          : `${shortDay(run.days[0])}–${shortDay(run.days.at(-1))}`;
      return {
        ...job,
        id,
        daily: true,
        here: true,
        span: run.days,
        spanLabel: label,
        defaultWho: job.assigned?.[id],
      };
    });
  });
  return [...daily, ...jobs.sort((a, b) => a.day.localeCompare(b.day))].map((job) => ({
    ...job,
    who: state.give?.[job.id]?.who ?? job.defaultWho ?? data.family[0].id,
  }));
}

/** What a visit comes too late for. */
export const lateWords = ({ late, without }) =>
  [
    ...late.map(
      (r) => `${r.medicine.name}’s last is ${dayDate(r.last)}, before you go.`,
    ),
    ...without.map((m) => `There’s no ${lower(m)} until then.`),
  ].join(" ");
/** What a job's day is called. */
export const jobDay = (job) =>
  job.spanLabel
    ? `${job.spanLabel} mornings`
    : job.daily
      ? "Every morning"
      : dayDate(job.day);

/** When something kept out of the box is taken, such as "Sunday morning". */
export const apartWords = (data, m) => {
  const days = [...new Set(m.spots.map((s) => longDay(addDays(data.week, s.day))))];
  const time = by(data.times, m.spots[0].time).name.toLowerCase();
  return `${listed(days)} ${time}`;
};

const timesOf = (data, m) => {
  const times = data.times
    .filter((t) => m.spots.some((s) => s.time === t.id))
    .map((t) => t.name.toLowerCase());
  const per = m.spots.filter((s) => s.time === m.spots[0]?.time).length;
  const days =
    per && per < DAYS
      ? `, ${listed([...new Set(m.spots.map((s) => longDay(addDays(data.week, s.day))))])}`
      : "";
  return `${listed(times)}${days}`;
};
export const whenWords = timesOf;

/** The letters and messages, each a list of paragraphs, as they would be sent. */
export function papersOut(page) {
  const { data, medicines, calls, trips, questions, jobs } = page;
  const [ruth, daniel] = data.family;
  const patient = `${data.patient.name}, born ${slashDate(data.patient.born).slice(0, 6)}${data.patient.born.slice(0, 4)}`;
  const taking = medicines.filter((m) => m.status === "ready" || m.status === "fetch");
  const list = data.papers.doctor.lines;
  const has = (m) => list.some((line) => line.id === m.id);
  const out = [];

  const his = jobs.filter((job) => job.who === daniel.id);
  const ringing = calls.filter((c) => his.some((j) => j.id === c.id));
  out.push({
    id: "daniel",
    to: daniel.name,
    verb: `Hand over to ${daniel.name}`,
    empty: his.length ? null : `Nothing is marked for ${daniel.name} yet.`,
    lines: [
      `${daniel.name}, ${his.length === 1 ? "this one is" : "these are"} yours for Dad this week:`,
      ...his.map(
        (job) =>
          `• ${jobDay(job)}: ${job.what.replace(data.patient.first, "Dad")}. ${job.detail[0].toUpperCase()}${job.detail.slice(1)}.${job.daily && data.patient.weightRule ? ` ${data.patient.weightRule.text}.` : ""}${job.here && isAway(daniel, job.day, job.span) ? " You’d have to be here for it." : ""}`,
      ),
      ...ringing.flatMap((call, nth) => [
        `${call.contact.full}, ${call.contact.phone}. Dad is ${patient}. What to ask:`,
        ...call.questions.map((q, i) => {
          const before = ringing.slice(0, nth).some((c) => c.questions.includes(q));
          return `${i + 1}. ${before ? `${q.medicine.name}: the same question again.` : q.script}`;
        }),
        ...call.renewals.filter((r) => !r.done).map((r) => `• ${renewalWords(r)}`),
      ]),
      ...(ringing.length ? ["Write down who you spoke to and what they said."] : []),
      ruth.name,
    ],
  });

  const add = taking.filter((m) => !has(m));
  const notes = questions
    .filter((q) => q.settledBy === "said" && q.said.letter)
    .map((q) => q.said.letter);
  const held = medicines.filter((m) => m.paused);
  const old = list.filter(
    (line) => line.old && !questions.some((q) => q.medicine.id === line.id),
  );
  const told = questions.filter((q) => q.settledBy === "told");
  out.push({
    id: "doctor",
    to: "Dr. Lindqvist",
    verb: "Send to Dr. Lindqvist",
    lines: [
      "Dear Dr. Lindqvist,",
      `My father, ${patient}, came home from ${data.papers.discharge.from} on ${fullDate(data.patient.home)}. Your list of ${list.length} medicines and what he takes no longer match.`,
      ...(add.length
        ? [
            `Not on your list: ${add.map((m) => `${lower(m)} ${m.strength}, ${timesOf(data, m)}`).join("; ")}.`,
          ]
        : []),
      `Still on your list, but last filled years ago: ${listed(old.map((l) => `${l.drug.toLowerCase()} (${l.last})`))}. Please take ${old.length === 1 ? "it" : "them"} off if that’s right.`,
      ...notes,
      ...page.renewals.filter((r) => !r.done).map((r) => renewalWords(r)),
      ...told.map(
        (q) =>
          `${q.medicine.name}: ${q.differ} On ${fullDate(q.heard.when)} ${q.heard.who} told us “${q.told.button}”.${q.heard.note ? ` In their words: “${q.heard.note.replace(/\.$/, "")}”.` : ""}${medicines.some((m) => m.id === q.medicine.id && m.paused) ? " That’s for when it starts again: it’s on hold until the blood test." : ""}`,
      ),
      ...page.openQuestions
        .filter((q) => q.contacts.some((c) => c.id === "doctor") && !q.doctorNoteCovers)
        .map(
          (q) =>
            `Still to answer: ${q.script}${q.heard?.answer === "other" ? ` On ${fullDate(q.heard.when)} ${q.heard.who} told us: “${q.heard.note}”.` : ""}`,
        ),
      ...(data.patient.doctorNotes ?? []),
      ...held.map(
        (m) => `At the visit, please tell us whether the ${lower(m)} starts again.`,
      ),
      `We’ll bring every box on ${fullDate(data.patient.appointment.at)} at ${data.patient.appointment.time}.`,
      `${ruth.full}, ${ruth.phone}`,
    ],
  });

  for (const trip of trips) out.push(order(page, trip, patient));
  for (const tr of data.transfers ?? []) {
    const from = by(data.contacts, tr.from);
    const to = by(data.contacts, tr.to);
    out.push({
      id: `transfer/${tr.id}`,
      to: `${to.name} (transfer from ${from.name})`,
      verb: `Ask ${to.name} to transfer`,
      lines: [
        `Hi ${to.person ? to.person.split(" ")[0] : to.name},`,
        `For ${patient}. After our ${dayDate(tr.after)} pickup, could you transfer these prescriptions from ${from.full} (${from.phone}) to ${to.full} so everything is in one place?`,
        ...tr.items.map((item) => `• ${item}`),
        `If you can align them with our January refills, that would help a lot.`,
        `${ruth.full}, ${ruth.phone}`,
      ],
    });
  }
  return out.map((paper) => {
    const text = paper.lines.join("\n");
    const sent = page.state.send?.[paper.id];
    const stale = Boolean(sent) && (paper.items ? paper.changed : sent.text !== text);
    return { ...paper, text, sent, stale };
  });
}

/** What to have ready for one visit. Once it's ordered, only what has changed since. */
function order({ data, state }, trip, patient) {
  const [ruth] = data.family;
  const sent = state.send?.[`order/${trip.id}`];
  const lines = [
    ...trip.due.map((row) => [
      `Rx ${row.rx}, ${lower(row.medicine)} ${row.strength}`,
      `• Rx ${row.rx}, ${lower(row.medicine)} ${row.strength}, ${row.qty}. ${row.refills ? `${counted(row.refills, "refill")} left` : "No refills left: we’re asking Dr. Lindqvist to renew it"}.`,
    ]),
    ...trip.fetch.map((m) => [
      `${m.name} ${m.strength}`,
      `• ${m.name} ${m.strength}: new strength${m.question?.heard?.who ? `, as ${m.question.heard.who} told us` : ""}. We have none at home.`,
    ]),
    ...trip.lost.map((box) => [
      box.drug,
      `• ${box.drug} ${box.strength}: we can’t find his bottle. Can you refill it?`,
    ]),
  ];
  const items = lines.map(([item]) => item);
  const more = lines.filter(([item]) => !sent?.items.includes(item));
  const less = (sent?.items ?? []).filter((item) => !items.includes(item));
  const moved = sent && sent.day !== trip.day;
  const changed = Boolean(sent) && Boolean(more.length || less.length || moved);
  const to = trip.contact.name;
  return {
    id: `order/${trip.id}`,
    to: `${to}, for ${dayDate(trip.day)}`,
    verb: changed ? "Send the change" : `Order from ${to}`,
    items,
    day: trip.day,
    changed,
    lines: [
      changed
        ? `For ${patient}. A change to our order for ${fullDate(sent.day)}:`
        : `For ${patient}. Please have these ready for ${fullDate(trip.day)}${trip.hours ? ` (${trip.hours})` : ""}:`,
      ...(changed && moved ? [`• We’ll come on ${fullDate(trip.day)} instead.`] : []),
      ...(changed ? more : lines).map(([, line]) => line),
      ...(changed
        ? less.map(
            (item) =>
              `• Please leave out ${item.startsWith("Rx") ? item : lower({ name: item })}.`,
          )
        : []),
      `${ruth.full}, ${ruth.phone}`,
    ],
  };
}

export const renewalWords = (row) =>
  `${row.medicine.name} ${row.strength}: the label says 0 refills, and ${counted(row.left, row.medicine.unit)} ${row.left === 1 ? "is" : "are"} left, the last for ${fullDate(row.last)}. Please send a renewal to ${row.trip.contact.full}.`;
